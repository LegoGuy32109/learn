import { createApp } from "./src/app.ts";
import { TokenAuthenticator } from "./src/server/auth.ts";
import { createDb } from "./src/server/db.ts";
import { PasskeyService } from "./src/server/identity/passkeys.ts";
import { configuredRelyingParty } from "./src/server/identity/relying-party.ts";
import {
  HmacSessionCookies,
  randomSessionKey,
  sessionKeyFromEnv,
} from "./src/server/identity/sessions.ts";
import { TursoIdentityRepository } from "./src/server/repositories/identity.ts";
import { TursoAccountRepository } from "./src/server/repositories/accounts.ts";
import { TursoAgentRepository } from "./src/server/repositories/agents.ts";
import { TursoCommentRepository } from "./src/server/repositories/comments.ts";
import { TursoNoteRepository } from "./src/server/repositories/notes.ts";
import { TursoErasureRepository } from "./src/server/repositories/erasures.ts";
import { TursoLessonRepository } from "./src/server/repositories/lessons.ts";
import { TursoProgressRepository } from "./src/server/repositories/progress.ts";

const db = createDb();
let sessionKey = sessionKeyFromEnv(process.env.LEARN_SESSION_KEY);
if (!sessionKey) {
  console.warn(
    "LEARN_SESSION_KEY is not set; browser sessions will not survive a restart. Run bun run db:owner to add one to .env.",
  );
  sessionKey = randomSessionKey();
}
const identity = new TursoIdentityRepository(db);
const app = createApp({
  accounts: new TursoAccountRepository(db),
  lessons: new TursoLessonRepository(db),
  erasures: new TursoErasureRepository(db),
  progress: new TursoProgressRepository(db),
  auth: new TokenAuthenticator(db),
  agents: new TursoAgentRepository(db),
  comments: new TursoCommentRepository(db),
  notes: new TursoNoteRepository(db),
  // The switch for abuse: with `off` every label stops at once.
  agentApi: process.env.LEARN_AGENT_API === "off" ? "off" : "on",
  sessions: new HmacSessionCookies(sessionKey, Date.now, (account, passkey) =>
    identity.sessionStands(account, passkey),
  ),
  passkeys: new PasskeyService(identity, Date.now, sessionKey),
  relyingParty: configuredRelyingParty({
    rpId: process.env.WEBAUTHN_RP_ID,
    origins: process.env.WEBAUTHN_ORIGINS,
  }),
  // Vercel names the deployment; a local run says `local`.
  revision: process.env.VERCEL_DEPLOYMENT_ID ?? "local",
  // A visitor who is not signed in gets the first page, which makes an account or signs in.
  guests: "closed",
});
Bun.serve({
  port: Number(process.env.PORT ?? 8000),
  fetch: app,
});
