// The deployment and script configuration in vercel.json and package.json, held to account.
import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { ok as assert } from "node:assert/strict";
import { parseJson } from "../support/json.ts";

const read = async <T>(path: string): Promise<T> =>
  parseJson<T>(
    await Bun.file(new URL(`../../${path}`, import.meta.url)).text(),
  );

const { scripts } = await read<{ scripts: Record<string, string> }>(
  "package.json",
);

test("the upload leaves every env file on this machine", async () => {
  const ignored = await Bun.file(
    new URL("../../.vercelignore", import.meta.url),
  ).text();
  expect(ignored.split("\n")).toContain(".env*");
});

// Vercel applies .vercelignore a second time, to the static files it is about to deploy.
test("the upload rules hide nothing that the CDN serves", async () => {
  const ignored = await Bun.file(
    new URL("../../.vercelignore", import.meta.url),
  ).text();
  const served = await readdir(new URL("../../public", import.meta.url));
  const rules = ignored.split("\n").map((rule) => rule.replaceAll("/", ""));
  expect(served.filter((name) => rules.includes(name))).toStrictEqual([]);
});

test("production scripts load only the production env file", () => {
  for (const name of [
    "db:migrate:prod",
    "db:owner:prod",
    "db:seed:prod",
    "smoke:prod",
    "invite:mint:prod",
  ]) {
    assert(
      scripts[name].startsWith("bun --env-file=.env.prod "),
      `${name} must load .env.prod`,
    );
  }
});

// Bun loads .env by itself unless a flag says otherwise, so a script without one could quietly
// read the local database and the local owner token.
test("every script that runs Bun says which env file it reads", () => {
  for (const [name, command] of Object.entries(scripts)) {
    for (const part of command.split(" && ")) {
      if (!/(^| )bun /.test(part) || /bun (run|fmt|lint)\b/.test(part))
        continue;
      expect(part, name).toMatch(/bun (test )?(--env-file=\S+|--no-env-file) /);
    }
  }
});

test("the worker is type-checked only under the webworker config", async () => {
  const dom = await read<{ exclude: string[] }>("tsconfig.json");
  const worker = await read<{ files: string[] }>("tsconfig.worker.json");
  expect(dom.exclude).toStrictEqual(["src/client/pwa/sw.js"]);
  expect(worker.files).toContain("src/client/pwa/sw.js");
  expect(scripts.check).toContain("tsconfig.worker.json");
});
