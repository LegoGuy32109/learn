// One-time invites and WebAuthn ceremonies. An invite is minted for an existing
// account by its signed-in learner, its recovery code or an owner-scoped token, lives ten minutes and is consumed by the
// registration that succeeds with it. Registration and sign-in bind each ceremony to
// one server-issued challenge and verify origin and relying-party ID through
// @simplewebauthn/server. Only the credential id, public key, sign count and times
// are stored.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  Account,
  IdentityRepository,
  Invite,
} from "../repositories/identity.ts";
import { base64Url, fromBase64Url, sha256Hex } from "./encoding.ts";
import {
  deviceName,
  newRecoveryCode,
  readRecoveryCode,
  WRONG_CODE_WINDOW_MS,
} from "./recovery.ts";
import { field } from "../../shared/json.js";
import {
  accountIdFor,
  MAX_ACCOUNT_NAME,
  MAX_NEW_ACCOUNTS,
  MAX_NEW_ACCOUNTS_PER_NETWORK,
  networkHash,
  readAccountName,
  SIGN_UP_WINDOW_MS,
} from "./sign-up.ts";
import type { RelyingParty } from "./relying-party.ts";

export const INVITE_TTL_MS = 10 * 60 * 1000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const INVITE_PATH_PREFIX = "/sign-in/";

/** What every new passkey must be: kept on the device, so that a sign-in needs no name. */
const REGISTRATION = {
  attestationType: "none" as const,
  authenticatorSelection: {
    residentKey: "required" as const,
    requireResidentKey: true,
    userVerification: "required" as const,
  },
  supportedAlgorithmIDs: [-7, -257],
};

const INVITE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

type RegistrationResponse = Parameters<
  typeof verifyRegistrationResponse
>[0]["response"];
type AuthenticationResponse = Parameters<
  typeof verifyAuthenticationResponse
>[0]["response"];
type Transports = NonNullable<
  Parameters<typeof verifyAuthenticationResponse>[0]["credential"]["transports"]
>;

/** A ceremony or invite failure the route maps to one problem response. Never carries a secret. */
export class PasskeyError extends Error {
  constructor(
    public status: number,
    public title: string,
    message: string,
    /** What the application tells apart, such as `passkey.last`. */
    public code?: string,
  ) {
    super(message);
    this.name = "PasskeyError";
  }
}

export interface MintedInvite {
  token: string;
  path: string;
  expiresAt: number;
}

export type InviteLookup =
  | { state: "valid"; invite: Invite; account: Account }
  | { state: "unknown" | "expired" | "used" };

export interface SignedIn {
  account: Account;
  credentialId: string;
  /** A new account's first code, or the one that replaces a used one. It exists only here. */
  recoveryCode?: string;
}

function decodeClientDataChallenge(clientDataJSON: unknown): string | null {
  if (typeof clientDataJSON !== "string") return null;
  const bytes = fromBase64Url(clientDataJSON);
  if (!bytes) return null;
  try {
    const challenge = field(
      JSON.parse(new TextDecoder().decode(bytes)),
      "challenge",
    );
    return typeof challenge === "string" ? challenge : null;
  } catch {
    return null;
  }
}

function malformed(kind: string): PasskeyError {
  return new PasskeyError(
    400,
    "Malformed credential",
    `The ${kind} response is not a WebAuthn credential.`,
  );
}

async function codeHash(code: string): Promise<string> {
  return await sha256Hex(`learn/v1/recovery-code:${readRecoveryCode(code)}`);
}

const FULL_TODAY = "No more accounts can be made today. Try again tomorrow.";

export class PasskeyService {
  constructor(
    private repository: IdentityRepository,
    private clock: () => number = Date.now,
    /** Hashes the networks that sign up. Any 32 random bytes that stay the same for a day. */
    private networkKey: Uint8Array = crypto.getRandomValues(new Uint8Array(32)),
  ) {}

  /** Mint a one-time invite for an existing account. The token exists only in the returned value. */
  async mintInvite(
    accountId: string,
    mintedByPrefix: string | null,
    recoveryHash: string | null = null,
  ): Promise<MintedInvite> {
    const account = await this.repository.account(accountId);
    if (!account) {
      throw new PasskeyError(
        404,
        "Account not found",
        "An invite can be minted only for an existing account.",
      );
    }
    const now = this.clock();
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const invite: Invite = {
      id: crypto.randomUUID(),
      accountId,
      createdAt: now,
      expiresAt: now + INVITE_TTL_MS,
      consumedAt: null,
      recoveryHash,
    };
    await this.repository.insertInvite(
      invite,
      await sha256Hex(token),
      mintedByPrefix,
    );
    return {
      token,
      path: `${INVITE_PATH_PREFIX}${token}`,
      expiresAt: invite.expiresAt,
    };
  }

  /** Classify an invite token without consuming it. */
  async lookupInvite(token: string): Promise<InviteLookup> {
    if (!INVITE_TOKEN.test(token)) return { state: "unknown" };
    const invite = await this.repository.inviteByHash(await sha256Hex(token));
    if (!invite) return { state: "unknown" };
    if (invite.consumedAt != null) return { state: "used" };
    if (invite.expiresAt <= this.clock()) return { state: "expired" };
    const account = await this.repository.account(invite.accountId);
    if (!account) return { state: "unknown" };
    return { state: "valid", invite, account };
  }

  private async requireInvite(
    token: string,
  ): Promise<{ invite: Invite; account: Account }> {
    const lookup = await this.lookupInvite(token);
    if (lookup.state === "valid") return lookup;
    if (lookup.state === "used") {
      throw new PasskeyError(
        410,
        "Invite already used",
        "This invite link was already used. Ask for a new one.",
      );
    }
    if (lookup.state === "expired") {
      throw new PasskeyError(
        410,
        "Invite expired",
        "This invite has expired. Get a new link, or enter your recovery code again.",
      );
    }
    throw new PasskeyError(
      404,
      "Invite not found",
      "This invite link is not valid.",
    );
  }

  async registrationOptions(rp: RelyingParty, inviteToken: string) {
    const { account } = await this.requireInvite(inviteToken);
    const existing = await this.repository.credentials(account.id);
    const options = await generateRegistrationOptions({
      ...REGISTRATION,
      rpID: rp.rpId,
      rpName: rp.rpName,
      userID: new TextEncoder().encode(account.id),
      userName: account.displayName,
      userDisplayName: account.displayName,
      excludeCredentials: existing.map((credential) => ({
        id: credential.id,
        transports: credential.transports as Transports | undefined,
      })),
    });
    const now = this.clock();
    await this.repository.insertChallenge(
      {
        challenge: options.challenge,
        accountId: account.id,
        purpose: "register",
        expiresAt: now + CHALLENGE_TTL_MS,
      },
      now,
    );
    return options;
  }

  private accountName(typed: unknown): string {
    const name = readAccountName(typed);
    if (name) return name;
    throw new PasskeyError(
      400,
      "Name needed",
      `Type a name of 1 to ${MAX_ACCOUNT_NAME} characters.`,
      "accounts.name",
    );
  }

  /**
   * Why there is no place for another account today, or null when there is one. Asked before the passkey
   * is made; the places are counted again as the account is stored.
   */
  private async signUpRefusal(
    network: string,
    since: number,
  ): Promise<PasskeyError | null> {
    const made = await this.repository.signUpsSince(since, network);
    const limit = (detail: string) =>
      new PasskeyError(429, "Too many new accounts", detail, "accounts.limit");
    if (made.network >= MAX_NEW_ACCOUNTS_PER_NETWORK) {
      return limit(
        "No more accounts can be made from your network today. Try again tomorrow, or from another network.",
      );
    }
    return made.all >= MAX_NEW_ACCOUNTS ? limit(FULL_TODAY) : null;
  }

  /** Start a sign-up. Nothing is stored for the account until its passkey is here. */
  async signUpOptions(rp: RelyingParty, typedName: unknown, address: string) {
    const name = this.accountName(typedName);
    const now = this.clock();
    const refusal = await this.signUpRefusal(
      await networkHash(this.networkKey, address),
      now - SIGN_UP_WINDOW_MS,
    );
    if (refusal) throw refusal;
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const id = await accountIdFor(base64Url(challenge));
    const options = await generateRegistrationOptions({
      ...REGISTRATION,
      rpID: rp.rpId,
      rpName: rp.rpName,
      challenge,
      userID: new TextEncoder().encode(id),
      userName: name,
      userDisplayName: name,
    });
    await this.repository.insertChallenge(
      {
        challenge: options.challenge,
        accountId: null,
        purpose: "register",
        expiresAt: now + CHALLENGE_TTL_MS,
      },
      now,
    );
    return options;
  }

  /** Finish a sign-up: the account, its passkey and its first recovery code appear in one step, or none does. */
  async signUp(
    rp: RelyingParty,
    typedName: unknown,
    credential: unknown,
    address: string,
    userAgent: string | null = null,
  ): Promise<SignedIn> {
    const displayName = this.accountName(typedName);
    const { challenge, passkey } = await this.attested(rp, null, credential);
    const account = { id: await accountIdFor(challenge), displayName };
    const recoveryCode = newRecoveryCode();
    const now = this.clock();
    const network = await networkHash(this.networkKey, address);
    const since = now - SIGN_UP_WINDOW_MS;
    const created = await this.repository.createAccount(
      account,
      {
        ...passkey,
        accountId: account.id,
        name: deviceName(userAgent),
        createdAt: now,
        lastUsedAt: null,
      },
      await codeHash(recoveryCode),
      {
        network,
        since,
        max: MAX_NEW_ACCOUNTS,
        maxPerNetwork: MAX_NEW_ACCOUNTS_PER_NETWORK,
      },
    );
    if (!created) {
      throw (
        (await this.signUpRefusal(network, since)) ??
        new PasskeyError(
          429,
          "Too many new accounts",
          FULL_TODAY,
          "accounts.limit",
        )
      );
    }
    return { account, credentialId: passkey.id, recoveryCode };
  }

  /** Verify a new passkey against a challenge this server gave out for `accountId`, or for a sign-up when that is null. */
  private async attested(
    rp: RelyingParty,
    accountId: string | null,
    credential: unknown,
  ) {
    const response = credential as RegistrationResponse;
    if (
      !response ||
      typeof response !== "object" ||
      typeof response.id !== "string"
    )
      throw malformed("registration");
    const challenge = decodeClientDataChallenge(
      response.response?.clientDataJSON,
    );
    if (!challenge) throw malformed("registration");
    const consumed = await this.repository.consumeChallenge(
      challenge,
      "register",
      this.clock(),
    );
    if (!consumed || consumed.accountId !== accountId) {
      throw new PasskeyError(
        401,
        "Challenge rejected",
        "The registration challenge is missing, expired, or already used.",
      );
    }
    let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: rp.expectedOrigins,
        expectedRPID: rp.rpId,
      });
    } catch (error) {
      throw new PasskeyError(
        400,
        "Registration rejected",
        error instanceof Error
          ? error.message
          : "The passkey could not be verified.",
      );
    }
    if (!verification.verified || !verification.registrationInfo) {
      throw new PasskeyError(
        401,
        "Registration rejected",
        "The passkey could not be verified.",
      );
    }
    const info = verification.registrationInfo.credential;
    if (await this.repository.knowsCredential(info.id)) {
      throw new PasskeyError(
        409,
        "Passkey already in use",
        "This passkey was registered before. Sign in with it, or make another one.",
        "passkey.known",
      );
    }
    return {
      challenge,
      passkey: {
        id: info.id,
        publicKey: info.publicKey,
        signCount: info.counter,
        transports: info.transports ?? null,
      },
    };
  }

  /** Verify a registration, consume the invite and store the credential. */
  async register(
    rp: RelyingParty,
    inviteToken: string,
    credential: unknown,
    userAgent: string | null = null,
  ): Promise<SignedIn> {
    const { invite, account } = await this.requireInvite(inviteToken);
    const { passkey } = await this.attested(rp, account.id, credential);
    const recoveryCode = invite.recoveryHash ? newRecoveryCode() : undefined;
    const registered = await this.repository.register(
      {
        ...passkey,
        accountId: account.id,
        name: deviceName(userAgent),
        createdAt: this.clock(),
        lastUsedAt: null,
      },
      invite,
      recoveryCode ? await codeHash(recoveryCode) : null,
    );
    if (!registered) {
      throw new PasskeyError(
        410,
        "Invite already used",
        invite.recoveryHash
          ? "This recovery code was already used or replaced."
          : "This invite link was already used. Ask for a new one.",
      );
    }
    return { account, credentialId: passkey.id, recoveryCode };
  }

  /** The account's passkeys, and when its recovery code was made. */
  async waysIn(accountId: string) {
    const [credentials, recoveryCodeMadeAt] = await Promise.all([
      this.repository.credentials(accountId),
      this.repository.recoveryCode(accountId),
    ]);
    return { credentials, recoveryCodeMadeAt };
  }

  /** Remove a passkey. The sessions it opened end with it. */
  async remove(accountId: string, credentialId: string): Promise<void> {
    const outcome = await this.repository.removeCredential(
      accountId,
      credentialId,
      this.clock(),
    );
    if (outcome === "unknown") {
      throw new PasskeyError(
        404,
        "Not found",
        "This account has no such device.",
      );
    }
    if (outcome === "last") {
      throw new PasskeyError(
        409,
        "Last device",
        "This is the only device that can sign in. Add another one first.",
        "passkey.last",
      );
    }
  }

  /** Make the account's recovery code. An earlier one stops at once. */
  async makeRecoveryCode(
    accountId: string,
  ): Promise<{ code: string; madeAt: number }> {
    const code = newRecoveryCode();
    const madeAt = this.clock();
    await this.repository.saveRecoveryCode(
      accountId,
      await codeHash(code),
      madeAt,
    );
    return { code, madeAt };
  }

  /**
   * Turn a recovery code into an invite for a new passkey. The code keeps working until a passkey is
   * registered with the invite, so a cancelled ceremony loses nothing.
   */
  async recover(typed: unknown, address: string): Promise<MintedInvite> {
    const attempt = await this.repository.startAttempt(address, this.clock());
    if (!attempt) {
      throw new PasskeyError(
        429,
        "Too many wrong codes",
        `Too many wrong codes. Try again in ${WRONG_CODE_WINDOW_MS / 60_000} minutes.`,
        "recovery.limit",
      );
    }
    const code = readRecoveryCode(typed);
    const hash = code && (await codeHash(code));
    const found = hash && (await this.repository.recoveryByHash(hash));
    if (!found) {
      throw new PasskeyError(
        403,
        "Wrong recovery code",
        "This recovery code does not work. Check each character. A code works once, and only the newest one.",
        "recovery.wrong",
      );
    }
    await this.repository.forgetAttempt(attempt);
    return await this.mintInvite(found.accountId, null, hash);
  }

  async authenticationOptions(rp: RelyingParty) {
    const options = await generateAuthenticationOptions({
      rpID: rp.rpId,
      userVerification: "required",
    });
    const now = this.clock();
    await this.repository.insertChallenge(
      {
        challenge: options.challenge,
        accountId: null,
        purpose: "authenticate",
        expiresAt: now + CHALLENGE_TTL_MS,
      },
      now,
    );
    return options;
  }

  /** Verify an assertion against the stored credential and advance its sign count. */
  async authenticate(
    rp: RelyingParty,
    credential: unknown,
    userAgent: string | null = null,
  ): Promise<SignedIn> {
    const response = credential as AuthenticationResponse;
    if (
      !response ||
      typeof response !== "object" ||
      typeof response.id !== "string"
    )
      throw malformed("sign-in");
    const challenge = decodeClientDataChallenge(
      response.response?.clientDataJSON,
    );
    if (!challenge) throw malformed("sign-in");
    const now = this.clock();
    const consumed = await this.repository.consumeChallenge(
      challenge,
      "authenticate",
      now,
    );
    if (!consumed) {
      throw new PasskeyError(
        401,
        "Challenge rejected",
        "The sign-in challenge is missing, expired, or already used.",
      );
    }
    const stored = await this.repository.credential(response.id);
    if (!stored) {
      throw new PasskeyError(
        401,
        "Passkey not recognized",
        "No account has this passkey.",
      );
    }
    let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: rp.expectedOrigins,
        expectedRPID: rp.rpId,
        credential: {
          id: stored.id,
          publicKey: stored.publicKey as Uint8Array<ArrayBuffer>,
          counter: stored.signCount,
          transports: stored.transports as Transports | undefined,
        },
      });
    } catch (error) {
      throw new PasskeyError(
        400,
        "Sign-in rejected",
        error instanceof Error
          ? error.message
          : "The passkey could not be verified.",
      );
    }
    if (!verification.verified) {
      throw new PasskeyError(
        401,
        "Sign-in rejected",
        "The passkey could not be verified.",
      );
    }
    await this.repository.recordCredentialUse(
      stored.id,
      verification.authenticationInfo.newCounter,
      now,
      deviceName(userAgent),
    );
    const account = await this.repository.account(stored.accountId);
    if (!account) {
      throw new PasskeyError(
        401,
        "Passkey not recognized",
        "No account has this passkey.",
      );
    }
    return { account, credentialId: stored.id };
  }
}
