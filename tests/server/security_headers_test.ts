// Ticket 26: every HTTPS response carries Strict-Transport-Security; a plain
// http://localhost request never does, so a browser does not remember HSTS for
// the port-less development host.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import {
  createApp,
  fixtureDependencies,
  HSTS_VALUE,
  isSecureRequest,
  publicRequest,
} from "../../src/app.ts";

const app = createApp(await fixtureDependencies());
const HSTS = "strict-transport-security";

/** A page, an API document and a problem response: the three response shapes the wrapper sees. */
const PATHS = ["/", "/api/v1/capabilities", "/no/such/route"];

test("every HTTPS response carries HSTS with a max-age of at least 180 days", async () => {
  for (const path of PATHS) {
    const response = await app(new Request(`https://learn.example${path}`));
    const value = response.headers.get(HSTS);
    expect(value, path).toStrictEqual(HSTS_VALUE);
    const maxAge = Number(value?.match(/max-age=(\d+)/)?.[1] ?? 0);
    assert(maxAge >= 15552000, `${path}: max-age ${maxAge} is under 180 days`);
    await response.body?.cancel();
  }
});

test("the problem response for a missing route is still a problem document with HSTS", async () => {
  const response = await app(
    new Request("https://learn.example/no/such/route"),
  );
  expect(response.status).toStrictEqual(404);
  assert(
    response.headers
      .get("content-type")
      ?.startsWith("application/problem+json"),
  );
  expect(response.headers.get(HSTS)).toStrictEqual(HSTS_VALUE);
  await response.body?.cancel();
});

test("a plain http://localhost request carries no HSTS", async () => {
  for (const path of PATHS) {
    const response = await app(new Request(`http://localhost:8000${path}`));
    expect(response.headers.get(HSTS), path).toStrictEqual(null);
    await response.body?.cancel();
  }
});

test("a request the edge forwarded from HTTPS counts as secure", () => {
  assert(isSecureRequest(new Request("https://learn.example/")));
  assert(
    isSecureRequest(
      new Request("http://app.internal/", {
        headers: { "x-forwarded-proto": "https" },
      }),
    ),
  );
  assert(
    isSecureRequest(
      new Request("http://app.internal/", {
        headers: { "x-forwarded-proto": "https, http" },
      }),
    ),
  );
  assert(!isSecureRequest(new Request("http://localhost:8000/")));
  assert(
    !isSecureRequest(
      new Request("http://localhost:8000/", {
        headers: { "x-forwarded-proto": "http" },
      }),
    ),
  );
});

test("every response says nosniff and same-origin referrers", async () => {
  for (const url of [
    "https://learn.example/",
    "http://localhost:8000/api/v1/capabilities",
  ]) {
    const response = await app(new Request(url));
    expect(response.headers.get("x-content-type-options"), url).toStrictEqual(
      "nosniff",
    );
    expect(response.headers.get("referrer-policy"), url).toStrictEqual(
      "same-origin",
    );
    await response.body?.cancel();
  }
});

// Behind Vercel's edge the server sees http://, while the browser's Origin says https://. Read as
// it arrived, the request would look cross-site and every sign-in and sync push would be refused.
test("a request forwarded from HTTPS keeps its method, body and headers under the public URL", async () => {
  const request = publicRequest(
    new Request("http://learn.example/api/v1/session?a=1", {
      method: "POST",
      headers: { "x-forwarded-proto": "https", cookie: "a=b" },
      body: "sent",
    }),
  );
  expect(request.url).toStrictEqual("https://learn.example/api/v1/session?a=1");
  expect(request.method).toStrictEqual("POST");
  expect(request.headers.get("cookie")).toStrictEqual("a=b");
  expect(await request.text()).toStrictEqual("sent");
  const local = new Request("http://localhost:8000/");
  expect(publicRequest(local)).toBe(local);
});

test("behind a TLS-terminating edge, a same-site call passes and a cross-site one is refused", async () => {
  const signOut = (origin: string) =>
    app(
      new Request("http://learn.example/api/v1/session", {
        method: "DELETE",
        headers: { "x-forwarded-proto": "https", origin },
      }),
    );
  const own = await signOut("https://learn.example");
  expect(own.status).toStrictEqual(200);
  assert(own.headers.get("set-cookie")?.includes("Secure"));
  expect((await signOut("https://elsewhere.example")).status).toStrictEqual(
    403,
  );
  const capabilities = await app(
    new Request("http://learn.example/api/v1/capabilities", {
      headers: { "x-forwarded-proto": "https" },
    }),
  );
  expect(await capabilities.text()).toContain(
    '"https://learn.example/openapi.json"',
  );
});

// The inline scripts hold the theme, the lesson and the invite. One without the nonce would not run, and
// the page would stay empty.
test("every page names what it may run, and its own inline scripts carry the nonce", async () => {
  const closed = createApp({
    ...(await fixtureDependencies()),
    guests: "closed",
  });
  const pages: [string, Response][] = [];
  for (const path of ["/", "/shell", "/plugin", "/sign-in/unknown"]) {
    pages.push([path, await app(new Request(`https://learn.example${path}`))]);
  }
  pages.push(["closed", await closed(new Request("https://learn.example/"))]);
  const nonces = new Set<string>();
  for (const [path, response] of pages) {
    const policy = response.headers.get("content-security-policy") ?? "";
    const nonce = policy.match(/script-src 'self' 'nonce-([\w-]+)';/)?.[1];
    assert(nonce, `${path}: ${policy}`);
    nonces.add(nonce);
    expect(policy, path).toContain("default-src 'none'");
    expect(policy, path).not.toContain("unsafe-eval");
    const text = await response.text();
    const scripts = [...text.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
    expect(scripts.length, path).toBeGreaterThan(0);
    for (const tag of scripts) {
      const own = /^<script type="module" src="\/js\/[\w-]+\.js">$/.test(tag);
      assert(own || tag === `<script nonce="${nonce}">`, `${path}: ${tag}`);
    }
    expect(text, path).not.toMatch(/\son[a-z]+="/);
  }
  expect(nonces.size).toBe(pages.length);
});

test("an answer that is not a page has no page policy", async () => {
  const response = await app(
    new Request("https://learn.example/api/v1/capabilities"),
  );
  expect(response.headers.get("content-security-policy")).toBeNull();
  await response.body?.cancel();
});
