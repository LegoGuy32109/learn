// What IndexedDB hands back is checked before a newer build uses it. The checks must accept every
// flow the application itself produces, or a resume would silently start over, and must refuse a
// shape an older build could have left behind.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import {
  advance,
  continueFromCard,
  currentQuestion,
  enterCorrective,
  type Flow,
  initialFlow,
  stepBack,
  submitAnswer,
} from "../../src/client/learning/flow.js";
import {
  advanceDrill,
  startDrill,
} from "../../src/client/learning/drill-flow.js";
import {
  isCheckpoint,
  isDrillCheckpoint,
  isFlow,
  isLessonRecord,
  isProgressStream,
  readable,
  tracesOf,
  upcastEvent,
  upcastOutboxEntry,
} from "../../src/client/storage/records.js";

const attempt = { seed: 7, attemptId: "attempt-1" };

/** Every flow a learner passes through on one wrong-then-right walk of the whole lesson. */
function walk(): Flow[] {
  const seen: Flow[] = [];
  let flow = initialFlow();
  for (let steps = 0; steps < 400 && flow.screen !== "summary"; steps++) {
    seen.push(flow);
    if (flow.screen === "card" || flow.screen === "corrective") {
      seen.push(stepBack(lesson, flow));
      flow = continueFromCard(lesson, flow, attempt);
      continue;
    }
    const question = currentQuestion(lesson, flow);
    const wrong = submitAnswer(lesson, flow, "definitely wrong", false).flow;
    seen.push(wrong, enterCorrective(lesson, wrong), stepBack(lesson, flow));
    const answer =
      question.type === "mcq" ? question.key : String(question.answer);
    flow = advance(
      lesson,
      submitAnswer(lesson, flow, answer, false).flow,
      attempt,
    );
  }
  seen.push(flow);
  return seen;
}

test("every flow the application produces reads back as a checkpoint", () => {
  const flows = walk();
  assert(
    flows.some((flow) => flow.screen === "summary"),
    "the walk finishes",
  );
  assert(
    flows.some((flow) => flow.detour !== null),
    "the walk takes detours",
  );
  assert(
    flows.some((flow) => flow.flowKind === "wrap_up"),
    "the walk reaches the Wrap-up",
  );
  for (const flow of flows) {
    const stored = structuredClone({ ...flow, learningEventFrontier: ["a"] });
    assert(isCheckpoint(stored), `${flow.screen}/${flow.flowKind} is readable`);
  }
});

test("every drill flow reads back as a drill checkpoint", () => {
  let flow = startDrill(lesson, { seed: 3, runId: "run-1" });
  for (let steps = 0; steps < 100 && flow.screen !== "summary"; steps++) {
    const wrong = submitAnswer(lesson, flow, "definitely wrong", false).flow;
    for (const candidate of [flow, wrong, enterCorrective(lesson, wrong)]) {
      assert(
        isDrillCheckpoint(
          structuredClone({ ...candidate, drillEventFrontier: [] }),
        ),
        `${candidate.screen} is readable`,
      );
    }
    flow = advanceDrill(wrong);
  }
  assert(
    isDrillCheckpoint({ ...flow, drillEventFrontier: [] }),
    "the summary is readable",
  );
});

test("a checkpoint missing a field, or holding one of the wrong type, is refused", () => {
  const good = { ...initialFlow(), learningEventFrontier: [] };
  assert(isCheckpoint(good));
  const { detour: _detour, ...noDetour } = good;
  expect(isCheckpoint(noDetour)).toStrictEqual(false);
  const { learningEventFrontier: _frontier, ...noFrontier } = good;
  expect(isCheckpoint(noFrontier)).toStrictEqual(false);
  expect(isCheckpoint({ ...good, screen: "lesson" })).toStrictEqual(false);
  expect(isCheckpoint({ ...good, cardIndex: -1 })).toStrictEqual(false);
  expect(isCheckpoint({ ...good, queue: [1] })).toStrictEqual(false);
  expect(isFlow({ ...good, detour: { screen: "card" } })).toStrictEqual(false);
  expect(isDrillCheckpoint(good)).toStrictEqual(false);
});

test("an event without an epoch belongs to epoch 0; an event without its envelope is unreadable", () => {
  const envelope = {
    id: "e1",
    type: "card_seen",
    lessonRevisionId: "r1",
    occurredAt: "2026-09-25T10:00:00.000Z",
    cardId: "c1",
  };
  expect(upcastEvent(envelope)).toStrictEqual({ ...envelope, epoch: 0 });
  expect(upcastEvent({ ...envelope, epoch: 2 })?.epoch).toStrictEqual(2);
  expect(upcastEvent({ ...envelope, epoch: "2" })).toStrictEqual(null);
  const { occurredAt: _occurredAt, ...noTime } = envelope;
  expect(upcastEvent(noTime)).toStrictEqual(null);
  expect(upcastEvent("e1")).toStrictEqual(null);
  expect(
    upcastOutboxEntry({
      id: "e1",
      store: "learning_events",
      event: envelope,
      queuedAt: "q",
    })?.event.epoch,
  ).toStrictEqual(0);
  expect(
    upcastOutboxEntry({
      id: "e1",
      store: "learning_events",
      event: noTime,
      queuedAt: "q",
    }),
  ).toStrictEqual(null);
});

test("unreadable records are skipped and counted, readable ones kept in order", () => {
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (message: string) => warnings.push(message);
  try {
    const kept = readable(
      [1, "x", 2, null, 3],
      (record) => (typeof record === "number" ? record * 10 : null),
      "learning_events",
    );
    expect(kept).toStrictEqual([10, 20, 30]);
    expect(warnings).toStrictEqual([
      "learning_events: skipped 2 record(s) this build cannot read",
    ]);
  } finally {
    console.warn = warn;
  }
});

test("a cached lesson and a pin are read only when they can be opened", () => {
  assert(isLessonRecord({ id: lesson.revisionId, lesson, cachedAt: "t" }));
  expect(
    isLessonRecord({ id: lesson.revisionId, lesson: { title: "x" } }),
  ).toStrictEqual(false);
  expect(isLessonRecord({ id: lesson.revisionId })).toStrictEqual(false);
  assert(isProgressStream({ id: "l1", revisionId: "r1", epoch: 0 }));
  expect(isProgressStream({ id: "l1", revisionId: "r1" })).toStrictEqual(false);
});

test("the traces of a lesson are everything filed under it or its revisions, and nothing of its neighbours", () => {
  const event = (id: string, lessonRevisionId: string) => ({
    id,
    type: "card_seen",
    lessonRevisionId,
  });
  const cached = (id: string, lessonId: string) => ({
    id,
    lesson: { ...lesson, lessonId, revisionId: id },
  });
  const contents = {
    lessons: [
      cached("old", "gone"),
      // This build cannot open it, and it is still a trace.
      { id: "broken", lesson: { lessonId: "gone" } },
      cached("kept", "stays"),
    ],
    // Pinned to a revision that is no longer cached here.
    progress_streams: [
      { id: "gone", revisionId: "pinned", epoch: 2 },
      { id: "stays", revisionId: "kept", epoch: 0 },
    ],
    learning_events: [
      event("l1", "old"),
      event("l2", "pinned"),
      event("l3", "kept"),
    ],
    navigation_events: [event("n1", "kept"), event("n2", "pinned")],
    drill_events: [event("d1", "old"), event("d2", "kept")],
    outbox: [
      { id: "l1", store: "learning_events", event: event("l1", "old") },
      { id: "l3", store: "learning_events", event: event("l3", "kept") },
    ],
    projections: [
      { id: "shelf", value: [] },
      { id: "progress:old:0", value: {} },
      { id: "checkpoint:pinned:2", value: {} },
      { id: "progress:kept:0", value: {} },
    ],
    sync_cursors: [
      { id: "learning_events:pinned:2", cursor: "c" },
      { id: "learning_events:kept:0", cursor: "c" },
    ],
  };
  expect(tracesOf("gone", contents)).toStrictEqual({
    lessons: ["old", "broken"],
    progress_streams: ["gone"],
    learning_events: ["l1", "l2"],
    navigation_events: ["n2"],
    drill_events: ["d1"],
    outbox: ["l1"],
    projections: ["progress:old:0", "checkpoint:pinned:2"],
    sync_cursors: ["learning_events:pinned:2"],
  });
  expect(
    Object.values(tracesOf("never heard of", contents)).flat(),
  ).toStrictEqual([]);
});
