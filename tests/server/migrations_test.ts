// Ticket 51: migration 003 merged and deployed while learn-prod had never run it, and nothing
// caught it before ticket 50 found every progress-sync route answering 500 for hours. These tests
// hold the comparison logic (pendingAgainst) and the read-only pending check (pendingMigrations)
// that scripts/deploy.ts and scripts/smoke-prod.ts now both refuse or fail on.
import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import type {
  Client,
  InStatement,
  ResultSet,
} from "@tursodatabase/serverless/compat";
import type { Row } from "../../src/server/db.ts";
import {
  appliedLedger,
  migrateDatabase,
  migrationHistory,
  pendingAgainst,
  pendingMigrations,
} from "../../src/server/migrations.ts";

test("pendingAgainst lists a migration with no applied entry, in file order", () => {
  const history = [
    { version: "001_a.sql", sql: "", checksum: "aaa" },
    {
      version: "002_b.sql",
      sql: "",
      checksum: "bbb",
    },
  ];
  const pending = pendingAgainst(history, new Map());
  expect(pending.map((migration) => migration.version)).toStrictEqual([
    "001_a.sql",
    "002_b.sql",
  ]);
});

test("pendingAgainst omits a migration whose checksum matches what is applied", () => {
  const history = [
    { version: "001_a.sql", sql: "", checksum: "aaa" },
    {
      version: "002_b.sql",
      sql: "",
      checksum: "bbb",
    },
  ];
  const pending = pendingAgainst(history, new Map([["001_a.sql", "aaa"]]));
  expect(pending.map((migration) => migration.version)).toStrictEqual([
    "002_b.sql",
  ]);
});

test("pendingAgainst throws when an applied migration's checksum no longer matches the file", () => {
  const history = [{ version: "001_a.sql", sql: "", checksum: "aaa" }];
  expect(() =>
    pendingAgainst(history, new Map([["001_a.sql", "changed"]])),
  ).toThrow("001_a.sql changed after application");
});

test("pendingAgainst is empty once every history entry is applied", () => {
  const history = [
    { version: "001_a.sql", sql: "", checksum: "aaa" },
    {
      version: "002_b.sql",
      sql: "",
      checksum: "bbb",
    },
  ];
  const pending = pendingAgainst(
    history,
    new Map([
      ["001_a.sql", "aaa"],
      ["002_b.sql", "bbb"],
    ]),
  );
  expect(pending).toStrictEqual([]);
});

test("pendingAgainst ignores a version the database has that this checkout's history does not", () => {
  // An older checkout must not treat a newer database as broken; it just has nothing to apply.
  const history = [{ version: "001_a.sql", sql: "", checksum: "aaa" }];
  const pending = pendingAgainst(
    history,
    new Map([
      ["001_a.sql", "aaa"],
      ["999_future.sql", "zzz"],
    ]),
  );
  expect(pending).toStrictEqual([]);
});

/** A Client fake that only understands the schema_migrations bookkeeping migrateDatabase issues. */
class FakeMigrationsClient implements Pick<Client, "execute" | "batch"> {
  ledger: Array<{ version: string; checksum: string }> = [];

  execute(stmt: InStatement): Promise<ResultSet> {
    const sql = (typeof stmt === "string" ? stmt : stmt.sql).trim();
    if (sql.startsWith("CREATE TABLE IF NOT EXISTS schema_migrations")) {
      return Promise.resolve(emptyResult());
    }
    if (sql.startsWith("SELECT version, checksum FROM schema_migrations")) {
      return Promise.resolve({
        ...emptyResult(),
        rows: this.ledger.map((row) => rowOf(row)),
      });
    }
    throw new Error(`FakeMigrationsClient does not understand: ${sql}`);
  }

  batch(stmts: InStatement[]): Promise<ResultSet[]> {
    for (const stmt of stmts) {
      const sql = (typeof stmt === "string" ? stmt : stmt.sql).trim();
      if (sql.startsWith("INSERT INTO schema_migrations")) {
        const args = (stmt as { args?: unknown[] }).args ?? [];
        this.ledger.push({
          version: String(args[0]),
          checksum: String(args[1]),
        });
      }
      // Every other statement is a migration file's own DDL; the fake accepts it without modelling
      // the schema, because this test is about the bookkeeping, not the SQL each migration runs.
    }
    return Promise.resolve([]);
  }
}

function emptyResult(): ResultSet {
  return {
    columns: [],
    columnTypes: [],
    rows: [],
    rowsAffected: 0,
    lastInsertRowid: undefined,
    toJSON: () => ({}),
  };
}

/** A result row as the client returns it: readable by column name and by index. */
function rowOf(row: Record<string, string>): Row {
  const values = Object.values(row);
  const proxy: Row = { ...row, length: values.length };
  values.forEach((value, index) => (proxy[index] = value));
  return proxy;
}

test("appliedLedger and pendingMigrations read a fresh database as every history entry pending", async () => {
  const db = new FakeMigrationsClient() as unknown as Client;
  const ledger = await appliedLedger(db);
  expect(ledger.size).toStrictEqual(0);
  const pending = await pendingMigrations(db);
  const history = await migrationHistory();
  expect(pending).toStrictEqual(history.map((migration) => migration.version));
});

test("migrateDatabase applies only what is pending, and pendingMigrations is empty afterward", async () => {
  const db = new FakeMigrationsClient() as unknown as Client;
  const history = await migrationHistory();
  assert(
    history.length >= 1,
    "the repository must carry at least one migration for this test to mean anything",
  );

  const applied = await migrateDatabase(db);
  expect(applied).toStrictEqual(history.map((migration) => migration.version));
  expect(await pendingMigrations(db)).toStrictEqual([]);

  // Idempotent: re-running finds nothing left to do.
  expect(await migrateDatabase(db)).toStrictEqual([]);
});

test("pendingMigrations reports exactly the migrations missing from an under-migrated database", async () => {
  // Simulates ticket 50: learn-prod had 001 and 002 applied but not 003. Seeds a fake database with
  // every migration but the newest already applied, using this checkout's own real checksums, and
  // confirms the read-only check names precisely the gap — the check deploy.ts and smoke-prod.ts
  // now both run before anything relies on the missing table.
  const history = await migrationHistory();
  if (history.length < 2) return; // Nothing to simulate a gap with; the other tests still cover the logic.
  const fake = new FakeMigrationsClient();
  for (const migration of history.slice(0, -1)) {
    fake.ledger.push({
      version: migration.version,
      checksum: migration.checksum,
    });
  }
  const db = fake as unknown as Client;

  const pending = await pendingMigrations(db);
  expect(pending).toStrictEqual([history.at(-1)!.version]);

  const applied = await migrateDatabase(db);
  expect(applied).toStrictEqual([history.at(-1)!.version]);
  expect(await pendingMigrations(db)).toStrictEqual([]);
});
