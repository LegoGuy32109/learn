// An agent deletes lessons while a phone has one of them cached: the phone learns it on its next
// refresh and keeps the progress. The learner restores one on the page of deleted lessons, and
// deletes others for good there and from the archive. Another device then drops its copy.
import { test } from "bun:test";
import { chromium, expect, type Page } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import { authoredLesson, DEMO_LESSON } from "../support/demo-lesson.ts";
import { madeUpLibrary, sessionCookie } from "../support/made-up-library.ts";

test("deleted lessons wait on their own page, and the learner restores them there with their progress", async () => {
  const dependencies = await fixtureDependencies();
  const me = FIXTURE_ACCOUNT.id;
  const ids = [String(DEMO_LESSON.lessonId)];
  for (const title of ["Second lesson", "Third lesson"]) {
    const resolved = await resolveLesson(authoredLesson(title));
    if (!resolved.valid) throw new Error("The test lesson is not valid");
    ids.push((await dependencies.lessons.createLesson(me, resolved)).lessonId);
  }
  const label = await dependencies.agents.createLabel(me, "Test", newPhrase());
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await context.addCookies([await sessionCookie(dependencies, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error: Error) => errors.push(error.message));
    const rows = page.locator(".lesson[data-lesson]");
    const row = (id: string) => page.locator(`.lesson[data-lesson="${id}"]`);
    const said = page.locator("#deleted-said");

    // Start the demo lesson, so this device holds its content and some progress.
    await page.goto(`${origin}/learn/${ids[0]}`);
    await page.getByRole("button", { name: "Start lesson" }).click();
    await expect(page.locator(".region")).toBeVisible();
    await page.goto(`${origin}/`);
    await expect(rows).toHaveCount(3);

    for (const id of ids) {
      const reply = await fetch(`${origin}/api/v1/lessons/${id}`, {
        method: "DELETE",
        headers: {
          "x-learn-label": label!.phrase,
          "x-learn-agent": "<b>claude-code</b>",
        },
      });
      expect(reply.status).toBe(200);
    }
    await page.getByRole("button", { name: "Refresh shelf" }).click();
    await expect(page.locator("#shelf-empty")).toBeVisible();
    // Nothing takes the cached one for a lesson that only this device has.
    await expect(page.locator("#sync-status")).not.toContainText("failed");

    // Its learning URL says where it went.
    await page.goto(`${origin}/learn/${ids[0]}`);
    await expect(page.getByText("This lesson was deleted.")).toBeVisible();

    await page.goto(`${origin}/settings`);
    await page.getByRole("button", { name: "Open deleted lessons" }).click();
    await expect(page).toHaveURL(`${origin}/deleted`);
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("by <b>claude-code</b>");
    await row(ids[0])
      .getByRole("button", { name: /^Restore/ })
      .click();
    await expect(said).toHaveText("1 lesson restored.");
    await expect(rows).toHaveCount(2);

    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: "Select all 2" }).click();
    await page.getByRole("button", { name: "Restore 2 lessons" }).click();
    await expect(said).toHaveText("2 lessons restored.");
    await expect(page.locator("#deleted-none")).toBeVisible();

    // Opened by its address, the page also leads back: to Settings, and from there to the shelf.
    await page.goto(`${origin}/deleted`);
    await page.getByRole("button", { name: "Back to settings" }).click();
    await page.getByRole("button", { name: "Back to shelf" }).click();
    await expect(rows).toHaveCount(3);
    await expect(row(ids[0])).toContainText("In progress");
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}, 60_000);

test("the learner deletes lessons for good from both places, and another device drops its copy", async () => {
  const dependencies = await madeUpLibrary(8);
  const me = FIXTURE_ACCOUNT.id;
  const shelf = await dependencies.lessons.shelf(me);
  const ids = shelf.map(({ lessonId }) => lessonId);
  // The first one is started already; the other device starts its own.
  const [, one, two, three, four, five, six] = ids;
  const without = (...gone: string[]) =>
    new Set(ids.filter((id) => !gone.includes(id)));
  await dependencies.lessons.setArchived(me, [one, two, three], true);
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  try {
    const open = async (options: Parameters<typeof browser.newContext>[0]) => {
      const context = await browser.newContext(options);
      await context.addCookies([await sessionCookie(dependencies, origin)]);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror", (error: Error) => errors.push(error.message));
      return page;
    };
    const page = await open({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const other = await open({ viewport: { width: 1280, height: 900 } });
    const rows = page.locator(".lesson[data-lesson]");
    const row = (id: string) => page.locator(`.lesson[data-lesson="${id}"]`);
    const question = page.getByRole("alertdialog");
    const forGood = question.getByRole("button", { name: "Delete for good" });
    const press = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    const left = async () =>
      new Set([
        ...(await dependencies.lessons.shelf(me)).map(
          ({ lessonId }) => lessonId,
        ),
        ...(await dependencies.lessons.deletedLessons(me)).map(
          ({ lessonId }) => lessonId,
        ),
      ]);

    // The other device has one of them open, with progress.
    await other.goto(`${origin}/learn/${one}`);
    await other.getByRole("button", { name: "Start lesson" }).click();
    await expect(other.locator(".region")).toBeVisible();

    // From the archive: one, after a question whose safe answer has the focus.
    await page.goto(`${origin}/`);
    await expect(page.locator(".filter", { hasText: "Deleted" })).toHaveCount(
      0,
    );
    await page.locator(".filter", { hasText: "Archived" }).click();
    await expect(rows).toHaveCount(3);
    await press("Select");
    await row(one).click();
    await press("Delete 1 lesson for good");
    await expect(question).toContainText("your progress and comments in it");
    await expect(
      question.getByRole("button", { name: "Keep it" }),
    ).toBeFocused();
    await question.getByRole("button", { name: "Keep it" }).click();
    await expect(rows).toHaveCount(3);
    expect(await left()).toContain(one);
    await press("Delete 1 lesson for good");
    await forGood.click();
    await expect(page.locator("#shelf-erased")).toHaveText(
      "1 lesson deleted for good.",
    );
    await expect(rows).toHaveCount(2);
    expect(await left()).toEqual(without(one));

    // Then every archived lesson, and nothing else.
    await press("Delete all 2 for good");
    await expect(question).toContainText("your progress and comments in them");
    await forGood.click();
    await expect(page.locator("#shelf-erased")).toHaveText(
      "2 lessons deleted for good.",
    );
    expect(await left()).toEqual(without(one, two, three));

    // The other device forgets its copy when it asks for the shelf again.
    expect(await held(other, one)).not.toEqual([]);
    await other.goto(`${origin}/`);
    await expect(other.locator(".lesson[data-lesson]")).not.toHaveCount(0);
    await expect.poll(() => held(other, one)).toEqual([]);
    await other.goto(`${origin}/learn/${one}`);
    await expect(other.locator(".prompt")).toBeVisible();

    // From the page of deleted lessons: the selected one, then all.
    for (const id of [four, five, six]) {
      await dependencies.lessons.deleteLesson(me, id, "claude-code");
    }
    await page.goto(`${origin}/deleted`);
    await expect(rows).toHaveCount(3);
    await press("Select");
    await row(four).click();
    await press("Delete 1 lesson for good");
    await forGood.click();
    await expect(page.locator("#deleted-said")).toHaveText(
      "1 lesson deleted for good.",
    );
    await expect(rows).toHaveCount(2);

    // Without a connection there is nothing to press.
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.locator(".deleted")).toContainText("Connect to restore");
    await expect(page.getByRole("button", { name: /for good/ })).toHaveCount(0);
    await page.context().setOffline(false);
    await page.reload();

    await press("Delete all 2 for good");
    await forGood.click();
    await expect(page.locator("#deleted-none")).toBeVisible();
    expect(await left()).toEqual(without(one, two, three, four, five, six));
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}, 60_000);

/** The stores of a device that still name the lesson. */
async function held(page: Page, lessonId: string) {
  return await page.evaluate(
    (id) =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("learn-local-v1");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction(
            [...db.objectStoreNames],
            "readonly",
          );
          const found: string[] = [];
          for (const name of db.objectStoreNames) {
            const all = transaction.objectStore(name).getAll();
            all.onsuccess = () => {
              if (JSON.stringify(all.result).includes(id)) found.push(name);
            };
          }
          transaction.oncomplete = () => {
            db.close();
            resolve(found);
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    lessonId,
  );
}
