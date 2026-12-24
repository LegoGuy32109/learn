// Slides and Sounds for tests: a valid one of each, and every way to break them with the code that
// names the mistake.
import type {
  Drawing,
  Question,
  Quote,
  Sound,
  Staves,
} from "../../src/shared/lessons/types.d.ts";
import type { AuthoredLesson } from "./demo-lesson.ts";

/** Three slides about a dot that crosses a line, and a label that appears on the way. */
export const DOT: Drawing = {
  box: [320, 120],
  svg: '<path d="M20 80H300" stroke="line" stroke-width="2"/><circle id="dot" cx="40" cy="80" r="8" fill="blue"/><text id="word" x="160" y="30" text-anchor="middle">halfway</text>',
  steps: [
    { say: "The dot starts on the left." },
    {
      say: "Now it is halfway.",
      do: [
        { id: "dot", move: [120, 0] },
        { id: "word", show: true },
      ],
    },
    {
      say: "It ends on the right.",
      do: [
        { id: "dot", move: [240, 0], fill: "green" },
        { id: "word", hide: true },
      ],
    },
  ],
};

/** One octave of C major. */
export const SCALE: Sound = {
  abc: "M:4/4\nL:1/4\nQ:1/4=120\nK:C\nC D E F | G A B c |]",
  say: "Eight notes going up.",
  staff: "shown",
};

/** A chord that grows by a note. */
export const CHORD: Staves = {
  steps: [
    { say: "C and E.", abc: "L:1/1\nK:C\n[CE]" },
    { say: "With G it is C major.", abc: "L:1/1\nK:C\n[CEG]" },
  ],
};

/** A made-up passage with a line break, a formula in two rows and a listing. */
export const PASSAGE: Quote = {
  source: 0,
  by: "Ada Shelf and Ben Stack",
  where: "Section 2, page 4",
  text: [
    "<strong>Lemma 7.</strong> A <em>shelf</em> is a pair (𝛾<sub>0</sub>, 𝜑), where\n𝛾 : Γ counts its books.",
    {
      formula: [
        ["(𝜑 ∘ add<sub>Γ</sub>)(𝛾)", "= 𝜑(𝛾 + 1)"],
        ["", "= 𝛾<sup>2</sup>"],
      ],
    },
    { lines: "for book in shelf\n  read(book)" },
    "This holds for 1 &lt; <em>n</em>.",
  ],
};

/** The demo lesson with this quote on its first Card, after `after` paragraphs. */
export function quotedOnFirstCard(
  lesson: AuthoredLesson,
  quote: unknown = PASSAGE,
  after = 1,
): AuthoredLesson {
  const card = lesson.concepts[0].cards[0].id;
  const entry = { at: { card, after }, quote: structuredClone(quote) };
  return Object.assign(lesson, { media: [entry] });
}

/** The demo lesson with these Slides on its first Card, after `after` paragraphs. */
export function onFirstCard(
  lesson: AuthoredLesson,
  slides: unknown = DOT,
  after = 1,
): AuthoredLesson {
  const card = lesson.concepts[0].cards[0].id;
  const entry = { at: { card, after }, slides: structuredClone(slides) };
  return Object.assign(lesson, { media: [entry] });
}

type Slides = Record<string, unknown> & {
  steps: Record<string, unknown>[];
};
interface Entry {
  at: Record<string, unknown>;
  slides: Slides;
}

const NOBODY = "00000000-0000-4000-8000-000000000000";

export function ofType<T extends Question["type"]>(
  lesson: Pick<AuthoredLesson, "questions">,
  type: T,
) {
  const found = lesson.questions.find((question) => question.type === type);
  if (!found) throw new Error(`The lesson has no ${type} Question`);
  return found as Extract<Question, { type: T }>;
}

/** Turn an entry into one picture for each of these options, the first in its own place. */
function onOptions(
  { slides }: Entry,
  lesson: { media: unknown },
  concept: string,
  options: { id: string }[],
) {
  slides.steps = [{ alt: "A dot." }];
  lesson.media = options.map(({ id }) => ({
    at: { concept, option: id },
    slides,
  }));
}

/** Put this Sound in place of the Slides. */
function sound(value: unknown) {
  return (entry: Entry) => {
    Reflect.deleteProperty(entry, "slides");
    Object.assign(entry, { sound: value });
  };
}

/** Put this quote in place of the Slides. */
function quote(value: unknown) {
  return (entry: Entry) => {
    Reflect.deleteProperty(entry, "slides");
    Object.assign(entry, { quote: value });
  };
}

/** One broken lesson each: the code, whether the JSON Schema refuses it too, and the change that breaks it. */
export const BROKEN_SLIDES: [
  code: string,
  schema: boolean,
  change: (
    entry: Entry,
    lesson: Omit<AuthoredLesson, "media"> & { media: unknown },
  ) => void,
][] = [
  ["media.list", true, (_, lesson) => (lesson.media = {})],
  ["media.list", true, (entry, lesson) => (lesson.media = Array(501).fill({}))],
  ["sound.shape", true, sound({ ...SCALE, volume: 11 })],
  ["sound.shape", true, sound(SCALE.abc)],
  ["sound.abc", true, sound({ say: "No notes." })],
  ["sound.abc", true, sound({ abc: `K:C\n${"C ".repeat(1000)}` })],
  ["sound.say", true, sound({ ...SCALE, say: "" })],
  ["sound.staff", true, sound({ ...SCALE, staff: "hidden" })],
  ["quote.shape", true, quote({ ...PASSAGE, link: "https://a.example" })],
  ["quote.shape", true, quote("Words.")],
  [
    "quote.place",
    true,
    (entry, lesson) => {
      quote(PASSAGE)(entry);
      entry.at = { question: lesson.questions[0].id };
    },
  ],
  ["quote.source", false, quote({ ...PASSAGE, source: 99 })],
  ["quote.by", true, quote({ ...PASSAGE, by: undefined })],
  ["quote.where", true, quote({ ...PASSAGE, where: " " })],
  ["quote.where", true, quote({ ...PASSAGE, where: "x".repeat(201) })],
  ["quote.text", true, quote({ ...PASSAGE, text: "Words." })],
  ["quote.text", true, quote({ ...PASSAGE, text: [] })],
  ["quote.text", true, quote({ ...PASSAGE, text: [{ formula: "a = b" }] })],
  ["quote.text", true, quote({ ...PASSAGE, text: [{ formula: [] }] })],
  ["quote.text", true, quote({ ...PASSAGE, text: [{ formula: [["", ""]] }] })],
  ["quote.text", true, quote({ ...PASSAGE, text: ["a", { lines: "" }] })],
  [
    "quote.text",
    true,
    quote({ ...PASSAGE, text: [{ lines: "a", language: "js" }] }),
  ],
  [
    "quote.text.markup",
    false,
    quote({ ...PASSAGE, text: ["a", { lines: "<script>" }] }),
  ],
  [
    "quote.text.markup",
    false,
    quote({ ...PASSAGE, text: [{ formula: [["<em>a", "= b</em>"]] }] }),
  ],
  ["media.entry", true, (entry) => Object.assign(entry, { quote: PASSAGE })],
  ["media.entry", true, (entry) => Object.assign(entry, { sound: {} })],
  ["media.entry", true, (entry) => Reflect.deleteProperty(entry, "slides")],
  ["media.at", true, (entry) => (entry.at.after = -1)],
  ["media.at", true, (entry) => (entry.at = { question: "x" })],
  [
    "media.at",
    true,
    (entry, { questions: [{ id }] }) => (entry.at = { question: id, after: 1 }),
  ],
  ["media.at.question", false, (entry) => (entry.at = { question: NOBODY })],
  [
    "media.at.feedback",
    false,
    (entry, lesson) =>
      (entry.at = { question: ofType(lesson, "mcq").id, feedback: true }),
  ],
  [
    "media.at.feedback",
    false,
    (entry, lesson) =>
      (entry.at = { question: ofType(lesson, "short").id, feedback: "a" }),
  ],
  [
    "media.at.option",
    false,
    (entry, lesson) => {
      const [{ id, options }] = lesson.concepts;
      onOptions(entry, lesson, id, [...options.slice(1), { id: "nobody" }]);
    },
  ],
  ["media.at.card", false, (entry) => (entry.at.card = NOBODY)],
  ["media.at.after", false, (entry) => (entry.at.after = 9)],
  [
    "media.limit",
    false,
    (entry, lesson) =>
      (lesson.media = [1, 2, 3, 4].map(() => ({
        ...entry,
        slides: { ...entry.slides, steps: [{ say: "The dot." }] },
      }))),
  ],
  [
    "media.limit",
    false,
    (entry, lesson) => {
      const at = { question: lesson.questions[0].id };
      lesson.media = [1, 2, 3].map(() => ({ ...entry, at }));
    },
  ],
  [
    "media.option.some",
    false,
    (entry, lesson) => {
      const [{ id, options }] = lesson.concepts;
      onOptions(entry, lesson, id, options.slice(1));
    },
  ],
  [
    "media.option.single",
    false,
    (entry, lesson) => {
      const [{ id, options }] = lesson.concepts;
      onOptions(entry, lesson, id, options);
      Object.assign(lesson.media as Entry[], {
        0: { ...(lesson.media as Entry[])[0], slides: DOT },
      });
    },
  ],
  [
    "slides.step.alt",
    false,
    (entry) => (entry.slides.steps[0] = { alt: "The dot." }),
  ],
  ["slides.step", true, (entry) => (entry.slides = { steps: [DOT.steps[1]] })],
  [
    "slides.step.abc",
    true,
    (entry) => (entry.slides = { steps: [{ say: "Empty.", abc: "" }] }),
  ],
  [
    "slides.step.abc",
    true,
    (entry) => (entry.slides = { steps: [{ say: "None." }] }),
  ],
  ["slides.shape", true, (entry) => (entry.slides.style = "wide")],
  ["slides.box", true, (entry) => (entry.slides.box = [320])],
  ["slides.box", true, (entry) => (entry.slides.box = [1000, 500])],
  ["slides.svg", true, (entry) => (entry.slides.svg = " ")],
  ["slides.svg", true, (entry) => (entry.slides.svg = "x".repeat(8001))],
  [
    "slides.svg.drawing",
    false,
    (entry) => (entry.slides.svg += "<script>alert(1)</script>"),
  ],
  ["slides.steps", true, (entry) => (entry.slides.steps = [])],
  ["slides.step", true, (entry) => (entry.slides.steps[0].ms = 900)],
  ["slides.step.say", true, (entry) => (entry.slides.steps[0].say = "")],
  ["slides.step.do", true, (entry) => (entry.slides.steps[0].do = {})],
  [
    "slides.change",
    true,
    (entry) => (entry.slides.steps[0].do = [{ id: "dot" }]),
  ],
  [
    "slides.change",
    true,
    (entry) => (entry.slides.steps[0].do = [{ id: "dot", move: 5 }]),
  ],
  [
    "slides.change.part",
    false,
    (entry) => (entry.slides.steps[0].do = [{ id: "square", show: true }]),
  ],
];

/** A copy of the demo lesson with one of the changes above. */
export function broken(
  lesson: AuthoredLesson,
  change: (typeof BROKEN_SLIDES)[number][2],
): AuthoredLesson & { media: Entry[] } {
  const input = onFirstCard(lesson) as AuthoredLesson & { media: Entry[] };
  change(input.media[0], input);
  return input;
}

/** The demo lesson with one picture at every place a picture can stand. None of them names an answer. */
export function everywhere(lesson: AuthoredLesson): AuthoredLesson {
  const picture = (words: { say: string } | { alt: string }): Drawing => ({
    ...DOT,
    steps: [words],
  });
  const { cards, options, id: concept } = lesson.concepts[0];
  const mcq = ofType(lesson, "mcq");
  const short = ofType(lesson, "short");
  const media = [
    { at: { card: cards[0].id, after: 0 }, slides: DOT },
    { at: { question: mcq.id }, slides: DOT },
    { at: { question: short.id }, slides: picture({ alt: "A dot." }) },
    {
      at: { question: mcq.id, feedback: mcq.key },
      slides: picture({ say: "Under the feedback." }),
    },
    { at: { question: short.id, feedback: true }, slides: DOT },
    ...options.map(({ id }, index) => ({
      at: { concept, option: id },
      slides: picture({ alt: `Picture ${index + 1}.` }),
    })),
  ];
  return Object.assign(lesson, { media });
}
