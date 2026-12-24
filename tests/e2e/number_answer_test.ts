// A number question on a phone viewport: nothing and a word are asked for again, and only a number
// counts as an answer.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import { app } from "../../src/app.ts";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { answerCorrectly } from "./support/demo.ts";

test("a word is asked for again, and a number is checked", async () => {
  const server = Bun.serve({ port: 0, fetch: app });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(5000);
    await page.goto(`http://127.0.0.1:${server.port}/learn/${lesson.lessonId}`);
    await page
      .getByRole("button", { name: "Every question", exact: true })
      .click();
    await page.locator(".qhead").waitFor();
    const field = page.locator('#answer[type="number"]');
    for (let step = 0; step < lesson.questions.length; step++) {
      if (await field.count()) break;
      await answerCorrectly(page);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.locator(".qhead").waitFor();
    }
    await expect(field).toBeVisible();
    await expect(page.locator(".hintline")).toContainText(/^Answer/);
    const send = page.getByRole("button", { name: "Answer", exact: true });

    await send.click();
    await page.waitForTimeout(200);
    await expect(page.locator(".verdict")).toHaveCount(0);

    // Chromium takes an "e" (1e3 is a number) and WebKit any letter; neither makes a number here.
    await field.pressSequentially("e");
    await send.click();
    await page.waitForTimeout(200);
    await expect(page.locator(".verdict")).toHaveCount(0);

    await field.fill("");
    await answerCorrectly(page);
    await expect(page.locator(".verdict")).toHaveText("Correct");
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
