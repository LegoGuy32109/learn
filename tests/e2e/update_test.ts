// A new build reaches a device: by itself when the page was only just loaded, after a press when the
// learner is busy, and also when a second build replaced the one that was announced.
import { test } from "bun:test";
import { type BrowserContext, chromium, expect } from "@playwright/test";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import {
  type Build,
  computeBuild,
  readShellFiles,
} from "../../src/server/build.ts";
import { page as shell } from "../../src/server/views/page.ts";

/** A page under the first build's worker, and a way to deploy the next one. */
async function world(
  work: (world: {
    context: BrowserContext;
    origin: string;
    deploy(hash: string): void;
  }) => Promise<void>,
) {
  const disk = await computeBuild(
    await readShellFiles(),
    shell(null, { signedIn: false, displayName: null }),
  );
  let build: Build = { ...disk, hash: "000000000001" };
  const app = createApp({
    ...(await fixtureDependencies()),
    build: () => Promise.resolve(build),
  });
  const server = Bun.serve({ port: 0, fetch: app });
  const browser = await chromium.launch({ headless: true });
  try {
    await work({
      context: await browser.newContext(),
      origin: `http://localhost:${server.port}`,
      deploy: (hash) => (build = { ...disk, hash }),
    });
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

test("loading the page again brings the new build, with nothing to press", async () => {
  await world(async ({ context, origin, deploy }) => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const running = () =>
      page.evaluate(() => caches.keys()).catch(() => ["loading"]);
    await page.goto(origin);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    expect(await running()).toEqual(["learn-shell-000000000001"]);
    let loads = 0;
    page.on("load", () => (loads += 1));
    deploy("000000000002");
    await page.reload();
    await expect.poll(running).toEqual(["learn-shell-000000000002"]);
    await expect.poll(() => loads).toBe(2);
    await expect(page.getByText("Update ready")).toHaveCount(0);

    // Straight after that the next one asks, so a page can never load itself over and over.
    deploy("000000000003");
    await page.reload();
    await expect(page.getByText("Update ready")).toBeVisible();
    expect(loads).toBe(3);
  });
});

test("a busy learner is asked, and Reload brings the newest build of several", async () => {
  await world(async ({ context, origin, deploy }) => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(origin);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.mouse.click(5, 5);
    const look = () =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const before = registration.waiting;
        await registration.update();
        while (!registration.waiting || registration.waiting === before) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      });
    deploy("000000000002");
    await look();
    await expect(page.getByText("Update ready")).toBeVisible();
    deploy("000000000003");
    await look();
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: "Reload" }).click(),
    ]);
    await expect
      .poll(() => page.evaluate(() => caches.keys()).catch(() => []))
      .toEqual(["learn-shell-000000000003"]);
    await expect(page.getByText("Update ready")).toHaveCount(0);
  });
});
