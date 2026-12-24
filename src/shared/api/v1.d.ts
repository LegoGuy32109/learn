// The JSON bodies of /api/v1, as the server sends them. The routes check their replies against
// these types with `satisfies`, and the browser and the tests read replies as them.

import type { Lesson } from "../lessons/types.d.ts";

/** RFC 9457 problem details. Structured refusals add a `code` and their own members. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  code?: string;
}

/** A Lesson's progress stream: the revision it is pinned to and the epoch evidence goes under. */
export interface StreamState {
  lessonId: string;
  lessonRevisionId: string;
  epoch: number;
}

/** `POST /api/v1/progress/{stream}` accepted the batch. */
export interface PushReply {
  accepted: number;
  duplicates: number;
  stream: StreamState | null;
}

/** One rejected event, with the JSON Pointer of the field at fault relative to the events array. */
export interface EventRejection {
  index: number;
  id: string | null;
  code: string;
  path: string;
  message: string;
}

/** `POST /api/v1/progress/{stream}` refused the whole batch. */
export interface RejectedReply extends Problem {
  code: "events.rejected";
  rejections: EventRejection[];
}

/** A push or read under an epoch another device discarded. */
export interface StaleEpochReply extends Problem {
  code: "epoch.stale";
  stream: StreamState | null;
}

/** An event as a pull returns it: the envelope every stream shares, plus its own fields. */
export type PulledEvent = {
  id: string;
  type: string;
  lessonRevisionId: string;
  epoch: number;
  occurredAt: string;
} & Record<string, unknown>;

/** `GET /api/v1/progress/{stream}`: one page after the cursor. */
export interface PullReply {
  events: PulledEvent[];
  cursor: string;
  hasMore: boolean;
  stream: StreamState | null;
  /** The Lesson's newest revision, when the pull named the Lesson. */
  newestRevisionId?: string;
}

/** `GET /api/v1/progress/checkpoint`: the canonical resume position for one revision and epoch. */
export interface CheckpointReply {
  checkpoint: unknown;
  frontier: number;
  learningEvents: number;
  stream: StreamState | null;
}

/**
 * How far the account got on one Lesson, counted from its synchronized events. It lets a device
 * that has never opened the lesson show the right state; the exact progress is replayed on open.
 */
export interface ShelfProgress {
  /**
   * The revision to learn on: the newest, unless it lacks a Concept the learner started. Then it is
   * the newest one that has them all.
   */
  revisionId: string;
  epoch: number;
  started: boolean;
  cardsSeen: number;
  conceptsLearned: number;
  /** Concepts whose Questions come back, because a correction rewrote one that was answered. */
  toRedo: number;
  /** When the server last received a learning event for it, in milliseconds, or null for none. */
  lastActivityAt: number | null;
}

/** One shelf card: a Lesson and its newest revision. Content is not included. */
export interface ShelfLessonReply {
  lessonId: string;
  title: string;
  conceptCount: number;
  /** Every Concept's title, in order, so the shelf can be searched by what a lesson teaches. */
  conceptTitles: string[];
  cardCount: number;
  questionCount: number;
  latestRevisionId: string;
  latestRevisionNumber: number;
  /** Older revisions with the same content as the newest, after an update was undone. Progress on one is not outdated. */
  sameAsLatest: string[];
  status: RevisionStatus;
  updatedAt: number;
  /** The account put this lesson away. It stays readable and keeps its progress. */
  archived: boolean;
  /** The words the account files this lesson under, in order. */
  tags: string[];
  /** Null before the account's first synchronized event on this lesson. */
  progress: ShelfProgress | null;
}

/** A deleted lesson: what the shelf knew of it, with when it went and who deleted it. */
export interface DeletedLessonReply extends ShelfLessonReply {
  deletedAt: number;
  /** The name the agent gave, or null when a token deleted it. */
  deletedBy: string | null;
}

/** `GET /api/v1/shelf`. */
export interface ShelfReply {
  lessons: ShelfLessonReply[];
  /** Apart from `lessons`, so a copy of the application that does not know them never shows one as live. */
  deleted: DeletedLessonReply[];
  /** The IDs of lessons that the learner deleted for good. A device erases its copies of them. */
  erased: string[];
}

/** `DELETE /api/v1/lessons/{lesson_id}`. */
export interface LessonDeletedReply {
  lessonId: string;
  deleted: true;
  /** Where the learner can take it back. */
  detail: string;
}

/** `PUT /api/v1/shelf/restore`. */
export interface RestoreReply {
  /** How many of the named lessons the account owns, and so are now on the shelf. */
  count: number;
}

/** `PUT /api/v1/shelf/erase`. */
export interface EraseReply {
  /** Those of the named lessons that are gone for good, now or since an earlier try. */
  erased: string[];
}

/** `PUT /api/v1/shelf/archive`. */
export interface ArchiveReply {
  archived: boolean;
  /** How many of the named lessons the account owns, and so are now in that state. */
  count: number;
}

/** One lesson with every tag it has. */
export interface TaggedLesson {
  lessonId: string;
  tags: string[];
}

/** `PUT /api/v1/shelf/tags`: the named lessons the account owns, as they are after the change. */
export interface TagsChangedReply {
  lessons: TaggedLesson[];
}

export interface TagCount {
  tag: string;
  /** How many lessons carry it, archived ones included. */
  lessons: number;
}

/** `GET /api/v1/tags`. */
export interface TagsReply {
  tags: TagCount[];
}

export type RevisionStatus = "draft" | "published" | "superseded" | "withdrawn";

/** One revision in `GET /api/v1/lessons`. */
export interface RevisionListing {
  lessonId: string;
  revisionId: string;
  revisionNumber: number;
  status: string;
  title: string;
  fingerprint: string;
  createdAt: number;
}

/** `GET /api/v1/lessons`. */
export interface LessonsReply {
  revisions: RevisionListing[];
}

/** A stored Lesson Revision, as `POST /api/v1/lessons` and the revision reads return it. */
export interface RevisionReply {
  lessonId: string;
  revisionId: string;
  revisionNumber: number;
  status: RevisionStatus;
  fingerprint: string;
  content: Lesson;
  createdAt: number;
  /** The name the agent gave that sent it with a label. Null without one, and when the learner undid a change. */
  agent: string | null;
}

/** What a new revision means for a learner who had started the lesson. */
export interface RevisionEffect {
  /** False when it lacks a Concept the learner started: they stay on the revision they have. */
  applies: boolean;
  /** Cards the learner read that say something else now. */
  corrected: number;
  /** The titles of the Concepts whose Questions come back. */
  redo: string[];
}

/** `POST /api/v1/lessons/{id}/revisions`: the revision, and what it did. */
export interface RevisedReply extends RevisionReply {
  effect: RevisionEffect;
}

/** One device that can sign in: a passkey, and what Settings shows about it. */
export interface DeviceReply {
  id: string;
  /** From the browser that registered it, such as "Safari on iPhone". Null when nobody noted it. */
  name: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  /** The passkey that opened this browser's session. */
  current: boolean;
}

/** `GET /api/v1/passkeys`: the ways into the account, oldest device first. */
export interface DevicesReply {
  devices: DeviceReply[];
  /** Null while the account has no recovery code. */
  recoveryCodeMadeAt: number | null;
}

/** `POST /api/v1/recovery-code`: the only time the code is shown. */
export interface RecoveryCodeReply {
  code: string;
  madeAt: number;
}

/** `POST /api/v1/recoveries`: an invite to register a new passkey with. */
export interface RecoveryReply {
  invite: string;
  expiresAt: number;
}

/** `GET /api/v1/session`, and the reply to a completed passkey ceremony. */
export interface SessionReply {
  signedIn: boolean;
  displayName: string | null;
  /** After a sign-up, the first code. After a recovery, the one that replaces the used one. */
  recoveryCode?: string;
}

/** `POST /api/v1/sign-in-invites`. */
export interface InviteReply {
  url: string;
  path: string;
  expiresAt: number;
}

/** `POST /api/v1/passkeys/registration-options`. */
export interface RegistrationOptionsReply {
  options: PublicKeyCredentialCreationOptionsJSON;
}

/** `POST /api/v1/passkeys/authentication-options`. */
export interface AuthenticationOptionsReply {
  options: PublicKeyCredentialRequestOptionsJSON;
}

/** One label the account's agents use, as Settings shows it. */
export interface AgentLabelReply {
  id: string;
  /** The name the learner gave it, such as the place its agent runs. */
  name: string;
  phrase: string;
  /** What the learner pastes to an agent, with the phrase filled in. */
  prompt: string;
  createdAt: number;
  lastUsedAt: number | null;
  /** How many different lessons calls with this label changed, without the changes that were undone. */
  lessonsChanged: number;
  /** The same for the comments it replied to, settled or opened again. */
  threadsChanged: number;
  /** The same for the notes it saved, replaced or retired. */
  notesChanged: number;
}

/** A label that was turned off or replaced, whose changes can still be undone. */
export interface FormerLabelReply {
  id: string;
  name: string;
  turnedOffAt: number;
  lessonsChanged: number;
  threadsChanged: number;
  notesChanged: number;
}

/** One lesson that calls with a label changed, and how. */
export interface AgentChangeReply {
  lessonId: string;
  /** Null when the lesson's title cannot be read anymore. */
  title: string | null;
  /** The names the agents gave. */
  agents: string[];
  actions: Array<"add" | "update" | "tags" | "archive" | "delete">;
  lastChangedAt: number;
}

/** One comment that calls with a label replied to, settled or opened again. */
export interface ThreadChangeReply {
  commentId: string;
  /** The learner's comment. */
  body: string;
  place: string;
  agents: string[];
  actions: Array<"reply" | "settle">;
  lastChangedAt: number;
}

/** One note that calls with a label saved, replaced or retired. */
export interface NoteChangeReply {
  noteId: string;
  /** Its newest wording. */
  body: string;
  agents: string[];
  actions: Array<"note" | "retire">;
  lastChangedAt: number;
}

/** `GET /api/v1/agent-labels/{label_id}/changes`: in each list the last changed first. */
export interface AgentChangesReply {
  lessons: AgentChangeReply[];
  threads: ThreadChangeReply[];
  notes: NoteChangeReply[];
}

/** `POST /api/v1/agent-labels/{label_id}/undo`. */
export interface UndoReply {
  /** How many lessons, comments and notes went back to how they were. */
  undone: number;
  /** Lessons that somebody else deleted since, which stay deleted. */
  failed: number;
  /** Lessons, comments and notes this request did not get to. Send it again while this is not 0. */
  left: number;
}

/** `GET /api/v1/agent-labels`: the labels that work, oldest first. */
export interface AgentLabelsReply {
  labels: AgentLabelReply[];
  /** Labels that do not work anymore but whose changes stand. */
  former: FormerLabelReply[];
  /** The most an account can have. */
  max: number;
}

/** `POST /api/v1/comments`: a comment as the browser made it. */
export interface CommentRequest {
  /** A UUID the browser made, so sending it again stores it once. */
  id: string;
  body: string;
  /** What it is about: `lesson.card`, `lesson.question`, or `lesson` for the whole lesson. */
  surface: string;
  /** The page it was written on, such as `/learn/<lesson id>`. */
  path: string;
  /** The same in words. */
  place: string;
  /** The text the learner highlighted or the Question, or null for the whole lesson. */
  quote: string | null;
  /** What that surface needs to find the place again. */
  context: Record<string, unknown>;
  writtenAt: number;
}

/** One reply in a comment's thread. */
export interface ThreadMessage {
  id: string;
  /** Who wrote it, from the way the call signed in. An agent cannot claim to be the learner. */
  from: "learner" | "agent";
  /** The name the agent gave itself, and the learner's name for the label it used. Null for the learner. */
  agent: string | null;
  label: string | null;
  body: string;
  writtenAt: number;
  changedAt: number;
}

/** A stored comment with its thread. */
export interface CommentReply extends CommentRequest {
  /** When anything in the thread last changed: a text, a reply, or whether it is settled. */
  changedAt: number;
  /** In the order the server got them. */
  replies: ThreadMessage[];
  /** Null while the thread is open. */
  settledAt: number | null;
  /** The agent that settled it. Null when the learner did, or nobody. */
  settledBy: string | null;
  /** The time of the newest reply the learner has seen. */
  readAt: number | null;
}

/** `POST /api/v1/comments/{comment_id}/replies`. The answer is the whole thread. */
export interface ReplyRequest {
  /** A UUID the browser made, so sending it again stores it once. An agent leaves it out. */
  id?: string;
  body: string;
  /** The ID of the last message the writer read: a reply's, or the comment's own. An agent must send it. */
  after?: string;
  /** Settle the thread with this reply. Without it the reply opens a settled thread again. */
  settle?: boolean;
  writtenAt?: number;
}

/** `PUT /api/v1/comments/{comment_id}/settled`. */
export interface SettleRequest {
  settled: boolean;
  /** As in a reply. An agent must send it. */
  after?: string;
}

/** One Question the learner did not get right, in the words they saw. */
export interface MissReply {
  /** The answer, which a note can name as evidence. */
  answerId: string;
  lessonId: string;
  /** The titles of the lesson and the Concept. */
  lesson: string;
  concept: string;
  questionId: string;
  stem: string;
  /** What the learner chose or typed, or null for "I don't know". */
  answered: string | null;
  right: string;
  /** The misconception that leads to the option they chose, when the lesson names one. */
  belief: string | null;
  answeredAt: string;
  /** Whether they answered a Question of the same Concept right after this. */
  laterCorrect: boolean;
}

/** `GET /api/v1/misses`: the last one first, at most 50. */
export interface MissesReply {
  misses: MissReply[];
}

/** `POST /api/v1/memory` and `PUT /api/v1/memory/{note_id}`: one fact about the learner. */
export interface NoteRequest {
  kind: "goal" | "preference" | "known" | "misconception" | "request";
  /** One lesson tag, or null for a note about everything. */
  topic: string | null;
  body: string;
  /** Whether the learner said it, an answer or comment of theirs showed it, or it is a guess. */
  basis: "said" | "shown" | "inferred";
  /** IDs of answers, comments, Questions or lessons. */
  evidence: string[];
}

/** A note as it stands. */
export interface NoteReply extends NoteRequest {
  /** The note, the same for all its wordings. */
  id: string;
  /** This wording. An agent sends it as `base` to replace the note. */
  wordingId: string;
  /** Who wrote this wording, from the way the call signed in. No agent can replace the learner's. */
  from: "learner" | "agent";
  /** As in a reply to a comment. */
  agent: string | null;
  label: string | null;
  createdAt: number;
}

/** A wording that was replaced, or the last one of a retired note. */
export interface EndedNoteReply extends NoteReply {
  endedAt: number;
  /** The agent that replaced or retired it. Null when the learner did. */
  endedBy: string | null;
}

/** `GET /api/v1/memory`. */
export interface NotesReply {
  /** How to read what follows. */
  note: string;
  /** Goals and preferences first, then the newest. At most 100. */
  notes: NoteReply[];
  /** Every topic with how many notes stand under it. */
  topics: Array<{ topic: string | null; notes: number }>;
}

/** `GET /api/v1/memory?all=true`, for the learner's own page. */
export interface AllNotesReply {
  /** Every note that stands, in the same order. */
  notes: NoteReply[];
  /** Every wording that does not stand anymore, the last ended first. */
  ended: EndedNoteReply[];
}

/** `GET /api/v1/comments`: the oldest change first. */
export interface CommentsReply {
  /** For the agent that reads this: which text is the user's word, and which is not. */
  note: string;
  comments: CommentReply[];
  /** Send it back as `cursor` for the next page. Null on the last page. */
  cursor: string | null;
}

/** Any API request from a copy of the application older than the server's API revision. */
export interface OutdatedClientReply extends Problem {
  code: "client.outdated";
  /** The API revision the server speaks. */
  revision: number;
}
