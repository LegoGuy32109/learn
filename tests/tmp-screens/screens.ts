import { chromium, expect, type Page } from "@playwright/test";
import { createApp, FIXTURE_ACCOUNT } from "../../src/app.ts";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";
import { answerCorrectly, readCards } from "../e2e/support/demo.ts";
const out = process.argv[2];
const sizes = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};
async function walk(size: keyof typeof sizes, scheme: "light" | "dark") {
  const browser = await chromium.launch();
  const deps = await madeUpLibrary(6);
  const phrase = newPhrase();
  await deps.agents.createLabel(FIXTURE_ACCOUNT.id, "ChatGPT", phrase);
  const server = Bun.serve({ port: 0, fetch: createApp(deps) });
  const origin = `http://127.0.0.1:${server.port}`;
  const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
  const agent = async (method: string, path: string, note?: object) => { const r = await fetch(`${origin}/api/v1/memory${path}`, { method, headers: { "x-learn-label": phrase, "x-learn-agent": "claude-code", "content-type": "application/json" }, body: note && JSON.stringify(note) }); if (!r.ok) throw new Error(await r.text()); return r.status === 204 ? null : await r.json(); };
  try {
    const context = await browser.newContext({ ...sizes[size], colorScheme: scheme });
    await context.addCookies([await sessionCookie(deps, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const shot = async (n: string, fullPage = false) => { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${size}-${scheme}-${n}.png`, fullPage }); };
    const { DEMO_LESSON } = await import("../support/demo-lesson.ts");
    const at = `${origin}/learn/${DEMO_LESSON.lessonId}`;
    const answer = async (body: string, text: string, settle: boolean) => {
      const h = { "x-learn-label": phrase, "x-learn-agent": "claude-code", "content-type": "application/json" };
      let one: any;
      for (let n = 0; n < 20 && !one; n += 1) { const r = await (await fetch(`${origin}/api/v1/comments?since=0`, { headers: h })).json(); one = r.comments.find((c: any) => c.body === body); await Bun.sleep(150); }
      const r = await fetch(`${origin}/api/v1/comments/${one.id}/replies`, { method: "POST", headers: h, body: JSON.stringify({ body: text, settle, after: one.id }) });
      if (!r.ok) throw new Error(await r.text());
    };
    const write = async (button: string, body: string) => { await press(page, button); await page.getByRole("textbox", { name: "Comment for your agent" }).fill(body); await press(page, "Save"); };
    await page.goto(at);
    await shot("1-overview-empty", true);
    await press(page, "Comment on this lesson");
    await shot("2-lesson-sheet");
    await press(page, "Cancel");
    await write("Comment on this lesson", "Too much theory before the first example. Could the second card start with one?");
    await write("Comment on this lesson", "Nice pace.");
    await answer("Nice pace.", "Good to know.", true);
    await press(page, "Every question");
    await shot("3-question", true);
    await press(page, "Comment on this question");
    await shot("4-question-sheet");
    await press(page, "Cancel");
    await write("Comment on this question", "Two of these could be right.");
    await answer("Two of these could be right.", "You are right. I reworded the second one.", false);
    await press(page, "I don't know");
    await page.reload();
    await page.locator(".about .earlier .fresh").waitFor();
    await shot("5-feedback", true);
    await page.locator(".about .earlier").click();
    await shot("6-thread");
    await press(page, "Close");
    await write("Comment on this question", "One more.");
    await page.goto(at);
    await page.locator(".threads").waitFor();
    await shot("7-overview", true);
  } catch (e) { console.log("FAILED", size, scheme, String(e).slice(0, 900)); }
  await browser.close(); await server.stop(true);
}
await Promise.all([walk("phone", "light"), walk("phone", "dark"), walk("desktop", "light"), walk("desktop", "dark")]);
console.log("done"); process.exit(0);
