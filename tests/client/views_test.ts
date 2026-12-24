// What the learning views put on the page for a lesson the resolver never saw. Every text an agent
// writes is made hostile, as a revision stored before the markup rule could be.
import { expect, test } from "bun:test";
import { hostileLesson } from "../support/hostile-lesson.ts";
import {
  afterFooterView,
  clampedCardView,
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
import {
  CHORD,
  DOT,
  everywhere,
  ofType,
  onFirstCard,
  PASSAGE,
  quotedOnFirstCard,
  SCALE,
} from "../support/slides.ts";
import type { Lesson, Question } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { quotedText } from "../../src/shared/lessons/quote.js";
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

/** The demo lesson with Slides on its first Card, as the browser holds it. */
const withSlides = (slides: unknown = DOT, after = 1) =>
  onFirstCard(structuredClone(DEMO_LESSON), slides, after) as Lesson;

const firstCard = (lesson: Lesson) =>
  regionView(
    lesson,
    cardsFlow(0),
    lesson.concepts[0],
    lesson.concepts[0].cards[0],
  );

test("Slides stand after the paragraphs their place names, with every sentence on the page", () => {
  const paragraphs = DEMO_LESSON.concepts[0].cards[0].body.length;
  for (let after = 0; after <= paragraphs; after++) {
    const html = firstCard(withSlides(DOT, after));
    const [above, below] = html.split('<div class="slides"');
    expect(above.match(/<p data-part>/g)?.length ?? 0).toBe(after);
    expect(below.match(/<svg xmlns/g)).toHaveLength(3);
    for (const step of DOT.steps) {
      expect(below).toContain("say" in step ? step.say : "?");
    }
    expect(below.match(/class="picture"/g)).toHaveLength(1);
  }
});

test("a quote stands apart under the name of its source, with its lines kept", () => {
  const lesson = quotedOnFirstCard(structuredClone(DEMO_LESSON)) as Lesson;
  lesson.sources[0].title = "A <b>paper</b>";
  const html = firstCard(lesson);
  const [above, quoted] = html.split('<figure class="quoted">');
  expect(above.match(/<p data-part>/g)).toHaveLength(1);
  expect(quoted).toContain("<cite>A &lt;b&gt;paper&lt;/b&gt;</cite>");
  // The title and the place are always there, and the rest of the credit opens.
  const [line, rest] = quoted.split("</summary>");
  expect(line).toContain('<span class="where">Section 2, page 4</span>');
  expect(line).not.toContain("Ada Shelf");
  expect(rest).toContain("<p>Ada Shelf and Ben Stack</p>");
  expect(rest).toContain(`<p>${lesson.sources[0].locator}</p>`);
  expect(quoted).toContain("(𝛾<sub>0</sub>, 𝜑), where\n𝛾 : Γ");
  expect(quoted).toContain(
    '<pre data-part tabindex="0">for book in shelf\n  read',
  );
  // Without its tags a formula is the text that a comment on it quotes.
  const words = html.replaceAll(/<[^>]+>/g, "");
  expect(words).toContain(
    quotedText(PASSAGE.text[1]).replaceAll(/<[^>]+>/g, ""),
  );
  // A lesson that lost its list of sources still shows the words.
  Reflect.deleteProperty(lesson, "sources");
  expect(firstCard(lesson)).toContain("This holds for");
});

test("beside feedback a quote folds with the rest of the Card", () => {
  const quoted = quotedOnFirstCard(
    structuredClone(DEMO_LESSON),
    PASSAGE,
    0,
  ) as Lesson;
  const [shown, folded] = clampedCardView(
    quoted,
    quoted.concepts[0].cards[0],
  ).split("<details");
  expect(shown.match(/<p data-part>/g)).toHaveLength(1);
  expect(shown).not.toContain("quoted");
  expect(folded).toContain('<figure class="quoted">');
});

test("one slide is one picture, without arrows or dots", () => {
  const html = firstCard(withSlides({ ...DOT, steps: [DOT.steps[0]] }));
  expect(html).toContain('<div class="slides">');
  expect(html).not.toContain("data-turn");
  expect(html).not.toContain("dots");
});

test("beside feedback the Slides fold with the rest of the Card", () => {
  const lesson = withSlides(DOT, 0);
  const [question] = lesson.questions;
  const concept = lesson.concepts[0];
  const [card] = concept.cards;
  const feedback = { ...buildFeedback(lesson, question, null, true, false) };
  const html = afterFooterView(lesson, {
    ...cardsFlow(0),
    screen: "question",
    flowKind: "check",
    queue: [question.id],
    feedback: { ...feedback, cardId: card.id },
  });
  const [shown, folded] = html.split("<details");
  expect(shown.match(/<p data-part>/g)).toHaveLength(1);
  expect(shown).not.toContain("slides");
  expect(folded).toContain('<div class="slides"');
});

test("a lesson with something this copy does not know shows the rest", () => {
  const lesson = structuredClone(DEMO_LESSON);
  const plain = firstCard(lesson);
  const card = lesson.concepts[0].cards[0].id;
  Object.assign(lesson, {
    media: [
      { at: { card, after: 1 }, video: {} },
      { at: { place: "nobody knows" }, slides: DOT },
      { at: { card, after: 1 }, slides: { steps: [{ dance: "C" }] } },
      {},
    ],
  });
  expect(firstCard(lesson)).toBe(plain);
});

/** The screen of one Question, before the answer or after it. */
function questionScreen(
  lesson: Lesson,
  question: Question,
  answer?: string | null,
) {
  const flow: Flow = {
    ...cardsFlow(0),
    screen: "question",
    flowKind: "check",
    queue: [question.id],
    feedback:
      answer === undefined
        ? null
        : buildFeedback(lesson, question, answer, answer === null, false),
  };
  const concept = lesson.concepts.find(({ id }) => id === question.conceptId);
  return regionView(lesson, flow, concept!, question);
}

test("an option with a picture hides its text until it is answered", () => {
  const lesson = everywhere(structuredClone(DEMO_LESSON)) as Lesson;
  const mcq = ofType(lesson, "mcq");
  const { options } = lesson.concepts[0];
  const asked = questionScreen(lesson, mcq);
  expect(
    [...asked.matchAll(/<span>Option (\d)<\/span>/g)].map(([, n]) => n),
  ).toEqual(["1", "2", "3"]);
  expect(asked).toContain('role="img" aria-label="Picture 2."');
  expect(asked).not.toContain("Under the feedback.");
  for (const { text } of options) expect(asked).not.toContain(text);

  const right = options.find(({ id }) => id === mcq.key)!;
  const wrong = options.find(({ id }) => id !== mcq.key)!;
  const missed = questionScreen(lesson, mcq, wrong.id);
  expect(missed).toContain(`Your answer</p><p>${wrong.text}`);
  // The picture of the right option would give the next try away.
  expect(missed).not.toContain(right.text);
  expect(missed).not.toContain("Under the feedback.");
  const told = questionScreen(lesson, mcq, null);
  expect(told).toContain(`The answer</p><p>${right.text}`);
  expect(told).toContain("Under the feedback.");
});

test("a Question shows its picture before the answers, and a typed one its own under the feedback", () => {
  const lesson = everywhere(structuredClone(DEMO_LESSON)) as Lesson;
  const short = ofType(lesson, "short");
  const asked = questionScreen(lesson, short);
  expect(asked.indexOf('aria-label="A dot."')).toBeLessThan(
    asked.indexOf('id="answer"'),
  );
  expect(asked).not.toContain('class="says"');
  expect(questionScreen(lesson, short, "x")).toContain("data-slides");
  // Feedback saved by a copy from before this says nothing about its answer.
  const plain = questionScreen(DEMO_LESSON, short, "x");
  expect(plain).not.toContain("slides");
});

test("a Sound is a button, and the notes are not on the page", () => {
  const lesson = structuredClone(DEMO_LESSON) as Lesson;
  const [card] = lesson.concepts[0].cards;
  lesson.media = [
    { at: { card: card.id, after: 1 }, slides: DOT },
    { at: { card: card.id, after: 1 }, sound: SCALE },
  ];
  const html = firstCard(lesson);
  expect(html).toContain('data-staff="1"');
  expect(html).toContain('data-sound="1" aria-label="Play the sound"');
  expect(html).toContain("<p data-part>Eight notes going up.</p>");
  expect(html).not.toContain("C D E F");
});

test("a staff that waits comes with the feedback, and an option is played beside its button", () => {
  const lesson = structuredClone(DEMO_LESSON) as Lesson;
  const mcq = ofType(lesson, "mcq");
  const [{ id: concept, options }] = lesson.concepts;
  lesson.media = [
    { at: { question: mcq.id }, sound: { ...SCALE, staff: "after" } },
    ...options.map(({ id }) => ({
      at: { concept, option: id },
      sound: { abc: SCALE.abc },
    })),
  ];
  const asked = questionScreen(lesson, mcq);
  expect(asked).toContain('data-sound="0"');
  expect(asked).not.toContain("data-staff");
  expect(asked).not.toContain("Eight notes");
  expect(asked.match(/aria-label="Play option [123]"/g)).toHaveLength(3);
  expect(asked).not.toMatch(
    /data-answer="[^"]*">(?:(?!<\/button>).)*data-sound/,
  );
  for (const { text } of options) expect(asked).not.toContain(text);

  const told = questionScreen(lesson, mcq, mcq.key);
  expect(told).toContain('data-staff="0"');
  expect(told).toContain("Eight notes");
  const chosen = 1 + options.findIndex(({ id }) => id === mcq.key);
  expect(told).toContain(`data-sound="${chosen}"`);
});

test("staves are slides whose notes are drawn on the page, and their names wait for the answer", () => {
  const lesson = structuredClone(DEMO_LESSON) as Lesson;
  const mcq = ofType(lesson, "mcq");
  const [card] = lesson.concepts[0].cards;
  lesson.media = [
    { at: { card: card.id, after: 0 }, slides: CHORD },
    { at: { question: mcq.id }, slides: CHORD },
  ];
  const html = firstCard(lesson);
  expect(html).toContain('<span class="staff" data-staff="0.0"></span>');
  expect(html).toContain(
    '<div class="picture off"><span class="staff" data-staff="0.1">',
  );
  expect(html).toContain('aria-label="2 slides"');
  expect(html).not.toContain("[CEG]");
  const asked = questionScreen(lesson, mcq);
  expect(asked).toContain('role="img" aria-label="Notes on a staff"');
});

/** The answer form of the lesson's first Question of this type. */
function answerField(lesson: typeof DEMO_LESSON, type: "numeric" | "short") {
  const question = ofType(lesson, type);
  const concept = lesson.concepts.find(({ id }) => id === question.conceptId);
  const flow: Flow = {
    ...cardsFlow(0),
    screen: "question",
    flowKind: "check",
    queue: [question.id],
  };
  if (!concept) throw new Error("The Question has a Concept");
  const html = regionView(lesson, flow, concept, question);
  return html.slice(html.indexOf('<form class="fieldwrap"'));
}

test("a number question asks for a number, and only a number", () => {
  const lesson = structuredClone(DEMO_LESSON);
  const question = ofType(lesson, "numeric");
  delete question.unit;
  const field = answerField(lesson, "numeric");
  expect(field).toContain("Answer with a number");
  expect(field).toContain('type="number" step="any" required');
  expect(field).toContain('inputmode="decimal"');
  question.unit = "seconds";
  expect(answerField(lesson, "numeric")).toContain("Answer in seconds");
  const words = answerField(lesson, "short");
  expect(words).toContain("One word or a short phrase");
  expect(words).not.toContain('type="number"');
});

test("an answer below zero gives every number in the lesson a keyboard with a minus sign", () => {
  const lesson = structuredClone(DEMO_LESSON);
  const numbers = lesson.questions.filter(({ type }) => type === "numeric");
  expect(numbers.length).toBeGreaterThan(1);
  const last = numbers.at(-1);
  if (last?.type === "numeric") last.answer = -4;
  // The first one is above zero: its keyboard says nothing about the sign of the other.
  const field = answerField(lesson, "numeric");
  expect(field).toContain('type="number"');
  expect(field).not.toContain("inputmode");
});
