// The agent plugin served under /plugin must be exactly what the shared sources generate, must
// install by every route the human page describes, and its scripts must never leak the token.
import type { Lesson } from "../../src/shared/lessons/types.d.ts";
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import {
  CARD_WORDS_MAX,
  CARD_WORDS_MIN,
  DRAWABLE_MIN,
  lessonSchema,
  OPTION_COUNT,
  OPTION_RATIO_MAX,
  resolveLesson,
} from "../../src/shared/authoring/resolver.js";
import { DIAGNOSTIC_CODES } from "../../src/shared/authoring/diagnostics.js";
import {
  app,
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import type {
  LessonRepository,
  ResolvedLesson,
  StoredRevision,
} from "../../src/server/repositories/lessons.ts";
import {
  committedPluginFiles,
  PLUGIN_ROOT,
  pluginFiles,
  pluginTree,
} from "../../src/server/plugin/files.ts";
import {
  exampleLesson,
  type marketplaceManifest,
  type pluginManifest,
} from "../../src/server/plugin/texts.ts";
import type { capabilitiesFor } from "../../src/server/api-docs/capabilities.ts";
import type { diagnosticsReference } from "../../src/shared/authoring/diagnostics.js";
import { run } from "../support/process.ts";
import { parseJson, readJson } from "../support/json.ts";
import {
  ARCHIVE_FILE,
  DEFAULT_PUBLIC_ORIGIN,
  MARKETPLACE_NAME,
  PLUGIN_NAME,
  PUBLIC_ORIGIN,
  REPOSITORY_DIR,
  SKILL_NAME,
} from "../../src/server/plugin/links.ts";
import { crc32 } from "../../src/server/plugin/zip.ts";

const repo = new URL("../../", import.meta.url);
const decoder = new TextDecoder();
const addFormats = ((addFormatsModule as unknown as { default?: unknown })
  .default ?? addFormatsModule) as (ajv: Ajv2020) => void;

const generated = await pluginFiles();
const tree = await pluginTree();
const skill = `${PLUGIN_ROOT}skills/${SKILL_NAME}/`;
const text = (path: string) => decoder.decode(generated.files[path]);

test("the committed plugin directory is exactly what the sources generate (run bun run plugin:generate)", async () => {
  const committed = await committedPluginFiles(repo);
  expect(
    Object.keys(committed).sort(),
    "the set of files under public/plugin differs",
  ).toStrictEqual(Object.keys(generated.files).sort());
  for (const [path, bytes] of Object.entries(generated.files)) {
    expect(committed[path], `${path} is stale`).toStrictEqual(bytes);
  }
});

test("the public origin is one https value and every generated text that names an origin uses it", () => {
  expect(PUBLIC_ORIGIN).toMatch(/^https:\/\/[^/]+$/);
  expect(DEFAULT_PUBLIC_ORIGIN).toStrictEqual("https://learn.joshhale.me");
  const manifest = parseJson<ReturnType<typeof pluginManifest>>(
    text(`${PLUGIN_ROOT}.claude-plugin/plugin.json`),
  );
  expect(manifest.homepage).toStrictEqual(`${PUBLIC_ORIGIN}/plugin`);
  for (const path of Object.keys(generated.files).filter((path) =>
    /\.(md|json|mjs)$/.test(path),
  )) {
    const urls = text(path).match(/https?:\/\/[^\s"'`)<>]+/g) ?? [];
    for (const url of urls) {
      assert(
        url.startsWith(PUBLIC_ORIGIN) ||
          url.startsWith("https://json-schema.org") ||
          url.startsWith("https://example.com"),
        `${path} names ${url}; only the public origin is allowed`,
      );
    }
  }
});

test("generation is deterministic and the marketplace pins the archive it serves", async () => {
  const again = await pluginFiles();
  expect(again.files).toStrictEqual(generated.files);
  expect(again.commit).toStrictEqual(generated.commit);
  const marketplace = parseJson<ReturnType<typeof marketplaceManifest>>(
    text(`${PLUGIN_ROOT}marketplace.json`),
  );
  expect(marketplace.name).toStrictEqual(MARKETPLACE_NAME);
  expect(
    marketplace.plugins.length,
    "this marketplace lists the one plugin the site serves",
  ).toStrictEqual(1);
  expect(marketplace.plugins[0].name).toStrictEqual(PLUGIN_NAME);
  expect(marketplace.plugins[0].source).toStrictEqual({
    source: "archive",
    url: `${PUBLIC_ORIGIN}/plugin/${ARCHIVE_FILE}`,
    sha256: generated.archiveSha256,
  });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    generated.files[`${PLUGIN_ROOT}${ARCHIVE_FILE}`] as BufferSource,
  );
  expect(
    [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join(""),
  ).toStrictEqual(generated.archiveSha256);
  const manifest = parseJson<ReturnType<typeof pluginManifest>>(
    text(`${PLUGIN_ROOT}.claude-plugin/plugin.json`),
  );
  expect(manifest.name).toStrictEqual(PLUGIN_NAME);
  expect(manifest.version).toStrictEqual(marketplace.plugins[0].version);
});

/** Read a stored-entry ZIP: the central directory, then each entry's name, CRC and bytes. */
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endOffset = bytes.length - 22;
  expect(
    view.getUint32(endOffset, true),
    "end of central directory",
  ).toStrictEqual(0x06054b50);
  const count = view.getUint16(endOffset + 10, true);
  let offset = view.getUint32(endOffset + 16, true);
  const entries = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index++) {
    expect(view.getUint32(offset, true)).toStrictEqual(0x02014b50);
    const crc = view.getUint32(offset + 16, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(
      bytes.subarray(offset + 46, offset + 46 + nameLength),
    );
    const localNameLength = view.getUint16(localOffset + 26, true);
    const start = localOffset + 30 + localNameLength;
    const content = bytes.subarray(start, start + size);
    expect(crc32(content), `${name} CRC`).toStrictEqual(crc);
    entries.set(name, content);
    offset += 46 + nameLength;
  }
  return entries;
}

test("the archive holds the plugin directory: manifest at the root, the skill, and nothing generated twice", () => {
  const entries = readZip(generated.files[`${PLUGIN_ROOT}${ARCHIVE_FILE}`]);
  expect([...entries.keys()].sort()).toStrictEqual(Object.keys(tree).sort());
  for (const [path, content] of entries) {
    expect(decoder.decode(content), path).toStrictEqual(tree[path]);
  }
  assert(entries.has(".claude-plugin/plugin.json"));
  assert(
    !entries.has("marketplace.json") && !entries.has(ARCHIVE_FILE),
    "the archive does not contain the marketplace or itself",
  );
});

/** Serve the database-free app on a loopback port for git and the scripts. */
function serve(handler: (request: Request) => Promise<Response>) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    close: () => server.stop(true),
  };
}

test("git clone works against the served repository and yields the plugin directory at the generated commit", async () => {
  const server = serve(app);
  const directory = await mkdtemp(join(tmpdir(), "learn-"));
  try {
    const clone = await run(
      "git",
      [
        "clone",
        "--quiet",
        `${server.origin}/plugin/${REPOSITORY_DIR}`,
        "plugin",
      ],
      { cwd: directory },
    );
    expect(clone.code, clone.stderr).toStrictEqual(0);
    const head = await run("git", ["rev-parse", "HEAD"], {
      cwd: `${directory}/plugin`,
    });
    expect(head.stdout.trim()).toStrictEqual(generated.commit);
    for (const [path, content] of Object.entries(tree)) {
      expect(
        await Bun.file(`${directory}/plugin/${path}`).text(),
        path,
      ).toStrictEqual(content);
    }
    const fsck = await run("git", ["fsck", "--strict"], {
      cwd: `${directory}/plugin`,
    });
    expect(fsck.code, fsck.stderr).toStrictEqual(0);
  } finally {
    await server.close();
    await rm(directory, { recursive: true });
  }
});

test("the plugin routes serve the page, the manifests, the skill, the archive and the repository with the right media types", async () => {
  const page = await app(new Request("https://learn.example/plugin"));
  expect(page.status).toStrictEqual(200);
  expect(page.headers.get("content-type")).toStrictEqual(
    "text/html; charset=utf-8",
  );
  const markup = await page.text();
  expect(markup).toContain(
    `claude plugin marketplace add https://learn.example/plugin/marketplace.json`,
  );
  expect(markup).toContain(
    `claude plugin install ${PLUGIN_NAME}@${MARKETPLACE_NAME}`,
  );
  expect(markup).toContain(
    `git clone https://learn.example/plugin/${REPOSITORY_DIR}`,
  );
  expect(markup).toContain(`~/.claude/skills/${SKILL_NAME}`);
  expect(markup).toContain("LEARN_TOKEN");
  const expectations: Array<[string, string]> = [
    ["/plugin/marketplace.json", "application/json; charset=utf-8"],
    ["/plugin/.claude-plugin/plugin.json", "application/json; charset=utf-8"],
    [`/plugin/skills/${SKILL_NAME}/SKILL.md`, "text/markdown; charset=utf-8"],
    [
      `/plugin/skills/${SKILL_NAME}/scripts/validate.mjs`,
      "text/javascript; charset=utf-8",
    ],
    [`/plugin/${ARCHIVE_FILE}`, "application/zip"],
    [`/plugin/${REPOSITORY_DIR}/info/refs`, "application/octet-stream"],
  ];
  for (const [path, type] of expectations) {
    const response = await app(new Request(`https://learn.example${path}`));
    expect(response.status, path).toStrictEqual(200);
    expect(response.headers.get("content-type"), path).toStrictEqual(type);
    expect<Uint8Array>(
      new Uint8Array(await response.arrayBuffer()),
      path,
    ).toStrictEqual(
      generated.files[`${PLUGIN_ROOT}${path.slice("/plugin/".length)}`],
    );
  }
  const escape = await app(
    new Request("https://learn.example/plugin/../tools/lesson-validator.js"),
  );
  assert(escape.status === 200 || escape.status === 404);
  await escape.body?.cancel();
});

test("the capability document points at the plugin with absolute links that resolve", async () => {
  const body = await readJson<ReturnType<typeof capabilitiesFor>>(
    await app(new Request("https://learn.example/api/v1/capabilities")),
  );
  expect(body.links.plugin).toStrictEqual("https://learn.example/plugin");
  expect(body.plugin.name).toStrictEqual(PLUGIN_NAME);
  expect(body.plugin.tokenEnvironmentVariable).toStrictEqual("LEARN_TOKEN");
  for (const key of [
    "page",
    "marketplace",
    "manifest",
    "archive",
    "skillDocument",
  ] as const) {
    const href: string = body.plugin[key];
    assert(href.startsWith("https://learn.example/plugin"), `${key}: ${href}`);
    const response = await app(new Request(href));
    expect(response.status, key).toStrictEqual(200);
    await response.body?.cancel();
  }
  expect(body.plugin.repository).toStrictEqual(
    `https://learn.example/plugin/${REPOSITORY_DIR}`,
  );
  const refs = await app(new Request(`${body.plugin.repository}/info/refs`));
  expect(refs.status).toStrictEqual(200);
  expect(await refs.text()).toContain(`${generated.commit}\trefs/heads/main`);
  expect(body.plugin.install.claudeCode).toStrictEqual([
    `claude plugin marketplace add ${body.plugin.marketplace}`,
    `claude plugin install ${PLUGIN_NAME}@${MARKETPLACE_NAME}`,
  ]);
  for (const href of [
    body.plugin.marketplace,
    body.plugin.archive,
    body.plugin.repository,
    body.plugin.skillDocument,
    body.links.plugin,
  ]) {
    assert(
      body.authentication.publicRoutes.includes(href),
      `${href} is public`,
    );
  }
});

test("the skill's texts are the plugin's texts adapted for lesson/v1 and carry the resolver's own numbers", async () => {
  const skillDocument = text(`${skill}SKILL.md`);
  expect(skillDocument).toMatch(/^---\nname: lesson\ndescription: .+\n---\n/);
  for (const step of [
    "### 1. Establish the source",
    "### 2. Read the authoring rules",
    "### 3. Write lesson.json",
    "### 3b. Attack your own draft",
    "### 4. Validate",
    "### 5. Submit",
    "### 6. Report",
  ])
    expect(skillDocument).toContain(step);
  assert(
    !/build\.mjs|renderer|show_widget|fragment\.html/.test(skillDocument),
    "the build-and-render steps are gone",
  );
  for (const required of [
    `exactly ${OPTION_COUNT} options`,
    `${CARD_WORDS_MIN} to\n${CARD_WORDS_MAX} words`,
    `at least ${DRAWABLE_MIN} drawable`,
    '"reserved": true',
    "LEARN_TOKEN",
    "unknown",
    "client_version",
    "session_reference",
    `${PUBLIC_ORIGIN}/api/v1/lessons`,
    `${PUBLIC_ORIGIN}/api/v1/capabilities`,
    "/learn/<lessonId>",
  ])
    expect(skillDocument).toContain(required);
  assert(
    !skillDocument.includes("mastery.") ||
      skillDocument.includes("never the word mastery"),
  );

  const authoring = text(`${skill}references/authoring.md`);
  for (const required of [
    "shared option set",
    "Distractor provenance",
    "correctingCardId",
    "## Short-answer Questions",
    "## Cards",
    "paragraph",
    "never the reserved instance",
    `${OPTION_RATIO_MAX} times`,
    `${CARD_WORDS_MIN} to ${CARD_WORDS_MAX} words`,
    "| `card.words` |",
    "| `pool.drawable.minimum` |",
  ])
    expect(authoring).toContain(required);
  assert(
    !/corrected_by|"X"|item's key/.test(authoring),
    "the quiz plugin's field names are adapted",
  );

  const schemaReference = text(`${skill}references/lesson-schema.md`);
  for (const definition of [
    "### concept",
    "### option",
    "### misconception",
    "### card",
    "### mcq",
    "### numeric",
    "### short",
    "### source",
    "### provenance",
  ])
    expect(schemaReference).toContain(definition);
  expect(schemaReference).toContain(
    `array of [option](#option) (min ${OPTION_COUNT}, max ${OPTION_COUNT})`,
  );

  const diagnostics = text(`${skill}references/diagnostics.md`);
  expect(diagnostics).toStrictEqual(
    await Bun.file(new URL("docs/diagnostics.md", repo)).text(),
  );
  const catalog = parseJson<typeof diagnosticsReference>(
    text(`${skill}references/diagnostics.json`),
  );
  expect(catalog.diagnostics.map((entry) => entry.code)).toStrictEqual(
    DIAGNOSTIC_CODES,
  );

  expect(text(`${skill}scripts/lesson-validator.js`)).toStrictEqual(
    await Bun.file(new URL("public/tools/lesson-validator.js", repo)).text(),
  );
  const readme = text(`${PLUGIN_ROOT}README.md`);
  for (const required of [
    "claude plugin marketplace add",
    "git clone",
    `~/.claude/skills/${SKILL_NAME}`,
    "LEARN_TOKEN",
  ])
    expect(readme).toContain(required);
});

test("the example in the schema reference passes the JSON Schema and fails the resolver only on Card length", async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(lessonSchema);
  const example = exampleLesson();
  assert(validate(example), JSON.stringify(validate.errors));
  expect(text(`${skill}references/lesson-schema.md`)).toContain(
    JSON.stringify(example, null, 2),
  );
  const resolved = await resolveLesson(example);
  expect([
    ...new Set(resolved.diagnostics.map((diagnostic) => diagnostic.code)),
  ]).toStrictEqual(["card.words"]);
});

const scripts = new URL(`${skill}scripts/`, repo).pathname;

test("validate.mjs runs the bundled resolver: exit 0 with OK on the demo lesson, exit 1 with codes and fixes on a broken one", async () => {
  const good = await run("bun", [
    `${scripts}validate.mjs`,
    new URL("fixtures/lessons/browser-http-cache.json", repo).pathname,
  ]);
  expect(good.code, good.stderr).toStrictEqual(0);
  expect(good.stdout).toMatch(
    /^OK: valid lesson\/v1, 0 warning\(s\), fingerprint sha256:[0-9a-f]{64}\n$/,
  );
  const bad = await run("bun", [
    `${scripts}validate.mjs`,
    new URL("fixtures/authoring/invalid/demo-path-two-diagnostics.json", repo)
      .pathname,
  ]);
  expect(bad.code).toStrictEqual(1);
  expect(bad.stdout).toContain("FAIL lesson.key.longest at /concepts:");
  expect(bad.stdout).toContain("FAIL card.words at /concepts/0/cards/0/body:");
  expect(bad.stdout).toContain("fix: Write 80 to 200 words");
  expect(bad.stdout).toContain("FAILED: 2 error(s), 0 warning(s)");
  const usage = await run("bun", [`${scripts}validate.mjs`]);
  expect(usage.code).toStrictEqual(2);
});

test("validate.mjs --remote agrees byte for byte with the resolution route", async () => {
  const server = serve(app);
  try {
    const result = await run(
      "bun",
      [
        `${scripts}validate.mjs`,
        new URL("fixtures/lessons/browser-http-cache.json", repo).pathname,
        "--remote",
      ],
      {
        clearEnv: true,
        env: { PATH: process.env.PATH ?? "", LEARN_BASE_URL: server.origin },
      },
    );
    expect(result.code, result.stderr + result.stdout).toStrictEqual(0);
    expect(result.stdout).toContain(
      "remote 200 from " + server.origin + ": identical to the local result",
    );
  } finally {
    await server.close();
  }
});

const TOKEN = "learn_pat_testprefix_" + "s".repeat(43);

/** Drafts in memory with the same fingerprint idempotency as the Turso repository. */
class MemoryLessons implements LessonRepository {
  revisions: StoredRevision[] = [];
  constructor(private fixture: Lesson) {}
  deletedLessons() {
    return Promise.resolve([]);
  }
  newestOf() {
    return Promise.resolve(null);
  }
  contents() {
    return Promise.resolve([]);
  }
  bringBack() {
    return Promise.resolve(null);
  }
  isDeleted() {
    return Promise.resolve(false);
  }
  deleteLesson() {
    return Promise.resolve(false);
  }
  restore() {
    return Promise.resolve(0);
  }
  featured() {
    return Promise.resolve(this.fixture);
  }
  createLesson(
    _account: string,
    resolved: ResolvedLesson,
  ): Promise<StoredRevision> {
    const existing = this.revisions.find(
      (revision) => revision.fingerprint === resolved.fingerprint,
    );
    if (existing) return Promise.resolve(existing);
    const lessonId = crypto.randomUUID();
    const revisionId = crypto.randomUUID();
    const stored: StoredRevision = {
      lessonId,
      revisionId,
      revisionNumber: 1,
      status: "draft",
      fingerprint: resolved.fingerprint,
      content: { ...resolved.normalizedLesson, lessonId, revisionId },
      createdAt: Date.now(),
      agent: null,
    };
    this.revisions.push(stored);
    return Promise.resolve(stored);
  }
  createRevision(account: string, _lessonId: string, resolved: ResolvedLesson) {
    return Promise.resolve(this.createLesson(account, resolved));
  }
  getRevision() {
    return Promise.resolve(null);
  }
  latestRevision() {
    return Promise.resolve(null);
  }
  learnableRevision() {
    return Promise.resolve(null);
  }
  listMine() {
    return Promise.resolve([]);
  }
  shelf() {
    return Promise.resolve([]);
  }
  setArchived() {
    return Promise.resolve(0);
  }
  setTags() {
    return Promise.resolve([]);
  }
  tags() {
    return Promise.resolve([]);
  }
  findByFingerprint() {
    return Promise.resolve(null);
  }
  standing() {
    return Promise.resolve([]);
  }
}

async function draftApp() {
  const dependencies = await fixtureDependencies();
  const lessons = new MemoryLessons(
    (await dependencies.lessons.featured(FIXTURE_ACCOUNT.id))!,
  );
  const application = createApp({
    ...dependencies,
    lessons,
    auth: {
      authenticate(request, scope) {
        if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) {
          return Promise.resolve({ ok: false, reason: "unauthenticated" });
        }
        if (scope !== "lessons:write") {
          return Promise.resolve({ ok: false, reason: "forbidden" });
        }
        return Promise.resolve({
          ok: true,
          principal: { accountId: "owner", scopes: ["lessons:write"] },
        });
      },
    },
  });
  return { application, lessons };
}

test("submit.mjs creates a draft, prints the learning URL, returns the same revision twice and never prints the token", async () => {
  const { application, lessons } = await draftApp();
  const server = serve(application);
  const lesson = new URL("fixtures/lessons/browser-http-cache.json", repo)
    .pathname;
  const submit = (env: Record<string, string>, ...extra: string[]) =>
    run("bun", [`${scripts}submit.mjs`, lesson, ...extra], { env });
  try {
    const first = await submit({
      LEARN_TOKEN: TOKEN,
      LEARN_BASE_URL: server.origin,
    });
    expect(first.code, first.stderr + first.stdout).toStrictEqual(0);
    expect(lessons.revisions.length).toStrictEqual(1);
    const { lessonId, revisionId } = lessons.revisions[0];
    expect(first.stdout).toContain("Created draft revision (201)");
    expect(first.stdout).toContain(`lessonId:    ${lessonId}`);
    expect(first.stdout).toContain(`revisionId:  ${revisionId}`);
    expect(first.stdout).toContain(
      `learn:       ${server.origin}/learn/${lessonId}`,
    );

    const second = await submit({
      LEARN_TOKEN: TOKEN,
      LEARN_BASE_URL: server.origin,
    });
    expect(second.code).toStrictEqual(0);
    expect(
      lessons.revisions.length,
      "the same document creates no second revision",
    ).toStrictEqual(1);
    expect(second.stdout).toContain(`revisionId:  ${revisionId}`);

    const wrong = await submit({
      LEARN_TOKEN: "learn_pat_wrongprefi_" + "w".repeat(43),
      LEARN_BASE_URL: server.origin,
    });
    expect(wrong.code).toStrictEqual(1);
    expect(wrong.stdout).toContain("401");
    const missing = await submit({ LEARN_BASE_URL: server.origin });
    expect(missing.code).toStrictEqual(1);
    expect(missing.stderr).toContain("LEARN_TOKEN is not set");
    const onCommandLine = await submit(
      {
        LEARN_TOKEN: TOKEN,
        LEARN_BASE_URL: server.origin,
      },
      TOKEN,
    );
    expect(onCommandLine.code).toStrictEqual(2);

    for (const output of [first, second, wrong, missing, onCommandLine]) {
      assert(
        !output.stdout.includes(TOKEN) && !output.stderr.includes(TOKEN),
        "the token never appears in output",
      );
      assert(
        !/learn_pat_[A-Za-z0-9_-]{10}_/.test(output.stdout + output.stderr),
        "no token-shaped string appears in output",
      );
    }
  } finally {
    await server.close();
  }
});

test("the Claude Code plugin validator accepts the plugin and the marketplace manifests", async () => {
  const which = await run("which", ["claude"]).catch(() => null);
  if (!which || which.code !== 0) {
    console.log("claude CLI not installed; skipping");
    return;
  }
  const plugin = await run("claude", [
    "plugin",
    "validate",
    new URL(PLUGIN_ROOT, repo).pathname,
    "--strict",
  ]);
  expect(plugin.code, plugin.stdout + plugin.stderr).toStrictEqual(0);
  const directory = await mkdtemp(join(tmpdir(), "learn-"));
  try {
    await mkdir(`${directory}/.claude-plugin`);
    await Bun.write(
      `${directory}/.claude-plugin/marketplace.json`,
      generated.files[`${PLUGIN_ROOT}marketplace.json`],
    );
    const marketplace = await run("claude", [
      "plugin",
      "validate",
      directory,
      "--strict",
    ]);
    expect(
      marketplace.code,
      marketplace.stdout + marketplace.stderr,
    ).toStrictEqual(0);
  } finally {
    await rm(directory, { recursive: true });
  }
});
