// The application with two accounts, once over the in-memory repositories and once over the real SQL,
// so everything an agent may and may not do is held to the same answers in both.
import { createApp, fixtureDependencies } from "../../src/app.ts";
import type { Dependencies } from "../../src/app.ts";
import { TokenAuthenticator } from "../../src/server/auth.ts";
import { newPersonalToken, tokenHash } from "../../src/server/tokens.ts";
import {
  MemoryAgentRepository,
  TursoAgentRepository,
} from "../../src/server/repositories/agents.ts";
import {
  MemoryCommentRepository,
  TursoCommentRepository,
} from "../../src/server/repositories/comments.ts";
import {
  MemoryNoteRepository,
  TursoNoteRepository,
} from "../../src/server/repositories/notes.ts";
import {
  MemoryErasureRepository,
  TursoErasureRepository,
} from "../../src/server/repositories/erasures.ts";
import {
  FixtureLessonRepository,
  type StoredRevision,
  TursoLessonRepository,
} from "../../src/server/repositories/lessons.ts";
import {
  MemoryIdentityRepository,
  TursoIdentityRepository,
} from "../../src/server/repositories/identity.ts";
import { PasskeyService } from "../../src/server/identity/passkeys.ts";
import {
  HmacSessionCookies,
  randomSessionKey,
} from "../../src/server/identity/sessions.ts";
import {
  MemoryProgressRepository,
  TursoProgressRepository,
} from "../../src/server/repositories/progress.ts";
import {
  MemoryAccountRepository,
  TursoAccountRepository,
} from "../../src/server/repositories/accounts.ts";
import type { Client } from "../../src/server/db.ts";
import type { AgentLabelReply } from "../../src/shared/api/v1.d.ts";
import { resolveLesson } from "../../src/shared/authoring/resolver.js";
import { authoredLesson, DEMO_LESSON } from "./demo-lesson.ts";
import { readJson } from "./json.ts";
import { sqliteClient } from "./sqlite-client.ts";
import { stubAuthenticator } from "./stub-auth.ts";

export const ORIGIN = "https://learn.test";
export const OWNER = "owner";
export const STRANGER = "stranger";
const ACCOUNTS = [
  { id: OWNER, displayName: "Robin" },
  { id: STRANGER, displayName: "Sam" },
];

export type Storage = "memory" | "sql";
export const STORAGES: Storage[] = ["memory", "sql"];

export interface AgentApp {
  dependencies: Dependencies;
  /** Null over the in-memory repositories. */
  db: Client | null;
  clock: { now: number };
  /** A personal token of the owner with every lesson scope. */
  token: string;
  call(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ): Promise<Response>;
  /** The browser session cookie of one account. */
  cookie(account: string): Promise<Record<string, string>>;
  /** Make a label the way Settings does, and the headers an agent then sends. */
  label(
    account: string,
    name?: string,
  ): Promise<{ label: AgentLabelReply; headers: Record<string, string> }>;
  /** A lesson on an account's shelf. */
  lesson(account: string, title: string): Promise<StoredRevision>;
}

export async function agentApp(
  storage: Storage,
  options: Partial<Dependencies> = {},
): Promise<AgentApp> {
  const clock = { now: Date.UTC(2026, 11, 23, 12) };
  const tick = () => clock.now;
  const fixtures = await fixtureDependencies();
  let db: Client | null = null;
  const { token, prefix } = newPersonalToken();
  const scopes = ["lessons:read", "lessons:write"];
  if (storage === "sql") {
    db = await sqliteClient();
    for (const { id, displayName } of ACCOUNTS) {
      await db.execute({
        sql: "INSERT INTO accounts(id, display_name, created_at) VALUES (?, ?, 1)",
        args: [id, displayName],
      });
    }
    await db.execute({
      sql: "INSERT INTO api_tokens(id, account_id, name, token_prefix, token_hash, scopes_json, created_at) VALUES ('t', ?, 'test', ?, ?, ?, 1)",
      args: [OWNER, prefix, await tokenHash(token), JSON.stringify(scopes)],
    });
  }
  const memoryAgents = new MemoryAgentRepository(ACCOUNTS, tick);
  const memory = {
    lessons: new FixtureLessonRepository(DEMO_LESSON, "nobody"),
    progress: new MemoryProgressRepository(),
    agents: memoryAgents,
    comments: new MemoryCommentRepository(memoryAgents, tick),
    notes: new MemoryNoteRepository(memoryAgents, tick),
  };
  const erasures = new MemoryErasureRepository(memory.lessons, [
    memory.progress,
    memory.agents,
    memory.comments,
  ]);
  const memoryIdentity = new MemoryIdentityRepository(ACCOUNTS);
  const identity = db ? new TursoIdentityRepository(db) : memoryIdentity;
  const dependencies: Dependencies = {
    ...fixtures,
    sessions: new HmacSessionCookies(
      randomSessionKey(),
      tick,
      (account, passkey) => identity.sessionStands(account, passkey),
    ),
    passkeys: new PasskeyService(identity, tick),
    ...(db
      ? {
          accounts: new TursoAccountRepository(db),
          lessons: new TursoLessonRepository(db),
          erasures: new TursoErasureRepository(db, tick),
          progress: new TursoProgressRepository(db),
          auth: new TokenAuthenticator(db, tick),
          agents: new TursoAgentRepository(db, tick),
          comments: new TursoCommentRepository(db, tick),
          notes: new TursoNoteRepository(db, tick),
        }
      : {
          ...memory,
          erasures,
          accounts: new MemoryAccountRepository([
            ...Object.values(memory),
            erasures,
            memoryIdentity,
          ]),
          auth: stubAuthenticator({ [token]: { accountId: OWNER, scopes } }),
        }),
    ...options,
  };
  const app = createApp(dependencies);
  const call: AgentApp["call"] = (method, path, headers = {}, body) =>
    app(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const cookie = async (accountId: string) => {
    const account = ACCOUNTS.find(({ id }) => id === accountId)!;
    const issued = await dependencies.sessions.issue(new Request(ORIGIN), {
      accountId,
      displayName: account.displayName,
    });
    return { cookie: issued.split(";")[0] };
  };
  return {
    dependencies,
    db,
    clock,
    token,
    call,
    cookie,
    async label(account, name = "Test agent") {
      const response = await call(
        "POST",
        "/api/v1/agent-labels",
        await cookie(account),
        { name },
      );
      const label = await readJson<AgentLabelReply>(response);
      return {
        label,
        headers: { "x-learn-label": label.phrase, "x-learn-agent": "tester" },
      };
    },
    async lesson(account, title) {
      const resolved = await resolveLesson(authoredLesson(title));
      if (!resolved.valid) throw new Error("The test lesson is not valid");
      return await dependencies.lessons.createLesson(account, resolved);
    },
  };
}
