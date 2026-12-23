// The downloadable validator is generated from the shared resolver. This test runs the generated
// file in a real subprocess, from a temporary directory with no network access, and compares its
// result JSON byte for byte with the in-process resolver for every fixture.
import { OFFLINE_PRELUDE, run } from "../support/process.ts";
import { parseJson } from "../support/json.ts";
import type { Resolution } from "../../src/shared/authoring/resolver.js";
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import manifest from "../../fixtures/authoring/manifest.json" with { type: "json" };
import {
  MAX_DOCUMENT_BYTES,
  resolveLesson,
} from "../../src/shared/authoring/resolver.js";
import { app } from "../../src/app.ts";
import {
  RESOLVER_MODULES,
  standalone,
} from "../../src/server/api-docs/generated.ts";

const repo = new URL("../../", import.meta.url);

const runner = `${OFFLINE_PRELUDE}
import { resolveLesson } from "./lesson-validator.js";
const results = [];
for (const path of process.argv.slice(2)) {
  const result = await resolveLesson(JSON.parse(await Bun.file(path).text()));
  results.push(JSON.stringify(result));
}
console.log(results.join("\\n"));
`;

async function adversarialDocuments(): Promise<Record<string, string>> {
  const demo = parseJson<Record<string, unknown>>(
    await Bun.file(
      new URL("fixtures/lessons/browser-http-cache.json", repo),
    ).text(),
  );
  const oversized = {
    ...demo,
    assumedKnowledge: "x".repeat(MAX_DOCUMENT_BYTES + 1),
  };
  const deep = "[".repeat(50_000) + "]".repeat(50_000);
  return {
    "generated-oversized.json": JSON.stringify(oversized),
    "generated-deep-nesting.json": `{"schema":"lesson/v1","extra":${deep}}`,
    "generated-prototype-keys.json":
      '{"__proto__":{"valid":true},"constructor":{"prototype":{"valid":true}},"schema":"lesson/v1","concepts":[{"id":"x","options":[{"id":"__proto__","text":"a"}],"misconceptions":[{"id":"constructor","statement":"s","correctingCardId":"c"}]}]}',
  };
}

test("the generated validator and the shared resolver return byte-equivalent result JSON", async () => {
  const downloaded = await app(
    new Request("http://local/tools/lesson-validator.js"),
  );
  expect(downloaded.status).toStrictEqual(200);
  const directory = await mkdtemp(join(tmpdir(), "lesson-validator-"));
  try {
    await Bun.write(
      `${directory}/lesson-validator.js`,
      await downloaded.text(),
    );
    await Bun.write(`${directory}/run.js`, runner);
    const files: string[] = [];
    const copy = async (name: string, content: string) => {
      const path = `${directory}/${name}`;
      await Bun.write(path, content);
      files.push(path);
    };
    await copy(
      "browser-http-cache.json",
      await Bun.file(
        new URL("fixtures/lessons/browser-http-cache.json", repo),
      ).text(),
    );
    for (const entry of manifest) {
      await copy(
        entry.file.replaceAll("/", "__"),
        await Bun.file(new URL(`fixtures/${entry.file}`, repo)).text(),
      );
    }
    for (const [name, content] of Object.entries(await adversarialDocuments()))
      await copy(name, content);
    assert(files.length >= 30);

    const started = performance.now();
    const output = await run(
      process.execPath,
      [`${directory}/run.js`, ...files],
      { cwd: directory },
    );
    assert(
      performance.now() - started < 60_000,
      "the validator subprocess hung",
    );
    expect(output.code, output.stderr).toStrictEqual(0);
    const lines = output.stdout.trimEnd().split("\n");
    expect(lines.length).toStrictEqual(files.length);

    for (const [index, path] of files.entries()) {
      const expected = JSON.stringify(
        await resolveLesson(JSON.parse(await Bun.file(path).text())),
      );
      expect(
        lines[index],
        `${path} differs between the generated validator and the shared resolver`,
      ).toStrictEqual(expected);
    }
    const byName: Record<string, Resolution> = Object.fromEntries(
      files.map((path, index) => [
        path.slice(directory.length + 1),
        parseJson<Resolution>(lines[index]),
      ]),
    );
    expect(
      byName["generated-oversized.json"].diagnostics.map((d) => d.code),
    ).toStrictEqual(["document.size"]);
    expect(
      byName["generated-deep-nesting.json"].diagnostics.map((d) => d.code),
    ).toStrictEqual(["document.nesting"]);
    expect(byName["generated-prototype-keys.json"].valid).toStrictEqual(false);
    assert(byName["browser-http-cache.json"].valid);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("the generated validator matches the committed source", async () => {
  const read = (path: string) => Bun.file(new URL(path, repo)).text();
  const generated = await read("public/tools/lesson-validator.js");
  const source = standalone(
    await read("src/shared/authoring/resolver.js"),
    await Promise.all(RESOLVER_MODULES.map(read)),
  );
  assert(generated.endsWith(source), "run bun run tools:generate");
  assert(!/^import /m.test(generated), "the download is a single file");
});
