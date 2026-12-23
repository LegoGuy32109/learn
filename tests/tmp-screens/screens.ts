import { chromium } from "@playwright/test";
import { createApp, FIXTURE_ACCOUNT } from "../../src/app.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";
const out = process.argv[2];
const sizes = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};
const [CARD] = DEMO_LESSON.concepts[0].cards;
const words = (from: number, to: number) => CARD.body[0].slice(0, 40).split(" ").slice(from, to).join(" ");
async function walk(size: keyof typeof sizes, scheme: "light" | "dark") {
  const browser = await chromium.launch();
  const deps = await madeUpLibrary(6);
  const me = FIXTURE_ACCOUNT.id;
  const label = (await deps.agents.createLabel(me, "ChatGPT", "word-word-word-word-word"))!;
  const add = async (body: string, quote: string, cardId: string, replies: [string | null, string][], settle = false) => {
    const id = crypto.randomUUID();
    await deps.comments.save(me, { id, body, surface: "lesson.card", path: "/learn/x", place: "HTTP cache, Freshness, Card 1 of 2", quote, context: { lessonId: DEMO_LESSON.lessonId, cardId, paragraph: 1, start: 0 }, writtenAt: Date.now() - 3 * 86_400_000 });
    for (const [agent, text] of replies) await deps.comments.reply(me, id, { id: crypto.randomUUID(), body: text, by: agent ? { labelId: label.id, agent } : null, writtenAt: Date.now(), after: null, settled: settle ? { at: Date.now(), by: agent } : null });
    return id;
  };
  await add("Does this hold for a page I reload too, or only for a link I follow?", words(0, 3), CARD.id, [["claude-code", "For both. A reload asks again for the page itself, and the browser may still use its copy for the images and scripts on it.\n\nThe Card says so now."], [null, "And for a forced reload?"], ["claude-code", "No: a forced reload goes past every copy."]]);
  await add("Fine, thanks.", words(4, 6), CARD.id, [], true);
  await deps.comments.settle(me, (await deps.comments.list(me, { since: 0, until: 1e15, surface: null, waiting: false, after: null, limit: 9 }))[1].id, { at: Date.now(), by: null }, null);
  await add("Which header?", "words that were corrected", CARD.id, [["claude-code", "ETag. I corrected the Card."]], true);
  await add("An example, please.", "a card that is gone", "none", []);
  const server = Bun.serve({ port: 0, fetch: createApp(deps) });
  const origin = `http://127.0.0.1:${server.port}`;
  try {
    const context = await browser.newContext({ ...sizes[size], colorScheme: scheme });
    await context.addCookies([await sessionCookie(deps, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const shot = async (n: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${size}-${scheme}-${n}.png` }); };
    await page.goto(`${origin}/`);
    await page.locator(".lesson .fresh").waitFor();
    await page.locator(".lesson .fresh").scrollIntoViewIfNeeded();
    await shot("1-shelf");
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await page.locator(".threads").waitFor();
    await shot("2-overview");
    await page.getByRole("button", { name: /^(Start lesson|Resume)$/ }).click();
    await page.locator(".cardbody .earlier").waitFor();
    await shot("3-card");
    await page.locator(".commented").first().click();
    await shot("4-thread");
    await page.getByRole("textbox", { name: "Reply", exact: true }).fill("Thanks, that clears it up.");
    await shot("5-typing");
    await page.getByRole("button", { name: "Edit your reply" }).click();
    await shot("6-edit");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Delete your comment" }).click();
    await shot("7-delete");
    await page.getByRole("button", { name: "Keep it" }).click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".cardbody .earlier").click();
    await shot("8-earlier");
  } catch (e) { console.log("FAILED", size, scheme, String(e).slice(0, 900)); }
  await browser.close(); await server.stop(true);
}
await Promise.all([walk("phone", "light"), walk("phone", "dark"), walk("desktop", "light"), walk("desktop", "dark")]);
console.log("done"); process.exit(0);
