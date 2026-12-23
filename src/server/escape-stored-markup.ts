// A one-time repair, not for main: lessons stored before the markup rule hold types such as `Vec<T>`
// with a bare `<`. This writes that `<` as `&lt;` in the newest revision of each such lesson, in place,
// so progress on it stays. The page shows exactly the same before and after.
import type { Client } from "./db.ts";
import { resolveLesson } from "../shared/authoring/resolver.js";
import { markupProblems, renderMarkup } from "../shared/lessons/markup.js";
import type { NormalizedLesson } from "../shared/lessons/types.d.ts";

const BACKUP = "lesson_revisions_before_markup_fix";
type Content = Omit<NormalizedLesson, "sources" | "provenance">;

/** The same text with every `<` that starts a refused tag written as `&lt;`. */
export function escapeRefused(text: string): string {
  let fixed = text;
  while (true) {
    const [refused] = markupProblems(fixed).refused;
    if (!refused) break;
    // A long tag is quoted with dots at its end; its start is enough to find it.
    const at = fixed.indexOf(refused.replace(/\.\.\.$/, ""));
    fixed = `${fixed.slice(0, at)}&lt;${fixed.slice(at + 1)}`;
  }
  if (renderMarkup(fixed) !== renderMarkup(text)) {
    throw new Error(`The text would read differently: ${text.slice(0, 80)}`);
  }
  return fixed;
}

function fixContent(content: Content): { content: Content; texts: number } {
  let texts = 0;
  const fix = (text: string) => {
    const fixed = escapeRefused(text);
    if (fixed !== text) texts += 1;
    return fixed;
  };
  const fixed = structuredClone(content);
  for (const concept of fixed.concepts) {
    for (const card of concept.cards) {
      card.heading = fix(card.heading);
      card.body = card.body.map(fix);
    }
  }
  for (const question of fixed.questions) {
    if (typeof question.feedback === "string") {
      question.feedback = fix(question.feedback);
    } else {
      for (const id of Object.keys(question.feedback)) {
        question.feedback[id] = fix(question.feedback[id]);
      }
    }
  }
  return { content: fixed, texts };
}

export interface Repair {
  id: string;
  title: string;
  revision: number;
  texts: number;
  before: { fingerprint: string; content: string };
  after: { fingerprint: string; content: string };
}

/** What the repair would write. Reads only. Throws when a repaired lesson would not be valid. */
export async function plan(db: Client): Promise<Repair[]> {
  const rows = await db.execute(
    "SELECT r.* FROM lesson_revisions r WHERE r.revision_number = (SELECT MAX(n.revision_number) FROM lesson_revisions n WHERE n.lesson_id = r.lesson_id) ORDER BY r.created_at",
  );
  const repairs: Repair[] = [];
  for (const row of rows.rows) {
    const title = String(row.instructional_title);
    const stored = String(row.content_json);
    const { content, texts } = fixContent(JSON.parse(stored) as Content);
    if (!texts) continue;
    const sources = await db.execute({
      sql: "SELECT type, title, locator, captured_text FROM lesson_sources WHERE lesson_revision_id = ? ORDER BY source_order",
      args: [String(row.id)],
    });
    const resolved = await resolveLesson({
      schema: "lesson/v1",
      ...content,
      sources: sources.rows.map((source) => ({
        type: source.type,
        title: source.title,
        locator: source.locator,
        capturedText: source.captured_text,
      })),
      provenance: JSON.parse(String(row.provenance_json)),
    });
    if (!resolved.valid) {
      const errors = resolved.diagnostics
        .filter(({ severity }) => severity === "error")
        .map(({ code, path }) => `${code} at ${path}`);
      throw new Error(`${title} would not be valid: ${errors.join(", ")}`);
    }
    repairs.push({
      id: String(row.id),
      title,
      revision: Number(row.revision_number),
      texts,
      before: { fingerprint: String(row.fingerprint), content: stored },
      after: {
        fingerprint: resolved.fingerprint,
        content: JSON.stringify(content),
      },
    });
  }
  return repairs;
}

/** Copy the originals to a table of their own and write the repair, all or nothing. */
export async function apply(db: Client, repairs: Repair[]): Promise<void> {
  if (!repairs.length) return;
  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS ${BACKUP} (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, content_json TEXT NOT NULL, saved_at INTEGER NOT NULL)`,
      ...repairs.flatMap(({ id, before, after }) => [
        {
          sql: `INSERT INTO ${BACKUP}(id, fingerprint, content_json, saved_at) SELECT id, fingerprint, content_json, ? FROM lesson_revisions WHERE id = ?`,
          args: [Date.now(), id],
        },
        {
          sql: "UPDATE lesson_revisions SET content_json = ?, fingerprint = ? WHERE id = ? AND fingerprint = ?",
          args: [after.content, after.fingerprint, id, before.fingerprint],
        },
      ]),
    ],
    "immediate",
  );
}

/** Put the originals back and drop the copy. */
export async function restore(db: Client): Promise<void> {
  await db.batch(
    [
      `UPDATE lesson_revisions SET content_json = (SELECT b.content_json FROM ${BACKUP} b WHERE b.id = lesson_revisions.id), fingerprint = (SELECT b.fingerprint FROM ${BACKUP} b WHERE b.id = lesson_revisions.id) WHERE id IN (SELECT id FROM ${BACKUP})`,
      `DROP TABLE ${BACKUP}`,
    ],
    "immediate",
  );
}
