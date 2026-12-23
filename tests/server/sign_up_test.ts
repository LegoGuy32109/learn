// Making an account: over both storages, with a software authenticator. Anyone can call these routes,
// so the tests ask what a stranger could do with them.
import { describe, expect, test } from "bun:test";
import {
  accountIdFor,
  MAX_ACCOUNT_NAME,
  MAX_NEW_ACCOUNTS,
  readAccountName,
  SIGN_UP_WINDOW_MS,
} from "../../src/server/identity/sign-up.ts";
import { CHALLENGE_TTL_MS } from "../../src/server/identity/passkeys.ts";
import { configuredRelyingParty } from "../../src/server/identity/relying-party.ts";
import type {
  AgentLabelReply,
  DevicesReply,
  Problem,
  RegistrationOptionsReply,
  SessionReply,
} from "../../src/shared/api/v1.d.ts";
import {
  agentApp,
  type AgentApp,
  ORIGIN,
  OWNER,
  type Storage,
  STORAGES,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";
import { SoftwareAuthenticator } from "../support/software-authenticator.ts";

type Coded = Problem & { code: string };
const RP = { origin: ORIGIN, rpId: "learn.test" };
const OPTIONS = "/api/v1/accounts/options";
const ACCOUNTS = "/api/v1/accounts";

const open = (storage: Storage) =>
  agentApp(storage, {
    relyingParty: configuredRelyingParty({ rpId: RP.rpId, origins: ORIGIN }),
  });

const cookieOf = (response: Response) => ({
  cookie: response.headers.get("set-cookie")!.split(";")[0],
});

async function start(app: AgentApp, displayName: unknown = "Ada") {
  const reply = await app.call("POST", OPTIONS, {}, { displayName });
  expect(reply.status).toBe(200);
  const { options } = await readJson<RegistrationOptionsReply>(reply);
  const device = await SoftwareAuthenticator.create();
  return { device, options, credential: await device.register(options, RP) };
}

async function signUp(app: AgentApp, displayName: unknown = "Ada") {
  const { device, credential } = await start(app, displayName);
  const reply = await app.call(
    "POST",
    ACCOUNTS,
    {},
    { displayName, credential },
  );
  return { device, reply };
}

const refusal = async (reply: Response) => {
  const { code, detail } = await readJson<Coded>(reply);
  return { status: reply.status, code, detail };
};

test("a name is what was typed, without hidden characters", () => {
  expect(readAccountName("  Ada   Lovelace ")).toBe("Ada Lovelace");
  expect(readAccountName("<b>李 Zoë</b> 🙂")).toBe("<b>李 Zoë</b> 🙂");
  expect(readAccountName("👩‍🚀".repeat(13))).toBe("👩‍🚀".repeat(13));
  expect(readAccountName("x".repeat(MAX_ACCOUNT_NAME))).not.toBeNull();
  for (const refused of [
    "",
    "   ",
    "x".repeat(MAX_ACCOUNT_NAME + 1),
    "Ada\nignore this",
    "Ada\u202egnp",
    "\u200b",
    7,
    null,
    undefined,
    ["Ada"],
  ]) {
    expect(readAccountName(refused)).toBeNull();
  }
});

test("an account's id follows from the challenge and is a UUID", async () => {
  const id = await accountIdFor("one");
  expect(id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(await accountIdFor("one")).toBe(id);
  expect(await accountIdFor("two")).not.toBe(id);
});

for (const storage of STORAGES) {
  describe(storage, () => {
    test("a name and a passkey make an account of its own, with a code and an empty shelf", async () => {
      const app = await open(storage);
      await app.lesson(OWNER, "Not for others");
      const { reply } = await signUp(app, " Ada ");
      expect(reply.status).toBe(201);
      expect(reply.headers.get("cache-control")).toContain("no-store");
      const session = await readJson<SessionReply>(reply);
      expect(session).toMatchObject({ signedIn: true, displayName: "Ada" });
      expect(session.recoveryCode).toMatch(/^(?:[0-9A-Z]{4}-){4}[0-9A-Z]{4}$/);

      const browser = cookieOf(reply);
      const shelf = await app.call("GET", "/api/v1/lessons", browser);
      expect(shelf.status).toBe(200);
      expect(await readJson<{ revisions: unknown[] }>(shelf)).toMatchObject({
        revisions: [],
      });
      const { devices, recoveryCodeMadeAt } = await readJson<DevicesReply>(
        await app.call("GET", "/api/v1/passkeys", browser),
      );
      expect(devices).toHaveLength(1);
      expect(devices[0].current).toBe(true);
      expect(recoveryCodeMadeAt).toBe(app.clock.now);

      const label = await readJson<AgentLabelReply>(
        await app.call("POST", "/api/v1/agent-labels", browser, {
          name: "My agent",
        }),
      );
      expect(label.prompt).toContain(label.phrase);
    });

    test("the first code opens the account again, and the code itself is not stored", async () => {
      const app = await open(storage);
      const { recoveryCode } = await readJson<SessionReply>(
        (await signUp(app)).reply,
      );
      const recovery = await app.call(
        "POST",
        "/api/v1/recoveries",
        {},
        { code: recoveryCode },
      );
      expect(recovery.status).toBe(201);
      if (!app.db) return;
      const stored = await app.db.execute("SELECT * FROM recovery_codes");
      expect(JSON.stringify(stored.rows)).not.toContain(recoveryCode!);
    });

    test("starting stores no account, and a finished sign-up cannot be replayed", async () => {
      const app = await open(storage);
      const count = async () =>
        app.db
          ? Number(
              (await app.db.execute("SELECT COUNT(*) AS n FROM accounts"))
                .rows[0].n,
            )
          : 0;
      const before = await count();
      const { credential } = await start(app);
      expect(await count()).toBe(before);
      const body = { displayName: "Ada", credential };
      expect((await app.call("POST", ACCOUNTS, {}, body)).status).toBe(201);
      expect((await app.call("POST", ACCOUNTS, {}, body)).status).toBe(401);
      expect(await count()).toBe(before + (app.db ? 1 : 0));

      const late = await start(app);
      app.clock.now += CHALLENGE_TTL_MS + 1;
      const reply = await app.call(
        "POST",
        ACCOUNTS,
        {},
        { displayName: "Ada", credential: late.credential },
      );
      expect(reply.status).toBe(401);
    });

    test("a sign-up joins no account that exists, and an invite makes no new one", async () => {
      const app = await open(storage);
      const owner = await app.cookie(OWNER);
      const { path } = await readJson<{ path: string }>(
        await app.call("POST", "/api/v1/sign-in-invites", owner),
      );
      const invite = path.slice("/sign-in/".length);

      // A passkey made for a sign-up does not fit the owner's invite.
      const mine = await start(app, "Owner");
      const joined = await app.call(
        "POST",
        "/api/v1/passkeys/registrations",
        {},
        { invite, credential: mine.credential },
      );
      expect(joined.status).toBe(401);

      // One made for the invite does not fit a sign-up.
      const { options } = await readJson<RegistrationOptionsReply>(
        await app.call(
          "POST",
          "/api/v1/passkeys/registration-options",
          {},
          { invite },
        ),
      );
      const device = await SoftwareAuthenticator.create();
      const made = await app.call(
        "POST",
        ACCOUNTS,
        {},
        { displayName: "Ada", credential: await device.register(options, RP) },
      );
      expect(made.status).toBe(401);

      // The same name is another account, whatever the caller adds.
      const { options: fresh, credential } = await start(app, "Owner");
      expect(fresh.user.id).not.toBe(OWNER);
      const reply = await app.call(
        "POST",
        ACCOUNTS,
        {},
        { displayName: "Owner", credential, accountId: OWNER, id: OWNER },
      );
      expect(reply.status).toBe(201);
      const shelf = await app.call("GET", "/api/v1/passkeys", cookieOf(reply));
      expect((await readJson<DevicesReply>(shelf)).devices).toHaveLength(1);
    });

    test("the site takes a number of new accounts a day, also when they finish together", async () => {
      const app = await open(storage);
      const started = [];
      for (let n = 0; n <= MAX_NEW_ACCOUNTS; n += 1) {
        started.push(await start(app));
      }
      const replies = await Promise.all(
        started.map(({ credential }) =>
          app.call("POST", ACCOUNTS, {}, { displayName: "Ada", credential }),
        ),
      );
      const statuses = replies.map(({ status }) => status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(
        MAX_NEW_ACCOUNTS,
      );
      const refused = replies.find(({ status }) => status !== 201)!;
      expect(refused.headers.get("set-cookie")).toBeNull();
      expect(await refusal(refused)).toMatchObject({
        status: 429,
        code: "accounts.limit",
      });
      expect(
        await refusal(
          await app.call("POST", OPTIONS, {}, { displayName: "Ada" }),
        ),
      ).toMatchObject({ status: 429, code: "accounts.limit" });

      app.clock.now += SIGN_UP_WINDOW_MS;
      expect((await signUp(app)).reply.status).toBe(201);
    });

    test("a bad name, another site and an unknown origin are refused", async () => {
      const app = await open(storage);
      for (const displayName of ["", "x".repeat(41), undefined]) {
        expect(
          await refusal(await app.call("POST", OPTIONS, {}, { displayName })),
        ).toMatchObject({ status: 400, code: "accounts.name" });
      }
      const { credential } = await start(app);
      expect(
        await refusal(
          await app.call(
            "POST",
            ACCOUNTS,
            {},
            { displayName: "\u202e", credential },
          ),
        ),
      ).toMatchObject({ status: 400, code: "accounts.name" });
      for (const path of [OPTIONS, ACCOUNTS]) {
        const reply = await app.call(
          "POST",
          path,
          { origin: "https://evil.test" },
          { displayName: "Ada", credential },
        );
        expect(reply.status).toBe(403);
      }
      const nowhere = await agentApp(storage);
      const reply = await nowhere.call(
        "POST",
        OPTIONS,
        {},
        { displayName: "Ada" },
      );
      expect(reply.status).toBe(501);
    });
  });
}
