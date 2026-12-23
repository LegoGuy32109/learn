// The demo lesson with something that would run a script in every text an agent writes. The resolver
// refuses it; a revision from before the markup rule could hold it.
import type { Lesson } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "./demo-lesson.ts";

/** Each sets `globalThis.__ran` when it reaches the page as HTML. */
const ATTACKS = [
  "<img src=x onerror=__ran=1>",
  "<script>__ran=1</script>",
  "<svg/onload=__ran=1>",
  '<em onmouseover="__ran=1" style="position:fixed;inset:0">over</em>',
  '<a href="javascript:__ran=1">link</a>',
  "\"><img src=x onerror=__ran=1><b x='",
];

/** @param lesson  Defaults to the demo lesson with its own IDs. */
export function hostileLesson(lesson: Lesson = DEMO_LESSON): Lesson {
  let next = 0;
  const attack = (text: string) =>
    `${text} ${ATTACKS[next++ % ATTACKS.length]}`;
  const every = (text: string) => `${text} ${ATTACKS.join(" ")}`;
  const hostile = structuredClone(lesson);
  hostile.title = attack(hostile.title);
  hostile.assumedKnowledge = attack(hostile.assumedKnowledge);
  for (const concept of hostile.concepts) {
    concept.title = attack(concept.title);
    for (const option of concept.options) option.text = attack(option.text);
    for (const belief of concept.misconceptions) {
      belief.statement = attack(belief.statement);
    }
    for (const card of concept.cards) {
      card.heading = attack(card.heading);
      card.body = card.body.map(every);
    }
  }
  for (const question of hostile.questions) {
    question.stem = attack(question.stem);
    if (question.type === "mcq") {
      for (const id of Object.keys(question.feedback)) {
        question.feedback[id] = every(question.feedback[id]);
      }
    } else question.feedback = every(question.feedback);
  }
  return hostile;
}
