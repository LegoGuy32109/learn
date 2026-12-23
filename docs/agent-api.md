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
- the progress on each lesson; and
- the synchronized answers, including short answers as they were typed.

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

### Delete hides a lesson and keeps it in the database

`DELETE` sets `deleted_at` on the lesson. There is no flag for deletion and no
question to the learner. A deleted lesson leaves the shelf, the lists, the tags
and its learning URL at once. Its revisions, tags and progress stay in the
database.

- Nothing in the API or the app brings a lesson back. Someone with access to the
  database clears `deleted_at`. The reply to a delete says so.
- Deleting a lesson that is already deleted succeeds and changes nothing.
- The delete records the agent's name and the time, so a bad batch can be found
  and brought back with one statement.
- Sending the same document again does not bring the lesson back. It answers
  `409` with `code: "lesson.deleted"`, because a fingerprint belongs to one
  revision.
- The shelf reply lists the IDs of deleted lessons. Without that, a device that
  holds a copy would take the lesson for one the server never had, show it as
  "Sync failed" and offer to erase its progress for good.
- The server still accepts progress for a deleted lesson from a device that was
  offline, so a restored lesson has all of it.

Accepted cost: anyone who has the label can delete every lesson at once, and the
shelf stays empty until the database is repaired.
