// Coming back to an application that stayed open, through a real Chromium on a phone. A phone brings
// an installed application back without loading it, so the shelf asks for the account's lessons again
// by itself: a lesson that an agent added meanwhile is there without a tap. What the learner was in
// the middle of stays as it was, and an old answer never undoes a newer one or the learner's own change.
import { test } from "bun:test";
import {
  type BrowserContext,
  chromium,
  expect,
  type Page,
} from "@playwright/test";
import { createApp, FIXTURE_ACCOUNT } from "../../src/app.ts";
import { authoredLesson } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";

const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
/** The made-up lessons, and the demo lesson under them. */
const COUNT = 30;
const NEW = "A lesson that arrived meanwhile";

interface Phone {
  page: Page;
  context: BrowserContext;
  origin: string;
  /** An agent adds a lesson to the account. */
  arrive(title?: string): Promise<void>;
  /** The server works out its next answer now, and sends it when the returned function is called. */
  holdNextList(): { asked: Promise<void>; send(): void };
  /** How many lists the server was asked for. */
  lists(): number;
  /** While true, the server cannot answer with a list. */
  broken(value: boolean): void;
}

async function onShelf(work: (phone: Phone) => Promise<void>) {
  const dependencies = await madeUpLibrary(COUNT);
  const { lessons } = dependencies;
  const read = lessons.shelf.bind(lessons);
  const held: Array<{ asked: () => void; gate: Promise<void> }> = [];
  let lists = 0;
  let broken = false;
  lessons.shelf = async (accountId) => {
    lists += 1;
    if (broken) throw new Error("No list now");
    const list = await read(accountId);
    const next = held.shift();
    next?.asked();
    await next?.gate;
    return list;
  };
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  try {
    const context = await browser.newContext(PHONE);
    await context.addCookies([await sessionCookie(dependencies, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(`${origin}/`);
    await expect(rows(page)).toHaveCount(COUNT + 1);
    await expect(button(page, "Select")).toBeVisible();
    await work({
      page,
      context,
      origin,
      async arrive(title = NEW) {
        await lessons.createLesson(FIXTURE_ACCOUNT.id, {
          schemaVersion: 1,
          fingerprint: title,
          normalizedLesson: authoredLesson(title),
        });
      },
      holdNextList() {
        const gate = Promise.withResolvers<void>();
        const asked = Promise.withResolvers<void>();
        held.push({ asked: asked.resolve, gate: gate.promise });
        return { asked: asked.promise, send: gate.resolve };
      },
      lists: () => lists,
      broken(value) {
        broken = value;
      },
    });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

const rows = (page: Page) => page.locator(".lesson[data-lesson]");
const row = (page: Page, title: string) =>
  rows(page).filter({ hasText: title });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** The learner goes to another application. A headless page is never hidden, so it is told. */
async function leave(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

/** And comes back. */
async function comeBack(page: Page) {
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

test("a lesson that arrived while the application was in the background is there on coming back", async () => {
  await onShelf(async ({ page, arrive, lists }) => {
    await leave(page);
    await arrive();
    await comeBack(page);
    await expect(row(page, NEW)).toHaveCount(1);
    await expect(row(page, NEW)).toContainText("Not started");
    await expect(rows(page)).toHaveCount(COUNT + 2);

    // The same when the network returns, and when the browser restores the page after a Back.
    await arrive("Over the network");
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(row(page, "Over the network")).toHaveCount(1);
    await arrive("After a Back");
    const before = lists();
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("online"));
    });
    await expect(row(page, "After a Back")).toHaveCount(1);
    // Told three times at once, the page asks once.
    await page.waitForTimeout(300);
    expect(lists() - before).toBe(1);
  });
}, 60_000);

test("coming back keeps the search, the ticks, an open question and the place in the list", async () => {
  await onShelf(async ({ page, arrive }) => {
    const search = page.locator("#shelf-search");
    await search.fill("reading");
    await expect(search).toBeFocused();
    await button(page, "Select").click();
    await rows(page).nth(0).click();
    await rows(page).nth(1).click();
    const ticked = page.locator('.lesson[aria-checked="true"]');
    await expect(ticked).toHaveCount(2);
    await search.focus();
    await arrive("Reading the new one");
    await comeBack(page);
    await expect(row(page, "Reading the new one")).toHaveCount(1);
    await expect(search).toHaveValue("reading");
    await expect(search).toBeFocused();
    await expect(ticked).toHaveCount(2);
    await expect(button(page, "Archive 2 lessons")).toBeVisible();

    // The sheet over the shelf stays open, with what was typed in it.
    await button(page, "Tags").click();
    const typed = page.getByRole("dialog").getByLabel("New tag");
    await typed.fill("half a t");
    await arrive("Reading another one");
    await comeBack(page);
    await expect(row(page, "Reading another one")).toHaveCount(1);
    await expect(typed).toHaveValue("half a t");
    await page.keyboard.press("Escape");
    await expect(ticked).toHaveCount(2);
    await button(page, "Done").click();
    await button(page, "Clear search").click();

    // Down the list, the rows on screen do not move under the finger.
    const target = rows(page).nth(20);
    const id = await target.getAttribute("data-lesson");
    await target.evaluate((element) =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const top = () =>
      page
        .locator(`.lesson[data-lesson="${id}"]`)
        .evaluate((element) => Math.round(element.getBoundingClientRect().top));
    const before = await top();
    await arrive("Above the screen");
    await comeBack(page);
    await expect(row(page, "Above the screen")).toHaveCount(1);
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  });
}, 60_000);

test("coming back to an open lesson leaves it alone, and the shelf has the new lesson afterwards", async () => {
  await onShelf(async ({ page, arrive, lists }) => {
    const returned = async () => {
      const before = lists();
      await comeBack(page);
      await expect.poll(lists).toBeGreaterThan(before);
      await page.waitForTimeout(300);
    };
    await row(page, "Bread hydration").first().click();
    await expect(page.locator(".overview h1")).toBeVisible();
    // The progress from another device has arrived, which draws the page once more.
    await expect(page.locator("#sync-status")).toHaveText("Synced");
    await page.evaluate(() => {
      document
        .querySelector(".overview h1")
        ?.setAttribute("data-same", "overview");
    });
    await arrive();
    await returned();
    await expect(page.locator('[data-same="overview"]')).toHaveCount(1);

    await page.getByRole("button", { name: /Start lesson|Resume/ }).click();
    await expect(page.locator(".shell")).toBeVisible();
    await page.evaluate(() => {
      document.querySelector(".region")?.setAttribute("data-same", "lesson");
      scrollTo(0, 40);
    });
    const place = await page.evaluate(() => scrollY);
    const address = page.url();
    await returned();
    await expect(page.locator('[data-same="lesson"]')).toHaveCount(1);
    expect(await page.evaluate(() => scrollY)).toBe(place);
    expect(page.url()).toBe(address);

    await button(page, "Close lesson").click();
    await expect(row(page, NEW)).toHaveCount(1);
  });
}, 60_000);

test("an old answer undoes neither a newer one nor what the learner did meanwhile", async () => {
  await onShelf(async ({ page, arrive, holdNextList }) => {
    // Two questions on their way; the later one is answered first.
    const early = holdNextList();
    await comeBack(page);
    await early.asked;
    await arrive();
    await comeBack(page);
    await expect(row(page, NEW)).toHaveCount(1);
    early.send();
    await page.waitForTimeout(500);
    await expect(row(page, NEW)).toHaveCount(1);

    // The learner archives a lesson while a list from before that is on its way.
    const old = holdNextList();
    await comeBack(page);
    await old.asked;
    await button(page, "Select").click();
    await row(page, NEW).click();
    await button(page, "Archive 1 lesson").click();
    await expect(page.locator("#shelf-undo")).toContainText(
      "1 lesson archived.",
    );
    await expect(row(page, NEW)).toHaveCount(0);
    old.send();
    await page.waitForTimeout(500);
    await expect(row(page, NEW)).toHaveCount(0);
    await expect(page.locator("#shelf-undo")).toBeVisible();
    await page.reload();
    await expect(rows(page)).toHaveCount(COUNT + 1);
    await expect(row(page, NEW)).toHaveCount(0);
  });
}, 60_000);

test("a return without an answer changes nothing, and the page asks once more by itself", async () => {
  await onShelf(async ({ page, arrive, lists, broken }) => {
    await button(page, "Select").click();
    await rows(page).first().click();
    await arrive();
    broken(true);
    const before = lists();
    await comeBack(page);
    await expect.poll(lists).toBe(before + 1);
    await page.waitForTimeout(300);
    await expect(page.locator("#shelf-status")).toHaveCount(0);
    await expect(button(page, "Archive 1 lesson")).toBeVisible();
    broken(false);
    await expect(row(page, NEW)).toHaveCount(1);
    await expect(button(page, "Archive 1 lesson")).toBeVisible();
  });
}, 60_000);

test("opened without a connection, the shelf signs in and catches up on coming back", async () => {
  await onShelf(async ({ page, context, arrive }) => {
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#shelf-status")).toContainText("offline");
    await arrive();
    // Still no connection: nothing happens.
    await comeBack(page);
    await page.waitForTimeout(500);
    await expect(page.locator("#shelf-status")).toContainText("offline");
    await context.setOffline(false);
    await comeBack(page);
    await expect(row(page, NEW)).toHaveCount(1);
    await expect(page.locator("#account-status")).toContainText("Signed in as");
    await expect(page.locator("#shelf-status")).toHaveCount(0);
  });
}, 60_000);

test("a page of another account is left alone, and a device that signs in again has every lesson", async () => {
  await onShelf(async ({ page, context, origin, arrive, lists }) => {
    // Another tab signed in as somebody else, and the session cookie is theirs now.
    const holder = await page.evaluate(() =>
      localStorage.getItem("learn-holder"),
    );
    await page.evaluate(() =>
      localStorage.setItem(
        "learn-holder",
        JSON.stringify({ first: "somebody", now: "somebody" }),
      ),
    );
    await arrive();
    const before = lists();
    await comeBack(page);
    await page.waitForTimeout(500);
    expect(lists()).toBe(before);
    await expect(row(page, NEW)).toHaveCount(0);
    await page.evaluate(
      (kept) => localStorage.setItem("learn-holder", kept ?? ""),
      holder,
    );

    // Signed out here, with an old list kept on the device. Signing in is a new load.
    const session = await context.cookies(origin);
    await context.clearCookies();
    await page.goto(`${origin}/`);
    await expect(row(page, NEW)).toHaveCount(0);
    await context.addCookies(session);
    await page.goto(`${origin}/`);
    await expect(row(page, NEW)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(COUNT + 2);
  });
}, 60_000);
