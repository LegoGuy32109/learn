// Cards and feedback in a real Chromium: a lesson that holds a script in every text runs none of it,
// and the markup an author may use shows in the named colors.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import type { Lesson } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { hostileLesson } from "../support/hostile-lesson.ts";

async function withLesson(
  lesson: Lesson,
  work: (page: Page) => Promise<void>,
  colorScheme: "light" | "dark" = "light",
) {
  const dependencies = {
    ...(await fixtureDependencies()),
    lessons: new FixtureLessonRepository(lesson),
  };
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      colorScheme,
      // The page's policy would stop these attacks too. This is about the markup, which must hold alone.
      bypassCSP: true,
    });
    page.setDefaultTimeout(5000);
    await page.goto(`http://127.0.0.1:${server.port}/learn/${lesson.lessonId}`);
    await page.getByRole("button", { name: "Start lesson" }).click();
    // A step that starts on the overview would take the first Card for its own result.
    await page.locator(".cardbody").waitFor();
    await work(page);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

test("no script in a stored lesson runs on any screen", async () => {
  await withLesson(hostileLesson(), async (page) => {
    // The attacks do run where HTML is not made safe, so a pass below means something.
    await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.innerHTML = "<img src=x onerror=__probe=1>";
    });
    await page.waitForFunction(() => "__probe" in globalThis);
    let feedbacks = 0;
    for (let step = 0; step < 60; step++) {
      if (await page.locator(".seal").count()) break;
      const before = await page.locator("#app").innerHTML();
      const next = page.locator(
        '[data-action="continue"],[data-action="advance"]',
      );
      if (await next.count()) {
        feedbacks += await page.locator(".feedback").count();
        expect(
          await page
            .locator(
              ".region img, .region svg:not([aria-hidden]), .region a, .region script",
            )
            .count(),
        ).toBe(0);
        await next.click();
      } else if (step % 2) await page.locator('[data-action="idk"]').click();
      else if (await page.locator(".opt").count()) {
        await page.locator(".opt").first().click();
      } else {
        await page.locator("#answer").fill("5");
        await page.locator(".fieldwrap button").click();
      }
      await page.waitForFunction(
        (html) => document.querySelector("#app")?.innerHTML !== html,
        before,
      );
    }
    expect(feedbacks).toBeGreaterThan(3);
    expect(await page.evaluate(() => "__ran" in globalThis)).toBe(false);
  });
});

test("named colors show in both themes, and a plain mark is yellow", async () => {
  const lesson = structuredClone(DEMO_LESSON);
  lesson.concepts[0].cards[0].body[0] =
    '<span data-color="red">Red</span> <mark>plain</mark> <mark data-color="blue">blue</mark>';
  const expected = {
    light: ["rgb(148, 33, 36)", "rgb(249, 225, 136)", "rgb(188, 219, 255)"],
    dark: ["rgb(255, 160, 152)", "rgb(73, 60, 0)", "rgb(29, 63, 99)"],
  };
  for (const scheme of ["light", "dark"] as const) {
    await withLesson(
      lesson,
      async (page) => {
        const card = page.locator(".cardbody");
        const [text, plain, blue] = expected[scheme];
        await expect(card.locator("span[data-color]")).toHaveCSS("color", text);
        await expect(card.locator("mark").first()).toHaveCSS(
          "background-color",
          plain,
        );
        await expect(card.locator("mark").last()).toHaveCSS(
          "background-color",
          blue,
        );
      },
      scheme,
    );
  }
});
