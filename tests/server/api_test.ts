import { expect, test } from "bun:test";
import { parseJson, readJson } from "../support/json.ts";
import type { capabilitiesFor } from "../../src/server/api-docs/capabilities.ts";
import type { Resolution } from "../../src/shared/authoring/resolver.js";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";

const app = createApp({
  ...(await fixtureDependencies()),
  lessons: new FixtureLessonRepository(lesson),
  auth: {
    authenticate() {
      return Promise.resolve({
        ok: false as const,
        reason: "unauthenticated" as const,
      });
    },
  },
});

test("capability discovery is public", async () => {
  const response = await app(
    new Request("http://local/.well-known/learn-joshhale.json"),
  );
  expect(response.status).toStrictEqual(200);
  expect(
    (await readJson<ReturnType<typeof capabilitiesFor>>(response))
      .invokesModels,
  ).toStrictEqual(false);
});

test("resolver reports diagnostics without authentication", async () => {
  const { provenance: _provenance, ...invalid } = structuredClone(lesson);
  const response = await app(
    new Request("http://local/api/v1/lesson-resolutions", {
      method: "POST",
      body: JSON.stringify(invalid),
    }),
  );
  expect(response.status).toStrictEqual(422);
  expect((await readJson<Resolution>(response)).valid).toStrictEqual(false);
});

async function resolve(body: BodyInit, headers: Record<string, string> = {}) {
  return await app(
    new Request("http://local/api/v1/lesson-resolutions", {
      method: "POST",
      body,
      headers,
    }),
  );
}

async function fixture(file: string) {
  return await Bun.file(
    new URL(`../../fixtures/${file}`, import.meta.url),
  ).text();
}

test("the demo path: a Card under the word floor and an always-longest key return 422 with two diagnostics", async () => {
  const response = await resolve(
    await fixture("authoring/invalid/demo-path-two-diagnostics.json"),
  );
  expect(response.status).toStrictEqual(422);
  const body = await readJson<Resolution>(response);
  expect(body.valid).toStrictEqual(false);
  expect(body.fingerprint).toStrictEqual(null);
  expect(
    body.diagnostics.map((diagnostic) => [
      diagnostic.severity,
      diagnostic.code,
      diagnostic.path,
    ]),
  ).toStrictEqual([
    ["error", "lesson.key.longest", "/concepts"],
    ["error", "card.words", "/concepts/0/cards/0/body"],
  ]);
});

test("a lesson with only warnings resolves 200 and includes them", async () => {
  const response = await resolve(
    await fixture("authoring/valid/warning-single-paragraph-card.json"),
  );
  expect(response.status).toStrictEqual(200);
  const body = await readJson<Resolution>(response);
  expect(body.valid).toStrictEqual(true);
  expect(
    body.diagnostics.map((diagnostic) => diagnostic.severity),
  ).toStrictEqual(["warning"]);
});

test("every authoring fixture gets the status its validity implies", async () => {
  const manifest = parseJson<Array<{ file: string; valid: boolean }>>(
    await fixture("authoring/manifest.json"),
  );
  for (const entry of manifest) {
    const response = await resolve(await fixture(entry.file));
    expect(response.status, entry.file).toStrictEqual(entry.valid ? 200 : 422);
    const body = await readJson<Resolution>(response);
    expect(body.valid, entry.file).toStrictEqual(entry.valid);
  }
});

test("oversized, deeply nested and malformed bodies are rejected without a crash", async () => {
  const oversized = await resolve("x".repeat(1_000_001));
  expect(oversized.status).toStrictEqual(413);
  expect(oversized.headers.get("content-type")).toStrictEqual(
    "application/problem+json; charset=utf-8",
  );

  const deep = await resolve(
    `{"schema":"lesson/v1","extra":${"[".repeat(50_000)}${"]".repeat(50_000)}}`,
  );
  expect(deep.status).toStrictEqual(422);
  expect(
    (await readJson<Resolution>(deep)).diagnostics.map(
      (diagnostic) => diagnostic.code,
    ),
  ).toStrictEqual(["document.nesting"]);

  const malformed = await resolve("{not json");
  expect(malformed.status).toStrictEqual(400);

  const polluted = await resolve(
    '{"__proto__":{"valid":true},"constructor":{"prototype":{}},"schema":"lesson/v1"}',
  );
  expect(polluted.status).toStrictEqual(422);
  expect((await readJson<Resolution>(polluted)).valid).toStrictEqual(false);
});

test("draft persistence requires a bearer token", async () => {
  const response = await app(
    new Request("http://local/api/v1/lessons", {
      method: "POST",
      body: JSON.stringify(lesson),
    }),
  );
  expect(response.status).toStrictEqual(401);
  expect(response.headers.get("content-type")).toStrictEqual(
    "application/problem+json; charset=utf-8",
  );
});
