// The installed app fills the whole screen on Android, with no status bar above the page. Chromium
// stands in for a device with a camera and a gesture handle by reporting safe-area insets: what a
// reader reads or presses stays clear of both, and without insets nothing moves.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import { app } from "../../src/app.ts";

const TOP = 48;
const BOTTOM = 24;

/** Where the first and last things on the surface stand, from the top of the document. */
function edges(page: Page) {
  return page.evaluate(() => {
    const boxes = [...document.querySelectorAll("#app h1, #app button")]
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0);
    const surface = document
      .querySelector("#app")
      ?.getBoundingClientRect().bottom;
    return {
      first: Math.min(...boxes.map((box) => box.top)) + scrollY,
      room: (surface ?? 0) - Math.max(...boxes.map((box) => box.bottom)),
    };
  });
}

for (const [device, viewport] of [
  ["phone", { width: 390, height: 844 }],
  ["tablet", { width: 1258, height: 786 }],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`a full-screen ${device} in ${colorScheme} keeps the shelf and a lesson clear of the camera and the gesture handle`, async () => {
      const server = Bun.serve({ port: 0, fetch: app });
      const browser = await chromium.launch({ headless: true });
      try {
        const context = await browser.newContext({ viewport, colorScheme });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const cdp = await context.newCDPSession(page);
        const insets = async (top: number, bottom: number) => {
          await cdp.send("Emulation.setSafeAreaInsetsOverride", {
            insets: { top, bottom },
          });
        };
        const check = async (surface: string) => {
          await insets(0, 0);
          const plain = await edges(page);
          await insets(TOP, BOTTOM);
          const full = await edges(page);
          await page.evaluate(() => scrollTo(0, 0));
          const shots = process.env.LEARN_SHOTS;
          if (shots) {
            await page.screenshot({
              path: `${shots}/${device}-${colorScheme}-${surface}-insets.png`,
            });
            await insets(0, 0);
            await page.screenshot({
              path: `${shots}/${device}-${colorScheme}-${surface}.png`,
            });
          }
          expect(full.first, `${surface}: top`).toBeCloseTo(
            plain.first + TOP,
            0,
          );
          expect(full.room, `${surface}: bottom`).toBeGreaterThanOrEqual(
            BOTTOM,
          );
        };
        await page.goto(`http://127.0.0.1:${server.port}/`);
        const lesson = page.getByRole("button", {
          name: /How browser HTTP caching works/,
        });
        await expect(lesson).toBeVisible();
        await check("shelf");
        await lesson.click();
        await expect(
          page.getByRole("button", { name: "Start lesson" }),
        ).toBeVisible();
        await check("overview");
        await page.getByRole("button", { name: "Start lesson" }).click();
        await expect(page.locator(".cardbody h2")).toBeVisible();
        await check("card");
      } finally {
        await browser.close();
        await server.stop(true);
      }
    });
  }
}
