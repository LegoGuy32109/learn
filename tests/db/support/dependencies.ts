// The full dependency set over one Turso client, the way server.ts wires it, for database tests.

import type { Dependencies } from "../../../src/app.ts";
import { TokenAuthenticator } from "../../../src/server/auth.ts";
import type { Client } from "../../../src/server/db.ts";
import { PasskeyService } from "../../../src/server/identity/passkeys.ts";
import {
  HmacSessionCookies,
  randomSessionKey,
} from "../../../src/server/identity/sessions.ts";
import { TursoAccountRepository } from "../../../src/server/repositories/accounts.ts";
import { TursoAgentRepository } from "../../../src/server/repositories/agents.ts";
import { TursoCommentRepository } from "../../../src/server/repositories/comments.ts";
import { TursoNoteRepository } from "../../../src/server/repositories/notes.ts";
import { TursoIdentityRepository } from "../../../src/server/repositories/identity.ts";
import { TursoErasureRepository } from "../../../src/server/repositories/erasures.ts";
import { TursoLessonRepository } from "../../../src/server/repositories/lessons.ts";
import { TursoProgressRepository } from "../../../src/server/repositories/progress.ts";

export function tursoDependencies(
  db: Client,
  clock: () => number = Date.now,
): Dependencies {
  const identity = new TursoIdentityRepository(db);
  return {
    accounts: new TursoAccountRepository(db),
    lessons: new TursoLessonRepository(db),
    erasures: new TursoErasureRepository(db, clock),
    progress: new TursoProgressRepository(db),
    auth: new TokenAuthenticator(db, clock),
    agents: new TursoAgentRepository(db, clock),
    comments: new TursoCommentRepository(db, clock),
    notes: new TursoNoteRepository(db, clock),
    sessions: new HmacSessionCookies(
      randomSessionKey(),
      clock,
      (account, passkey) => identity.sessionStands(account, passkey),
    ),
    passkeys: new PasskeyService(identity, clock),
    relyingParty: null,
  };
}
