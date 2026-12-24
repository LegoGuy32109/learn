// A long quote of a source on a Card: it never widens the page on a phone, a comment on a formula in it
// stays where it was made, also when the Card stands folded under a wrong answer, and it opens offline.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import type { Lesson, Quote } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { PASSAGE, quotedOnFirstCard } from "../support/slides.ts";

const WIDE = "𝔖 → ".repeat(40);
const QUOTE: Quote = {
  ...PASSAGE,
  text: [
    ...PASSAGE.text,
    { formula: [[WIDE, "= 𝛾"]] },
    { lines: WIDE },
    ...Array<string>(60).fill("A long passage goes on and on. ".repeat(12)),
  ],
};
const highlight = (page: Page) => page.locator("[data-card] .commented");

async function select(page: Page, words: string) {
  await page.evaluate((text) => {
    const walker = document.createTreeWalker(
      document.querySelector(".quoted blockquote")!,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.textContent!.indexOf(text);
      if (at < 0) continue;
      getSelection()!.setBaseAndExtent(node, at, node, at + text.length);
      return;
    }
    throw new Error(`Not in the quote: ${text}`);
  }, words);
}

test("a long quote reads on a phone, takes a comment on a formula and opens offline", async () => {
  // The quote comes first, so the folded Card has its parts in another order.
  const lesson = quotedOnFirstCard(
    structuredClone(DEMO_LESSON),
    QUOTE,
    0,
  ) as Lesson;
  const [card] = lesson.concepts[0].cards;
  for (const question of lesson.questions) {
    if (question.conceptId === lesson.concepts[0].id) {
      question.correctingCardId = card.id;
    }
  }
  const dependencies = {
    ...(await fixtureDependencies()),
    lessons: new FixtureLessonRepository(lesson),
  };
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const issued = await dependencies.sessions.issue(new Request(origin), {
      accountId: FIXTURE_ACCOUNT.id,
      displayName: FIXTURE_ACCOUNT.displayName,
    });
    const [name, ...value] = issued.split(";")[0].split("=");
    await context.addCookies([{ name, value: value.join("="), url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/learn/${lesson.lessonId}`);
    await page.getByRole("button", { name: "Start lesson" }).click();
    const quoted = page.locator(".quoted");
    const credit = quoted.locator("summary");
    await expect(credit).toContainText(QUOTE.where);
    await expect(quoted.getByText(QUOTE.by)).toBeHidden();
    expect((await credit.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await credit.tap();
    await expect(quoted.getByText(QUOTE.by)).toBeVisible();
    await expect(quoted.getByText(lesson.sources[0].locator)).toBeVisible();
    await credit.tap();

    const widths = () =>
      page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        screen: innerWidth,
        cut: [...document.querySelectorAll(".formula, pre")].some(
          (one) => one.scrollHeight > one.clientHeight,
        ),
        scrolls: [...document.querySelectorAll(".formula, pre")]
          .slice(-2)
          .every((one) => one.scrollWidth > one.clientWidth),
      }));
    const { page: wide, screen, scrolls, cut } = await widths();
    expect(cut).toBe(false);
    expect(wide).toBeLessThanOrEqual(screen);
    expect(scrolls).toBe(true);
    // The pieces of a formula stand under each other.
    const lefts = await quoted
      .locator(".formula")
      .first()
      .evaluate((formula) =>
        [...formula.querySelectorAll("div > div > span:last-child")].map(
          (one) => Math.round(one.getBoundingClientRect().left),
        ),
      );
    expect(lefts).toHaveLength(2);
    expect(lefts[0]).toBe(lefts[1]);

    await page.touchscreen.tap(195, 30);
    await select(page, "= 𝜑(𝛾 + 1)");
    await page
      .getByRole("toolbar", { name: "Highlighted text" })
      .getByRole("button", { name: "Comment" })
      .tap();
    await page
      .getByRole("textbox", { name: "Comment for your agent" })
      .fill("Why plus one?");
    await page.getByRole("button", { name: "Save" }).tap();
    await expect(highlight(page)).toHaveText("= 𝜑(𝛾 + 1)");

    // The shell has to be on the device before the connection goes.
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    await expect(highlight(page)).toHaveText("= 𝜑(𝛾 + 1)");
    await context.setOffline(true);
    await page.reload();
    await expect(credit).toContainText(QUOTE.where);
    await context.setOffline(false);

    for (const _ of lesson.concepts[0].cards) {
      await page.getByRole("button", { name: "Continue", exact: true }).tap();
      await page.waitForTimeout(40);
    }
    await page.getByRole("button", { name: "I don't know" }).tap();
    const folded = page.locator(".corrects");
    await expect(folded.locator(".quoted")).toBeHidden();
    await folded.locator(".more > summary").tap();
    await expect(folded.locator(".quoted")).toBeVisible();
    await expect(folded.locator(".commented")).toHaveText("= 𝜑(𝛾 + 1)");
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
