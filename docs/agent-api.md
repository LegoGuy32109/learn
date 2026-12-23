# Agent API design

Status: agreed on 2026-12-22, being built in the order at the end, which says how
far it is. `docs/api-v1.md` stays the contract for what the server does today.
When a part is built, its contract moves there.
`docs/adr/0001-label-for-agents.md` says why agents use a label.

Labels, the guide, the error codes, the change log and the hourly limit are
built: `docs/api-v1.md`, "Labels for agents".

## Purpose

Any agent that can run `curl` can work with a learner's lessons, without an API
key. The learner signs up with a passkey, copies one prompt and pastes it to
their agent. The prompt holds a URL and a header. Everything else the agent
learns from the replies.

```text
x-learn-label: <label>
```

A real label is never written in this repository, a commit or an example. Use
`<label>`.

## Decisions

### Anyone can sign up with a passkey

The site is open. Its first page says what it is and offers **Create account** and
**Sign in**. Creating an account asks for a display name and a passkey, and
nothing else: no email and no password.

- Every account is separate. One learner never sees another's lessons, progress
  or comments. There is no public library yet.
- A new shelf is empty. It shows the prompt to copy, because the first lesson
  comes from the learner's own agent.
- **Settings** gets three more parts: the labels, the devices with a passkey, and
  **Delete my account**, which asks first and then removes the account with all
  its lessons, progress and comments for good.
- Accounts that exist today stay as they are and get the same Settings.
- Today some reads look at every account: `featured()` returns the newest
  published lesson of anyone, and `learnableRevision()` accepts any published
  revision. Both must be limited to the account before sign-up opens.

### Two ways back in without the passkey

- **Another device.** Settings makes a one-time link that adds a passkey on a
  second device. It is today's invite link, made by the signed-in learner instead
  of a script, and it still expires after ten minutes. Settings lists the devices
  and can remove one, but never the last.
- **A recovery code.** Sign-up shows it once and asks the learner to save it. It
  works once: it adds a new passkey, then shows a new code. Only its hash is
  stored. An account from before this change makes its first code in Settings,
  where any learner can also replace theirs.

Wrong codes are limited to five an hour from one address. A learner who has
neither a device nor the code has lost the account, and sign-up says so.

### An account has a label for each place its agents run

The label is a phrase of five random words, such as
`word-word-word-word-word`. The server generates it, and the learner does not
choose it: a chosen word could be guessed, and the label opens one person's
lessons and answers.

An account can have up to 10 labels that work at once, for example one for each
LLM site. When one leaks, the learner turns off that one and the others go on
working. Settings lists them, each with the name the learner gave it (such as
"ChatGPT"), when it was made, when it was last used and how many lessons it
changed. There the learner can:

- **Create a label**, with a name;
- **Copy the prompt** for a label, with the label filled in;
- **Replace** one: the old phrase stops at once and a new one takes its name; or
- **Turn off** one.

Built, except for one part that comes with undoing an update (step 6): after a
leak, Settings also offers what that label changed since a time the learner
picks, so its changes can be undone together.

The label is not a sign-in. It cannot open Settings, make another label, restore
a lesson or write progress. But anyone who has it can use it, so Settings says
in one line what it can read and change. Every label of an account can do the
same.

Agents keep it in their memory and send it in plain sight, so the design expects
that it leaks one day. That is acceptable because an agent can do nothing through
it that cannot be undone, and the learner can replace it in one step.

### A labeled call can read everything about learning

A labeled call can read:

- every lesson with its full content, archived lessons included;
- the tags;
- the progress on each lesson;
- the synchronized answers, including short answers as they were typed; and
- the learner's comments.

This lets an agent build the next lesson on what was missed. It is the same for
every account. The cost is accepted: anyone who has a learner's label can read
the same, including lessons made from work, so Settings says so beside the label.

It cannot read what belongs to signing in: passkeys, sessions, invites and
personal tokens. Drill answers and unsubmitted drafts never leave the device, so
no agent sees them.

### A Card holds text, simple formatting and named colors

Built. The rule is part of `lesson/v1`, so it holds for a token as well as the
label: `docs/api-v1.md`, "Markup in Cards and feedback".

### Delete is real for agents, and the learner can restore

`DELETE` sets `deleted_at` on the lesson. There is no flag for deletion and no
question to the learner. A deleted lesson leaves the shelf's lists, the tags and
its learning URL at once, and moves to the shelf's **Deleted** tab. Its
revisions, tags and progress stay in the database.

- Any signed-in user restores their own lessons from the Deleted tab, one or
  many at once. A restored lesson comes back with its tags and all its progress.
- The Deleted tab shows which agent deleted each lesson and when, so a bad batch
  is easy to see and select.
- An agent cannot restore. The reply to a delete says where the learner can.
- Deleting a lesson that is already deleted succeeds and changes nothing.
- Reading a deleted lesson answers `410`, and sending the same document again
  answers `409`, both with `code: "lesson.deleted"`. A fingerprint belongs to one
  revision, so the same document cannot become a second lesson.
- The shelf reply lists deleted lessons in a field of their own, not in
  `lessons`. An installed copy from before the change then never shows one as
  live. A device that holds a copy must read that field too: otherwise it takes
  the lesson for one the server never had, shows "Sync failed" and offers to
  erase its progress for good.
- The server still accepts progress for a deleted lesson from a device that was
  offline.
- Nothing is purged. A permanent delete is a later decision.

Accepted cost: anyone who has the label can delete every lesson of that account. The
learner selects them all in the Deleted tab and restores them.

### An update is a new revision, and progress stays where it is

An agent updates a lesson by sending the whole changed document. The server
stores it as the next Lesson Revision and never edits an old one.

- The learner stays on the revision they started, marked **Outdated**. Moving to
  the new one starts it from the beginning, and they choose when. This is what
  the application does today. It holds for a typo fix too.
- A lesson that was not started opens on the new revision.
- An update names the revision it was made from. When that is no longer the
  newest, the server answers `409` with `code: "revision.stale"` and the newest
  revision's ID, and stores nothing. Two agents that edit the same lesson then
  cannot overwrite each other unseen: the second reads the lesson again and
  repeats its change.
- Every older revision stays readable, so a bad update is undone by sending the
  earlier content as a new revision. Today the same content is recognized by its
  fingerprint and returned as the old revision, without becoming the newest.
  Undoing an update needs that rule to change.

### Agents change lessons, and only the learner makes progress

| A labeled call can | It cannot |
| --- | --- |
| add a lesson, which is on the shelf at once | record an answer, a Card as Seen or any other progress |
| update a lesson | discard progress or move the learner to a new revision |
| add and remove tags | restore a deleted lesson |
| archive a lesson and bring it back | create invites, passkeys or tokens |
| delete a lesson | publish to the Library |

Progress events are immutable, so a false answer could never be taken back.
Everything in the first column can be undone.

Adding a lesson to the shelf is not **Publish to Library**, which stays a human
action. Say "add" for the first and keep "publish" for the second.

### The label works beside tokens, on the same routes

There is one API. The `/api/v1` lesson routes accept the browser session, a
personal token or the label, tried in that order. Tokens stay a tool for the
site's owner, made with the scripts.

- The label finds its account in a table, `agent_labels`. A replaced label stays
  there as revoked, so a call with it gets a clear answer and it is never handed
  to anyone else.
- The server setting `LEARN_AGENT_API` turns every label off at once when it says
  `off`. That is the switch for abuse, and tokens go on working.
- What a token may do does not change. A token with `lessons:write` still
  uploads progress; the label never does.
- A sign-in invite needs a token with `account:owner`, or the learner's own
  session to add a device. The label never makes one.

A new requirement on an existing route, such as naming the revision an update was
made from, holds for labeled calls only. For a token it is optional, because
`/api/v1` never refuses a request it accepted before.

### Every change carries the agent's name

```text
x-learn-agent: claude-code
```

A labeled call that changes something must send its name, 1 to 60 characters.
Without one the server answers `400` with `code: "agent.unnamed"`, stores nothing
and shows the header to add. A read needs only the label.

The server keeps a log of labeled changes: the label used, the agent's name, the
time, the action, the lesson, what it was before (such as the tags it had), and
the caller's address and `user-agent`. The log feeds the Deleted tab, lets
someone undo one agent's changes since a given time, and gives an address to
block.

The name is what the caller says it is, so it proves nothing about a stranger.
The label used is certain, and it shows where a leak came from. A lesson
document still carries its `provenance`, which names the model that wrote it.

### Limits protect the application

| Limit | Where | What it stops |
| --- | --- | --- |
| 300 requests a minute from one address, on every `/api/` path | A Vercel firewall rule, before the function runs | A loop or a flood that would use up the plan's function calls and compute |
| 100 changed lessons an hour for each account, shared by all its labels | The application, counted from the change log | A stranger who adds or deletes lessons slowly enough to pass the first limit |
| 500 lessons for each account, deleted ones included | The application | One account that fills the database |
| 20 new accounts a day, on the whole site | The application | A script that makes accounts |

- A request that names several lessons counts each of them.
- Over the second limit the server answers `429` with `code: "changes.limit"` and
  `retry-after`. Reads go on working.
- The learner's own use of the browser and calls with a token count toward the
  first limit only.
- The Hobby plan allows one rate limit rule for each project, with a window of 10
  seconds to 10 minutes, counted by address and separately in each Vercel
  region. A flood from many addresses gets past it. Vercel's own attack
  protection is on by default for that case.
- The firewall answers in its own words, so its `429` does not carry the
  application's problem document.
- The limit is 300 and not the 100 first agreed. The application sends up to four
  requests for each tap while a lesson is open, so a learner who reads fast passes
  100 a minute.
- A copy of the application from before step 1 takes a `429` as a final refusal and
  never uploads that progress. That is why the rule came after it.

### Vercel's logs are not the record of changes

What Vercel keeps about a call on the Hobby plan, from its documentation in
December 2026:

| Kept | For | Holds |
| --- | --- | --- |
| Runtime logs | 1 hour | Time, method, path with its query, status, `user-agent`, region, duration, memory, outgoing requests and anything the application prints |
| Observability | 12 hours | Totals of requests, function calls and errors, without a breakdown by path |

Request headers and bodies are not among the fields it lists, so the label, the
agent's name and the lesson do not show there unless the application prints them.
Two rules follow:

- The label never goes in a URL, because URLs are logged.
- The change log in the database is the only lasting record of who changed what.

### The learner leaves comments for agents

The learner highlights text in a Card and leaves a comment about it. An agent
reads the comments from a stretch of time and acts on them.

In the application:

1. Highlighting text in a Card shows a small tooltip with two buttons: a speech
   bubble and copy.
2. Copy puts the highlighted text on the clipboard.
3. The speech bubble opens a text field with the placeholder **Leave comment for
   your agent**. It takes up to 1,000 characters.
4. Save adds one row to the new `comments` table.
5. The commented text stays highlighted in the Card. Choosing the highlight opens
   the comment, to edit or delete it.

Delete removes the row for good. The highlight looks different from an author's
`<mark>`, so the learner can tell their own comment from the lesson's emphasis.

The tooltip must not cover the phone's own selection menu. A guest gets copy
only, because a comment needs an account.

A comment is not linked to a Card. It carries a description of where it was
made, so another part of the application can use the same table without a
migration:

| Column | Holds |
| --- | --- |
| `id`, `account_id` | A UUIDv4 made in the browser, and the account |
| `body` | The comment, 1 to 1,000 characters |
| `surface` | The part of the application, such as `lesson.card` |
| `path` | The page, such as `/learn/<lessonId>` |
| `place` | The same in words, such as "How Tokio schedules tasks, Card 2 of 3" |
| `quote` | The highlighted text, at most 500 characters, or null |
| `context_json` | What that surface needs to find the place again: for a Card, the lesson, revision, Concept and Card IDs, the paragraph and the position in it |
| `written_at`, `changed_at` | When the learner first saved it, and when the server last got a new text for it |

`context_json` has no foreign keys. A comment stays readable after its lesson is
updated or deleted, because `place` and `quote` say what it was about.

The highlight shows where the Card still holds the quoted text, in a new revision
too. When that text is gone there is nothing to highlight, so the comment can
still be read by agents and cannot be opened in the application.

An agent asks for a stretch of time:

```text
GET /api/v1/comments?since=2026-12-22T00:00:00Z&until=2026-12-23T00:00:00Z
```

- `until` is optional. Without `since` the server returns the last seven days.
  `surface` narrows the list.
- The times compare with `changed_at`. A comment written offline arrives later,
  and an agent that asks for everything since its last visit must still see it.
  An edited comment shows up again for the same reason.
- Agents only read comments. They do not write, answer or mark one as done: a
  labeled call that tries gets `403`. The learner deletes a comment that is dealt
  with. An agent can therefore trust that a comment is from the learner, which it
  cannot do for the text of a lesson.
- Comments are saved on the device first and sent when there is a connection,
  like progress.

### The first reply is a one-page guide

```text
GET /api/v1/guide
```

It answers Markdown, about one page, and needs no label. With a label it opens
with one line that says whether the label is accepted and whose account it is, so
an agent knows at once. The capability document, OpenAPI and `docs/api-v1.md` stay as they are, and the
guide links them.

Built: `src/server/api-docs/guide.ts` holds the text, and `docs/api-v1.md` the error
codes. The guide lists only what the server does today, so each later step adds its
lines: delete with step 5 and comments with step 7.

### An error tells the agent what to do next

Built, with these codes still to come:

| Status | `code` | `detail` tells the agent to |
| --- | --- | --- |
| `409`, `410` | `lesson.deleted` | ask the user to restore the lesson in the Deleted tab |

No reply ever contains the right label.

## Routes

What is left to build. The routes that take a label today are in `docs/api-v1.md`.

| Route | Today | With this design |
| --- | --- | --- |
| `DELETE /api/v1/lessons/{id}` | None | New: token or label |
| `PUT /api/v1/shelf/restore` | None | New: session only |
| `POST /api/v1/accounts` | None | New, public: starts the passkey sign-up |
| `POST /api/v1/sign-in-invites` | Token | Also the session, to add a device |
| `POST /api/v1/recoveries` | None | New, public: starts a new passkey with the code |
| `GET /api/v1/passkeys` and `DELETE /api/v1/passkeys/{id}` | None | New, session only: list and remove devices |
| `DELETE /api/v1/account` | None | New, session only |
| `GET /api/v1/comments` | None | New: session, token or label |
| `POST /api/v1/comments`, `PUT` and `DELETE /api/v1/comments/{id}` | None | New: session only |

## The prompt for an agent

Built: `agentPrompt` in `src/shared/agents/label.js`, shown for each label in Settings
with a copy button. It gets the word "comments" with step 7. With sign-up (step 10) the
empty shelf makes the first label and shows its prompt.

The last paragraph matters: a careful agent refuses to keep or send something
that looks like a secret unless its user says that it may.

An agent that runs in a cloud sandbox can reach only the sites its settings
allow. There `learn.joshhale.me` has to be on the list first.

## What to build first

1. **Live.** The Card markup rule in the resolver, safe rendering in the browser,
   and progress sync that waits and tries again after a `429`.
2. **Live.** The firewall rate limit: `docs/vercel.md`, "Rate limit".
3. **Built.** Labels in Settings with their prompts, the agent's name, the change log
   and the hourly limit.
4. **Built.** The guide and the error codes. Now one account can use the agent API. The
   check for a stale revision came with it, because an update has to name its base from
   its first day.
5. Delete, with the Deleted tab.
6. Undoing an update, and undoing what one label changed.
7. Comments: the table and routes, then the tooltip and the highlights.
8. Adding and removing devices, and the recovery code.
9. Reads limited to one account, the account limits and **Delete my account**.
10. The first page and **Create account**. This opens the site.

Each step can ship alone. Sign-up comes last, because every step before it also
protects other people's accounts.

## Not in this design

- Agents that record answers or progress.
- A permanent delete of one lesson.
- A list of all comments in the application, which would also reach a comment
  whose text is gone.
- Sharing lessons between accounts, and the public library.
