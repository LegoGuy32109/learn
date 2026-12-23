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

test("the shelf works from the keyboard, and every control is big enough to tap", async () => {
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
    const small = await page
      .locator(".shelf button:visible, .shelf select:visible")
      .evaluateAll((controls) =>
        controls
          .filter((control) => {
            const { width, height } = control.getBoundingClientRect();
            return Math.min(width, height) < 44;
          })
          .map((control) => control.outerHTML.slice(0, 120)),
      );
    expect(small).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.locator(".selectbar")).toHaveCount(0);
  });
}, 60_000);
