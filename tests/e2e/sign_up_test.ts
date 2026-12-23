// A stranger makes an account on the first page with a virtual authenticator, saves the recovery code,
// and finds the prompt for their own agent on the empty shelf.
import { test } from "bun:test";
import { chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";

test("a stranger makes an account, saves the code and gets the prompt for an agent", async () => {
  const dependencies = await fixtureDependencies();
  dependencies.guests = "closed";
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
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: false,
        },
      },
    );
    const status = page.locator("#sign-in-status");
    const create = page.getByRole("button", { name: "Create account" });
    const name = page.getByLabel("Your name");

    await page.goto(`${origin}/`);
    expect(await page.content()).not.toContain(DEMO_LESSON.title);
    await create.click();
    await expect(status).toContainText("Type your name first.");
    await expect(name).toBeFocused();

    // A passkey that the learner does not confirm leaves nothing behind, and the name stays.
    await name.fill("Ada <b>Lovelace</b>");
    await cdp.send("WebAuthn.setAutomaticPresenceSimulation", {
      authenticatorId,
      enabled: false,
    });
    await create.click();
    await expect(status).toHaveText("Waiting for your passkey…");
    await page.reload();
    expect((await context.cookies()).length).toBe(0);
    await cdp.send("WebAuthn.setAutomaticPresenceSimulation", {
      authenticatorId,
      enabled: true,
    });
    await cdp.send("WebAuthn.setUserVerified", {
      authenticatorId,
      isUserVerified: true,
    });

    await name.fill("Ada <b>Lovelace</b>");
    await name.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Welcome, Ada <b>Lovelace</b>" }),
    ).toBeVisible();
    await expect(create).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Sign in with a passkey" }),
    ).toBeHidden();
    await expect(page.getByText("your account is lost")).toBeVisible();
    const code = await page.getByLabel("New recovery code").textContent();
    expect(code).toMatch(/^(?:[0-9A-Z]{4}-){4}[0-9A-Z]{4}$/);
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      String(code),
    );

    await page.getByRole("button", { name: "I saved it" }).click();
    await expect(page.locator("#account-status")).toHaveText(
      "Signed in as Ada <b>Lovelace</b>",
    );
    await expect(
      page.getByRole("heading", { name: "Your shelf is empty" }),
    ).toBeVisible();
    const prompt = page.getByLabel("Prompt for your agent");
    await expect(prompt).toContainText("x-learn-label");
    const first = await prompt.textContent();
    await page.getByRole("button", { name: "Copy prompt" }).tap();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      String(first),
    );
    // Coming back makes no second label.
    await page.reload();
    await expect(prompt).toHaveText(String(first));

    // A learner who turned the label off is asked before there is a new one.
    await page.getByRole("button", { name: "Settings" }).click();
    await page
      .getByRole("button", { name: /My agent/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Turn off" }).click();
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByText("Label turned off.")).toBeAttached();
    await page.goto(`${origin}/`);
    const make = page.getByRole("button", {
      name: "Make a prompt for my agent",
    });
    await expect(make).toBeVisible();
    await expect(prompt).toHaveCount(0);
    await make.click();
    await expect(prompt).toContainText("x-learn-label");
    expect(await prompt.textContent()).not.toBe(first);

    // Signed out, the same first page signs the account back in.
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(create).toBeVisible();
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.locator("#account-status")).toHaveText(
      "Signed in as Ada <b>Lovelace</b>",
    );
    expect(errors).toEqual([]);

    // The account that was here before still has its own shelf.
    const issued = await dependencies.sessions.issue(new Request(origin), {
      accountId: FIXTURE_ACCOUNT.id,
      displayName: FIXTURE_ACCOUNT.displayName,
    });
    const [cookie, ...value] = issued.split(";")[0].split("=");
    await context.addCookies([
      { name: cookie, value: value.join("="), url: origin },
    ]);
    await page.goto(`${origin}/`);
    await expect(page.locator(".lesson[data-lesson]")).toHaveCount(1);
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
