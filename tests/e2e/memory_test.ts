// The page Memory on a phone: what an agent noted, the learner's edit that no agent can change, a
// change made while the learner types, and a delete that takes every wording.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import type { NoteReply } from "../../src/shared/api/v1.d.ts";
import { sessionCookie } from "../support/made-up-library.ts";
import { readJson } from "../support/json.ts";

test("the learner reads, edits and deletes what agents noted", async () => {
  const dependencies = await fixtureDependencies();
  const phrase = newPhrase();
  await dependencies.agents.createLabel(FIXTURE_ACCOUNT.id, "ChatGPT", phrase);
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];
  const agent = (method: string, path: string, note?: object) =>
    fetch(`${origin}/api/v1/memory${path}`, {
      method,
      headers: {
        "x-learn-label": phrase,
        "x-learn-agent": "<b>claude-code</b>",
        "content-type": "application/json",
      },
      body: note && JSON.stringify({ basis: "inferred", ...note }),
    });
  const save = async (body: string, kind = "known") => {
    const saved = await agent("POST", "", { kind, topic: "http", body });
    expect(saved.status).toBe(201);
    return await readJson<NoteReply>(saved);
  };
  try {
    await save("Wants to run a CDN.", "goal");
    const ages = await save("Knows <i>ages</i>.");
    const retired = await save("Likes puns.", "preference");
    expect((await agent("DELETE", `/${retired.id}`)).status).toBe(204);

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await context.addCookies([await sessionCookie(dependencies, origin)]);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error: Error) => errors.push(error.message));
    const press = (name: string | RegExp) =>
      page.getByRole("button", { name }).click();
    const row = (id: string) => page.locator(`[data-note="${id}"]`);
    const said = page.locator("#notes-said");

    await page.goto(`${origin}/settings`);
    await press("Open memory");
    await expect(page).toHaveURL(`${origin}/memory`);
    await expect(page.locator(".notegroup h2")).toHaveText([
      "Your goals",
      "What you know",
    ]);
    await expect(row(ages.id)).toContainText("Knows <i>ages</i>.");
    await expect(row(ages.id)).toContainText(
      "Guess #http · <b>claude-code</b>, through ChatGPT",
    );
    await expect(page.getByText("Likes puns.")).toBeHidden();
    await page.getByText("1 retired note").click();
    await expect(page.getByText("Likes puns.")).toBeVisible();

    // An agent replaces the wording while the learner types. Nothing typed is lost.
    await press(/^Edit: Knows/);
    const field = page.getByLabel("The note in your words");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Knows <i>ages</i>.");
    await field.fill("I know ages.");
    const change = { kind: "known", topic: "http", body: "Knows little." };
    const at = `/${ages.id}?base=${ages.wordingId}`;
    expect((await agent("PUT", at, change)).status).toBe(200);
    await press("Save");
    await expect(page.locator(".notice.bad")).toContainText("An agent changed");
    await expect(field).toHaveValue("I know ages.");
    await press("Save");
    await expect(said).toHaveText("Note saved.");
    await expect(row(ages.id)).toContainText("Your own words");
    await row(ages.id).getByText("2 earlier wordings").click();
    await expect(row(ages.id)).toContainText("Knows little.");
    expect((await agent("DELETE", `/${ages.id}`)).status).toBe(409);

    // Deleting asks first.
    await press(/^Delete: I know/);
    await press("Keep it");
    await expect(
      page.getByRole("button", { name: /^Delete: I know/ }),
    ).toBeFocused();
    await press(/^Delete: I know/);
    await expect(page.locator(".ask")).toContainText("earlier wordings");
    await page.locator('[data-action="erase"]').click();
    await expect(said).toHaveText("Note deleted.");
    await expect(row(ages.id)).toHaveCount(0);

    // Without a connection the page says so, and it opens by its own address.
    await page.goto(`${origin}/memory`);
    await expect(page.locator(".notes > li").first()).toBeVisible();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.setOffline(true);
    await press("Back to settings");
    await press("Open memory");
    await expect(page.locator(".notice.bad")).toContainText("No connection");
    await context.setOffline(false);
    await press("Try again");
    await expect(page.locator(".notegroup h2")).toHaveText(["Your goals"]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
