// A learner's place when the lesson under them is corrected, and what comes after a Concept once a
// correction has brought another one back.
import { expect, test } from "bun:test";
import {
  advance,
  cardsFlow,
  continueFromCard,
  currentQuestion,
  type Flow,
  initialFlow,
  type Standing,
  startCheck,
  startWrapUp,
  submitAnswer,
} from "../../src/client/learning/flow.js";
import { movedFlow, resumedFlow } from "../../src/client/learning/moved.js";
import type { Lesson } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";

const from = DEMO_LESSON;
const [one, two] = from.concepts;
const attempt = { seed: 7, attemptId: "before" };
const again = { seed: 11, attemptId: "again" };

function corrected(change: (lesson: Lesson) => void): Lesson {
  const lesson = structuredClone(from);
  lesson.revisionId = "corrected";
  change(lesson);
  return lesson;
}

/** The learner read these Concepts and learned those. */
const did = (
  read: number,
  learned: string[] = [],
  redo: string[] = [],
): Standing => ({
  cardsSeen: new Set(
    from.concepts
      .slice(0, read)
      .flatMap(({ cards }) => cards.map(({ id }) => id)),
  ),
  learnedConcepts: new Set(learned),
  redo,
});
const move = (
  to: Lesson,
  flow: Flow,
  standing: Standing,
  events: Array<{ type: string } & Record<string, unknown>> = [],
) => movedFlow(from, to, flow, standing, events, again);
const reword = (id: string) => (lesson: Lesson) => {
  lesson.questions.find((question) => question.id === id)!.stem += " Exactly?";
};

test("a Card keeps its place by ID, also when Cards and Concepts came before it", () => {
  const to = corrected((lesson) => {
    const added = structuredClone(lesson.concepts[1]);
    added.id = "added";
    added.cards.forEach((card, index) => {
      card.id = `added-${index}`;
    });
    lesson.concepts.unshift(added);
    lesson.concepts[2].cards.unshift({
      ...structuredClone(lesson.concepts[2].cards[0]),
      id: "new-card",
    });
  });
  const at = { ...cardsFlow(1), cardIndex: 1 };
  expect(move(to, at, did(1))).toEqual({ ...cardsFlow(2), cardIndex: 2 });
});

test("when the Card is gone, the first unread one shows, and then the Concept's Check", () => {
  const to = corrected((lesson) => void lesson.concepts[1].cards.shift());
  expect(move(to, cardsFlow(1), did(1))).toEqual(cardsFlow(1));
  const flow = move(to, cardsFlow(1), did(2));
  expect(flow).toMatchObject({ flowKind: "check", conceptIndex: 1, ...again });
});

test("a Question stays on screen unless it is gone, rewritten, or its Concept comes back", () => {
  const check = startCheck(from, cardsFlow(0), attempt);
  const [head, second] = check.queue;
  expect(
    move(
      corrected((l) => void (l.title = "New")),
      check,
      did(1),
    ),
  ).toEqual(check);
  // Another Question of the Check is gone: it leaves the queue.
  const without = corrected((lesson) => {
    lesson.questions = lesson.questions.filter(({ id }) => id !== second);
  });
  expect(move(without, check, did(1)).queue).not.toContain(second);
  expect(move(without, check, did(1)).attemptId).toBe(attempt.attemptId);
  // The one on screen is rewritten: the Check starts again, on the new wording.
  const to = corrected(reword(head));
  expect(move(to, check, did(1))).toMatchObject({
    screen: "question",
    conceptIndex: 0,
    attemptId: "again",
  });
  // An answered one is: all of its Concept's Questions come back.
  const later = { ...check, queue: check.queue.slice(1) };
  const back = move(to, later, did(1, [], [one.id]));
  expect(back.queue).toContain(head);
});

test("feedback is worded again from the learner's answer, by the corrected lesson", () => {
  const check = startCheck(from, cardsFlow(0), attempt);
  const { question, flow } = submitAnswer(from, check, "nonsense", false);
  expect(flow.feedback?.correct).toBe(false);
  const event = {
    type: "question_answered",
    attemptId: check.attemptId,
    questionId: question.id,
    answer: "nonsense",
  };
  const to = corrected((lesson) => {
    const fixed = lesson.questions.find(({ id }) => id === question.id)!;
    if (fixed.type === "mcq") {
      fixed.feedback[fixed.key] = "Better words.";
    } else fixed.feedback = "Better words.";
  });
  expect(move(to, flow, did(1), [event]).feedback).toMatchObject({
    correct: false,
    text: "Better words.",
  });
  // Without the answer the Question is asked, which loses nothing.
  expect(move(to, flow, did(1)).feedback).toBeNull();
});

test("a look back ends where it started", () => {
  const check = startCheck(from, cardsFlow(0), attempt);
  const back: Flow = { ...check, screen: "corrective", detour: check };
  expect(
    move(
      corrected((l) => void (l.title = "New")),
      back,
      did(1),
    ),
  ).toEqual(check);
});

test("the learner finishes their Concept, then redoes one, then the Wrap-up asks what is not learned", () => {
  const lesson = corrected(() => {});
  const last = lesson.concepts.length - 1;
  const all = lesson.concepts.length;
  const correct = { correct: true, idk: false, text: "", belief: null };
  const leave = (flow: Flow, standing: Standing) =>
    advance(
      lesson,
      { ...flow, feedback: { ...correct, cardId: null } },
      again,
      standing,
    );
  const check = startCheck(lesson, cardsFlow(last), attempt);
  const redo = leave(check, did(all, [two.id], [one.id]));
  expect(redo).toMatchObject({ flowKind: "check", conceptIndex: 0 });
  const wrapUp = leave(redo, did(all, [two.id]));
  expect(wrapUp).toMatchObject({ flowKind: "wrap_up", wrapTotal: all - 1 });
  expect(
    wrapUp.queue.map(
      (id) => lesson.questions.find((it) => it.id === id)!.conceptId,
    ),
  ).not.toContain(two.id);
  const final = { ...wrapUp, queue: wrapUp.queue.slice(0, 1) };
  const everything = lesson.concepts.map(({ id }) => id);
  expect(leave(final, did(all, everything)).screen).toBe("summary");
  // A Concept came back while the last Question was on screen.
  expect(leave(final, did(all, [two.id], [one.id]))).toMatchObject({
    flowKind: "check",
    conceptIndex: 0,
  });
});

test("a Card added to a learned Concept is read, and its Questions are not asked again", () => {
  const lesson = corrected((it) => {
    it.concepts[0].cards.unshift({
      ...structuredClone(it.concepts[0].cards[0]),
      id: "new-card",
    });
  });
  const everything = lesson.concepts.map(({ id }) => id);
  const standing = did(lesson.concepts.length, everything);
  const summary: Flow = {
    ...startWrapUp(from, attempt),
    screen: "summary",
    queue: [],
  };
  const card = move(lesson, summary, standing);
  expect(card).toEqual(initialFlow());
  const read = {
    ...standing,
    cardsSeen: new Set([...standing.cardsSeen, "new-card"]),
  };
  expect(continueFromCard(lesson, card, again, read).screen).toBe("summary");
});

test("a finished lesson opens on what came back, and otherwise where it was", () => {
  const everything = from.concepts.map(({ id }) => id);
  const all = from.concepts.length;
  const wrapUp = startWrapUp(from, attempt);
  const summary: Flow = { ...wrapUp, screen: "summary", queue: [] };
  const open = (flow: Flow, standing: Standing) =>
    resumedFlow(from, flow, standing, again);
  expect(open(summary, did(all, everything))).toBe(summary);
  expect(open(wrapUp, did(all))).toBe(wrapUp);
  const back = did(all, everything.slice(1), [one.id]);
  for (const flow of [summary, wrapUp]) {
    expect(open(flow, back)).toMatchObject({
      flowKind: "check",
      conceptIndex: 0,
    });
  }
  const answered = submitAnswer(from, wrapUp, null, true).flow;
  expect(open(answered, back)).toBe(answered);
  expect(currentQuestion(from, open(summary, did(all))).conceptId).toBe(one.id);
});
