// A made-up library for tests and pictures of the shelf: as many lessons as asked for, on invented
// topics, spread over the past months. Nothing in it comes from a real account.
import {
  FIXTURE_ACCOUNT,
  fixtureDependencies,
  type Dependencies,
} from "../../src/app.ts";
import { MemoryErasureRepository } from "../../src/server/repositories/erasures.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import type { SyncEvent } from "../../src/server/progress/validation.ts";
import { authoredLesson, DEMO_LESSON } from "./demo-lesson.ts";

const DAY = 86_400_000;

/** Lesson titles, each with the three Concept names it teaches and its tags. */
const TOPICS: Array<[string, [string, string, string], string[]]> = [
  [
    "How TCP decides how fast to send",
    ["Slow start", "Congestion windows", "Loss as a signal"],
    ["networking"],
  ],
  [
    "Reading a flame graph without guessing",
    ["Width is time", "Stack depth", "Off-CPU gaps"],
    ["performance"],
  ],
  [
    "Why databases write to a log before they write to the table",
    ["Write-ahead logging", "Checkpoints", "Crash recovery"],
    ["databases"],
  ],
  [
    "Bread hydration",
    ["Baker's percentage", "Gluten and water", "Handling"],
    ["cooking"],
  ],
  [
    "Isolation levels by the anomalies they allow",
    ["Dirty reads", "Phantom rows", "Serializable snapshots"],
    ["databases"],
  ],
  [
    "What a lens aperture really changes",
    ["Depth of field", "Light and stops", "Diffraction"],
    ["photography"],
  ],
  [
    "Backpressure in streaming systems",
    ["Bounded queues", "Pull and push", "Dropping work"],
    ["networking", "async"],
  ],
  [
    "Interval training and aerobic base",
    ["Easy pace", "Threshold", "Recovery"],
    ["running"],
  ],
  [
    "The borrow checker's three questions",
    ["Ownership", "Shared borrows", "Lifetimes"],
    ["rust"],
  ],
  [
    "Reading chord charts",
    ["Triads", "Inversions", "The Nashville numbers"],
    ["music"],
  ],
  [
    "Consistent hashing and what moves when a node leaves",
    ["The ring", "Virtual nodes", "Rebalancing"],
    ["databases", "networking"],
  ],
  [
    "Color contrast for people and for formulas",
    ["Relative luminance", "Text size", "Dark surfaces"],
    ["design"],
  ],
];

const AREAS = [
  "",
  " in practice",
  ", part two",
  ": common mistakes",
  " under load",
  " from first principles",
  ": a worked example",
  ", explained with drawings",
];

export interface MadeUpLesson {
  title: string;
  concepts: [string, string, string];
  tags: string[];
  /** Days ago it arrived. */
  age: number;
  state: "not_started" | "in_progress" | "seen" | "learned";
}

/** `count` lessons, newest first. The same count always gives the same library. */
export function madeUpLessons(count: number): MadeUpLesson[] {
  const states = [
    "in_progress",
    "not_started",
    "not_started",
    "learned",
    "not_started",
    "learned",
    "seen",
    "not_started",
    "learned",
    "not_started",
    "learned",
  ] as const;
  return Array.from({ length: count }, (_, index) => {
    const [title, concepts, tags] = TOPICS[index % TOPICS.length];
    const area = AREAS[Math.floor(index / TOPICS.length) % AREAS.length];
    const round = Math.floor(index / (TOPICS.length * AREAS.length));
    return {
      title: `${title}${area}${round ? ` ${round + 1}` : ""}`,
      concepts,
      tags,
      age: Math.floor(index * 2.6),
      state:
        index < states.length
          ? states[index]
          : index % 3 === 0
            ? "not_started"
            : "learned",
    };
  });
}

/** The learning events that leave the demo lesson's structure in one state. */
function evidence(
  state: MadeUpLesson["state"],
  revisionId: string,
): SyncEvent[] {
  if (state === "not_started") return [];
  const event = (type: string, payload = {}): SyncEvent => ({
    id: crypto.randomUUID(),
    type,
    lessonRevisionId: revisionId,
    epoch: 0,
    occurredAt: new Date().toISOString(),
    ...payload,
  });
  const read =
    state === "in_progress"
      ? DEMO_LESSON.concepts.slice(0, 1)
      : DEMO_LESSON.concepts;
  const learned =
    state === "learned"
      ? DEMO_LESSON.concepts
      : state === "in_progress"
        ? DEMO_LESSON.concepts.slice(0, 1)
        : [];
  return [
    event("lesson_started"),
    ...read.flatMap((concept) =>
      concept.cards.map((card) =>
        event("card_seen", { cardId: card.id, conceptId: concept.id }),
      ),
    ),
    ...learned.map((concept) =>
      event("question_answered", {
        flowKind: "wrap_up",
        conceptId: concept.id,
        correct: true,
      }),
    ),
  ];
}

/**
 * The database-free application's dependencies, with a made-up library, and the demo lesson last, on
 * the fixture account's shelf unless somebody else owns it.
 */
export async function madeUpLibrary(
  count: number,
  demoOwner: string = FIXTURE_ACCOUNT.id,
): Promise<Dependencies> {
  const dependencies = await fixtureDependencies();
  const start = Date.now();
  let now = start - 400 * DAY;
  const account = FIXTURE_ACCOUNT.id;
  const lessons = new FixtureLessonRepository(
    DEMO_LESSON,
    demoOwner,
    () => now,
  );
  for (const lesson of madeUpLessons(count).reverse()) {
    now = start - lesson.age * DAY - 3_600_000;
    const document = authoredLesson(lesson.title);
    document.concepts.forEach((concept, index) => {
      concept.title = lesson.concepts[index];
    });
    const stored = await lessons.createLesson(account, {
      schemaVersion: 1,
      fingerprint: lesson.title,
      normalizedLesson: document,
    });
    await lessons.setTags(account, [stored.lessonId], {
      add: lesson.tags,
      remove: [],
    });
    const events = evidence(lesson.state, stored.revisionId);
    if (events.length) {
      await dependencies.progress.push(
        account,
        "learning",
        {
          lessonId: stored.lessonId,
          lessonRevisionId: stored.revisionId,
          epoch: 0,
        },
        events,
        now,
      );
    }
  }
  return {
    ...dependencies,
    lessons,
    erasures: new MemoryErasureRepository(lessons, []),
  };
}

/** The session cookie that signs a browser in as the fixture account. */
export async function sessionCookie(
  dependencies: Dependencies,
  origin: string,
) {
  const setCookie = await dependencies.sessions.issue(new Request(origin), {
    accountId: FIXTURE_ACCOUNT.id,
    displayName: FIXTURE_ACCOUNT.displayName,
  });
  return {
    name: "learn_session",
    value: setCookie.split(";")[0].split("=")[1],
    url: origin,
  };
}
