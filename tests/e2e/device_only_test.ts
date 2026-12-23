// Archiving a lesson that only this device has, through a real Chromium. A guest studied the demo
// lesson, then an account that does not own it signed in on the same device: the shelf shows the
// lesson, its sync is refused, and the server cannot archive it. Archive asks, then erases it for
// good. A server that does not answer, or an old list, never makes a lesson look erasable.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createApp } from "../../src/app.ts";
import { FIXTURE_OWNER_ID } from "../../src/server/repositories/lessons.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";

const COUNT = 8;
const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
const DESKTOP = { viewport: { width: 1280, height: 900 } };

/** A signed-in browser whose device holds the demo lesson, with progress, and whose account does not. */
async function withDeviceOnlyLesson(
  options: Parameters<
    Awaited<ReturnType<typeof chromium.launch>>["newContext"]
  >[0],
  work: (page: Page, origin: string) => Promise<void>,
) {
  const dependencies = await madeUpLibrary(COUNT, "somebody-else");
  // A guest is shown the demo lesson. Whoever signs in is only ever given lessons of their own.
  const featured = dependencies.lessons.featured.bind(dependencies.lessons);
  dependencies.lessons.featured = (accountId) =>
    accountId === FIXTURE_OWNER_ID
      ? Promise.resolve(DEMO_LESSON)
      : featured(accountId);
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  try {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await page.getByRole("button", { name: "Every question" }).click();
    await expect(page.locator(".shell")).toBeVisible();
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await page.getByRole("button", { name: "Start lesson" }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect.poll(async () => (await traces(page)).length).toBe(7);
    // From here on the server knows nothing of the lesson, as after a move to another database.
    const { lessons } = dependencies;
    const learnable = lessons.learnableRevision.bind(lessons);
    lessons.learnableRevision = (accountId, revisionId) =>
      revisionId === DEMO_LESSON.revisionId
        ? Promise.resolve(null)
        : learnable(accountId, revisionId);
    await context.addCookies([await sessionCookie(dependencies, origin)]);
    await page.goto(`${origin}/`);
    await expect(lesson(page)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(COUNT + 1);
    await work(page, origin);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

const rows = (page: Page) => page.locator(".lesson[data-lesson]");
const lesson = (page: Page, id = DEMO_LESSON.lessonId) =>
  page.locator(`.lesson[data-lesson="${id}"]`);
const question = (page: Page) => page.getByRole("alertdialog");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** The stores that still name the lesson or its revision anywhere. */
async function traces(page: Page, ids: string[] = demoIds) {
  return await page.evaluate(
    (wanted) =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("learn-local-v1");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const names = [...db.objectStoreNames];
          const transaction = db.transaction(names, "readonly");
          const found: string[] = [];
          for (const name of names) {
            const all = transaction.objectStore(name).getAll();
            all.onsuccess = () => {
              const text = JSON.stringify(all.result);
              if (wanted.some((id) => text.includes(id))) found.push(name);
            };
          }
          transaction.oncomplete = () => {
            db.close();
            resolve(found.sort());
          };
        };
      }),
    ids,
  );
}
const demoIds = [DEMO_LESSON.lessonId, DEMO_LESSON.revisionId];

/** Open the demo lesson from the shelf and press Archive there. */
async function archiveFromOverview(page: Page) {
  await lesson(page).click();
  await button(page, "Archive").click();
}

test("Archive deletes a lesson the server does not have, after a question, and it never comes back", async () => {
  await withDeviceOnlyLesson(PHONE, async (page, origin) => {
    // What the learner sees first: the server refuses its progress.
    await expect(page.locator("#sync-status")).toHaveText("Sync failed");

    // Another lesson with progress, which must keep every record.
    const other = rows(page).filter({ hasText: "Bread hydration" });
    const otherId = String(await other.getAttribute("data-lesson"));
    await other.click();
    await page.getByRole("button", { name: /Start lesson|Resume/ }).click();
    await expect(page.locator(".shell")).toBeVisible();
    await page.goto(`${origin}/`);
    const kept = await traces(page, [otherId]);
    expect(kept).toContain("lessons");

    await archiveFromOverview(page);
    await expect(question(page)).toContainText("Delete this lesson for good?");
    await expect(question(page)).toContainText(DEMO_LESSON.title);
    await expect(question(page)).toContainText("It isn't on the server");
    await expect(question(page)).toContainText("only copy is on this device");
    await expect(question(page)).toContainText("can't be undone");
    // The safe answer has the focus, and both answers fit a finger.
    await expect(button(page, "Keep it")).toBeFocused();
    const missed = await question(page).evaluate(
      (sheet) =>
        [...sheet.querySelectorAll("button")].filter((control) => {
          const box = control.getBoundingClientRect();
          return [-21, 21].some(
            (reach) =>
              !control.contains(
                document.elementFromPoint(
                  box.left + box.width / 2,
                  box.top + box.height / 2 + reach,
                ),
              ),
          );
        }).length,
    );
    expect(missed).toBe(0);

    await button(page, "Keep it").click();
    await expect(question(page)).toHaveCount(0);
    await expect(lesson(page)).toHaveCount(1);
    expect(await traces(page)).toContain("learning_events");
    // A tap outside the question is a no as well.
    await archiveFromOverview(page);
    await expect(question(page)).toBeVisible();
    await page.touchscreen.tap(195, 60);
    await expect(question(page)).toHaveCount(0);
    await expect(lesson(page)).toHaveCount(1);

    await archiveFromOverview(page);
    await button(page, "Delete for good").click();
    await expect(page.locator("#shelf-erased")).toHaveText(
      "1 lesson deleted from this device.",
    );
    await expect(rows(page)).toHaveCount(COUNT);
    await expect(lesson(page)).toHaveCount(0);
    await expect(button(page, "Undo")).toHaveCount(0);
    expect(await traces(page)).toEqual([]);
    expect(await traces(page, [otherId])).toEqual(kept);
    await expect(page.locator("#sync-status")).toHaveText("Synced");

    // Not with the next page, not from a visit to its address, and not offline.
    await page.reload();
    await expect(rows(page)).toHaveCount(COUNT);
    await expect(page.locator("#sync-status")).toHaveText("Synced");
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await expect(page.locator(".prompt")).toContainText("not on your shelf");
    await page.goto(`${origin}/`);
    await expect(rows(page)).toHaveCount(COUNT);
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.locator("#shelf-status")).toContainText("offline");
    await expect(rows(page)).toHaveCount(COUNT);
    expect(await traces(page)).toEqual([]);
  });
}, 90_000);

test("without the server's answer nothing can be deleted, before the question or after it", async () => {
  await withDeviceOnlyLesson(PHONE, async (page) => {
    const before = await traces(page);
    const quiet = "**/api/v1/shelf";
    for (const answer of ["none", "error"]) {
      await page.route(quiet, (route) =>
        answer === "none"
          ? route.abort()
          : route.fulfill({ status: 500, body: "{}" }),
      );
      await archiveFromOverview(page);
      await expect(page.getByRole("alert")).toContainText("Could not archive.");
      await expect(question(page)).toHaveCount(0);
      await expect(lesson(page)).toHaveCount(1);
      // Until the server answers again, the lesson does not even offer it.
      await lesson(page).click();
      await expect(page.locator(".overview h1")).toBeVisible();
      await expect(button(page, "Archive")).toHaveCount(0);
      await page.goBack();
      await page.unroute(quiet);
      await page.getByRole("button", { name: "Refresh shelf" }).click();
      await expect(page.locator("#shelf-status")).toHaveCount(0);
    }

    await archiveFromOverview(page);
    await expect(question(page)).toBeVisible();
    await page.route(quiet, (route) => route.abort());
    await button(page, "Delete for good").click();
    await expect(page.getByRole("alert")).toContainText("Nothing was deleted.");
    await expect(lesson(page)).toHaveCount(1);
    expect(await traces(page)).toEqual(expect.arrayContaining(["lessons"]));
    expect((await traces(page)).length).toBeGreaterThanOrEqual(
      before.length - 1,
    );
  });
}, 90_000);

test("a lesson that an old list lacks is archived like any other, with no question", async () => {
  await withDeviceOnlyLesson(PHONE, async (page) => {
    const other = rows(page).filter({ hasText: "Bread hydration" });
    const id = String(await other.getAttribute("data-lesson"));
    await other.click();
    await expect(page.locator(".overview h1")).toBeVisible();
    await page.goBack();
    await page.route("**/api/v1/shelf", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        lessons: Array<{ lessonId: string }>;
      };
      await route.fulfill({
        response,
        json: {
          ...body,
          lessons: body.lessons.filter(({ lessonId }) => lessonId !== id),
        },
      });
    });
    await page.reload();
    await expect(lesson(page, id)).toHaveCount(1);
    await expect(lesson(page, id).locator(".ltag")).toHaveCount(0);
    await page.unroute("**/api/v1/shelf");
    await lesson(page, id).click();
    await button(page, "Archive").click();
    await expect(page.locator("#shelf-undo")).toContainText(
      "1 lesson archived.",
    );
    await expect(question(page)).toHaveCount(0);
    expect(await traces(page, [id])).toContain("lessons");
  });
}, 60_000);

test("a mixed selection archives what the server has and asks about the rest, from the keyboard", async () => {
  await withDeviceOnlyLesson(DESKTOP, async (page) => {
    /** Tick a row the way a keyboard does. */
    const tick = async (row: ReturnType<typeof rows>) => {
      await row.focus();
      await page.keyboard.press("Space");
      await expect(row).toHaveAttribute("aria-checked", "true");
    };
    await button(page, "Select").focus();
    await page.keyboard.press("Enter");
    await tick(lesson(page));
    await tick(rows(page).filter({ hasText: "Bread hydration" }));
    await tick(rows(page).filter({ hasText: "What a lens aperture" }));
    await button(page, "Archive 3 lessons").focus();
    await page.keyboard.press("Enter");

    await expect(question(page).getByRole("listitem")).toHaveText([
      DEMO_LESSON.title,
    ]);
    await expect(page.locator("#shelf-undo")).toContainText(
      "2 lessons archived.",
    );
    await expect(rows(page)).toHaveCount(COUNT - 1);
    // Escape keeps the lesson, ticked, one key away from the same question.
    await page.keyboard.press("Escape");
    await expect(question(page)).toHaveCount(0);
    await expect(lesson(page)).toHaveAttribute("aria-checked", "true");
    await expect(button(page, "Archive 1 lesson")).toBeFocused();
    await button(page, "Done").click();
    await page.getByRole("button", { name: /^Archived/ }).click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole("button", { name: /^All/ }).click();

    // Again, and this time the answer is yes: the undo of the archive stays on offer beside it.
    await button(page, "Select").click();
    await tick(lesson(page));
    await tick(rows(page).filter({ hasText: "Isolation levels" }));
    await button(page, "Archive 2 lessons").click();
    await expect(button(page, "Keep it")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button(page, "Delete for good")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#shelf-erased")).toBeVisible();
    await expect(page.locator(".selectbar")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(COUNT - 3);
    expect(await traces(page)).toEqual([]);
    await button(page, "Undo").click();
    await expect(rows(page)).toHaveCount(COUNT - 2);
    await expect(lesson(page)).toHaveCount(0);
  });
}, 60_000);
