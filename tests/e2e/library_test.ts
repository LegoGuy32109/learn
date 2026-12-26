// Finding and clearing out lessons on a full shelf, through a real Chromium on a phone: search,
// filters, order, archiving many at once with undo, archiving one from its overview, and the same
// shelf by keyboard and offline.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createApp } from "../../src/app.ts";
import {
  madeUpLessons,
  madeUpLibrary,
  sessionCookie,
} from "../support/made-up-library.ts";

const COUNT = 60;
const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};

const made = madeUpLessons(COUNT);
const inState = (...states: string[]) =>
  made.filter((lesson) => states.includes(lesson.state)).length;

/** A signed-in browser on a shelf of made-up lessons. */
async function withShelf(
  options: Parameters<
    Awaited<ReturnType<typeof chromium.launch>>["newContext"]
  >[0],
  work: (page: Page, origin: string) => Promise<void>,
) {
  const dependencies = await madeUpLibrary(COUNT);
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  try {
    const context = await browser.newContext(options);
    await context.addCookies([await sessionCookie(dependencies, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("console", (message) => console.log(message.text()));
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(`${origin}/`);
    await expect(page.locator(".rows .lesson[data-lesson]")).not.toHaveCount(0);
    await work(page, origin);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

const rows = (page: Page) => page.locator(".lesson[data-lesson]");
const filter = (page: Page, name: string) =>
  page.locator(".filter").filter({ hasText: name });

test("search, filters and order narrow a full shelf, and coming back keeps the place", async () => {
  await withShelf(PHONE, async (page) => {
    // Another device's progress shows before any lesson was opened here.
    await expect(filter(page, "In progress")).toContainText(
      String(inState("in_progress", "seen")),
    );
    await expect(filter(page, "Learned")).toContainText(
      String(inState("learned")),
    );
    await expect(page.locator(".continue .lesson")).toHaveCount(2);
    await expect(filter(page, "Archived")).toHaveCount(0);

    // A Concept name finds its lessons and says so; typing keeps the field focused.
    const search = page.locator("#shelf-search");
    await search.pressSequentially("phantom");
    await expect(search).toBeFocused();
    await expect(rows(page)).toHaveCount(5);
    await expect(page.locator("#shelf-count")).toHaveText("5 matches");
    await expect(rows(page).first()).toContainText("Covers Phantom rows");
    await expect(rows(page).first().locator("mark")).toHaveText("Phantom");

    await search.fill("no such lesson");
    await expect(page.locator("#shelf-none")).toContainText(
      "No lesson matches",
    );
    await page.locator("#shelf-none").getByText("Clear search").click();
    await expect(search).toHaveValue("");

    await filter(page, "Learned").click();
    await expect(rows(page)).toHaveCount(inState("learned"));
    await expect(
      page.locator(".lstatus").filter({ hasNotText: "Learned" }),
    ).toHaveCount(0);
    await page.getByLabel("Sort").selectOption({ label: "Title, A to Z" });
    const names = await page.locator(".lname").allTextContents();
    expect(names).toEqual(
      [...names].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
      ),
    );

    // Open one from down the list: the lesson starts at its top, and Back returns to the same place.
    const target = rows(page).nth(20);
    await target.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    expect(before).toBeGreaterThan(200);
    await target.click();
    await expect(page.locator(".overview h1")).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.goBack();
    await expect(filter(page, "Learned")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - before))
      .toBeLessThan(60);
  });
}, 60_000);

test("a search and Select all archive many lessons at once; undo, restore and the overview bring them back or put one away", async () => {
  await withShelf(PHONE, async (page) => {
    const search = page.locator("#shelf-search");
    await search.fill("bread");
    await expect(rows(page)).toHaveCount(5);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Archive", exact: true }),
    ).toBeDisabled();
    await rows(page).first().click();
    await expect(rows(page).first()).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "Select all 5" }).click();
    await page.getByRole("button", { name: "Archive 5 lessons" }).click();
    await expect(page.locator("#shelf-undo")).toContainText(
      "5 lessons archived.",
    );
    // The search still finds them, one tap away.
    await expect(page.locator("#shelf-none")).toContainText("Show 5 in");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(rows(page)).toHaveCount(5);
    await expect(page.locator("#shelf-undo")).toHaveCount(0);

    await page.getByRole("button", { name: "Select", exact: true }).click();
    await rows(page).nth(0).click();
    await rows(page).nth(1).click();
    await page.getByRole("button", { name: "Archive 2 lessons" }).click();
    await expect(rows(page)).toHaveCount(3);

    // It is the account's choice, so a reload keeps it, and so does a new visit with no connection.
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.reload();
    await expect(filter(page, "Archived")).toContainText("2");
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.locator("#shelf-status")).toContainText("offline");
    await expect(filter(page, "Archived")).toContainText("2");
    await expect(
      page.getByRole("button", { name: "Select", exact: true }),
    ).toHaveCount(0);
    await page.context().setOffline(false);
    await page.reload();

    await filter(page, "Archived").click();
    await expect(rows(page)).toHaveCount(2);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("button", { name: "Archive" })).toBeVisible();
    await page.getByRole("button", { name: "Archive" }).click();
    await expect(page.locator("#shelf-undo")).toContainText(
      "1 lesson archived.",
    );
    await expect(rows(page)).toHaveCount(2);
  });
}, 60_000);

test("tags narrow the shelf, are changed on many lessons or one, and an agent's change shows after a refresh", async () => {
  await withShelf(PHONE, async (page, origin) => {
    const tag = (name: string) =>
      page.locator("#shelf-tags .filter").filter({ hasText: name });
    const withTag = (name: string) =>
      made.filter((lesson) => lesson.tags.includes(name)).length;
    await expect(tag("#databases")).toContainText(String(withTag("databases")));
    await tag("#databases").click();
    await expect(rows(page)).toHaveCount(withTag("databases"));
    await expect(filter(page, "All").first()).toContainText(
      String(withTag("databases")),
    );
    await page.reload();
    await expect(tag("#databases")).toHaveAttribute("aria-pressed", "true");
    await tag("#databases").click();
    await expect(tag("#databases")).toHaveAttribute("aria-pressed", "false");

    // Two lessons with nothing in common get a new tag, one spelling whatever is typed.
    const search = page.locator("#shelf-search");
    await search.fill("bread");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await rows(page).nth(0).click();
    await rows(page).nth(1).click();
    const tags = page.getByRole("button", { name: "Tags", exact: true });
    await tags.click();
    const sheet = page.getByRole("dialog", { name: "Tags for 2 lessons" });
    const box = (name: string) => sheet.getByRole("checkbox", { name });
    await expect(box("#cooking")).toHaveAttribute("aria-checked", "true");
    await sheet.getByLabel("New tag").fill("not, a tag");
    await sheet.getByRole("button", { name: "Add" }).click();
    await expect(sheet.getByRole("alert")).toContainText("A tag starts with");
    await sheet.getByLabel("New tag").fill("#Weekend Baking");
    await sheet.getByLabel("New tag").press("Enter");
    await expect(box("#weekend-baking")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(sheet.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(tags).toBeFocused();
    await expect(page.locator(".ltag")).toContainText(["#weekend-baking"]);

    // With a third lesson chosen the tag is on some of them, and a tap completes it.
    await rows(page).nth(2).click();
    await tags.click();
    const three = page.getByRole("dialog", { name: "Tags for 3 lessons" });
    const some = three.getByRole("checkbox", { name: "#weekend-baking" });
    await expect(some).toHaveAttribute("aria-checked", "mixed");
    await expect(some).toContainText("2 of 3");
    await some.click();
    await expect(some).toHaveAttribute("aria-checked", "true");
    await three.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await search.fill("#weekend");
    await expect(rows(page)).toHaveCount(3);

    // One lesson, from its own page. Taking a tag off its last lesson takes it off the shelf.
    await rows(page).first().click();
    await expect(page.locator(".lessontags")).toContainText("#weekend-baking");
    await page.getByRole("button", { name: "Edit tags" }).click();
    const one = page.getByRole("dialog", { name: "Tags for this lesson" });
    await one.getByRole("checkbox", { name: "#weekend-baking" }).click();
    await expect(page.locator(".lessontags")).not.toContainText("#weekend");
    await one.getByRole("button", { name: "Close" }).click();
    await page.goBack();
    await expect(rows(page)).toHaveCount(2);
    await search.fill("");

    // Another writer, as an agent is, files everything under one tag.
    const status = await page.evaluate(async () => {
      const shelf = (await (await fetch("/api/v1/shelf")).json()) as {
        lessons: Array<{ lessonId: string }>;
      };
      const lessonIds = shelf.lessons.map((lesson) => lesson.lessonId);
      const response = await fetch("/api/v1/shelf/tags", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lessonIds, add: ["tokio"] }),
      });
      return response.status;
    });
    expect(status).toBe(200);
    await page.getByRole("button", { name: "Refresh shelf" }).click();
    await expect(tag("#tokio")).toContainText(String(COUNT + 1));

    // A server that refuses changes nothing, and the sheet says why.
    await page.route("**/api/v1/shelf/tags", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify({ detail: "The request could not be completed." }),
      }),
    );
    await page.goto(`${origin}/`);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Edit tags" }).click();
    await one.getByRole("checkbox", { name: "#tokio" }).click();
    await expect(one.getByRole("alert")).toHaveText(
      "Could not change the tags. The request could not be completed.",
    );
    await expect(one.getByRole("checkbox", { name: "#tokio" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
}, 60_000);

test("Syncing shows while a sync runs, then Synced says so and leaves until the next one", async () => {
  await withShelf(PHONE, async (page) => {
    const status = page.locator("#sync-status");
    await expect(status).toHaveText("Synced");
    await expect(status).toBeVisible();
    await expect(status).toBeHidden({ timeout: 5000 });
    // Drawing the shelf again sends nothing, so it says nothing.
    await filter(page, "Learned").click();
    await page.waitForTimeout(500);
    await expect(status).toBeHidden();

    await page.getByRole("button", { name: "Refresh shelf" }).click();
    await expect(status).toBeVisible();
    await expect(status).toHaveText("Syncing");
    expect(
      await status.evaluate(
        (element) => getComputedStyle(element).animationName,
      ),
    ).toBe("shimmer");
    await expect(status).toHaveText("Synced");
    await expect(status).toBeHidden({ timeout: 5000 });
  });
}, 60_000);

test("a refused archive changes nothing and says why", async () => {
  await withShelf(PHONE, async (page) => {
    await page.route("**/api/v1/shelf/archive", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify({ detail: "The request could not be completed." }),
      }),
    );
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await rows(page).first().click();
    await page.getByRole("button", { name: "Archive 1 lesson" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not archive. The request could not be completed.",
    );
    await expect(filter(page, "Archived")).toHaveCount(0);
    // The ticks stay, so trying again is one tap.
    await expect(rows(page).first()).toHaveAttribute("aria-checked", "true");
  });
}, 60_000);

test("the shelf works from the keyboard", async () => {
  await withShelf({ viewport: { width: 1280, height: 900 } }, async (page) => {
    await page.keyboard.press("/");
    const search = page.locator("#shelf-search");
    await expect(search).toBeFocused();
    await page.keyboard.type("aperture");
    await expect(rows(page)).toHaveCount(5);
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    // The filter that was pressed keeps the focus although the row of filters was redrawn.
    const learned = filter(page, "Learned");
    await learned.focus();
    await page.keyboard.press("Enter");
    await expect(learned).toHaveAttribute("aria-pressed", "true");
    await expect(learned).toBeFocused();
    const select = page.getByRole("button", { name: "Select", exact: true });
    await select.focus();
    await page.keyboard.press("Enter");
    await rows(page).first().focus();
    await page.keyboard.press("Space");
    await expect(rows(page).first()).toHaveAttribute("aria-checked", "true");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".selectbar")).toHaveCount(0);
  });
}, 60_000);

test("every control can be hit in a 44px square, however small it looks, and words sit in the middle of their buttons", async () => {
  await withShelf(PHONE, async (page) => {
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await rows(page).first().click();
    /** What is wrong with the controls on screen inside `scope`: a finger that misses, or words off the middle. */
    const faults = (scope: string) =>
      page.evaluate((within) => {
        const found: string[] = [];
        for (const control of document.querySelectorAll(
          `${within} :is(button, select)`,
        )) {
          // A list cuts off its last row at the edge; nobody taps that half.
          control.scrollIntoView({ block: "center", inline: "center" });
          const box = control.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const y = box.top + box.height / 2;
          if (!box.width || document.elementFromPoint(x, y) === null) continue;
          if (!control.contains(document.elementFromPoint(x, y))) continue;
          const name = control.textContent?.trim().slice(0, 30);
          // One pixel inside the square, so a shared edge belongs to nobody.
          for (const reach of [-21, 21]) {
            if (!control.contains(document.elementFromPoint(x, y + reach))) {
              found.push(`${name}: missed at ${reach}px`);
            }
          }
          if (box.width < 38) found.push(`${name}: ${box.width}px wide`);
          if (!control.matches(".go, .textbtn, .filter")) continue;
          const words = document.createRange();
          words.selectNodeContents(control);
          const line = words.getBoundingClientRect();
          const off = line.top + line.height / 2 - y;
          if (Math.abs(off) > 0.75)
            found.push(`${name}: words off by ${off}px`);
        }
        return found;
      }, scope);
    expect(await faults(".shelf")).toEqual([]);
    await page.getByRole("button", { name: "Tags", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await faults(".tagsheet")).toEqual([]);
  });
}, 60_000);
