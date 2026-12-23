// The ways into an account on a closed site, in a real Chromium with one virtual authenticator for each
// device: a link adds a second device, removing it signs it out, and a recovery code lets a learner who
// lost every device back in.
import { test } from "bun:test";
import { type Browser, chromium, expect } from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";

/** A browser with a passkey store of its own. */
async function device(browser: Browser, phone: boolean) {
  const context = await browser.newContext({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  return page;
}

test("a link adds a device, removing it signs it out, and a recovery code brings a learner back", async () => {
  const dependencies = {
    ...(await fixtureDependencies()),
    guests: "closed" as const,
  };
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const { path } = await dependencies.passkeys.mintInvite(
      FIXTURE_ACCOUNT.id,
      null,
    );
    const phone = await device(browser, true);
    await phone.goto(origin + path);
    await phone.getByRole("button", { name: "Register a passkey" }).click();
    await phone.waitForURL(`${origin}/`);
    await phone.goto(`${origin}/settings`);
    const rows = phone.locator("[data-device]");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("This device");
    // The only device cannot go.
    await expect(rows.getByRole("button")).toHaveCount(0);

    await phone.getByRole("button", { name: "Add a device" }).click();
    await phone.getByRole("button", { name: "Copy", exact: true }).click();
    const link = await phone.evaluate(() => navigator.clipboard.readText());
    await phone.getByRole("button", { name: "Done" }).click();
    await expect(phone.getByText(link)).toHaveCount(0);
    const laptop = await device(browser, false);
    await laptop.goto(link);
    await laptop.getByRole("button", { name: "Register a passkey" }).click();
    await laptop.waitForURL(`${origin}/`);
    await laptop.goto(`${origin}/settings`);
    await expect(laptop.locator("[data-device]")).toHaveCount(2);

    await phone.reload();
    await expect(rows).toHaveCount(2);
    await phone.getByRole("button", { name: /^Remove / }).click();
    await expect(
      phone.getByRole("button", { name: "Cancel" }).last(),
    ).toBeFocused();
    await phone
      .locator("[data-device]")
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect(rows).toHaveCount(1);
    await laptop.goto(`${origin}/`);
    await expect(
      laptop.getByRole("button", { name: "Create account" }),
    ).toBeVisible();

    await phone.getByRole("button", { name: "Make a recovery code" }).click();
    const code = await phone
      .getByLabel("Recovery code", { exact: true })
      .textContent();
    expect(code).toMatch(/^(\w{4}-){4}\w{4}$/);
    await phone.reload();
    await expect(phone.getByText("works once.")).toBeVisible();
    await expect(phone.getByText(code!)).toHaveCount(0);

    // A new device, with nothing but the code.
    const fresh = await device(browser, true);
    await fresh.goto(`${origin}/`);
    await fresh.getByText("Lost your passkey?").click();
    const field = fresh.getByLabel("Your recovery code");
    // One step at a time.
    await expect(
      fresh.getByRole("button", { name: "Add a passkey" }),
    ).toBeHidden();
    await expect(
      fresh.getByRole("button", { name: "I saved it" }),
    ).toBeHidden();
    await field.fill("0000 0000 0000 0000 0000");
    await field.press("Enter");
    await expect(fresh.locator("#sign-in-status")).toContainText(
      "does not work",
    );
    await field.fill(code!.toLowerCase().replaceAll("-", " "));
    await fresh.getByRole("button", { name: "Use code" }).click();
    await expect(field).toBeHidden();
    await fresh.getByRole("button", { name: "Add a passkey" }).click();
    const next = fresh.getByLabel("New recovery code");
    await expect(next).toHaveText(/^(\w{4}-){4}\w{4}$/);
    await expect(next).not.toHaveText(code!);
    await expect(
      fresh.getByRole("button", { name: "Sign in with a passkey" }),
    ).toBeHidden();
    await fresh.getByRole("button", { name: "I saved it" }).click();
    await fresh.goto(`${origin}/settings`);
    await expect(fresh.locator("[data-device]")).toHaveCount(2);
    await fresh.getByRole("button", { name: "Sign out" }).click();
    await fresh.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(fresh.locator("#sync-status")).toBeAttached();
  } finally {
    await browser.close();
    await server.stop(true);
  }
});
