import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import {
  cacheName,
  classifyRequest,
  LIBRARY_CACHE,
  staleCaches,
  TUNE_READER,
} from "../../src/client/pwa/sw-routing.js";
import { canInterrupt } from "../../src/client/pwa/update-policy.js";
import { initialFlow } from "../../src/client/learning/flow.js";

const precache = new Set([
  "/shell",
  "/css/app.css",
  "/js/app.js",
  "/src/client/learning/flow.js",
  "/icons/books-192.png",
  "/manifest.webmanifest",
]);

/** @param {string} pathname */
function get(pathname: string, mode = "no-cors") {
  return classifyRequest({ pathname, method: "GET", mode }, precache);
}

test("every /api/ path bypasses the cache, even when it is a GET", () => {
  expect(get("/api/v1/lessons")).toStrictEqual("network-only");
  expect(get("/api/v1/lessons/abc/revisions/def")).toStrictEqual(
    "network-only",
  );
  expect(get("/api/v1/schemas/lesson/v1")).toStrictEqual("network-only");
  expect(get("/api/v1/lesson-resolutions")).toStrictEqual("network-only");
});

test("every mutation bypasses the cache regardless of path", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    expect(
      classifyRequest(
        { pathname: "/css/app.css", method, mode: "cors" },
        precache,
      ),
    ).toStrictEqual("network-only");
    expect(
      classifyRequest(
        { pathname: "/api/v1/lessons", method, mode: "cors" },
        precache,
      ),
    ).toStrictEqual("network-only");
  }
});

test("page loads are navigations, whatever the path", () => {
  expect(get("/", "navigate")).toStrictEqual("navigate");
  expect(
    get("/learn/7a1f7700-0000-4000-8000-000000000001", "navigate"),
  ).toStrictEqual("navigate");
  expect(get("/shell", "navigate")).toStrictEqual("navigate");
});

test("precached shell assets are served from the versioned cache", () => {
  expect(get("/css/app.css")).toStrictEqual("shell");
  expect(get("/js/app.js")).toStrictEqual("shell");
  expect(get("/src/client/learning/flow.js")).toStrictEqual("shell");
  expect(get("/icons/books-192.png")).toStrictEqual("shell");
  expect(get("/manifest.webmanifest")).toStrictEqual("shell");
  expect(get("/shell")).toStrictEqual("shell");
});

test("the worker scripts, discovery documents and unknown paths pass through untouched", () => {
  expect(get("/sw.js")).toStrictEqual("pass-through");
  expect(get("/sw-routing.js")).toStrictEqual("pass-through");
  expect(get("/openapi.json")).toStrictEqual("pass-through");
  expect(get("/.well-known/learn-joshhale.json")).toStrictEqual("pass-through");
  expect(get("/tools/lesson-validator.js")).toStrictEqual("pass-through");
  expect(get("/css/missing.css")).toStrictEqual("pass-through");
});

test("the cache is named by the build hash and only stale shell caches are swept", () => {
  expect(cacheName("abc123")).toStrictEqual("learn-shell-abc123");
  assert(cacheName("abc123") !== cacheName("abc124"));
  const names = [
    "learn-shell-old1",
    "learn-shell-abc123",
    "learn-shell-old2",
    "other-app-cache",
  ];
  expect(staleCaches(names, "learn-shell-abc123")).toStrictEqual([
    "learn-shell-old1",
    "learn-shell-old2",
  ]);
  expect(
    staleCaches(["learn-shell-abc123"], "learn-shell-abc123"),
  ).toStrictEqual([]);
});

test("an update may not interrupt an unanswered Question", () => {
  const flow = initialFlow();
  assert(canInterrupt("shelf", null));
  assert(canInterrupt("overview", null));
  assert(canInterrupt("learn", flow));
  const question = { ...flow, screen: "question", feedback: null };
  expect(canInterrupt("learn", question)).toStrictEqual(false);
  assert(
    canInterrupt("learn", {
      ...question,
      feedback: { correct: true, text: "" },
    }),
  );
  assert(canInterrupt("learn", { ...flow, screen: "corrective" }));
  assert(canInterrupt("learn", { ...flow, screen: "summary" }));
  expect(
    canInterrupt("drill", { screen: "question", feedback: null }),
  ).toStrictEqual(false);
  assert(
    canInterrupt("drill", {
      screen: "question",
      feedback: { correct: false, text: "" },
    }),
  );
  assert(canInterrupt("drill", { screen: "summary", feedback: null }));
});

test("the reader for notes is kept by itself, and a new version of the application leaves it", () => {
  expect(get(TUNE_READER)).toStrictEqual("library");
  expect(get("/vendor/another.js")).toStrictEqual("pass-through");
  expect(precache.has(TUNE_READER)).toBe(false);
  const names = [LIBRARY_CACHE, cacheName("old"), cacheName("new")];
  expect(staleCaches(names, cacheName("new"))).toStrictEqual([
    cacheName("old"),
  ]);
});
