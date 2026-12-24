# Agent API design

Status: agreed on 2026-12-22, being built in the order at the end, which says how
far it is. `docs/api-v1.md` stays the contract for what the server does today.
When a part is built, its contract moves there.
`docs/adr/0001-label-for-agents.md` says why agents use a label.

Labels, the guide, the error codes, the change log, the hourly limit and delete are
built: `docs/api-v1.md`, "Labels for agents" and "Deleted lessons".

`docs/learning-with-your-ai.md` is the next design. It changes two things here: an
update reaches a started lesson by itself, and agents reply to comments. The second is built:
`docs/api-v1.md`, "Threads". Until the first is, this document says how it works.

`docs/card-media.md` is the design after that, and is being built. It adds sound and
pictures to lessons.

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

Built: `docs/api-v1.md`, "Making an account". The site is open. Its first page says what it is and offers **Create account** and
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
- Built: every read is limited to one account, also `featured()` and
  `learnableRevision()`, which looked at all of them before. A device that two learners use
  keeps a separate store for each: `docs/architecture.md`.
- Built: **Delete my account** and the limit of 500 lessons: `docs/api-v1.md`.

### Two ways back in without the passkey

Built: `docs/api-v1.md`, "Devices" and "The recovery code". Sign-up shows the first code and
asks the learner to save it. It says that a learner who has neither a device nor the code has
lost the account.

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

After a leak, Settings also offers what that label changed since a time the
learner picks, so its changes can be undone together: `docs/api-v1.md`, "Undoing changes".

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
label: `docs/api-v1.md`, "Markup in Cards and feedback". Since then Cards,
Questions, feedback and options can also show drawings
and play notes, which the server checks the same way: "Pictures and sounds" there.

### Delete is real for agents, and the learner can restore

Built: `docs/api-v1.md`, "Deleted lessons". There is no flag for deletion and no question
to the learner, any signed-in user restores their own lessons, and a permanent delete is a
later decision.

A device with a copy of the application from before this change that holds a deleted lesson
takes it for one the server never had. It still opens and syncs there, and archiving it
offers to erase that device's copy. Synchronized progress is safe on the server.

Accepted cost: anyone who has the label can delete every lesson of that account. The
learner selects them all on the page of deleted lessons and restores them. Only the learner can
delete a lesson for good.

### An update is a new revision, and progress carries over

An agent updates a lesson by sending the whole changed document. The server
stores it as the next Lesson Revision and never edits an old one.

- The learner goes on with the new revision, at the same place. A Concept comes
  back when a Question they answered in it asks something else, also after a typo
  fix. `docs/learning-with-your-ai.md`, "Corrections", has the rules.
- When the new revision lacks a Concept they started, they stay on theirs, marked
  **Outdated**. Moving then starts the new one from the beginning, and they choose when.
- A lesson that was not started opens on the new revision.
- An update names the revision it was made from. When that is no longer the
  newest, the server answers `409` with `code: "revision.stale"` and the newest
  revision's ID, and stores nothing. Two agents that edit the same lesson then
  cannot overwrite each other unseen: the second reads the lesson again and
  repeats its change.
- Every older revision stays readable, so a bad update is undone by sending the
  earlier content as a new revision. The account's fingerprints are unique in the database,
  so such a revision is stored with its number behind the fingerprint; no reply shows that.

### Agents change lessons, and only the learner makes progress

| A labeled call can | It cannot |
| --- | --- |
| add a lesson, which is on the shelf at once | record an answer, a Card as Seen or any other progress |
| update a lesson, which moves the learner to it | discard progress |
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
the caller's address and `user-agent`. The log feeds the page of deleted lessons, lets
someone undo one agent's changes since a given time, and gives an address to
block.

The name is what the caller says it is, so it proves nothing about a stranger.
The label used is certain, and it shows where a leak came from. A lesson
document still carries its `provenance`, which names the model that wrote it.

### Limits protect the application

| Limit | Where | What it stops |
| --- | --- | --- |
| 300 requests a minute from one address, on every `/api/` path | A Vercel firewall rule, before the function runs | A loop or a flood that would use up the plan's function calls and compute |
| 100 changes an hour for each account, shared by all its labels | The application, counted from the change log | A stranger who adds or deletes lessons slowly enough to pass the first limit |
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

Built: `docs/api-v1.md`, "Comments".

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
lines.

### An error tells the agent what to do next

Built: `docs/api-v1.md`, "Labels for agents". No reply ever contains the right label.

## Routes

All are built, and `docs/api-v1.md` describes them. A sign-up takes two calls,
`POST /api/v1/accounts/options` and `POST /api/v1/accounts`, like every other passkey.

## The prompt for an agent

Built: `agentPrompt` in `src/shared/agents/label.js`, shown for each label in Settings
with a copy button. Sign-up makes the first label, and the empty shelf shows its prompt. The
shelf makes no label by itself, because a learner who turned all of them off would get a new
one without asking.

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
5. **Built.** Delete, with a way back for the learner.
6. **Built.** Undoing an update, and undoing what one label changed.
7. **Built.** Comments: the table and routes, then the tooltip and the highlights.
8. **Built.** Adding and removing devices, and the recovery code.
9. **Built.** Reads limited to one account, 500 lessons for each account and
   **Delete my account**.
10. **Built.** The first page and **Create account**, with the limit of 20 new accounts a
    day. This opens the site.

Each step can ship alone. Sign-up comes last, because every step before it also
protects other people's accounts.

## Not in this design

- Agents that record answers or progress.
- A permanent delete of one lesson.
- A list of all comments in the application, which would also reach a comment
  whose text is gone.
- Sharing lessons between accounts, and the public library.
