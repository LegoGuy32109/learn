// The files Vercel deploys are the files in this repository. Nothing compiles them on the way.
import { beforeAll, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { run } from "../support/process.ts";
import { parseJson } from "../support/json.ts";

const repo = new URL("../../", import.meta.url);
const output = new URL(".vercel/output/", repo);
const server = new URL("functions/index.func/", output);

async function filesUnder(directory: URL): Promise<string[]> {
  const root = fileURLToPath(directory);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.slice(root.length))
    .map((path) => path.replace(/^\//, ""))
    .sort();
}

async function expectSameFiles(copy: URL, original: URL): Promise<void> {
  const paths = await filesUnder(original);
  expect(await filesUnder(copy)).toStrictEqual(paths);
  for (const path of paths) {
    const [copied, source] = await Promise.all([
      Bun.file(new URL(path, copy)).bytes(),
      Bun.file(new URL(path, original)).bytes(),
    ]);
    expect(Buffer.compare(copied, source), path).toBe(0);
  }
}

const bun = (args: string[], env: Record<string, string> = {}) =>
  run(process.execPath, ["--no-env-file", ...args], {
    cwd: fileURLToPath(repo),
    env,
  });

beforeAll(async () => {
  const built = await bun(["scripts/vercel-output.ts"]);
  expect(built.code, built.stderr).toBe(0);
});

test("the function runs the repository's own files", async () => {
  await expectSameFiles(new URL("src/", server), new URL("src/", repo));
  expect(await Bun.file(new URL("server.ts", server)).text()).toBe(
    await Bun.file(new URL("server.ts", repo)).text(),
  );
});

test("the CDN serves public/ as it is", async () => {
  await expectSameFiles(new URL("static/", output), new URL("public/", repo));
});

test("the function runs on the Bun version in vercel.json", async () => {
  const { bunVersion } = parseJson<{ bunVersion: string }>(
    await Bun.file(new URL("vercel.json", repo)).text(),
  );
  const config = parseJson<{ runtime: string; handler: string }>(
    await Bun.file(new URL(".vc-config.json", server)).text(),
  );
  expect(config.runtime).toBe(`bun${bunVersion}`);
  expect(await Bun.file(new URL(config.handler, server)).exists()).toBe(true);
});

// The database client is the first thing server.ts makes, after every import has loaded. So this
// one error says that no file or package is missing from the function.
test("everything the server imports is in the function", async () => {
  const started = await bun([fileURLToPath(new URL("index.mjs", server))], {
    TURSO_DB_URL: "",
    TURSO_DB_TOKEN: "",
  });
  expect(started.code).not.toBe(0);
  expect(started.stderr).toContain(
    "TURSO_DB_URL and TURSO_DB_TOKEN must be set",
  );
});
