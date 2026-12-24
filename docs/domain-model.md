# Domain model

## Lesson content

- **Lesson**: Stable identity that owns an ordered series of immutable Lesson
  Revisions.
- **Lesson Revision**: Immutable instructional snapshot. It owns assumed
  knowledge, ordered Concepts, Cards, Question Pools, Questions, source
  references, author-at-creation, provenance, schema version, and fingerprint.
- **Concept**: The unit of checking, learning, and later retention. It contains
  at least two Cards and one or more Question Pools.
- **Card**: One teaching idea, written as an array of paragraphs of 80 to 200
  words in total. Slides, Sounds and quotes can stand between them, and the words of a quote do not count. A Card becomes Seen only when the learner chooses Continue.
  Shown as a correction, a Card is clamped to its first paragraph.
- **Slides**: One still picture or several in the same place, drawings or staves. They can stand on a Card, in
  a Question, under its feedback and on an option, which then hides its text until the answer.
- **Sound**: Notes, written as ABC text, behind a button that plays them. It stands where Slides can,
  and can show its staff, or show it only after the answer.
- **Quote**: The literal words of a source on a Card, as long as they need to be, with the title of the
  source, its authors and the place in it.
- **Option set**: Exactly three options with stable IDs, owned by a Concept and
  shared by every MCQ in it. Each MCQ names its key, so the key moves and the
  options do not.
- **Misconception**: A belief, written as the belief itself, owned by a Concept
  and corrected by a Card in the same Concept. Every MCQ distractor maps to
  one misconception.
- **Question**: An MCQ, numeric, or short-answer prompt in a Pool. Use
  `Question`, not `Item`, in code, APIs, and UI. A Question may be `reserved`:
  Checks never draw it, so the Wrap-up can ask something unseen. A numeric
  Question is never reserved.
- **Pool**: Interchangeable Questions that probe one Concept: at least three
  drawable and one reserved.
- **Library Listing**: A future mutable discovery record that points to one
  published Lesson Revision. Its database table is `listings`. It owns display
  title, description, tags, categories, discovery state, promotional state, and
  its current revision reference. Artwork is outside 1.0.

## Progress states

Cards are binary: unseen or Seen. Concepts and Lessons derive one of these
monotonic states:

```text
not_started -> in_progress -> seen -> learned -> retained
```

- A Concept or Lesson becomes In Progress when its first Card becomes visible
  through learner navigation.
- A Concept is Seen when Continue has been chosen on all its Cards.
- A Lesson is Seen when all Cards in all Concepts are Seen.
- A Concept Check is formative and cannot make a Concept Learned.
- A Concept becomes Learned when the learner answers its Wrap-up Question
  correctly.
- A Lesson becomes Learned when every Concept is Learned.
- `learned_at` is set once from the answer that first satisfied the rule.
- Retention is deferred. Later, the first successful due review sets
  `retained_at`, and later successful reviews update it. Incorrect answers never
  move a state backward.

Verification is separate evidence. It never changes learning progress or a
retention schedule.

## The shelf

The shelf lists the lessons an account owns. The learner finds one by searching
its title, its tags and its Concept titles, or by filtering on its state or on a
tag. There are no folders: a lesson can have several tags, and it never needs
one to be found.

- **Continue** holds up to three lessons that are In Progress or Seen, the last
  studied first.
- **Archived** is a mark one account puts on a lesson to take it off the shelf's
  lists. It is not a progress state. The lesson keeps its revisions, its
  progress and its URL, a new revision does not bring it back, and Restore
  undoes it.

- **Tag** is a word one account files lessons under, such as `tokio`. The
  learner and any agent with a write token can add and remove tags. A tag has
  one spelling: lower case, hyphens for spaces. It exists while a lesson carries
  it. Tags belong to the Lesson and not to a revision, so they never change a
  fingerprint.

The filters are one list in `src/client/library/shelf-view.js`. A later state is
one more entry there.

## Agents

- **Agent**: An AI model that works with lessons through the API for the
  learner. It is not an account and never signs in. It gives its own name with
  every change, and the application takes its word for it.
- **Label**: A generated phrase an agent sends in `x-learn-label` to act on one
  account's lessons. An account can have several, one for each place its agents
  run, and the learner can replace or turn off each one. It is not a sign-in, a
  token or a tag. Anyone who has it can use it.
- **Deleted**: A date on a lesson that takes it off the shelf and closes its
  learning URL. Its revisions and progress stay, and the learner can restore it
  on the page `/deleted`. Archived is different: an archived lesson can still be
  opened and studied.
- **Deleted for good**: What the learner does to an archived or a deleted lesson
  to remove it with its revisions, progress and comments. Nobody can restore it,
  and no agent can do it. The code says erased.
- **Comment**: Up to 1,000 characters the learner leaves for an agent, with a
  description of where it was made: on highlighted words of a Card, on a
  Question or on the whole lesson. It belongs to the account and not to a Card,
  a lesson or any other record, so any part of the application can take one. The
  learner can edit it, and deleting it is permanent.
- **Thread**: A comment with the replies to it, from the learner and their
  agents. Only the learner starts one. Either side settles it, and a new reply
  opens it again. It waits for an agent while it is open and the last word is
  the learner's.

All of these are built: `docs/api-v1.md`.

## Learning evidence

Persist three learning event types in the first milestone:

- `lesson_started`
- `card_seen`
- `question_answered`

All events have UUIDv4 IDs, a Lesson Revision ID, a progress epoch, and an
occurrence timestamp. Question answers also contain the flow kind, Concept ID,
Pool ID, Question ID, attempt ID, submitted answer, and correctness.

Do not persist `concept_learned`, `lesson_learned`, Seen, or In Progress events.
The shared reducer derives them. This prevents contradictory evidence.

Do not measure response time.

## Navigation evidence

Persist `navigation_checkpointed` events in a separate logical stream. A
checkpoint contains enough information to reconstruct:

- the Lesson Revision and progress epoch;
- the flow kind;
- the active Concept and Card or Question;
- the Question attempt ID and deterministic random seed;
- the remaining and retry queues;
- whether an unanswered Question or submitted feedback is visible; and
- the learning-event frontier on which the checkpoint depends.

Unsubmitted short-answer drafts are not checkpointed. The IndexedDB checkpoint
projection can be deleted and rebuilt from these events. The same replay model
must allow a future server to give another device the exact resume position.

## Checks and Wrap-up

At the end of each Concept, run a formative Check from that Concept's
drawable Questions. Reserved Questions are never drawn.

- Correct: show the key's feedback, then continue. Never auto-advance.
- Incorrect: show the chosen option's feedback, the belief behind that option,
  and the correcting Card clamped to its first paragraph with the action
  button above it, then offer an unseen Question from the same Concept.
- Repeated incorrect answers: continue through unseen Questions until correct
  or the Pool is exhausted. If exhausted, show the correcting Card and continue
  to the next Concept.
- I don't know: fail that Question immediately, show the correct answer and a
  link to the correcting Card, and end that Concept's Check for the current
  lesson pass.

After all Cards, the Wrap-up selects one Question per Concept, drawing
reserved Questions first so the learner meets one the Checks never showed. Incorrect answers return later in a shuffled queue. Each Concept
becomes Learned after its Wrap-up Question is answered correctly. The Lesson is
Learned when all Concepts are Learned.

Question and option order are stable across reload. Create a UUIDv4 attempt ID
and random seed at the start of a Check or Wrap-up. A new attempt gets a new
seed.

## Drill

From the overview, **Every question** starts a drill: every Question in every
Pool, reserved ones included, asked once in a random order fixed by a
persisted seed. Every answer gets the same feedback as the learning flow, with
the belief and the clamped correcting Card on a wrong answer. Drill never
re-asks and never awards Seen or Learned.

Drill evidence is its own stream: `drill_question_answered` and
`drill_checkpointed` events carrying a run ID. No learning or navigation event
is written during a drill, so the shelf state and the learning checkpoint are
identical before and after one. The drill checkpoint replays from the drill
stream like the learning checkpoint. A null checkpoint closes the run. The
summary lists each Concept with what happened and repeats that drill does not
earn Learned; it shows no score and no percentage.

## Answer evaluation

- **MCQ**: Store stable option IDs from the Concept's shared set. Shuffle
  display order deterministically and compare the chosen ID with the key.
- **Numeric**: Declare an answer, a non-zero absolute tolerance, and optional
  display unit. Parse a locale-independent decimal. Do not convert units.
  The field takes only a number: a word or an empty field is asked for again
  and is not an answer.
- **Short answer**: Compare the canonical answer and declared aliases after
  Unicode normalization, trimming, whitespace collapse, and case folding. Do
  not use fuzzy matching, stemming, or AI judgment.

Raw short-answer text will sync by default when accounts exist.

## Revisions and publication boundary

Every event names the exact Lesson Revision it happened on and never changes. A
new revision corrects the lesson: the learner moves to it by itself, keeps their
place, and the events of every revision count for it as "Corrections" in
`docs/api-v1.md` says. A Question they answered that now asks something else
brings its Concept back.

A new revision without a Concept the learner started is another lesson. The UI
must then strongly mark theirs as outdated, and the learner must explicitly
discard its progress before moving to the new revision.
Old revisions remain available from existing progress and direct links but stop
appearing in discovery and stop scheduling new reviews.

A future author must complete the normal flow and reach Learned before
verification becomes available. Publication requires the author to complete
one perfect, randomized run over every Question in every Pool. Publishing is a
human UI action called **Publish to Library**; there is no publish API.

