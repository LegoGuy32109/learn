// An agent deletes lessons while a phone has one of them open and cached: the phone learns it on its
// next refresh, keeps the progress, and the learner restores one lesson, then the rest together.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import { authoredLesson, DEMO_LESSON } from "../support/demo-lesson.ts";
import { sessionCookie } from "../support/made-up-library.ts";

test("lessons an agent deleted wait in Deleted, and the learner brings them back with their progress", async () => {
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
    const tab = (name: string) =>
      page.locator(".filter").filter({ hasText: name });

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
    await expect(page.locator("#shelf-none")).toBeVisible();
    await page.getByRole("button", { name: "Show 3 in Deleted" }).click();
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("by <b>claude-code</b>");
    // Nothing takes it for a lesson that only this device has.
    await expect(page.locator("#sync-status")).not.toContainText("failed");

    // Its learning URL says where it went.
    await page.goto(`${origin}/learn/${ids[0]}`);
    await expect(page.getByText("This lesson was deleted.")).toBeVisible();
    await page.goto(`${origin}/`);

    await tab("Deleted").click();
    await rows
      .filter({ hasText: String(DEMO_LESSON.title) })
      .getByRole("button", { name: /^Restore/ })
      .click();
    await expect(page.locator("#shelf-restored")).toHaveText(
      "1 lesson restored.",
    );
    await expect(rows).toHaveCount(2);

    await page.getByRole("button", { name: "Select" }).click();
    await expect(page.getByRole("button", { name: "Tags" })).toHaveCount(0);
    await page.getByRole("button", { name: "Select all 2" }).click();
    await page.getByRole("button", { name: "Restore 2 lessons" }).click();
    await expect(page.locator("#shelf-restored")).toHaveText(
      "2 lessons restored.",
    );
    // Three lessons and nothing put away need no filters, so the shelf shows them all again.
    await expect(tab("Deleted")).toHaveCount(0);
    await expect(rows).toHaveCount(3);
    await expect(
      rows.filter({ hasText: String(DEMO_LESSON.title) }),
    ).toContainText("In progress");
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}, 60_000);
