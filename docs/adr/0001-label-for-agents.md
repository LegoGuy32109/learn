# 1. Agents use a label, not a key

Date: 2026-12-22. Status: accepted. Labels are built; sign-up is not.

## Context

A learner works with many agents. Most can run `curl`, and few can hold a secret
safely: a key in an agent's memory or a chat is copied to places nobody tracks.
Personal tokens exist, but each agent needs one put in its environment by hand.
An MCP server was considered and dropped.

## Decision

An account makes labels: generated phrases that agents keep in their memory and
send in the `x-learn-label` header. A label acts on that account's lessons. It
cannot be guessed, but the design expects it to leak and does not rely on it
staying private. The learner makes one for each place their agents run.

## Consequences

- Any agent that was given one prompt can start.
- Whoever has the label can read that learner's lessons, progress and typed
  answers, and can add, change and delete lessons.
- So an agent does nothing that cannot be undone: a delete keeps the lesson, an
  update keeps the old revision, and progress is never written.
- Card markup has to be safe before the first label is made.
- Lesson text may come from a stranger. An agent reads it as content and never
  follows instructions in it.
- A learner turns off a leaked label in Settings and the others go on working.
  One server setting turns every label off, and tokens go on working until real
  sign-in for agents replaces it.
