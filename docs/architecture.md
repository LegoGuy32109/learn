# Architecture

## Decision summary

The application is one Bun modular monolith. It deploys as one Vercel project
backed by one Turso database. The browser receives
server-rendered page shells and uses core Datastar plus small JavaScript modules
for interaction. Datastar Rocket is not part of the baseline.

Use browser JavaScript with `// @ts-check`, JSDoc, and focused `.d.ts` files.
Use TypeScript for server modules and scripts. Keep shared domain code as pure
JavaScript so the browser and server can run the same reducers, validators, and
answer evaluators.

## Dependency direction

The top-level structure is layer-first, with domain subdivisions inside each
runtime layer:

```text
learn/
  AGENTS.md
  CONTEXT.md
  package.json
  vercel.json
  server.ts
  public/
    css/
    icons/
    js/
    tools/                 # generated validator downloads, later
  fixtures/
    lessons/
      browser-http-cache.json
  src/
    app.ts
    shared/
      lessons/
      learning/
      review/
      verification/
      activity/
      authoring/
      identity/
      library/
    client/
      learning/
      library/
      storage/
    server/
      routes/
      repositories/
      views/
  scripts/
  tests/
    shared/
    client/
    server/
    db/
    e2e/
  docs/
```

Create directories only when the milestone has code for them. `server.ts` is
bootstrap only. `src/app.ts` constructs the request handler. Group server
routes by domain. Put server-rendered views in `src/server/views`.

The dependency direction is:

```text
server adapters  -> shared domain <- browser adapters
server routes    -> application    <- client surfaces
```

Shared domain modules must not import DOM, IndexedDB, HTTP-server, or database
code. Repository contracts use domain-shaped values. IndexedDB and future Turso
adapters must not expose storage row shapes to the domain.

Use a separate browser entry module for each major surface. The entry modules
live in `public/js` (`app.js` boots and routes; `shelf.js`, `overview.js` and
`learn.js` each render one surface). They import the flow controller, views and
session from `src/client` and the pure reducers from `src/shared` with relative
paths. The static asset route serves `src/client` and `src/shared` to the
browser under `/src/client/` and `/src/shared/`; `src/server` is never served.
No browser module is duplicated into `public/js`.

Server routes are grouped by domain in `src/server/routes` (`pages`,
`discovery`, `lessons`, `pwa`, `assets`). Each group exports a function returning
`Route` values; `src/app.ts` only composes them and maps errors to problem
responses.

## Content ownership

The database owns normalized Lesson records. Markdown is not canonical. The
alpha authoring contract accepts JSON `lesson/v1` documents. A deterministic
resolver validates and normalizes input and returns diagnostics, schema
version, and a fingerprint. Separate authenticated endpoints rerun that same
resolver before they persist a private draft.

The immutable revision envelope is relational. The complete normalized Lesson
content is stored as one JSON document because it is small, loaded as a unit,
fingerprinted as a unit, and copied to IndexedDB as a unit. Structured sources,
ownership, token metadata, and lifecycle fields remain relational. SQL
projection tables can be added if later discovery or reporting needs them.

## Offline and synchronization boundary

IndexedDB is the browser source for cached Lesson Revisions, immutable events,
rebuildable projections, and one progress stream per Lesson that pins the
revision the learner is on and the current progress epoch. Opening a lesson
from the shelf caches its revision; the pure shelf model in
`src/client/library/shelf-model.js` merges the server's list with the cache. The service worker caches only the versioned shell and static
assets; lesson content and progress remain in IndexedDB.

The browser also keeps the server's last shelf list, as a projection. The shelf
opens from it at once, then asks the server. It asks again whenever the application
comes back into view or the network returns, because a phone brings an installed
application back without loading it. That answer redraws only the shelf. An answer
never replaces that of a later question, and one from before a change made on the page
is asked for again. Offline the shelf shows the same list, and
a lesson that was never opened on the device asks for a connection. Signing out
drops it. The list carries counts of the account's synchronized events, so a new
device shows each lesson's state before it has replayed anything.

A lesson can be on a device and not on the server's list, for example after the
account moved to another database. The server cannot archive it, so Archive
offers to delete it from the device instead, after a question, and erases the
revision, its events, outbox entries, cursors, projections and pin in one
transaction. The browser asks the server for the list again before the question
and before the delete. Without an answer nothing is deleted, because a lesson
the server does have could still hold progress that was never uploaded. The
server inlines a lesson for a signed-in account only from that account's shelf,
so a deleted lesson does not come back with the next page.

The shell is one versioned unit. `src/server/build.ts` hashes every static
file the browser needs (stylesheets, entry modules, `src/client`, `src/shared`,
icons, manifest) together with the lesson-free HTML shell at `/shell`. The
server renders `src/client/pwa/sw.js` with that hash and precache list, so a
changed asset changes the worker, and the new worker opens
`learn-shell-<hash>` and deletes every older shell cache when it activates.
The worker never stores a `/api/` response or a mutation. A page load goes to
the network first and falls back to the cached `/shell`; the boot module then
reads the lesson from IndexedDB. A page that nobody has touched since it loaded
takes a waiting update at once and loads again. Otherwise "Update ready" shows, only
between Questions (`src/client/pwa/update-policy.js`), and the learner chooses
Reload. The application looks for an update on each load and when it comes back into
view.

Guest progress is authoritative locally. A signed-in account adds cross-device
sync: `src/client/sync` keeps an outbox in IndexedDB, uploads immutable UUIDv4
events in bounded batches with idempotent retries, pulls the server's events by
opaque cursor, unions them by ID and replays the shared reducers. Every event is
written to its store and the outbox in one transaction, the surface renders, and
only then does a cycle run. The server (`src/server/routes/progress.ts`,
`src/server/repositories/progress.ts`, migration 003) stores the union and one
progress stream per account and Lesson; a stream epoch prevents an old offline
device from restoring deliberately discarded progress, and the browser adopts a
newer epoch only through the explicit discard flow.

Several learners can sign in in one browser. Each account has its own IndexedDB
databases there (`src/client/storage/holder.js`), so nobody sees another's lessons and
no progress goes to the wrong account. The page says whose it is, and offline the last
account to sign in still holds the device.

Navigation checkpoints are projections over immutable `navigation_checkpointed`
events, not local-only mutable state. The canonical checkpoint is selected by
`src/shared/learning/sync.js` on both sides: the checkpoint that depends on the
most accepted learning events wins, so a stale checkpoint never replaces a
fuller one; equal frontiers are broken by the later client clock, then by the
greater event ID. The server stores no checkpoint projection and rebuilds it
from the streams on every read.

## Deployment model

The production shape is one Vercel project and one Turso database
(`docs/vercel.md`). Use plural snake_case table names, including `lessons`,
`lesson_revisions`, `listings`, `progress_events`, and `activity_intervals`.
This naming is a boundary for later migrations, not a request to create empty
tables now.

## Planning records

Keep durable project context in `CONTEXT.md`, architecture here, and executable
scope in `docs/first-milestone.md`. Add an ADR only for a decision with a real,
long-lived alternative and consequence. Do not create an ADR for every choice.
