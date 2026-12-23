// Two learners in one browser never see each other's lessons, and one of them deletes their account:
// it takes a typed word, clears what the device kept of it, and leaves the other learner's alone.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { PasskeyService } from "../../src/server/identity/passkeys.ts";
import {
  HmacSessionCookies,
  randomSessionKey,
} from "../../src/server/identity/sessions.ts";
import { MemoryAccountRepository } from "../../src/server/repositories/accounts.ts";
import { MemoryIdentityRepository } from "../../src/server/repositories/identity.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { openFirstCard, readCards } from "./support/demo.ts";

const SAM = { id: "sam", displayName: "Sam" };

test("two learners share a browser, and one deletes their account", async () => {
  const identity = new MemoryIdentityRepository([FIXTURE_ACCOUNT, SAM]);
  const dependencies = {
    ...(await fixtureDependencies()),
    accounts: new MemoryAccountRepository([identity]),
    sessions: new HmacSessionCookies(
      randomSessionKey(),
      Date.now,
      (account, passkey) => identity.sessionStands(account, passkey),
    ),
    passkeys: new PasskeyService(identity),
    guests: "closed" as const,
  };
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const signIn = async (account: typeof SAM) => {
      const issued = await dependencies.sessions.issue(new Request(origin), {
        accountId: account.id,
        displayName: account.displayName,
      });
      const [name, ...value] = issued.split(";")[0].split("=");
      await context.addCookies([{ name, value: value.join("="), url: origin }]);
    };
    const lesson = page.getByRole("button", {
      name: new RegExp(DEMO_LESSON.title),
    });

    await signIn(FIXTURE_ACCOUNT);
    await openFirstCard(page, origin);
    await readCards(page, 1);
    await page.goto(`${origin}/`);
    await expect(lesson).toBeVisible();
    await expect(page.locator(".lstatus").first()).toHaveText(/In progress/);

    await signIn(SAM);
    await page.goto(`${origin}/`);
    await expect(page.locator("#app")).not.toBeEmpty();
    await expect(page.locator("#sync-status")).toBeAttached();
    await expect(lesson).toHaveCount(0);
    await page.goto(`${origin}/learn/${DEMO_LESSON.lessonId}`);
    await expect(
      page.getByText("This lesson is not on your shelf."),
    ).toBeVisible();

    await page.goto(`${origin}/settings`);
    const ask = page.getByRole("button", { name: "Delete my account" });
    await ask.click();
    const word = page.getByLabel("Type delete to confirm");
    await expect(word).toBeFocused();
    const yes = page.getByRole("button", { name: "Delete for good" });
    await expect(yes).toBeDisabled();
    await word.fill("del");
    await word.press("Enter");
    await expect(yes).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toBeFocused();
    expect(await identity.account(SAM.id)).not.toBeNull();

    await ask.click();
    await expect(word).toHaveValue("");
    await word.fill("Delete ");
    await yes.click();
    await expect(page.getByText("Your account is deleted.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create account" }),
    ).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    expect(await identity.account(SAM.id)).toBeNull();
    expect(await context.cookies()).toEqual([]);

    // What the other learner had on this device is still here.
    await signIn(FIXTURE_ACCOUNT);
    await page.goto(`${origin}/`);
    await expect(lesson).toBeVisible();
    await expect(page.locator(".lstatus").first()).toHaveText(/In progress/);
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
