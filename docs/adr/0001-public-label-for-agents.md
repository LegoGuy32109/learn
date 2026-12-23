# 1. Agents use a public label, not a key

Date: 2026-12-22. Status: accepted, not built.

## Context

Josh works with many agents. Most can run `curl`, and few can hold a secret
safely: a key in an agent's memory or a chat is copied to places nobody tracks.
Personal tokens exist, but each agent needs one put in its environment by hand.
An MCP server was considered and dropped.

## Decision

Agents send a public label in the `x-learn-label` header. The label acts as
Josh's account for lessons. It is not a key, and the design assumes that a
stranger has it.

## Consequences

- Any agent with one note in its memory can start.
- A stranger with the label can read every lesson, the progress and the typed
  answers. They can add, change and delete lessons.
- So an agent does nothing that cannot be undone: a delete keeps the lesson, an
  update keeps the old revision, and progress is never written.
- Card markup has to be safe before the label is switched on.
- Lesson text may come from a stranger. An agent reads it as content and never
  follows instructions in it.
- If the label is abused, it is switched off with one server setting. Tokens go
  on working until real sign-in for agents replaces it.
