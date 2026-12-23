// A learner highlights text in a Card and comments on it; the highlight stays, their agent reads the
// comment, and an edit, a deletion and a comment written offline reach it too.
import { test } from "bun:test";
import {
  type Browser,
  type BrowserContext,
  chromium,
  expect,
  type Page,
} from "@playwright/test";
import {
  createApp,
  type Dependencies,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import type { CommentsReply } from "../../src/shared/api/v1.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";

const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
const [CARD] = DEMO_LESSON.concepts[0].cards;
/** Plain words of the Card's first paragraph, which holds no markup in its first 40 characters. */
const WORDS = CARD.body[0].slice(0, 40).split(" ").slice(1, 5).join(" ");

interface World {
  dependencies: Dependencies;
  origin: string;
  browser: Browser;
  /** What the learner's agent reads with its label. */
  read(): Promise<CommentsReply["comments"]>;
  signIn(context: BrowserContext): Promise<void>;
}

async function world(work: (world: World) => Promise<void>) {
  const dependencies = await fixtureDependencies();
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const phrase = newPhrase();
  await dependencies.agents.createLabel(FIXTURE_ACCOUNT.id, "Agent", phrase);
  try {
    await work({
      dependencies,
      origin,
      browser,
      async read() {
        const reply = await fetch(`${origin}/api/v1/comments`, {
          headers: { "x-learn-label": phrase },
        });
        return ((await reply.json()) as CommentsReply).comments;
      },
      async signIn(context) {
        const issued = await dependencies.sessions.issue(new Request(origin), {
          accountId: FIXTURE_ACCOUNT.id,
          displayName: FIXTURE_ACCOUNT.displayName,
        });
        const [name, ...value] = issued.split(";")[0].split("=");
        await context.addCookies([
          { name, value: value.join("="), url: origin },
        ]);
      },
    });
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

async function openCard(page: Page, origin: string) {
  page.setDefaultTimeout(5000);
  await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
  await page.getByRole("button", { name: /^(Start lesson|Resume)$/ }).click();
  await expect(page.locator(".cardbody h2")).toHaveText(CARD.heading);
}

/** Select words in the Card the way a phone does, without a mouse. */
async function select(page: Page, words: string) {
  await page.evaluate((text) => {
    const walker = document.createTreeWalker(
      document.querySelector(".cardbody")!,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const at = walker.currentNode.textContent!.indexOf(text);
      if (at < 0) continue;
      getSelection()!.setBaseAndExtent(
        walker.currentNode,
        at,
        walker.currentNode,
        at + text.length,
      );
      return;
    }
    throw new Error(`Not in one piece of the Card: ${text}`);
  }, words);
}

const bar = (page: Page) =>
  page.getByRole("toolbar", { name: "Highlighted text" });
const highlight = (page: Page) => page.locator(".cardbody .commented");
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Comment for your agent" });

test("for a finger the toolbar stands above the text, clear of the phone's own menu", async () => {
  await world(async ({ browser, origin, signIn }) => {
    const context = await browser.newContext(PHONE);
    await signIn(context);
    const page = await context.newPage();
    await openCard(page, origin);
    await page.touchscreen.tap(195, 700);
    /** Where the toolbar is, with the selected words this far from the top of the screen. */
    const placed = async (top: number) => {
      await page.evaluate((to) => {
        getSelection()!.removeAllRanges();
        const card = document.querySelector<HTMLElement>(".cardbody")!;
        card.style.translate = "";
        const text = card.querySelector("[data-part]")!;
        const range = document.createRange();
        range.setStart(text.firstChild!, 0);
        range.setEnd(text.firstChild!, 5);
        card.style.translate = `0 ${to - range.getBoundingClientRect().top}px`;
      }, top);
      await expect(bar(page)).toBeHidden();
      await select(page, CARD.heading.slice(0, 5));
      await expect(bar(page)).toBeVisible();
      return await page.evaluate(() => {
        const box = document
          .querySelector(".quotebar")!
          .getBoundingClientRect();
        const text = getSelection()!.getRangeAt(0).getBoundingClientRect();
        return {
          above: text.top - box.bottom,
          under: box.top - text.bottom,
          onScreen: box.top >= 8 && box.bottom <= innerHeight - 8,
        };
      });
    };
    // An iPhone's menu reaches about 60 pixels from the text.
    const middle = await placed(400);
    expect(middle).toMatchObject({ onScreen: true });
    expect(middle.above).toBeGreaterThanOrEqual(12);
    expect(middle.above).toBeLessThanOrEqual(24);
    const low = await placed(780);
    expect(low).toMatchObject({ onScreen: true });
    expect(low.above).toBeGreaterThanOrEqual(70);
    const high = await placed(20);
    expect(high).toMatchObject({ onScreen: true });
    expect(high.under).toBeGreaterThanOrEqual(70);
  });
});

test("a comment on a Card stays highlighted and reaches the agent, edited and deleted too", async () => {
  await world(async ({ browser, origin, read, signIn }) => {
    const context = await browser.newContext(PHONE);
    await signIn(context);
    const page = await context.newPage();
    await openCard(page, origin);
    // Touch the page once, as a finger that selects would.
    await page.touchscreen.tap(195, 700);
    await select(page, WORDS);
    await expect(bar(page)).toBeVisible();
    await bar(page).getByRole("button", { name: "Comment" }).tap();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveAttribute(
      "placeholder",
      "Leave comment for your agent",
    );
    await expect(page.locator(".commentsheet blockquote")).toHaveText(WORDS);
    const save = page.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled();
    const attack = "<img src=x onerror=__ran=1> Why?";
    await field(page).fill(attack);
    await save.tap();
    await expect(page.locator("dialog")).toHaveCount(0);
    await expect(bar(page)).toBeHidden();
    await expect(highlight(page)).toHaveText(WORDS);
    await expect.poll(async () => (await read()).length).toBe(1);
    const [stored] = await read();
    expect(stored).toMatchObject({
      body: attack,
      quote: WORDS,
      surface: "lesson.card",
      path: `/learn/${DEMO_LESSON.lessonId}`,
      context: { cardId: CARD.id, paragraph: 1 },
    });

    // It is there after a reload, on another device, and on the same Card later in the lesson.
    await page.reload();
    await expect(highlight(page)).toHaveText(WORDS);
    const other = await browser.newContext(PHONE);
    await signIn(other);
    const second = await other.newPage();
    await openCard(second, origin);
    await expect(highlight(second)).toHaveText(WORDS);

    await highlight(page).tap();
    await expect(field(page)).toHaveValue(attack);
    // Closing by accident keeps what was typed.
    await field(page).fill("Which header?");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog")).toHaveCount(0);
    await highlight(page).tap();
    await expect(field(page)).toHaveValue("Which header?");
    await save.tap();
    await expect
      .poll(async () => (await read()).map(({ body }) => body))
      .toEqual(["Which header?"]);

    await highlight(page).tap();
    await page.getByRole("button", { name: "Delete" }).tap();
    await page.getByRole("button", { name: "Keep it" }).tap();
    await page.getByRole("button", { name: "Delete" }).tap();
    await page.getByRole("button", { name: "Delete" }).tap();
    await expect(highlight(page)).toHaveCount(0);
    await expect(page.locator(".cardbody [data-part]").nth(1)).toHaveText(
      CARD.body[0].replaceAll(/<[^>]+>/g, ""),
    );
    await expect.poll(async () => (await read()).length).toBe(0);
    await second.reload();
    await expect(highlight(second)).toHaveCount(0);
    expect(await page.evaluate(() => "__ran" in globalThis)).toBe(false);
  });
});

test("a comment written without a connection is sent when there is one, and signing out clears it", async () => {
  await world(async ({ browser, origin, read, signIn }) => {
    const context = await browser.newContext(PHONE);
    await signIn(context);
    const page = await context.newPage();
    await openCard(page, origin);
    await context.setOffline(true);
    await select(page, WORDS);
    await bar(page).getByRole("button", { name: "Comment" }).click();
    await field(page).fill("Written on a train");
    await page.keyboard.press("Control+Enter");
    await expect(highlight(page)).toHaveText(WORDS);
    await highlight(page).click();
    await expect(page.locator(".commentsheet")).toContainText(
      "Saved on this device",
    );
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await read()).toEqual([]);
    await context.setOffline(false);
    await expect
      .poll(async () => (await read()).map(({ body }) => body))
      .toEqual(["Written on a train"]);

    await page.goto(`${origin}/settings`);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(`${origin}/`);
    const left = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const request = indexedDB.open("learn-comments-v1");
          request.onsuccess = () => {
            const all = request.result
              .transaction("comments")
              .objectStore("comments")
              .getAll();
            all.onsuccess = () => {
              request.result.close();
              resolve(all.result.length);
            };
          };
        }),
    );
    expect(left).toBe(0);
    expect(await read()).toHaveLength(1);
  });
});

test("a mouse selects across paragraphs, two comments overlap, and a guest gets copy only", async () => {
  await world(async ({ browser, origin, read, signIn }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    await openCard(page, origin);
    const drag = async () => {
      const boxes = await page
        .locator(".cardbody [data-part]")
        .evaluateAll((parts) =>
          parts.slice(1, 3).map((part) => {
            const range = document.createRange();
            range.selectNodeContents(part);
            const { left, top } = range.getClientRects()[0];
            return { x: left, y: top + 10 };
          }),
        );
      await page.mouse.move(boxes[0].x + 60, boxes[0].y);
      await page.mouse.down();
      await page.mouse.move(boxes[1].x + 60, boxes[1].y, { steps: 6 });
      // While the button is down the toolbar stays away.
      await page.waitForTimeout(300);
      await expect(bar(page)).toBeHidden();
      await page.mouse.up();
      await expect(bar(page)).toBeVisible();
    };
    await drag();
    await expect(bar(page).getByRole("button")).toHaveCount(1);
    await bar(page).getByRole("button", { name: "Copy" }).click();
    await expect(bar(page)).toBeHidden();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("\n");
    expect(copied.length).toBeGreaterThan(20);

    await signIn(context);
    await page.reload();
    await expect(page.locator(".cardbody")).toBeVisible();
    await drag();
    await bar(page).getByRole("button", { name: "Comment" }).click();
    await field(page).fill("Both paragraphs");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await read()).length).toBe(1);
    expect((await read())[0].quote).toContain("\n");
    // One stop for the keyboard, however many pieces the highlight has.
    await expect(page.locator(".commented[tabindex]")).toHaveCount(1);
    expect(await highlight(page).count()).toBeGreaterThan(1);

    const inside = (await highlight(page).first().textContent())!.slice(0, 9);
    await select(page, inside);
    await bar(page).getByRole("button", { name: "Comment" }).click();
    await field(page).fill("One word");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await read()).length).toBe(2);
    await page.locator(".commented .commented").first().press("Enter");
    const title = page.locator("#comment-title");
    await expect(title).toHaveText("Comment 1 of 2");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(title).toHaveText("Comment 2 of 2");
    await page.keyboard.press("Escape");
    // The next Card shows none of them, and Back brings them back.
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator(".cardbody h2")).not.toHaveText(CARD.heading);
    await expect(highlight(page)).toHaveCount(0);
    await page.locator(".footer .back").click();
    await expect(page.locator(".cardbody h2")).toHaveText(CARD.heading);
    expect(await highlight(page).count()).toBeGreaterThan(1);
  });
});
