// bun scripts/escape-stored-markup.ts            says what it would change; reads only
// bun scripts/escape-stored-markup.ts --apply    keeps a copy of the originals and writes the change
// bun scripts/escape-stored-markup.ts --restore  puts the originals back
import { createDb } from "../src/server/db.ts";
import { apply, plan, restore } from "../src/server/escape-stored-markup.ts";

const db = createDb();
if (process.argv.includes("--restore")) {
  await restore(db);
  console.log("The originals are back.");
} else {
  const repairs = await plan(db);
  for (const { title, revision, texts } of repairs) {
    console.log(`${title}, revision ${revision}: ${texts} texts`);
  }
  if (process.argv.includes("--apply")) {
    await apply(db, repairs);
    const left = await plan(db);
    console.log(`Changed ${repairs.length} lessons; ${left.length} left.`);
  } else console.log(`Would change ${repairs.length} lessons.`);
}
