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
  const doc = authoredLesson("How caches decide");
  const send = async (path: string) => { const r = await fetch(`${origin}/api/v1/lessons${path}`, { method: "POST", headers: { "x-learn-label": phrase, "x-learn-agent": "claude-code", "content-type": "application/json" }, body: JSON.stringify(doc) }); if (r.status !== 201) throw new Error(await r.text()); return await r.json(); };
  const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
  try {
    const first = await send("");
    const context = await browser.newContext({ ...sizes[size], colorScheme: scheme });
    await context.addCookies([await sessionCookie(deps, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const shot = async (n: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${size}-${scheme}-${n}.png` }); };
    await page.goto(`${origin}/learn/${first.lessonId}`);
    await press(page, "Start lesson");
    let asked = "";
    for (const { cards } of doc.concepts) { await readCards(page, cards.length); asked = await answerCorrectly(page); await press(page, "Continue"); }
    for (let i = 0; i < 3; i++) { await answerCorrectly(page); await press(page, "Continue"); }
    await page.locator(".lessonhero").waitFor();
    await expect.poll(async () => (await (await fetch(`${origin}/api/v1/shelf`, { headers: { "x-learn-label": phrase } })).json()).lessons.find((l: { lessonId: string }) => l.lessonId === first.lessonId).progress?.conceptsLearned).toBe(3);
    doc.questions.find((q) => asked.includes(q.stem))!.stem += " Exactly?";
    doc.concepts[0].cards[0].body[0] = doc.concepts[0].cards[0].body[0].replace("may serve it", "can serve it");
    await send(`/${first.lessonId}/revisions?base=${first.revisionId}`);
    await page.goto(`${origin}/`);
    await page.locator(".lesson").first().waitFor();
    await shot("1-shelf");
    await page.goto(`${origin}/learn/${first.lessonId}`);
    await page.locator("#corrected-notice").waitFor();
    await shot("2-overview");
    await press(page, "Redo 1 concept");
    await shot("3-redo");
    for (let i = 0; i < 9 && !(await page.locator(".cardtop .corrected").count()); i++) { await page.locator(".footer .back").click(); await page.waitForTimeout(60); }
    await shot("4-card");
    await page.locator(".cardtop .corrected").click();
    await shot("5-was");
  } catch (e) { console.log("FAILED", size, scheme, String(e).slice(0, 900)); }
  await browser.close(); await server.stop(true);
}
await Promise.all([walk("phone", "light"), walk("phone", "dark"), walk("desktop", "light"), walk("desktop", "dark")]);
console.log("done"); process.exit(0);
