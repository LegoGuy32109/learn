# Vercel

The application runs as one Vercel project on the Bun runtime. Lessons,
progress, accounts and passkeys are in Turso (`docs/turso-databases.md`), so
nothing on Vercel holds data.

| Item | Value |
| --- | --- |
| Domain | `https://learn.joshhale.me` |
| Framework preset | `bun`, set in `vercel.json` |
| Bun version | `1.4.x`, set in `vercel.json` |
| Entrypoint | `server.ts` |
| Production branch | `main` |

Vercel's Bun runtime is in beta. The newest version it offers is 1.4, so the app
runs on 1.4 there. Local tooling and CI use Bun 1.5, the first version with
`bun lint`. CI also runs the unit tests on 1.4, so an API that exists only in 1.5
fails there first.

Do not set `engines.bun` in `package.json` to a range that leaves out 1.4. It
overrides `bunVersion`, and Vercel then falls back to Bun 1.3 without a warning.

## How a request is served

Vercel serves the files under `public/` from its CDN. Every other request goes
to one function that runs `server.ts`. Two details in `vercel.json` matter:

- `includeFiles` copies `src/client`, `src/shared`, `public` and `fixtures` into
  the function as they are in the repository. The server reads them from disk:
  it serves the browser modules under `/src/`, and it hashes the shell for the
  service worker. Vercel compiles the modules the server imports to `.mjs`, so
  without this setting `/src/shared/json.js` and its neighbors answer 404 and
  the browser application does not start.
- `headers` puts `nosniff` and the referrer policy on the files the CDN serves.
  The application sets them on its own responses.

Vercel ends TLS at its edge and hands the server a plain `http:` request with
`x-forwarded-proto: https`. `publicRequest` in `src/app.ts` restores the public
URL before any route sees the request. The cross-site check, the passkey origin
and absolute links all depend on it.

Every response from the function carries `x-learn-revision` with the Vercel
deployment ID. A local run says `local`.

## Environment variables

Set these on the project for the Production environment. The values are in the
ignored `.env.prod` file.

| Variable | Value |
| --- | --- |
| `TURSO_DB_URL` | The `learn-prod` URL |
| `TURSO_DB_TOKEN` | The `learn-prod` database token (sensitive) |
| `LEARN_SESSION_KEY` | 32 random bytes in base64url (sensitive). Without it every new function instance signs everyone out. |
| `WEBAUTHN_RP_ID` | `learn.joshhale.me` |
| `WEBAUTHN_ORIGINS` | `https://learn.joshhale.me` |

Do not put `LEARN_OWNER_TOKEN` or `TURSO_API_KEY` on Vercel. Only the scripts on
this machine use them.

A preview deployment needs its own values. Give the Preview environment the
`learn-local` connection from `.env`, never `learn-prod`. Without them a preview
builds but cannot start. Passkeys do not work on a preview address, because
they are bound to the configured host.

A changed variable takes effect on the next deployment.

## Deploy

A push to `main` deploys to production once the repository is connected to the
Vercel project. CI does not gate it. The pre-push hook in `.githooks` (enabled
with `bun run hooks`) runs `bun run verify` first.

When a commit adds a migration, run `bun run db:migrate:prod` before you push
it. The serving application never runs a migration.

`bun run deploy` publishes the working tree with the Vercel CLI instead. It
refuses to upload while `learn-prod` has a pending migration, and it runs the
production smoke afterwards. It needs `bunx vercel login` and `bunx vercel link`
once per machine. `.vercelignore` keeps env files, tests and documents out of
the upload.

## Production smoke

```bash
bun run smoke:prod
```

The smoke checks `https://learn.joshhale.me`, or `LEARN_BASE_URL` when it is
set. It compares the migrations in this checkout with the ones `learn-prod` has
applied. It then requests the shell, the service worker, the capability document,
the lesson schema and the validator, resolves the demo lesson, and lists lessons
with the owner token. It reads the owner token from `.env.prod`, never from the
process environment. It prints one `PASS` or `FAIL` line for each check and never
prints a token.

## Roll back

In the Vercel dashboard, open the project's deployments and promote the last
good one. Nothing is rebuilt. To leave a record in the repository, revert the
commit and push.

Migrations are forward-only and additive, so older code works with a newer
schema. To undo data, write a new migration.

## Sign in on a new device

```bash
bun run invite:mint:prod
```

Open the printed link on the device within ten minutes and register a passkey. It
joins the existing account, with its lessons and progress. An account can hold
several passkeys.

A passkey belongs to the host in `WEBAUTHN_RP_ID`. If that value changes, every
device must register again.

## Move the site to another address

1. Change `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGINS` on the project.
2. Change `DEFAULT_PUBLIC_ORIGIN` in `src/server/plugin/links.ts`. The agent
   plugin, its marketplace manifest and the OpenAPI document name it.
3. Run `bun run plugin:generate`, then deploy.
4. Register passkeys again.
