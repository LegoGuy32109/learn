import type { Authenticator } from "./auth.ts";
import type { BuildProvider } from "./build.ts";
import type { PasskeyService } from "./identity/passkeys.ts";
import type { RelyingParty } from "./identity/relying-party.ts";
import type { SessionCookies } from "./identity/sessions.ts";
import type { AccountRepository } from "./repositories/accounts.ts";
import type { AgentRepository } from "./repositories/agents.ts";
import type { CommentRepository } from "./repositories/comments.ts";
import type { ErasureRepository } from "./repositories/erasures.ts";
import type { LessonRepository } from "./repositories/lessons.ts";
import type { NoteRepository } from "./repositories/notes.ts";
import type { ProgressRepository } from "./repositories/progress.ts";

/** Everything a route group needs from the outside world. Bootstrap decides the concrete adapters. */
export interface Dependencies {
  accounts: AccountRepository;
  lessons: LessonRepository;
  /** Lessons the learner deleted for good. */
  erasures: ErasureRepository;
  /** Synchronized learning and navigation events, one stream per account and Lesson. */
  progress: ProgressRepository;
  auth: Authenticator;
  /** Agents' labels, and the log of what they change. */
  agents: AgentRepository;
  /** What learners wrote for their agents. */
  comments: CommentRepository;
  /** What agents noted about learners. */
  notes: NoteRepository;
  /** `off` turns every label off at once; tokens go on working. Omitted, labels work. */
  agentApi?: "on" | "off";
  /** Names the shell version for the service worker. Omitted, the shell on disk is hashed once per process. */
  build?: BuildProvider;
  sessions: SessionCookies;
  passkeys: PasskeyService;
  /** Pinned WebAuthn relying party, or null to accept plain localhost only. */
  relyingParty: RelyingParty | null;
  /** Names the serving revision in the `x-learn-revision` response header. Omitted, the header says `local`. */
  revision?: string;
  /**
   * What a visitor who is not signed in gets at `/` and `/learn/*`: the demo lesson (`demo`), or a
   * first page, which makes an account or signs in (`closed`). Omitted, it is `demo`, which tests
   * use; server.ts always sets `closed`.
   */
  guests?: "demo" | "closed";
}
