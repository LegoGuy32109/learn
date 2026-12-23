import { chromium, webkit } from "@playwright/test";
import { createApp, fixtureDependencies } from "../../src/app.ts";
const out = process.argv[2];
const sizes = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
};
async function walk(engine: typeof chromium, size: keyof typeof sizes, scheme: "light" | "dark") {
  const browser = await engine.launch();
  const deps = { ...(await fixtureDependencies()), guests: "closed" as const };
  const server = Bun.serve({ port: 0, fetch: createApp(deps) });
  const origin = `http://localhost:${server.port}`;
  try {
    const context = await browser.newContext({ ...sizes[size], colorScheme: scheme });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    const shot = (n: string) => page.screenshot({ path: `${out}/${engine.name()}-${size}-${scheme}-${n}.png`, fullPage: false });
    await page.goto(`${origin}/`);
    await page.getByLabel("Your name").waitFor();
    await page.waitForTimeout(300);
    await shot("1-first");
    if (engine.name() !== "chromium") throw "no authenticator, fine";
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
    await page.getByLabel("Your name").fill("Ada");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("heading", { name: "Welcome, Ada" }).waitFor();
    await page.waitForTimeout(300);
    await page.evaluate(() => { document.querySelector("#new-code")!.textContent = "XXXX-XXXX-XXXX-XXXX-XXXX"; });
    await shot("2-code");
    await page.getByRole("button", { name: "I saved it" }).click();
    await page.getByLabel("Prompt for your agent").waitFor();
    await page.waitForTimeout(800);
    await page.evaluate(() => { const p = document.querySelector("#first-agent .prompt-text")!; p.textContent = p.textContent!.replace(/([a-z]+-){4}[a-z]+/g, "word-word-word-word-word"); });
    await shot("3-shelf");
  } catch (e) { console.log("FAILED", engine.name(), size, scheme, String(e).slice(0, 700)); }
  await browser.close(); await server.stop(true);
}
await Promise.all([walk(chromium, "phone", "light"), walk(chromium, "phone", "dark"), walk(chromium, "desktop", "light"), walk(chromium, "desktop", "dark")]);
await Promise.all([walk(webkit as typeof chromium, "phone", "light"), walk(webkit as typeof chromium, "phone", "dark")]);
console.log("done"); process.exit(0);
