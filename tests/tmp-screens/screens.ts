import { chromium, type Page } from "@playwright/test";
import { createApp } from "../../src/app.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";

const out = process.argv[2];
const browser = await chromium.launch();
const sizes = {
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
};
async function run(size: keyof typeof sizes, scheme: "light" | "dark") {
  const dependencies = await madeUpLibrary(12, "somebody-else");
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const context = await browser.newContext({
    ...sizes[size],
    colorScheme: scheme,
  });
  const page: Page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  const shot = async (name: string) => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${size}-${scheme}-${name}.png` });
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    if (wide > 0) console.log("OVERFLOW", size, name, wide);
  };
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const row = page.locator(`.lesson[data-lesson="${DEMO_LESSON.lessonId}"]`);
  await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
  await button("Start lesson").click();
  await button("Continue").click();
  await context.addCookies([await sessionCookie(dependencies, origin)]);
  await page.goto(`${origin}/`);
  await row.click();
  await shot("1-overview");
  await button("Archive").click();
  await shot("2-question");
  await button("Keep it").click();
  await button("Select").click();
  await row.click();
  await page.locator(".lesson[data-lesson]").nth(2).click();
  await page.locator(".lesson[data-lesson]").nth(3).click();
  await button("Archive 3 lessons").click();
  await shot("3-mixed");
  await button("Delete for good").click();
  await shot("4-gone");
  await context.close();
  await server.stop(true);
}
await Promise.all([
  run("phone", "light"),
  run("phone", "dark"),
  run("desktop", "light"),
]).catch((e) => console.log("FAILED", String(e).slice(0, 900)));
await browser.close();
console.log("done");
