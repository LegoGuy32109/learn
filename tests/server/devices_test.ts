// The ways into an account: a link that adds a device, removing one, and the recovery code. The rules
// that keep others out matter most here: over both storages, with a software authenticator.
import { describe, expect, test } from "bun:test";
import type {
  AuthenticationOptionsReply,
  DevicesReply,
  InviteReply,
  Problem,
  RecoveryCodeReply,
  RecoveryReply,
  RegistrationOptionsReply,
  SessionReply,
} from "../../src/shared/api/v1.d.ts";
import {
  deviceName,
  MAX_WRONG_CODES,
  newRecoveryCode,
  readRecoveryCode,
  WRONG_CODE_WINDOW_MS,
} from "../../src/server/identity/recovery.ts";
import {
  CHALLENGE_TTL_MS,
  INVITE_TTL_MS,
} from "../../src/server/identity/passkeys.ts";
import { configuredRelyingParty } from "../../src/server/identity/relying-party.ts";
import {
  agentApp,
  type AgentApp,
  ORIGIN,
  OWNER,
  type Storage,
  STORAGES,
  STRANGER,
} from "../support/agent-app.ts";
import { readJson } from "../support/json.ts";
import { SoftwareAuthenticator } from "../support/software-authenticator.ts";

type Headers = Record<string, string>;
type Coded = Problem & { code: string };
const RP = { origin: ORIGIN, rpId: "learn.test" };
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
/** Right in form, and no account's. */
const WRONG = "0000-0000-0000-0000-0000";

const open = (storage: Storage) =>
  agentApp(storage, {
    relyingParty: configuredRelyingParty({
      rpId: RP.rpId,
      origins: ORIGIN,
    }),
  });

const cookieOf = (response: Response): Headers => ({
  cookie: response.headers.get("set-cookie")!.split(";")[0],
});

/** Register a new device with an invite. */
async function register(
  app: AgentApp,
  invite: string,
  device?: SoftwareAuthenticator,
  headers: Headers = {},
) {
  const authenticator = device ?? (await SoftwareAuthenticator.create());
  const options = await app.call(
    "POST",
    "/api/v1/passkeys/registration-options",
    {},
    { invite },
  );
  if (!options.ok) return options;
  const { options: creation } =
    await readJson<RegistrationOptionsReply>(options);
  return await app.call("POST", "/api/v1/passkeys/registrations", headers, {
    invite,
    credential: await authenticator.register(creation, RP),
  });
}

async function invite(app: AgentApp, headers: Headers) {
  const reply = await app.call("POST", "/api/v1/sign-in-invites", headers);
  expect(reply.status).toBe(201);
  const { path } = await readJson<InviteReply>(reply);
  return path.slice("/sign-in/".length);
}

/** An account with one device, signed in on it. */
async function account(app: AgentApp, id = OWNER) {
  const device = await SoftwareAuthenticator.create();
  const link = await invite(app, await app.cookie(id));
  const reply = await register(app, link, device, { "user-agent": IPHONE });
  expect(reply.status).toBe(200);
  return { device, browser: cookieOf(reply) };
}

const devices = async (app: AgentApp, headers: Headers) =>
  await readJson<DevicesReply>(
    await app.call("GET", "/api/v1/passkeys", headers),
  );

const signedIn = async (app: AgentApp, headers: Headers) =>
  (
    await readJson<SessionReply>(
      await app.call("GET", "/api/v1/session", headers),
    )
  ).signedIn;

async function newCode(app: AgentApp, headers: Headers) {
  const reply = await app.call("POST", "/api/v1/recovery-code", headers);
  expect(reply.status).toBe(201);
  return (await readJson<RecoveryCodeReply>(reply)).code;
}

const recover = (app: AgentApp, code: unknown, headers: Headers = {}) =>
  app.call("POST", "/api/v1/recoveries", headers, { code });

const inviteFrom = async (reply: Response) =>
  (await readJson<RecoveryReply>(reply)).invite;

test("a code has 100 random bits, reads however it is typed, and nothing else reads as one", () => {
  const codes = new Set(Array.from({ length: 500 }, newRecoveryCode));
  expect(codes.size).toBe(500);
  for (const code of codes) {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/);
  }
  const read = readRecoveryCode("0123-4567-89AB-CDEF-GH10");
  expect(readRecoveryCode(" o123 4567 89ab\ncdef-ghlO ")).toBe(read);
  for (const no of ["", "0123", `${WRONG}0`, "U".repeat(20), 5, null, {}]) {
    expect(readRecoveryCode(no)).toBeNull();
  }
  expect(readRecoveryCode("0".repeat(5000))).toBeNull();
});

test("a device is called after its browser and system, never after what the browser wrote", () => {
  expect(deviceName(IPHONE)).toBe("Safari on iPhone");
  expect(
    deviceName(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0",
    ),
  ).toBe("Edge on Windows");
  expect(deviceName("<script>alert(1)</script>")).toBeNull();
  expect(deviceName(null)).toBeNull();
});

describe.each(STORAGES)("over %s storage", (storage) => {
  test("ceremonies that are open at the same time do not disturb each other", async () => {
    const app = await open(storage);
    const { device } = await account(app);
    const start = async (path: string, body: unknown = {}) => {
      // Each starts at a time of its own.
      app.clock.now += 1000;
      const reply = await app.call("POST", path, {}, body);
      expect(reply.status).toBe(200);
      return reply;
    };
    const SIGN_IN = "/api/v1/passkeys/authentication-options";
    const link = await invite(app, await app.cookie(OWNER));
    const signIn = await readJson<AuthenticationOptionsReply>(
      await start(SIGN_IN),
    );
    const joining = await readJson<RegistrationOptionsReply>(
      await start("/api/v1/passkeys/registration-options", { invite: link }),
    );
    await start(SIGN_IN);

    const tablet = await SoftwareAuthenticator.create();
    const added = await app.call(
      "POST",
      "/api/v1/passkeys/registrations",
      {},
      { invite: link, credential: await tablet.register(joining.options, RP) },
    );
    expect(added.status).toBe(200);
    const entered = await app.call(
      "POST",
      "/api/v1/passkeys/authentications",
      {},
      { credential: await device.assert(signIn.options, RP) },
    );
    expect(entered.status).toBe(200);
    if (!app.db) return;

    // What expired is cleared, so the table does not grow.
    app.clock.now += CHALLENGE_TTL_MS;
    await start(SIGN_IN);
    const left = await app.db.execute(
      "SELECT COUNT(*) AS n FROM webauthn_challenges",
    );
    expect(Number(left.rows[0].n)).toBe(1);
  });

  test("a signed-in learner adds a device with a link that works once", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    app.clock.now += 1000;
    const link = await invite(app, browser);
    const second = await register(app, link);
    expect(second.status).toBe(200);
    const listed = await devices(app, browser);
    expect(
      listed.devices.map(({ name, current }) => [name, current]),
    ).toStrictEqual([
      ["Safari on iPhone", true],
      [null, false],
    ]);
    expect(listed.recoveryCodeMadeAt).toBeNull();
    expect((await register(app, link)).status).toBe(410);
    const late = await invite(app, browser);
    app.clock.now += INVITE_TTL_MS;
    expect((await register(app, late)).status).toBe(410);
    expect((await devices(app, browser)).devices).toHaveLength(2);
  });

  test("removing a device ends its session, its sign-in and its links, and no other", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const lost = await SoftwareAuthenticator.create();
    const theirs = cookieOf(
      await register(app, await invite(app, browser), lost),
    );
    const { label, headers: agent } = await app.label(OWNER);
    const waiting = await invite(app, theirs);
    expect(await signedIn(app, theirs)).toBe(true);
    const removed = await app.call(
      "DELETE",
      `/api/v1/passkeys/${lost.id}`,
      browser,
    );
    expect(removed.status).toBe(204);
    expect(await signedIn(app, theirs)).toBe(false);
    expect((await app.call("GET", "/api/v1/shelf", theirs)).status).toBe(401);
    expect((await app.call("GET", "/api/v1/passkeys", theirs)).status).toBe(
      401,
    );
    expect((await register(app, waiting)).status).toBe(410);
    const options = await app.call(
      "POST",
      "/api/v1/passkeys/authentication-options",
      {},
      {},
    );
    const { options: request } =
      await readJson<AuthenticationOptionsReply>(options);
    const again = await app.call(
      "POST",
      "/api/v1/passkeys/authentications",
      {},
      { credential: await lost.assert(request, RP) },
    );
    expect(again.status).toBe(401);
    // The learner's own device and their agents go on.
    expect(await signedIn(app, browser)).toBe(true);
    expect((await app.call("GET", "/api/v1/shelf", agent)).status).toBe(200);
    expect(label.name).toBe("Test agent");
    const twice = await app.call(
      "DELETE",
      `/api/v1/passkeys/${lost.id}`,
      browser,
    );
    expect(twice.status).toBe(404);
  });

  test("a session from before sessions named their passkey ends when a device is removed", async () => {
    const app = await open(storage);
    const old = await app.cookie(OWNER);
    const strangerOld = await app.cookie(STRANGER);
    const { browser } = await account(app);
    const other = await SoftwareAuthenticator.create();
    await register(app, await invite(app, browser), other);
    expect(await signedIn(app, old)).toBe(true);
    await app.call("DELETE", `/api/v1/passkeys/${other.id}`, browser);
    expect(await signedIn(app, old)).toBe(false);
    expect(await signedIn(app, strangerOld)).toBe(true);
  });

  test("a passkey from before names gets one when it signs in, and keeps it", async () => {
    const app = await open(storage);
    const device = await SoftwareAuthenticator.create();
    await register(app, await invite(app, await app.cookie(OWNER)), device);
    let session: Headers = {};
    for (const agent of [IPHONE, "Mozilla/5.0 (X11; Linux) Firefox/150.0"]) {
      const options = await app.call(
        "POST",
        "/api/v1/passkeys/authentication-options",
        {},
        {},
      );
      const { options: request } =
        await readJson<AuthenticationOptionsReply>(options);
      session = cookieOf(
        await app.call(
          "POST",
          "/api/v1/passkeys/authentications",
          { "user-agent": agent },
          { credential: await device.assert(request, RP) },
        ),
      );
    }
    const [only] = (await devices(app, session)).devices;
    expect(only).toMatchObject({
      name: "Safari on iPhone",
      current: true,
      lastUsedAt: app.clock.now,
    });
  });

  test("the last device stays", async () => {
    const app = await open(storage);
    const { browser, device } = await account(app);
    const last = await app.call(
      "DELETE",
      `/api/v1/passkeys/${device.id}`,
      browser,
    );
    expect(last.status).toBe(409);
    expect((await readJson<Coded>(last)).code).toBe("passkey.last");
    expect(await signedIn(app, browser)).toBe(true);
  });

  test("a recovery code adds a passkey once and is replaced by a new one", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const code = await newCode(app, browser);
    expect((await devices(app, browser)).recoveryCodeMadeAt).toBe(
      app.clock.now,
    );
    const accepted = await recover(app, code.toLowerCase());
    expect(accepted.status).toBe(201);
    expect(accepted.headers.get("cache-control")).toContain("no-store");
    const first = await inviteFrom(accepted);
    // Nothing is used up until a passkey is there, so a cancelled ceremony can start again.
    const second = await inviteFrom(await recover(app, code));
    const back = await register(app, second);
    expect(back.status).toBe(200);
    const { recoveryCode, displayName } = await readJson<SessionReply>(back);
    expect(displayName).toBe("Robin");
    expect(await signedIn(app, cookieOf(back))).toBe(true);
    expect(recoveryCode).not.toBe(code);
    // Neither the code nor another invite it opened works again.
    expect((await recover(app, code)).status).toBe(403);
    expect((await register(app, first)).status).toBe(410);
    expect((await devices(app, browser)).devices).toHaveLength(2);
    expect((await recover(app, recoveryCode)).status).toBe(201);
    // An ordinary link neither uses the code nor shows one.
    const link = await register(app, await invite(app, browser));
    expect(await readJson<SessionReply>(link)).not.toHaveProperty(
      "recoveryCode",
    );
    expect((await recover(app, recoveryCode)).status).toBe(201);
  });

  test("two recoveries at once let one in", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const code = await newCode(app, browser);
    const invites = [
      await inviteFrom(await recover(app, code)),
      await inviteFrom(await recover(app, code)),
    ];
    const replies = await Promise.all(invites.map((one) => register(app, one)));
    expect(replies.map(({ status }) => status).sort()).toStrictEqual([
      200, 410,
    ]);
    expect((await devices(app, browser)).devices).toHaveLength(2);
  });

  test("a new code stops the old one and the invites it opened", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const old = await newCode(app, browser);
    const opened = await inviteFrom(await recover(app, old));
    const next = await newCode(app, browser);
    expect((await recover(app, old)).status).toBe(403);
    expect((await register(app, opened)).status).toBe(410);
    expect((await recover(app, next)).status).toBe(201);
  });

  test("an invite from a code is not a link anyone can open", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const opened = await inviteFrom(
      await recover(app, await newCode(app, browser)),
    );
    expect((await app.call("GET", `/sign-in/${opened}`)).status).toBe(404);
  });

  test("five wrong codes an hour from one address, and a right one does not count", async () => {
    const app = await open(storage);
    const { browser } = await account(app);
    const code = await newCode(app, browser);
    const from = { "x-forwarded-for": "203.0.113.7" };
    for (let tries = 0; tries < MAX_WRONG_CODES + 2; tries++) {
      expect((await recover(app, code, from)).status).toBe(201);
    }
    for (let tries = 0; tries < MAX_WRONG_CODES; tries++) {
      const wrong = await recover(app, tries % 2 ? WRONG : "nonsense", from);
      expect(wrong.status).toBe(403);
      expect((await readJson<Coded>(wrong)).code).toBe("recovery.wrong");
    }
    const refused = await recover(app, code, from);
    expect(refused.status).toBe(429);
    expect((await readJson<Coded>(refused)).code).toBe("recovery.limit");
    const elsewhere = { "x-forwarded-for": "203.0.113.8" };
    expect((await recover(app, code, elsewhere)).status).toBe(201);
    app.clock.now += WRONG_CODE_WINDOW_MS;
    expect((await recover(app, code, from)).status).toBe(201);
  });

  test("many wrong codes at the same moment still stop at five", async () => {
    const app = await open(storage);
    const replies = await Promise.all(
      Array.from({ length: 20 }, () => recover(app, WRONG)),
    );
    const wrong = replies.filter(({ status }) => status === 403);
    expect(wrong).toHaveLength(MAX_WRONG_CODES);
  });

  test("the database holds no code and no link", async () => {
    const app = await open(storage);
    if (!app.db) return;
    const { browser } = await account(app);
    const code = await newCode(app, browser);
    const link = await invite(app, browser);
    let dump = "";
    for (const table of [
      "recovery_codes",
      "sign_in_invites",
      "recovery_attempts",
    ]) {
      const { rows } = await app.db.execute(`SELECT * FROM ${table}`);
      dump += JSON.stringify(rows);
    }
    expect(dump).toContain("code_hash");
    for (const secret of [code, code.replaceAll("-", ""), link]) {
      expect(dump).not.toContain(secret);
    }
  });

  test("a label, a token, a guest and another site manage no way in", async () => {
    const app = await open(storage);
    const { browser, device } = await account(app);
    await register(app, await invite(app, browser));
    const { headers: agent } = await app.label(OWNER);
    const token = { authorization: `Bearer ${app.token}` };
    const routes = [
      ["GET", "/api/v1/passkeys"],
      ["DELETE", `/api/v1/passkeys/${device.id}`],
      ["POST", "/api/v1/recovery-code"],
      ["POST", "/api/v1/sign-in-invites"],
    ];
    for (const [method, path] of routes) {
      const labeled = await app.call(method, path, agent);
      expect(labeled.status).toBe(403);
      expect((await readJson<Coded>(labeled)).code).toBe("label.forbidden");
      expect([401, 403]).toContain(
        (await app.call(method, path, token)).status,
      );
      expect((await app.call(method, path)).status).toBe(401);
      if (method === "GET") continue;
      const elsewhere = { ...browser, origin: "https://elsewhere.example" };
      expect((await app.call(method, path, elsewhere)).status).toBe(403);
    }
    expect((await devices(app, browser)).devices).toHaveLength(2);
    expect((await devices(app, browser)).recoveryCodeMadeAt).toBeNull();
    const elsewhere = { origin: "https://elsewhere.example" };
    expect((await recover(app, WRONG, elsewhere)).status).toBe(403);
  });

  test("one account neither sees nor removes another's devices", async () => {
    const app = await open(storage);
    const mine = await account(app);
    const other = await account(app, STRANGER);
    await register(app, await invite(app, mine.browser));
    const tried = await app.call(
      "DELETE",
      `/api/v1/passkeys/${mine.device.id}`,
      other.browser,
    );
    expect(tried.status).toBe(404);
    expect((await devices(app, other.browser)).devices).toHaveLength(1);
    // Each code opens the account it was made for.
    const code = await newCode(app, other.browser);
    const back = await register(
      app,
      await inviteFrom(await recover(app, code)),
    );
    expect((await readJson<SessionReply>(back)).displayName).toBe("Sam");
    expect((await devices(app, mine.browser)).devices).toHaveLength(2);
  });
});
