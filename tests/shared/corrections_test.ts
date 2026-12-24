import { expect, test } from "bun:test";
import { applies, carry } from "../../src/shared/learning/corrections.js";
import { evaluateAnswer } from "../../src/shared/learning/evaluate.js";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import type { Lesson, Question } from "../../src/shared/lessons/types.d.ts";
import { DOT, PASSAGE } from "../support/slides.ts";
import demo from "../../fixtures/lessons/browser-http-cache.json";

type Given = {
  id: string;
  type: string;
  lessonRevisionId: string;
  conceptId?: string;
  cardId?: string;
  questionId?: string;
  flowKind?: string;
  answer?: unknown;
  correct?: boolean;
};

/** The demo lesson as one revision, after a change. */
function revision(id: string, change: (lesson: Lesson) => void = () => {}) {
  const lesson = structuredClone(demo) as unknown as Lesson;
  lesson.lessonId = "lesson";
  lesson.revisionId = id;
  change(lesson);
  return lesson;
}

const A = revision("A");
const concept = A.concepts[0];
const pool = A.questions.filter(({ conceptId }) => conceptId === concept.id);
const choice = pool.find(({ type, reserved }) => type === "mcq" && !reserved)!;
const other = pool.find(({ id, reserved }) => id !== choice.id && !reserved)!;
const reserved = pool.find((question) => question.reserved)!;

let count = 0;
const question = (lesson: Lesson, id: string) =>
  lesson.questions.find((candidate) => candidate.id === id)!;
function right(lesson: Lesson, id: string) {
  const asked = question(lesson, id);
  return asked.type === "mcq" ? asked.key : String(asked.answer);
}
function answered(
  lesson: Lesson,
  { id, conceptId }: Question,
  flowKind = "check",
  answer: unknown = right(lesson, id),
): Given {
  return {
    id: `e${count++}`,
    type: "question_answered",
    lessonRevisionId: lesson.revisionId,
    flowKind,
    conceptId,
    questionId: id,
    answer,
    correct:
      answer !== null && evaluateAnswer(lesson, question(lesson, id), answer),
  };
}
const read = (lesson: Lesson, concepts = [lesson.concepts[0]]): Given[] =>
  concepts.flatMap(({ id, cards }) =>
    cards.map((card) => ({
      id: `e${count++}`,
      type: "card_seen",
      lessonRevisionId: lesson.revisionId,
      conceptId: id,
      cardId: card.id,
    })),
  );
const reword =
  ({ id }: Question) =>
  (lesson: Lesson) => {
    question(lesson, id).stem += " (fixed)";
  };
const rewriteCard = (lesson: Lesson) => {
  lesson.concepts[0].cards[0].body[0] += " Fixed.";
};
const map = (...lessons: Lesson[]) =>
  new Map(lessons.map((lesson) => [lesson.revisionId, lesson]));

/** What the events mean for `lesson`, which must not depend on the order they arrive in. */
function meaning(
  lesson: Lesson,
  revisions: Map<string, Lesson>,
  events: Given[],
) {
  const once = (list: Given[]) => {
    const { events: counted, redo, corrected } = carry(lesson, revisions, list);
    const { state, learnedConcepts } = reduceProgress(lesson, counted);
    return { state, learned: [...learnedConcepts].sort(), redo, corrected };
  };
  const first = once(events);
  for (let turn = 1; turn < events.length; turn += 1) {
    const turned = [...events.slice(turn), ...events.slice(0, turn)];
    expect(once(turned)).toEqual(first);
    expect(once(turned.reverse())).toEqual(first);
  }
  return first;
}

test("without a correction the events are what they were", () => {
  const events = [...read(A), answered(A, choice)];
  expect(carry(A, map(A), events)).toEqual({ events, redo: [], corrected: [] });
});

test("a corrected title and Card leave answers alone, and the Card says so until it is read again", () => {
  const B = revision("B", (lesson) => {
    lesson.title = "New";
    rewriteCard(lesson);
  });
  const events = [
    ...read(A),
    answered(A, choice),
    answered(A, reserved, "wrap_up"),
  ];
  const [card] = concept.cards;
  expect(meaning(B, map(A, B), events)).toEqual({
    state: "in_progress",
    learned: [concept.id],
    redo: [],
    corrected: [card.id],
  });
  const again = { ...read(B)[0] };
  expect(meaning(B, map(A, B), [...events, again]).corrected).toEqual([]);
});

test("a changed picture marks its Card as corrected, and no other", () => {
  const [card, next] = concept.cards;
  const seen = [card, next].map(({ id }) => ({
    id: `seen ${id}`,
    type: "card_seen",
    lessonRevisionId: "A",
    conceptId: concept.id,
    cardId: id,
  }));
  const at = { card: card.id, after: 1 };
  const shown = revision(
    "A",
    (lesson) => (lesson.media = [{ at, slides: DOT }]),
  );
  const same = revision(
    "B",
    (lesson) => (lesson.media = [{ at, slides: DOT }]),
  );
  expect(carry(same, map(shown, same), seen).corrected).toEqual([]);
  const redrawn = revision("B", (lesson) => {
    lesson.media = [{ at, slides: { ...DOT, svg: '<circle r="9"/>' } }];
  });
  expect(carry(redrawn, map(shown, redrawn), seen).corrected).toEqual([
    card.id,
  ]);
});

test("a changed quote marks its Card as corrected", () => {
  const [card] = concept.cards;
  const seen = [
    {
      id: "seen",
      type: "card_seen",
      lessonRevisionId: "A",
      conceptId: concept.id,
      cardId: card.id,
    },
  ];
  const quoting = (id: string, text: string) =>
    revision(id, (lesson) => {
      const quote = { ...PASSAGE, text: [text] };
      lesson.media = [{ at: { card: card.id, after: 1 }, quote }];
    });
  const read = quoting("A", "As written.");
  for (const [text, corrected] of [
    ["As written.", []],
    ["As it is written.", [card.id]],
  ] as const) {
    const now = quoting("B", text);
    expect(carry(now, map(read, now), seen).corrected).toEqual([...corrected]);
  }
});

test("a changed picture in a Question or on an option is another Question, and in the feedback it is not", () => {
  const events = [answered(A, choice)];
  const redone = (
    at:
      | { card: string; after: number }
      | { question: string; feedback?: string }
      | { concept: string; option: string },
  ) => {
    const B = revision("B", (lesson) => (lesson.media = [{ at, slides: DOT }]));
    return carry(B, map(A, B), events).redo;
  };
  const [option] = concept.options;
  expect(redone({ question: choice.id })).toEqual([concept.id]);
  expect(redone({ concept: concept.id, option: option.id })).toEqual([
    concept.id,
  ]);
  expect(
    redone({ question: choice.id, feedback: right(A, choice.id) }),
  ).toEqual([]);
  expect(redone({ question: other.id })).toEqual([]);
  expect(redone({ card: concept.cards[0].id, after: 0 })).toEqual([]);
});

test("a rewritten Question that was answered brings its Concept back, and only that one", () => {
  const B = revision("B", reword(choice));
  const second = A.questions.find(
    (candidate) =>
      candidate.conceptId === A.concepts[1].id && candidate.reserved,
  )!;
  const events = [
    ...read(A, A.concepts),
    answered(A, choice),
    answered(A, reserved, "wrap_up"),
    answered(A, second, "wrap_up"),
  ];
  expect(meaning(B, map(A, B), events)).toEqual({
    state: "seen",
    learned: [second.conceptId],
    redo: [concept.id],
    corrected: [],
  });
  const redone = [
    ...events,
    answered(B, choice),
    answered(B, reserved, "wrap_up"),
  ];
  const after = meaning(B, map(A, B), redone);
  expect(after.learned).toEqual([concept.id, second.conceptId].sort());
  expect(after.redo).toEqual([]);
});

test("another option, right answer or type is a rewritten Question; only spacing and feedback are not", () => {
  const events = [answered(A, choice)];
  const changes: Array<[string, (lesson: Lesson) => void]> = [
    [
      "option",
      (lesson) => {
        lesson.concepts[0].options[0].text += " now";
      },
    ],
    [
      "key",
      (lesson) => {
        const asked = question(lesson, choice.id);
        if (asked.type !== "mcq") throw new Error("not a choice");
        asked.key = lesson.concepts[0].options.find(
          ({ id }) => id !== asked.key,
        )!.id;
      },
    ],
    ["gone", (lesson) => void lesson.questions.splice(0, 1)],
  ];
  expect(A.questions[0].id).toBe(choice.id);
  for (const [, change] of changes) {
    const B = revision("B", change);
    expect(meaning(B, map(A, B), events).redo).toEqual([concept.id]);
  }
  const B = revision("B", (lesson) => {
    const asked = question(lesson, choice.id);
    asked.stem = ` ${asked.stem.replaceAll(" ", "  ")}`;
    asked.feedback = structuredClone(asked.feedback);
    lesson.concepts[0].options.reverse();
    if (asked.type === "mcq") asked.feedback[asked.key] += " More.";
  });
  expect(meaning(B, map(A, B), events).redo).toEqual([]);
});

test("a rewritten Question that was not answered changes nothing, also once it is", () => {
  const B = revision("B", reword(other));
  const events = [
    ...read(A),
    answered(A, choice),
    answered(A, reserved, "wrap_up"),
  ];
  expect(meaning(B, map(A, B), events).learned).toEqual([concept.id]);
  const more = [...events, answered(B, other)];
  expect(meaning(B, map(A, B), more).learned).toEqual([concept.id]);
});

test("a Concept learned on a revision in between still comes back", () => {
  const B = revision("B", rewriteCard);
  const C = revision("C", (lesson) => {
    rewriteCard(lesson);
    reword(choice)(lesson);
  });
  const events = [
    ...read(A),
    answered(A, choice),
    answered(B, reserved, "wrap_up"),
  ];
  expect(meaning(B, map(A, B), events).learned).toEqual([concept.id]);
  expect(meaning(C, map(A, B, C), events)).toMatchObject({
    learned: [],
    redo: [concept.id],
  });
});

test("after an undo the earlier answers count again, and those to the wrong wording stop", () => {
  const B = revision("B", reword(choice));
  const undone = revision("U");
  const before = [
    ...read(A),
    answered(A, choice),
    answered(A, reserved, "wrap_up"),
  ];
  const revisions = map(A, B, undone);
  expect(
    meaning(undone, revisions, [...before, answered(B, choice, "check", null)]),
  ).toMatchObject({ learned: [concept.id], redo: [] });
  // Learned on the wrong wording alone: the Concept is where it was before that.
  expect(
    meaning(undone, revisions, [
      ...read(A),
      answered(A, choice),
      answered(B, choice),
      answered(B, reserved, "wrap_up"),
    ]),
  ).toMatchObject({ learned: [], redo: [] });
});

test("an answer to the old wording that arrives late changes nothing once the Concept is redone", () => {
  const B = revision("B", reword(choice));
  const late = answered(A, choice);
  const redone = [
    ...read(A),
    answered(B, choice),
    answered(B, reserved, "wrap_up"),
  ];
  expect(meaning(B, map(A, B), [...redone, late]).learned).toEqual([
    concept.id,
  ]);
  const notYet = [...read(A), answered(A, reserved, "wrap_up")];
  expect(meaning(B, map(A, B), notYet).learned).toEqual([concept.id]);
  expect(meaning(B, map(A, B), [...notYet, late]).redo).toEqual([concept.id]);
});

test("one more accepted spelling credits an answer that was marked wrong", () => {
  const typed = A.questions.find(({ type }) => type === "short")!;
  const events = [answered(A, typed, "wrap_up", "my own words")];
  expect(events[0].correct).toBe(false);
  const B = revision("B", (lesson) => {
    const asked = question(lesson, typed.id);
    if (asked.type === "short") {
      asked.aliases = [...(asked.aliases ?? []), "My own words"];
    }
  });
  expect(meaning(B, map(A, B), events)).toMatchObject({
    learned: [typed.conceptId],
    redo: [],
  });
  expect(events[0].correct).toBe(false);
});

test("an event whose revision is not known is left out", () => {
  const B = revision("B");
  const events = [...read(A), answered(A, choice)];
  expect(carry(B, map(B), events).events).toEqual([]);
});

test("a revision without a Concept the learner started is another lesson", () => {
  const events = [...read(A), answered(A, choice)];
  const without = revision("B", (lesson) => void lesson.concepts.splice(0, 1));
  const other = revision("B", (lesson) => void lesson.concepts.splice(1, 1));
  expect(applies(without, map(A, without), events)).toBe(false);
  expect(applies(other, map(A, other), events)).toBe(true);
  expect(applies(other, map(other), events)).toBe(false);
  expect(applies(without, map(without), [])).toBe(true);
});
