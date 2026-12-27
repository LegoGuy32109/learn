import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { parseJson, readJson } from "../support/json.ts";
import type { Lesson } from "../../src/shared/lessons/types.d.ts";

/** The fields of public/manifest.webmanifest this test reads. */
interface WebManifest {
  name: string;
  start_url: string;
  display: string;
  display_override: string[];
  theme_color: string;
  icons: Array<{ src: string; sizes: string }>;
}

import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import {
  computeBuild,
  readShellFiles,
  SHELL_PATH,
} from "../../src/server/build.ts";
import { renderWorker } from "../../src/server/routes/pwa.ts";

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

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Uint8Array): [number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

test("the manifest is installable: name, 192 and 512 icons, start URL, full screen or standalone, theme color", async () => {
  const response = await app(new Request("http://local/manifest.webmanifest"));
  expect(response.status).toStrictEqual(200);
  expect(response.headers.get("content-type") ?? "").toContain(
    "application/manifest+json",
  );
  const manifest = await readJson<WebManifest>(response);
  expect(manifest.name).toStrictEqual("learn");
  expect(manifest.start_url).toStrictEqual("/");
  // Android takes the first; an iPhone knows only the second and keeps its status bar.
  expect(manifest.display_override).toStrictEqual(["fullscreen"]);
  expect(manifest.display).toStrictEqual("standalone");
  expect(manifest.theme_color).toStrictEqual("#eae2d3");
  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert(sizes.includes("192x192"));
  assert(sizes.includes("512x512"));
  for (const icon of manifest.icons) {
    const png = await app(new Request(`http://local${icon.src}`));
    expect(png.status, icon.src).toStrictEqual(200);
    expect(png.headers.get("content-type")).toStrictEqual("image/png");
    const [width, height] = pngSize(new Uint8Array(await png.arrayBuffer()));
    expect(`${width}x${height}`, icon.src).toStrictEqual(icon.sizes);
  }
});

test("the page shell links the manifest and both theme colors; the offline shell inlines no lesson", async () => {
  const home = await (await app(new Request("http://local/"))).text();
  expect(home).toContain('<link rel="manifest" href="/manifest.webmanifest">');
  expect(home).toContain('name="theme-color" content="#eae2d3"');
  expect(home).toContain('name="theme-color" content="#1c1812"');
  expect(home).toContain("window.__LESSON__=");
  const shell = await app(new Request(`http://local${SHELL_PATH}`));
  expect(shell.status).toStrictEqual(200);
  const text = await shell.text();
  expect(text).toContain('<script type="module" src="/js/app.js">');
  expect(text.includes("__LESSON__")).toStrictEqual(false);
});

test("every module the page loads is kept for offline, whichever file imports it", async () => {
  const { precache } = await computeBuild(await readShellFiles(), "");
  const reached = new Set(["/js/app.js"]);
  for (const path of reached) {
    expect(precache, `${path} is not kept`).toContain(path);
    const source = await (await app(new Request(`http://local${path}`))).text();
    const code = source.replaceAll(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    for (const [, name] of code.matchAll(
      /(?:from|import|import\()\s*"(\.[^"]+)"/g,
    )) {
      reached.add(new URL(name, `http://local${path}`).pathname);
    }
  }
  expect(reached.size).toBeGreaterThan(50);
});

test("the served worker carries the build hash and precache list and is never HTTP-cached", async () => {
  const response = await app(new Request("http://local/sw.js"));
  expect(response.status).toStrictEqual(200);
  expect(response.headers.get("cache-control")).toStrictEqual("no-cache");
  expect(response.headers.get("content-type") ?? "").toContain(
    "text/javascript",
  );
  const text = await response.text();
  const hash = text.match(/const BUILD_HASH = "([0-9a-f]{12})";/)?.[1];
  assert(hash, "worker must embed a 12-hex build hash");
  const precache = parseJson<string[]>(
    text.match(/const PRECACHE = (\[.*?\]);/)?.[1] ?? "null",
  );
  assert(precache.includes(SHELL_PATH));
  assert(precache.includes("/css/app.css"));
  assert(precache.includes("/js/app.js"));
  assert(precache.includes("/src/client/learning/flow.js"));
  assert(precache.includes("/src/shared/learning/progress.js"));
  assert(precache.includes("/icons/books-192.png"));
  assert(precache.includes("/manifest.webmanifest"));
  expect(precache.some((path) => path.startsWith("/api/"))).toStrictEqual(
    false,
  );
  expect(
    precache.some((path) => path.startsWith("/src/server/")),
  ).toStrictEqual(false);
  expect(precache.some((path) => path.endsWith("sw.js"))).toStrictEqual(false);
  expect(precache.some((path) => path.endsWith(".d.ts"))).toStrictEqual(false);
  for (const path of precache) {
    const asset = await app(new Request(`http://local${path}`));
    expect(asset.status, path).toStrictEqual(200);
    await asset.body?.cancel();
  }
  const routing = await app(new Request("http://local/sw-routing.js"));
  expect(routing.status).toStrictEqual(200);
  expect(await routing.text()).toContain("export function classifyRequest");
});

test("a changed asset byte changes the build hash, so the cache name changes", async () => {
  const files = await readShellFiles();
  const before = await computeBuild(files, "<html>");
  const changed = files.map((file) =>
    file.path === "/css/app.css"
      ? { ...file, bytes: new Uint8Array([...file.bytes, 0x20]) }
      : file,
  );
  const after = await computeBuild(changed, "<html>");
  expect(before.hash).not.toStrictEqual(after.hash);
  expect(before.precache).toStrictEqual(after.precache);
  const shellChanged = await computeBuild(files, "<html><!-- new -->");
  expect(before.hash).not.toStrictEqual(shellChanged.hash);
  const same = await computeBuild([...files].reverse(), "<html>");
  expect(before.hash).toStrictEqual(same.hash);
});

test("renderWorker substitutes both placeholders and refuses a source without them", () => {
  const source =
    'const BUILD_HASH = "__BUILD_HASH__";\nconst PRECACHE = ["__PRECACHE__"];\n';
  const rendered = renderWorker(source, {
    hash: "abcdef012345",
    precache: ["/shell", "/css/app.css"],
  });
  expect(rendered).toContain('const BUILD_HASH = "abcdef012345";');
  expect(rendered).toContain('const PRECACHE = ["/shell","/css/app.css"];');
  let threw = false;
  try {
    renderWorker("nothing here", { hash: "x", precache: [] });
  } catch {
    threw = true;
  }
  assert(threw);
});

test("the inlined lesson keeps ordinary spaces and escapes only the line separators", async () => {
  const home = await (await app(new Request("http://local/"))).text();
  const inlined =
    home.match(
      /window\.__LESSON__=(.*?);window\.__(?:ORIGIN|SESSION)__=/,
    )?.[1] ?? "";
  expect(inlined).toContain('"How browser HTTP caching works"');
  expect(inlined.includes(" ")).toStrictEqual(false);
  expect(inlined.includes(" ")).toStrictEqual(false);
  expect(
    parseJson<Lesson>(inlined.replaceAll("\\u2028", " ")).title,
  ).toStrictEqual(lesson.title);
});
