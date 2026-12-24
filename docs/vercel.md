# Vercel

The application runs as one Vercel project on the Bun runtime. Lessons,
progress, accounts and passkeys are in Turso (`docs/turso-databases.md`), so
nothing on Vercel holds data.

| Item | Value |
| --- | --- |
| Domain | `https://learn.joshhale.me` |
| Framework preset | None (`null` in `vercel.json`) |
| Bun version | `1.4.x`, set in `vercel.json` |
| Build command | `bun run vercel:output`, set in `vercel.json` |
| Entrypoint | `server.ts` |
| Production branch | `main` |

Vercel's Bun runtime is in beta. The newest version it offers is 1.4, so the app
runs on 1.4 there. Local tooling and CI use Bun 1.5, the first version with
`bun lint`. CI also runs the unit tests on 1.4, so an API that exists only in 1.5
fails there first.

Do not set `engines.bun` in `package.json` to a range that leaves out 1.4. It
overrides `bunVersion`, and Vercel then falls back to Bun 1.3 without a warning.

## No compile step

Nothing in this repository is compiled, on a laptop, in CI or on Vercel. Bun runs
the TypeScript files directly, and the browser gets its JavaScript as written.
`bun run check` runs TypeScript as a checker only. It writes no files, and a
deploy does not wait for it.

Vercel always runs one build per deployment, and that cannot be turned off. Its
`bun` preset would use that build to turn every server module into `.mjs`, even a
plain JavaScript one, and to type check again. So `vercel.json` sets no preset.
Its build command runs `scripts/vercel-output.ts`, which copies files into the
layout that Vercel deploys as it is
([Build Output API](https://vercel.com/docs/build-output-api)):

| Path in `.vercel/output` | Content |
| --- | --- |
| `static/` | `public/` |
| `functions/index.func/` | `server.ts`, `src`, `public`, `fixtures` and the runtime packages |
| `config.json` | Static files first, then the function for every other request |

The empty `installCommand` skips a full install, because the script installs only
the runtime packages, inside the function.

To run what a deploy would run, with the local database:

```bash
bun run vercel:output
bun --env-file=.env .vercel/output/functions/index.func/index.mjs
```

When the server needs another file or directory at run time, add it to
`SERVER_FILES` in the script.

## How a request is served

Vercel serves the files under `public/` from its CDN. Every other request goes
to one function that runs `server.ts`. The function holds `src/client`,
`src/shared`, `public` and `fixtures` because the server reads them from disk: it
serves the browser modules under `/src/`, and it hashes the shell for the service
worker.

`headers` in `vercel.json` puts `nosniff` and the referrer policy on the files the
CDN serves. The application sets them on its own responses.

Every page also carries a Content-Security-Policy, from `contentSecurityPolicy` in
`src/server/http.ts`. It names what a page may load, which is only this site's own files, and a nonce
for the page's own inline scripts. A script, image or frame from anywhere else is refused, and
no other site can show a page in a frame. The service worker keeps the offline page with its policy.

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
| `LEARN_AGENT_API` | Optional. `off` turns every agent label off; tokens and the browser go on working. |

Do not put `LEARN_OWNER_TOKEN` or `TURSO_API_KEY` on Vercel. Only the scripts on
this machine use them.

Every push deploys, a branch to a preview address. The Hobby plan allows 100 deployments a
day, previews included, and after that production has to wait too. So push seldom, and give a
branch that only runs a workflow a name that starts with `tmp-`: `vercel.json` skips those.

A preview deployment needs its own values. Give the Preview environment the
`learn-local` connection from `.env`, never `learn-prod`. Without them a preview
builds but cannot start. Passkeys do not work on a preview address, because
they are bound to the configured host.

A changed variable takes effect on the next deployment.

## Rate limit

One firewall rule on the project limits calls to the API: paths that start with `/api/`,
counted by address in a fixed window of 60 seconds, 300 requests. Past that Vercel refuses
the call before the function runs. The Hobby plan allows this one rule. The application
sends up to four requests for each tap, and waits and tries again after a `429`.

Vercel can also answer a script with a `403` and `x-vercel-mitigated: challenge`, long before that
limit. No code and no firewall rule of this project does that. `docs/api-v1.md` tells agents what to
do under "The host's bot check".

## Deploy

A push to `main` deploys to production once the repository is connected to the
Vercel project. CI does not gate it. The pre-push hook in `.githooks` (enabled
with `bun run hooks`) runs `bun run verify` first.

When a commit adds a migration, run `bun run db:migrate:prod` before you push
it. The serving application never runs a migration.

`bun run deploy` publishes the working tree with the Vercel CLI instead. It
refuses to upload while `learn-prod` has a pending migration, and it runs the
production smoke afterwards. It needs `bunx vercel login` and `bunx vercel link`
once per machine. `.vercelignore` keeps env files and tests out of
the upload. Its root patterns also match inside `static/`, so a rule such as
`/docs` there would take `public/docs` off the CDN.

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

A signed-in learner uses **Add a device** in Settings instead. This command is for an account
with no device left and no recovery code.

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
