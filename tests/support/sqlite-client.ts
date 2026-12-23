// A stand-in for the Turso client over an in-memory SQLite database, with every migration applied.
// It runs the repositories' own SQL without a network, so a query and its in-memory twin can be
// held to the same answers. It covers only what the repositories call: execute and batch.
import { Database } from "bun:sqlite";
import type { Client } from "../../src/server/db.ts";
import { migrateDatabase } from "../../src/server/migrations.ts";

type Statement = string | { sql: string; args?: Array<string | number | null> };

export async function sqliteClient(): Promise<Client> {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  const run = (statement: Statement) => {
    const { sql, args = [] } =
      typeof statement === "string" ? { sql: statement } : statement;
    if (/^\s*select/i.test(sql)) {
      return { rows: db.query(sql).all(...args), rowsAffected: 0 };
    }
    if (/\breturning\b/i.test(sql)) {
      const rows = db.query(sql).all(...args);
      return { rows, rowsAffected: rows.length };
    }
    return { rows: [], rowsAffected: db.query(sql).run(...args).changes };
  };
  const client = {
    execute: (statement: Statement) => Promise.resolve(run(statement)),
    batch: (statements: Statement[]) =>
      Promise.resolve(db.transaction(() => statements.map(run))()),
  } as unknown as Client;
  await migrateDatabase(client);
  return client;
}
