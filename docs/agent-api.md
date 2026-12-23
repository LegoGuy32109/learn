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
