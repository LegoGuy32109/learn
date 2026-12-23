// Slides for tests: one valid set, and every way to break it with the code that names the mistake.
import type { Slides as SlideSet } from "../../src/shared/lessons/types.d.ts";
import type { AuthoredLesson } from "./demo-lesson.ts";

/** Three slides about a dot that crosses a line, and a label that appears on the way. */
export const DOT: SlideSet = {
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

/** One broken lesson each: the code, whether the JSON Schema refuses it too, and the change that breaks it. */
export const BROKEN_SLIDES: [
  code: string,
  schema: boolean,
  change: (entry: Entry, lesson: { media: unknown }) => void,
][] = [
  ["media.list", true, (_, lesson) => (lesson.media = {})],
  ["media.entry", true, (entry) => Object.assign(entry, { sound: {} })],
  ["media.entry", true, (entry) => Reflect.deleteProperty(entry, "slides")],
  ["media.at", true, (entry) => (entry.at.after = -1)],
  ["media.at", true, (entry) => (entry.at = { question: "x" })],
  [
    "media.at.card",
    false,
    (entry) => (entry.at.card = "00000000-0000-4000-8000-000000000000"),
  ],
  ["media.at.after", false, (entry) => (entry.at.after = 9)],
  [
    "media.card.limit",
    false,
    (entry, lesson) =>
      (lesson.media = [1, 2, 3, 4].map(() => ({
        ...entry,
        slides: { ...entry.slides, steps: [{ say: "The dot." }] },
      }))),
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
