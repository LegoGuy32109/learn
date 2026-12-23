// What the learning views put on the page for a lesson the resolver never saw. Every text an agent
// writes is made hostile, as a revision stored before the markup rule could be.
import { expect, test } from "bun:test";
import { hostileLesson } from "../support/hostile-lesson.ts";
import {
  afterFooterView,
  drillRailView,
  drillSummaryView,
  railView,
  regionView,
} from "../../src/client/learning/views.js";
import {
  buildFeedback,
  cardsFlow,
  type Flow,
} from "../../src/client/learning/flow.js";
import { reduceProgress } from "../../src/shared/learning/progress.js";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { reduceDrill } from "../../src/shared/learning/drill.js";

/** Every surface of the learning shell, for every Card and every way to answer every Question. */
function everyView(lesson: typeof DEMO_LESSON): string[] {
  const html: string[] = [];
  lesson.concepts.forEach((concept, conceptIndex) => {
    concept.cards.forEach((card, cardIndex) => {
      const flow: Flow = { ...cardsFlow(conceptIndex), cardIndex };
      html.push(regionView(lesson, flow, concept, card));
      html.push(
        regionView(lesson, { ...flow, screen: "corrective" }, concept, card),
      );
    });
  });
  for (const question of lesson.questions) {
    const conceptIndex = lesson.concepts.findIndex(
      ({ id }) => id === question.conceptId,
    );
    const concept = lesson.concepts[conceptIndex];
    const flow: Flow = {
      ...cardsFlow(conceptIndex),
      screen: "question",
      flowKind: "check",
      queue: [question.id],
    };
    html.push(regionView(lesson, flow, concept, question));
    const answers =
      question.type === "mcq" ? concept.options.map(({ id }) => id) : ["x"];
    for (const answer of answers) {
      for (const idk of [true, false]) {
        const feedback = buildFeedback(lesson, question, answer, idk, false);
        const answered = { ...flow, feedback };
        html.push(regionView(lesson, answered, concept, question));
        html.push(afterFooterView(lesson, answered));
      }
    }
  }
  html.push(railView(lesson, null, reduceProgress(lesson, [])));
  const outcomes = reduceDrill(lesson, [], "run");
  html.push(drillRailView(lesson, outcomes), drillSummaryView(outcomes));
  return html;
}

/** Tag names in the HTML, without the words around them. */
function tagNames(html: string[]): Set<string> {
  return new Set(
    [...html.join("").matchAll(/<\/?([A-Za-z!?][^\s>/]*)/g)].map(
      (tag) => tag[1],
    ),
  );
}

test("a hostile lesson adds no tag and no attribute to any view", () => {
  const hostile = everyView(hostileLesson());
  const plain = tagNames(everyView(DEMO_LESSON));
  for (const name of tagNames(hostile)) {
    expect([...plain, "code", "em"], `<${name}>`).toContain(name);
  }
  for (const html of hostile) {
    // Attribute values are quoted and escaped, so what is left in a tag is its attribute names.
    for (const [tag] of html.matchAll(/<[^>]*>/g)) {
      expect(tag.replaceAll(/"[^"]*"/g, "")).not.toMatch(/\son|src|href/i);
    }
  }
});

test("I don't know shows an option's own < and & as they were written", () => {
  const lesson = structuredClone(DEMO_LESSON);
  const question = lesson.questions.find((found) => found.type === "mcq");
  const concept = lesson.concepts.find(({ id }) => id === question?.conceptId);
  if (!question || !concept) throw new Error("The demo lesson has an MCQ");
  for (const option of concept.options) option.text = "Vec<T> & more";
  const feedback = buildFeedback(lesson, question, "", true, false);
  const flow: Flow = {
    ...cardsFlow(0),
    screen: "question",
    queue: [question.id],
    feedback,
  };
  expect(regionView(lesson, flow, concept, question)).toContain(
    "The answer is: Vec&lt;T&gt; &amp; more ",
  );
});
