// Deploys the working tree to Vercel production with the Vercel CLI, then runs the production smoke.
// A push to `main` deploys on its own; this is for publishing by hand, with the two checks a push
// does not get. .vercelignore keeps every env file on this machine.
//
// Before anything is uploaded, this refuses to deploy when learn-prod has a pending migration: a
// revision that needs a table the database lacks answers 500 on every route that reads it. The
// application itself never runs a migration (docs/turso-databases.md); apply one with
// `bun run db:migrate:prod` first.
//
// Usage: bun run deploy [--no-smoke]
// Needs `bunx vercel login` and `bunx vercel link` once per machine.

import { pendingProductionMigrations } from "./production-migrations.ts";

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn(command, {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${command.join(" ")} exited with ${code}`);
}

const pending = await pendingProductionMigrations();
if (pending.length) {
  console.error(
    `Refusing to deploy: learn-prod has not applied ${pending.length} migration(s) this checkout carries: ${
      pending.join(", ")
    }.\n` +
      "Run `bun run db:migrate:prod` first, then deploy again.",
  );
  process.exit(1);
}

await run(["bunx", "vercel", "deploy", "--prod"]);
if (!process.argv.includes("--no-smoke")) {
  await run(["bun", "run", "smoke:prod"]);
}
