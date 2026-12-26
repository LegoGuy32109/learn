// Temporary: Back right after a lesson opened, while its scroll event is still waiting for a frame.
import { test } from "bun:test";
import { chromium } from "@playwright/test";
import { createApp } from "../../src/app.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";

test("race", async () => {
  const dependencies = await madeUpLibrary(60);
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await context.addCookies([await sessionCookie(dependencies, origin)]);
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await page.locator(".lesson[data-lesson]").nth(30).waitFor();
  let lost = 0;
  for (let i = 0; i < 20; i += 1) {
    await page.evaluate(() => scrollTo(0, 1500));
    await page.waitForTimeout(100);
    await page.locator(".lesson[data-lesson]").nth(20).click();
    // Go back in the very moment the lesson is drawn.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const look = () => {
            if (document.querySelector(".overview h1") && scrollY === 0) {
              history.back();
              resolve();
            } else setTimeout(look, 0);
          };
          look();
        }),
    );
    await page.locator("#shelf-list").waitFor();
    await page.waitForTimeout(200);
    if ((await page.evaluate(() => scrollY)) < 100) lost += 1;
  }
  console.log(`LOST ${lost} of 20`);
  await browser.close();
  await server.stop(true);
}, 60_000);
