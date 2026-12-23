// Lists the stored Lesson Revisions that break the markup rule in src/shared/lessons/markup.js. It
// only reads. The browser shows such a revision safely, but an agent that sends it again is refused.
//
//   bun --env-file=.env.prod scripts/check-markup.ts
import { createDb } from "../src/server/db.ts";
import { markupProblems } from "../src/shared/lessons/markup.js";
import type { Lesson } from "../src/shared/lessons/types.d.ts";

/** Every text of a lesson that may hold markup, with where it is. */
function* texts(lesson: Lesson): Generator<[string, string]> {
  for (const [c, concept] of lesson.concepts.entries()) {
    for (const [k, card] of concept.cards.entries()) {
      const path = `/concepts/${c}/cards/${k}`;
      yield [`${path}/heading`, card.heading];
      for (const [p, text] of card.body.entries()) {
        yield [`${path}/body/${p}`, text];
      }
    }
  }
  for (const [q, { feedback }] of lesson.questions.entries()) {
    const path = `/questions/${q}/feedback`;
    if (typeof feedback === "string") yield [path, feedback];
    else {
      for (const [id, text] of Object.entries(feedback)) {
        yield [`${path}/${id}`, text];
      }
    }
  }
}

const revisions = await createDb().execute(
  "SELECT lesson_id, revision_number, instructional_title, content_json FROM lesson_revisions ORDER BY created_at",
);
const lessons = new Set<string>();
const failing = new Set<string>();
for (const row of revisions.rows) {
  lessons.add(String(row.lesson_id));
  const lesson = JSON.parse(String(row.content_json)) as Lesson;
  for (const [path, text] of texts(lesson)) {
    const { refused, unpaired } = markupProblems(text);
    if (!refused.length && !unpaired.length) continue;
    failing.add(String(row.lesson_id));
    console.log(
      `${row.instructional_title}, revision ${row.revision_number}, ${path}: ${[
        ...refused.map((tag) => `refused ${tag}`),
        ...unpaired.map((tag) => `unpaired ${tag}`),
      ].join(", ")}`,
    );
  }
}
console.log(
  `${revisions.rows.length} revisions of ${lessons.size} lessons read; ${failing.size} lessons break the rule.`,
);
