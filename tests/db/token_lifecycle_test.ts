// Token lifecycle against an ephemeral learn-test-<uuid> database, plus a
// real-process smoke through server.ts and scripts/tokens.ts.
// Every assertion message and log line goes through redaction.

import { step } from "../support/step.ts";
import type { TokenMetadata } from "../../src/server/identity/token-admin.ts";
import { type Finished, run } from "../support/process.ts";
import { parseJson } from "../support/json.ts";
import type { Client, Row } from "../../src/server/db.ts";
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import { DEMO_LESSON as lesson } from "../support/demo-lesson.ts";
import { createApp } from "../../src/app.ts";
import {
  TokenAdmin,
  TokenAdminError,
} from "../../src/server/identity/token-admin.ts";
import { redactBearerTokens } from "../../src/server/identity/redaction.ts";
import { tursoDependencies } from "./support/dependencies.ts";
import { createAccount, createEphemeralDatabase } from "./support/ephemeral.ts";

const METADATA_KEYS = [
  "name",
  "prefix",
  "scopes",
  "createdAt",
  "lastUsedAt",
  "expiresAt",
  "revokedAt",
].sort();

function bearer(token: string): HeadersInit {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
}

async function status(response: Response): Promise<number> {
  await response.body?.cancel();
  return response.status;
}

async function rows(db: Client, prefix: string): Promise<Row> {
  const result = await db.execute({
    sql: "SELECT * FROM api_tokens WHERE token_prefix = ?",
    args: [prefix],
  });
  return result.rows[0];
}

test("token lifecycle in an ephemeral database", async () => {
  const ephemeral = await createEphemeralDatabase();
  const { db } = ephemeral;
  try {
    const accountId = await createAccount(db);
    let now = Date.now();
    const clock = () => now;
    const admin = new TokenAdmin(db, clock);
    const app = createApp(tursoDependencies(db, clock));
    const listLessons = (token: string) =>
      app(
        new Request("http://local/api/v1/lessons", { headers: bearer(token) }),
      );
    const createLesson = (token: string) =>
      app(
        new Request("http://local/api/v1/lessons", {
          method: "POST",
          headers: bearer(token),
          body: JSON.stringify(lesson),
        }),
      );

    const reader = await admin.mint({
      accountId,
      name: "reader",
      scopes: ["lessons:read"],
    });

    await step(
      "only a prefix and a SHA-256 hash are stored; the secret is not recoverable",
      async () => {
        const row = await rows(db, reader.metadata.prefix);
        expect(String(row.token_prefix)).toStrictEqual(reader.metadata.prefix);
        expect(String(row.token_hash).length).toStrictEqual(64);
        assert(
          !Object.values(row).some((value) =>
            String(value).includes(reader.token),
          ),
          "a stored column contains the raw token",
        );
        expect(reader.token.length).toStrictEqual(
          "learn_pat_".length + 10 + 1 + 43,
        );
      },
    );

    await step(
      "a read-only token can list lessons and gets 403 on create",
      async () => {
        expect(await status(await listLessons(reader.token))).toStrictEqual(
          200,
        );
        const forbidden = await createLesson(reader.token);
        expect(forbidden.status).toStrictEqual(403);
        const body = await forbidden.text();
        expect(body).toContain("lessons:write");
        assert(!body.includes(reader.token));
      },
    );

    await step(
      "successful and forbidden authentication both update last_used_at",
      async () => {
        now += 1000;
        await status(await listLessons(reader.token));
        expect(
          Number((await rows(db, reader.metadata.prefix)).last_used_at),
        ).toStrictEqual(now);
        now += 1000;
        await status(await createLesson(reader.token));
        expect(
          Number((await rows(db, reader.metadata.prefix)).last_used_at),
        ).toStrictEqual(now);
      },
    );

    await step(
      "listing shows exactly name, prefix, scopes, created, last used, expiry and revoked",
      async () => {
        const listed = await admin.list(accountId);
        expect(listed.length).toStrictEqual(1);
        expect(Object.keys(listed[0]).sort()).toStrictEqual(METADATA_KEYS);
        expect(listed[0].name).toStrictEqual("reader");
        expect(listed[0].scopes).toStrictEqual(["lessons:read"]);
        expect(listed[0].lastUsedAt).toStrictEqual(now);
        expect(listed[0].expiresAt).toStrictEqual(null);
        expect(listed[0].revokedAt).toStrictEqual(null);
        const serialized = JSON.stringify(listed);
        assert(!serialized.includes(reader.token));
        assert(
          !serialized.includes(
            String((await rows(db, reader.metadata.prefix)).token_hash),
          ),
        );
      },
    );

    await step(
      "an active name cannot be minted twice, and unknown scopes are rejected",
      async () => {
        await assertRejectsAdmin(() =>
          admin.mint({ accountId, name: "reader", scopes: ["lessons:read"] }),
        );
        await assertRejectsAdmin(() =>
          admin.mint({
            accountId,
            name: "publisher",
            scopes: ["lessons:publish"],
          }),
        );
        await assertRejectsAdmin(() =>
          admin.mint({
            accountId,
            name: "past",
            scopes: ["lessons:read"],
            expiresAt: now - 1,
          }),
        );
      },
    );

    await step(
      "an expired token gets 401 the moment its expiry passes",
      async () => {
        const shortLived = await admin.mint({
          accountId,
          name: "short-lived",
          scopes: ["lessons:read", "lessons:write"],
          expiresAt: now + 60_000,
        });
        expect(await status(await listLessons(shortLived.token))).toStrictEqual(
          200,
        );
        now += 60_000;
        expect(await status(await listLessons(shortLived.token))).toStrictEqual(
          401,
        );
        await assertRejectsAdmin(() =>
          admin.rotate(accountId, shortLived.metadata.prefix),
        );
      },
    );

    await step("malformed, unknown and foreign tokens get 401", async () => {
      expect(
        await status(await app(new Request("http://local/api/v1/lessons"))),
      ).toStrictEqual(401);
      expect(await status(await listLessons("not-a-token"))).toStrictEqual(401);
      const forged =
        reader.token.slice(0, -1) + (reader.token.endsWith("A") ? "B" : "A");
      expect(await status(await listLessons(forged))).toStrictEqual(401);
    });

    await step(
      "rotation confirms the new token before revoking the old one",
      async () => {
        now += 1000;
        const rotated = await admin.rotate(accountId, reader.metadata.prefix);
        expect(rotated.replacedPrefix).toStrictEqual(reader.metadata.prefix);
        expect(rotated.metadata.name).toStrictEqual("reader");
        expect(rotated.metadata.scopes).toStrictEqual(["lessons:read"]);
        assert(rotated.token !== reader.token);
        expect(await status(await listLessons(reader.token))).toStrictEqual(
          401,
        );
        expect(await status(await listLessons(rotated.token))).toStrictEqual(
          200,
        );
        const old = await admin.find(accountId, {
          prefix: reader.metadata.prefix,
        });
        expect(old?.revokedAt).toStrictEqual(now);
        const byName = await admin.find(accountId, { name: "reader" });
        expect(byName?.prefix).toStrictEqual(rotated.metadata.prefix);
        await assertRejectsAdmin(() =>
          admin.rotate(accountId, reader.metadata.prefix),
        );
        reader.token = rotated.token;
        reader.metadata = rotated.metadata;
      },
    );

    await step("revocation is immediate and cannot be repeated", async () => {
      now += 1000;
      const revoked = await admin.revoke(accountId, reader.metadata.prefix);
      expect(revoked.revokedAt).toStrictEqual(now);
      expect(await status(await listLessons(reader.token))).toStrictEqual(401);
      await assertRejectsAdmin(() =>
        admin.revoke(accountId, reader.metadata.prefix),
      );
      const active = (await admin.list(accountId)).filter(
        (token) => token.revokedAt == null,
      );
      expect(active.map((token) => token.name)).toStrictEqual(["short-lived"]);
    });

    await step(
      "real-process smoke: mint with the script, use it, revoke it, and the next request fails",
      async () => {
        await realProcessSmoke(ephemeral.url, ephemeral.authToken);
      },
    );
  } finally {
    await ephemeral.destroy();
  }
});

async function assertRejectsAdmin(work: () => Promise<unknown>): Promise<void> {
  let failure: unknown = null;
  try {
    await work();
  } catch (error) {
    failure = error;
  }
  assert(
    failure instanceof TokenAdminError,
    `expected TokenAdminError, got ${redactBearerTokens(String(failure))}`,
  );
}

async function runScript(
  env: Record<string, string>,
  args: string[],
): Promise<Finished> {
  return await run(process.execPath, ["scripts/tokens.ts", ...args], { env });
}

async function waitForServer(base: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/v1/capabilities`);
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server process did not start");
}

async function realProcessSmoke(url: string, authToken: string): Promise<void> {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const base = `http://127.0.0.1:${port}`;
  const env = {
    TURSO_DB_URL: url,
    TURSO_DB_TOKEN: authToken,
    PORT: String(port),
  };
  const server = Bun.spawn([process.execPath, "server.ts"], {
    env: { ...process.env, ...env },
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = server.stderr.getReader();
  const captured: string[] = [];
  const drain = (async () => {
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await stderr.read();
      if (done) break;
      captured.push(redactBearerTokens(decoder.decode(value)));
    }
  })();
  try {
    await waitForServer(base);

    const minted = await runScript(env, [
      "mint",
      "--name",
      "smoke",
      "--scopes",
      "lessons:read",
      "--expires-in",
      "1h",
      "--json",
    ]);
    expect(minted.code, redactBearerTokens(minted.stderr)).toStrictEqual(0);
    const { token, metadata } = parseJson<{
      token: string;
      metadata: TokenMetadata;
    }>(minted.stdout);
    assert(
      typeof token === "string" &&
        token.startsWith(`learn_pat_${metadata.prefix}_`),
    );

    const listed = await runScript(env, ["list"]);
    expect(listed.code, listed.stderr).toStrictEqual(0);
    expect(listed.stdout).toContain(metadata.prefix);
    assert(!listed.stdout.includes(token), "list printed the full token");

    const read = await fetch(`${base}/api/v1/lessons`, {
      headers: bearer(token),
    });
    expect(await status(read)).toStrictEqual(200);
    const write = await fetch(`${base}/api/v1/lessons`, {
      method: "POST",
      headers: bearer(token),
      body: JSON.stringify(lesson),
    });
    expect(await status(write)).toStrictEqual(403);

    const revoked = await runScript(env, [
      "revoke",
      "--prefix",
      metadata.prefix,
    ]);
    expect(revoked.code, revoked.stderr).toStrictEqual(0);
    expect(revoked.stdout).toContain(metadata.prefix);
    assert(!revoked.stdout.includes(token));

    const afterRevoke = await fetch(`${base}/api/v1/lessons`, {
      headers: bearer(token),
    });
    expect(await status(afterRevoke)).toStrictEqual(401);

    const again = await runScript(env, ["revoke", "--prefix", metadata.prefix]);
    expect(again.code).toStrictEqual(1);
    expect(again.stderr).toContain("already revoked");

    assert(!captured.join("").includes(token), "server log leaked the token");
  } finally {
    server.kill("SIGTERM");
    await server.exited;
    await drain;
  }
}
