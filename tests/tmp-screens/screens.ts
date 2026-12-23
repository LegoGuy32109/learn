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
  const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).click();
  const agent = async (method: string, path: string, note?: object) => { const r = await fetch(`${origin}/api/v1/memory${path}`, { method, headers: { "x-learn-label": phrase, "x-learn-agent": "claude-code", "content-type": "application/json" }, body: note && JSON.stringify(note) }); if (!r.ok) throw new Error(await r.text()); return r.status === 204 ? null : await r.json(); };
  try {
    await agent("POST", "", { kind: "goal", topic: null, basis: "said", body: "Wants to read async Rust at work without help." });
    await agent("POST", "", { kind: "preference", topic: null, basis: "inferred", body: "Wants a worked example before the rule." });
    const known = await agent("POST", "", { kind: "known", topic: "networking", basis: "said", body: "Knows max-age." });
    await agent("PUT", `/${known.id}?base=${known.wordingId}`, { kind: "known", topic: "networking", basis: "said", body: "Can say when a response must be revalidated, and which header asks for it. Has not met stale-while-revalidate yet." });
    await agent("POST", "", { kind: "misconception", topic: "rust", basis: "inferred", body: "Mixes up moving a value and copying it." });
    const old = await agent("POST", "", { kind: "request", topic: "rust", basis: "said", body: "Wants something on Pin after this lesson." });
    await agent("DELETE", `/${old.id}`);
    const context = await browser.newContext({ ...sizes[size], colorScheme: scheme });
    await context.addCookies([await sessionCookie(deps, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const shot = async (n: string, fullPage = false) => { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${size}-${scheme}-${n}.png`, fullPage }); };
    await page.goto(`${origin}/settings`);
    await page.locator("#memory-label").scrollIntoViewIfNeeded();
    await shot("1-settings");
    await press(page, "Open memory");
    await page.locator(".notes").first().waitFor();
    await page.getByText("1 earlier wording").click();
    await page.getByText("1 retired note").click();
    await shot("2-memory", true);
    await press(page, /^Edit: Can say/);
    await shot("3-edit", true);
    await page.getByRole("button", { name: "Cancel" }).click();
    await press(page, /^Delete: Can say/);
    await shot("4-delete", true);
  } catch (e) { console.log("FAILED", size, scheme, String(e).slice(0, 900)); }
  await browser.close(); await server.stop(true);
}
await Promise.all([walk("phone", "light"), walk("phone", "dark"), walk("desktop", "light"), walk("desktop", "dark")]);
console.log("done"); process.exit(0);
