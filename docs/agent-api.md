# Agent API design

Status: being designed. Nothing here is built, and `docs/api-v1.md` stays the
contract for what the server does today. When a part is built, move its contract
there.

## Purpose

Any agent that can run `curl` can work with Josh's lessons, without an API key.
The agent's memory holds one note: a public URL and a header to send with it.
Everything else it learns from the replies.

```text
x-learn-label: <label>
```

The real label is never written in this repository, a commit or an example. Use
`<label>`.

## Decisions

### The label is public and acts as one account

The label says which calls come from Josh's agents. It is not a key and it
stops nobody: assume that a stranger can find it. A call that carries it acts on
the lessons of Josh's account.

If it is abused, the agent API is switched off and replaced by one with real
sign-in. That is acceptable because an agent can do nothing through it that
cannot be undone.

### A labeled call can read everything about learning

A labeled call can read:

- every lesson with its full content, archived lessons included;
- the tags;
- the progress on each lesson;
- the synchronized answers, including short answers as they were typed; and
- the learner's comments.

This lets an agent build the next lesson on what was missed. The cost is
accepted: anyone who has the label can read the same, including lessons made
from work.

It cannot read what belongs to signing in: passkeys, sessions, invites and
personal tokens. Drill answers and unsubmitted drafts never leave the device, so
no agent sees them.

### A Card holds text, simple formatting and named colors

A Card's heading and paragraphs, and a Question's feedback, may use:

| Markup | For |
| --- | --- |
| `<code>`, `<em>`, `<strong>` | Code, italics and bold, without attributes |
| `<span data-color="red">` | Colored text |
| `<mark data-color="yellow">` | A background highlight; plain `<mark>` is yellow |

The colors are `red`, `orange`, `yellow`, `green`, `blue` and `purple`. The app
owns the exact shade of each, one for the light theme and one for the dark, so
text stays readable in both. A `style`, a `class` or a hex value is refused.
Color never carries the meaning alone: the text must read the same without it.

No other markup is allowed: no script, link or image. A link belongs in the
lesson's `sources`.

- The resolver refuses anything else with a diagnostic that names the tag and
  the fix, such as writing `&lt;T&gt;` for a literal `<T>`. It never cleans a
  document silently, so the agent knows what was stored.
- The rule is part of `lesson/v1`, so it holds for a token as well as the label.
- The browser shows only this markup whatever the database holds, because older
  revisions were stored before the rule.

This comes first when the API is built. Today Cards and feedback are shown as raw
HTML, so a script in one would run in the learner's signed-in browser. Check the
lessons already in production against the rule before the resolver enforces it.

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

Accepted cost: anyone who has the label can delete every lesson at once. The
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
personal token or the label, tried in that order. The label resolves to the
account in the server's settings.

- The label lives in the server setting `LEARN_AGENT_LABEL`. Without that setting
  the label is off, so removing it stops every labeled call at the next deploy,
  and tokens go on working. That is the switch for abuse.
- Changing the setting to another word is the smaller step. Each agent's memory
  note then needs the new word.
- What a token may do does not change. A token with `lessons:write` still
  uploads progress; the label never does.
- Sign-in invites still need a token with `account:owner`.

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

The server keeps a log of labeled changes: the name, the time, the action, the
lesson, what it was before (such as the tags it had), and the caller's address
and `user-agent`. The log feeds the Deleted tab, lets someone undo one agent's
changes since a given time, and gives an address to block.

The name is what the caller says it is. It helps the learner trace their own
agents, and it proves nothing about a stranger. A lesson document still carries
its `provenance`, which names the model that wrote it.

### Two limits protect the application

| Limit | Where | What it stops |
| --- | --- | --- |
| 100 requests a minute from one address, on every `/api/` path | A Vercel firewall rule, before the function runs | A loop or a flood that would use up the plan's function calls and compute |
| 100 changed lessons an hour, shared by all labeled calls | The application, counted from the change log | A stranger who adds or deletes lessons slowly enough to pass the first limit |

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
| `context_json` | The IDs that surface knows: for a Card, the lesson, revision, Concept and Card |
| `written_at`, `received_at` | When the learner saved it, and when the server got it |

`context_json` has no foreign keys. A comment stays readable after its lesson is
updated or deleted, because `place` and `quote` say what it was about.

An agent asks for a stretch of time:

```text
GET /api/v1/comments?since=2026-12-22T00:00:00Z&until=2026-12-23T00:00:00Z
```

- `until` is optional. Without `since` the server returns the last seven days.
  `surface` narrows the list.
- The times compare with `received_at`. A comment written offline arrives later,
  and an agent that asks for everything since its last visit must still see it.
- Only the signed-in learner writes a comment. A labeled call that tries gets
  `403`. An agent can therefore trust that a comment is from the learner, which
  it cannot do for the text of a lesson.
- Comments are saved on the device first and sent when there is a connection,
  like progress.
