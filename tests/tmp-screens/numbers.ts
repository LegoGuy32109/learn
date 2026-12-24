import { chromium, webkit } from "@playwright/test";
import { app, createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
const out = process.argv[2];
void app;
const lesson = structuredClone(DEMO_LESSON);
const q = lesson.questions.find((x) => x.type === "numeric")!;
if (q.type === "numeric") {
  q.stem = "inc adds 1 to a number and sq squares it. What is (sq ∘ inc)(3)?";
  q.answer = 16;
  delete q.unit;
}
lesson.questions = lesson.questions.filter(
  (x) => x.type !== "numeric" || x.id === q.id,
);
const server = Bun.serve({
  port: 0,
  fetch: createApp({
    ...(await fixtureDependencies()),
    lessons: new FixtureLessonRepository(lesson),
  }),
});
for (const [name, type] of [
  ["chromium", chromium],
  ["webkit", webkit],
] as const) {
  const b = await type.launch();
  const p = await b.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  await p.goto(`http://127.0.0.1:${server.port}/learn/${lesson.lessonId}`);
  await p.getByRole("button", { name: "Every question", exact: true }).click();
  await p.locator(".qhead").waitFor();
  for (
    let i = 0;
    i < 12 && !(await p.locator('#answer[type="number"]').count());
    i++
  ) {
    await p.locator('[data-action="idk"]').click();
    await p.locator('[data-action="advance"]').click();
    await p.locator(".qhead").waitFor();
  }
  await p.screenshot({ path: `${out}/${name}-1.png` });
  for (const typed of ["", "e", "3,5", "1,000", "-2", "2.5"]) {
    await p.locator("#answer").fill("");
    await p.locator("#answer").pressSequentially(typed);
    console.log(
      name,
      JSON.stringify(typed),
      await p
        .locator("#answer")
        .evaluate((f: HTMLInputElement) => [
          f.value,
          f.validity.valid,
          f.validationMessage,
        ]),
    );
  }
  await p.locator("#answer").fill("");
  await p.locator("#answer").pressSequentially("16");
  await p.screenshot({ path: `${out}/${name}-2.png` });
  await p.locator(".fieldwrap button").click();
  await p.locator(".verdict").waitFor();
  console.log(name, await p.locator(".verdict").textContent());
  await b.close();
}
process.exit(0);
