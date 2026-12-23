// A learner makes a label in Settings and copies its prompt; an agent follows that prompt with nothing
// but the request in it; the learner replaces the label and turns it off, and the agent stops.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";

test("a label made in Settings works for an agent until it is replaced or turned off", async () => {
  const dependencies = await fixtureDependencies();
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`${origin}/settings`);
    // A guest has no account an agent could work in.
    await expect(
      page.getByRole("heading", { name: "Appearance" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Agents" })).toHaveCount(0);

    const issued = await dependencies.sessions.issue(new Request(origin), {
      accountId: FIXTURE_ACCOUNT.id,
      displayName: FIXTURE_ACCOUNT.displayName,
    });
    const [name, ...value] = issued.split(";")[0].split("=");
    await context.addCookies([{ name, value: value.join("="), url: origin }]);
    await page.reload();

    const field = page.getByRole("textbox", { name: "Name for a new label" });
    await field.fill("<b>ChatGPT</b>");
    await field.press("Enter");
    const row = page.locator("[data-label]");
    await expect(row).toHaveCount(1);
    await expect(row.locator("strong")).toHaveText("<b>ChatGPT</b>");
    await expect(field).toHaveValue("");
    const copy = page.getByRole("button", { name: /^Copy the prompt/ });
    await expect(copy).toBeFocused();
    await copy.click();
    await expect(copy).toHaveText("Copied");
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    await expect(page.locator(".prompt-text")).toHaveText(prompt);

    /** What an agent does with the prompt: run its request, then one more with the same label. */
    const agent = async (text: string) => {
      const [, url, header] = text.match(/curl -s (\S+) -H "([^"]+)"/)!;
      const [key, phrase] = header.split(": ");
      const headers = { [key]: phrase };
      const guide = await (await fetch(url, { headers })).text();
      const shelf = await fetch(`${origin}/api/v1/shelf`, { headers });
      return guide.includes("Your label works") && shelf.ok;
    };
    const status = async (text: string) => {
      const phrase = text.match(/x-learn-label: ([^"]+)"/)![1];
      const reply = await fetch(`${origin}/api/v1/shelf`, {
        headers: { "x-learn-label": phrase },
      });
      return reply.status;
    };
    expect(await agent(prompt)).toBe(true);
    expect(await status(prompt)).toBe(200);

    // Cancel changes nothing. Replace keeps the name and stops the old prompt.
    await page.getByRole("button", { name: "Replace" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await status(prompt)).toBe(200);
    await page.getByRole("button", { name: "Replace" }).click();
    await page.getByRole("button", { name: "Replace" }).click();
    await expect(page.locator(".prompt-text")).not.toHaveText(prompt);
    const next = (await page.locator(".prompt-text").textContent())!;
    expect(await status(prompt)).toBe(401);
    expect(await status(next)).toBe(200);

    // A theme change draws Settings again; what was open stays open.
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator(".prompt-text")).toHaveText(next);
    // The page never scrolls sideways, whatever the prompt holds.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // The agent deletes the only lesson. The label is turned off, and its changes are undone after that.
    const lessonId = String(DEMO_LESSON.lessonId);
    const deleted = await fetch(`${origin}/api/v1/lessons/${lessonId}`, {
      method: "DELETE",
      headers: {
        "x-learn-label": next.match(/x-learn-label: ([^"]+)"/)![1],
        "x-learn-agent": "claude-code",
      },
    });
    expect(deleted.status).toBe(200);
    await page.getByRole("button", { name: "Turn off" }).click();
    await page.getByRole("button", { name: "Turn off" }).click();
    expect(await status(next)).toBe(401);
    await expect(
      page.getByRole("heading", { name: "Turned off" }),
    ).toBeVisible();
    await expect(row).toHaveCount(1);
    await page.getByRole("button", { name: /^Undo changes/ }).click();
    await expect(page.locator(".changed li")).toHaveText(
      `${DEMO_LESSON.title} deleted by claude-code`,
    );
    await page.getByLabel("Changes from").selectOption("the last hour");
    await expect(page.locator(".changed li")).toHaveCount(1);
    await page.getByRole("button", { name: "Undo in 1 lesson" }).click();
    await expect(
      page.getByText("1 lesson is back to how it was.").first(),
    ).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.getByRole("button", { name: "Back to shelf" }).click();
    await expect(page.locator(".lesson[data-lesson]")).toHaveCount(1);
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
