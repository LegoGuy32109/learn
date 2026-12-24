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
  /** What the agent writes in a thread after its last message. */
  reply(id: string, body: string, settle?: boolean): Promise<void>;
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
      async reply(id, body, settle = false) {
        const headers = {
          "x-learn-label": phrase,
          "x-learn-agent": "<b>claude-code</b>",
        };
        const all = await fetch(`${origin}/api/v1/comments?since=0`, {
          headers,
        });
        const { comments } = (await all.json()) as CommentsReply;
        const thread = comments.find((comment) => comment.id === id)!;
        const sent = await fetch(`${origin}/api/v1/comments/${id}/replies`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            body,
            settle,
            after: thread.replies.at(-1)?.id ?? id,
          }),
        });
        if (sent.status !== 201) throw new Error(await sent.text());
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
const sheet = (page: Page) => page.locator(".threadsheet");
const messages = (page: Page) => sheet(page).locator(".thread li");
const own = (page: Page) => page.getByRole("textbox", { name: "Your text" });
const answer = (page: Page) =>
  page.getByRole("textbox", { name: "Reply", exact: true });
const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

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
    await expect(messages(page).locator(".body")).toHaveText(attack);
    const edit = page.getByRole("button", { name: "Edit your comment" });
    await edit.tap();
    await expect(own(page)).toHaveValue(attack);
    // Closing by accident keeps what was typed.
    await own(page).fill("Which header?");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog")).toHaveCount(0);
    await highlight(page).tap();
    await edit.tap();
    await expect(own(page)).toHaveValue("Which header?");
    await save.tap();
    await expect(messages(page).locator(".body")).toHaveText("Which header?");
    await press(page, "Close");
    await expect
      .poll(async () => (await read()).map(({ body }) => body))
      .toEqual(["Which header?"]);

    await highlight(page).tap();
    const remove = page.getByRole("button", { name: "Delete your comment" });
    await remove.tap();
    await press(page, "Keep it");
    await remove.tap();
    await press(page, "Delete");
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
    await press(page, "Close");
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

test("an agent answers under the highlight, and the learner writes back, settles and finds the news on the shelf", async () => {
  await world(
    async ({ browser, dependencies, origin, read, reply, signIn }) => {
      const context = await browser.newContext(PHONE);
      await signIn(context);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error: Error) => errors.push(error.message));
      await openCard(page, origin);
      await select(page, WORDS);
      await bar(page).getByRole("button", { name: "Comment" }).click();
      await field(page).fill("Why?");
      await press(page, "Save");
      await expect.poll(async () => (await read()).length).toBe(1);
      const [{ id }] = await read();
      const attack = '<a href="https://elsewhere.example">Because.</a>';
      await reply(id, attack);

      // The shelf says so, without a connection too.
      await page.goto(`${origin}/`);
      const news = page.locator(".lesson .fresh");
      await expect(news).toHaveText("1 new reply");
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      await context.setOffline(true);
      await page.reload();
      await expect(news).toHaveText("1 new reply");
      await context.setOffline(false);

      // So does the overview, which opens the thread.
      await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
      await page.locator(".threads button").click();
      await expect(messages(page)).toHaveCount(2);
      const theirs = messages(page).nth(1);
      await expect(theirs.locator(".body")).toHaveText(attack);
      await expect(theirs).toContainText("<b>claude-code</b>, through Agent");
      await expect(theirs.locator(".fresh")).toHaveText("New");
      await expect(theirs.getByRole("button")).toHaveCount(1);
      await expect(sheet(page).locator("a, b")).toHaveCount(0);
      await press(page, "Close");
      await expect(page.locator(".threads")).toHaveCount(0);

      await page
        .getByRole("button", { name: /^(Start lesson|Resume)$/ })
        .click();
      await highlight(page).click();
      await expect(sheet(page).locator(".fresh")).toHaveCount(0);

      // A reply that arrives leaves what the learner is typing alone.
      await answer(page).fill("Still, ");
      await reply(id, "One more thing.");
      await page.evaluate(() => dispatchEvent(new Event("online")));
      await expect(messages(page)).toHaveCount(3);
      await expect(answer(page)).toHaveValue("Still, ");
      await expect(answer(page)).toBeFocused();
      await answer(page).fill("Still, why?");
      await press(page, "Reply");
      await expect(messages(page)).toHaveCount(4);
      await expect(answer(page)).toHaveValue("");
      await expect
        .poll(async () => (await read())[0].replies.at(-1)?.body)
        .toBe("Still, why?");

      // Both kinds of message can go, and only the learner's own can be edited.
      await page.getByRole("button", { name: "Edit your reply" }).click();
      await own(page).fill("Edited.");
      await press(page, "Save");
      await messages(page)
        .nth(1)
        .getByRole("button", { name: /^Delete the reply/ })
        .click();
      await press(page, "Delete");
      await expect(messages(page)).toHaveCount(3);
      await expect
        .poll(async () => (await read())[0].replies.map(({ body }) => body))
        .toEqual(["One more thing.", "Edited."]);

      await press(page, "Settle");
      await expect(sheet(page)).toHaveCount(0);
      await expect(highlight(page)).toHaveClass(/settled/);
      await expect.poll(async () => (await read())[0].settledAt).not.toBeNull();
      await highlight(page).click();
      await expect(sheet(page)).toContainText(
        "Settled. A reply opens it again.",
      );
      await press(page, "Open again");
      await expect.poll(async () => (await read())[0].settledAt).toBeNull();
      await expect(highlight(page)).not.toHaveClass(/settled/);

      // Written on a train, two steps wait and are sent in order.
      await context.setOffline(true);
      await highlight(page).click();
      await answer(page).fill("On a train.");
      await press(page, "Reply");
      await expect(sheet(page)).toContainText("Saved on this device");
      await press(page, "Settle");
      await context.setOffline(false);
      await expect.poll(async () => (await read())[0].settledAt).not.toBeNull();
      expect((await read())[0].replies.at(-1)?.body).toBe("On a train.");

      // The comment takes its replies with it.
      await highlight(page).click();
      await page.getByRole("button", { name: "Delete your comment" }).click();
      await expect(sheet(page)).toContainText("and its replies for good?");
      await press(page, "Delete");
      await expect.poll(async () => (await read()).length).toBe(0);
      expect(
        await dependencies.comments.find(FIXTURE_ACCOUNT.id, id),
      ).toBeNull();
      expect(errors).toEqual([]);
    },
  );
});

test("a thread whose words are gone stands under its Card, and one whose Card is gone on the overview", async () => {
  await world(async ({ browser, dependencies, origin, reply, signIn }) => {
    const { comments } = dependencies;
    let written = 0;
    const write = async (body: string, quote: string, cardId: string) => {
      const id = crypto.randomUUID();
      await comments.save(FIXTURE_ACCOUNT.id, {
        id,
        body,
        surface: "lesson.card",
        path: "/learn/x",
        place: "A card",
        quote,
        context: { lessonId: DEMO_LESSON.lessonId, cardId },
        writtenAt: (written += 1),
      });
      return id;
    };
    await write("One", "words that were corrected", CARD.id);
    const two = await write("Two", "other words, corrected too", CARD.id);
    await write("Lost", "words of a card that is gone", "no-such-card");
    await reply(two, "The card says so now.", true);

    const context = await browser.newContext(PHONE);
    await signIn(context);
    const page = await context.newPage();
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    const rows = page.locator(".threads button");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "Lost" })).toContainText(
      "About a card that is gone",
    );
    await expect(rows.filter({ hasText: "Two" })).toContainText("1 new reply");
    await rows.filter({ hasText: "Lost" }).click();
    await expect(sheet(page)).toContainText("About earlier wording");
    await expect(sheet(page).locator("blockquote")).toHaveText(
      "words of a card that is gone",
    );
    await press(page, "Close");

    await openCard(page, origin);
    await expect(highlight(page)).toHaveCount(0);
    const earlier = page.locator(".cardbody .earlier");
    await expect(earlier).toContainText("2 comments about earlier wording");
    await earlier.click();
    const title = page.locator("#comment-title");
    await expect(title).toHaveText("Comment 1 of 2");
    await press(page, "Next");
    await expect(title).toHaveText("Comment 2 of 2");
    await expect(sheet(page)).toContainText("Settled by <b>claude-code</b>.");
    await press(page, "Close");
    await expect(earlier).not.toContainText("new reply");
  });
});

test("a Question takes a comment before and after the answer, and the overview one on the whole lesson", async () => {
  await world(async ({ browser, origin, read, reply, signIn }) => {
    const context = await browser.newContext(PHONE);
    await signIn(context);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);

    // The whole lesson, from the overview.
    await press(page, "Comment on this lesson");
    await expect(page.locator(".commentsheet")).toContainText(
      "About the whole lesson",
    );
    await field(page).fill("More examples, please.");
    await press(page, "Save");
    const rows = page.locator(".threads button");
    await expect(rows).toHaveText(["More examples, please."]);
    await expect(rows).toBeFocused();

    // Any Question, before it is answered.
    await press(page, "Every question");
    const stem = await page.locator(".qhead").innerText();
    await press(page, "Comment on this question");
    await expect(page.locator(".commentsheet blockquote")).toHaveText(stem);
    await field(page).fill("Is this one fair?");
    await press(page, "Save");
    const under = page.locator(".about .earlier");
    await expect(under).toHaveText("1 comment");
    await expect(under).toBeFocused();
    // Writing did not answer or leave the Question.
    await expect(page.locator(".qhead")).toHaveText(stem);

    // The same comment is there after the answer, and takes another beside it.
    await press(page, "I don't know");
    await expect(page.locator(".feedback")).toBeVisible();
    await expect(under).toHaveText("1 comment");
    await press(page, "Comment on this question");
    await field(page).fill("Why is that right?");
    await press(page, "Save");
    await expect(under).toHaveText("2 comments");
    await under.click();
    await expect(sheet(page).locator("blockquote")).toHaveText(stem);
    await expect(messages(page)).toContainText(["Is this one fair?"]);
    await press(page, "Close");

    await expect.poll(async () => (await read()).length).toBe(3);
    const [whole, first] = await read();
    expect(whole).toMatchObject({
      surface: "lesson",
      quote: null,
      place: `${DEMO_LESSON.title}, the whole lesson`,
      context: { lessonId: DEMO_LESSON.lessonId },
    });
    const question = DEMO_LESSON.questions.find((one) => one.stem === stem)!;
    expect(first).toMatchObject({
      surface: "lesson.question",
      quote: stem,
      context: {
        lessonId: DEMO_LESSON.lessonId,
        conceptId: question.conceptId,
        questionId: question.id,
      },
    });

    // An agent answers both. The overview has the news, and the lesson's own comment stays there.
    await reply(first.id, "Fair, but I made it clearer.");
    await reply(whole.id, "Added two.", true);
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "fair" })).toContainText("1 new reply");
    await rows.filter({ hasText: "fair" }).click();
    await expect(messages(page).last()).toContainText("I made it clearer.");
    await press(page, "Close");
    await expect(rows).toHaveCount(1);
    await rows.click();
    await expect(messages(page).last()).toContainText("Added two.");
    await press(page, "Close");
    await expect(rows).toContainText("Settled");

    // A guest has neither.
    const guest = await (await browser.newContext(PHONE)).newPage();
    guest.setDefaultTimeout(5000);
    await guest.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await press(guest, "Every question");
    await expect(guest.locator(".qhead")).toBeVisible();
    await expect(
      guest.getByRole("button", { name: /^Comment on/ }),
    ).toHaveCount(0);
  });
});
