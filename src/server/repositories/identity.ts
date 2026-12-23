// Identity storage for phone sign-in: passkey credentials, one-time invites and
// WebAuthn challenges. Values are domain-shaped; row shapes stay inside this file.
// The Turso adapter is used by server.ts; the memory adapter backs browser and server tests.

import type { Client } from "../db.ts";
import type { AccountMemory } from "./accounts.ts";
import { MAX_WRONG_CODES, WRONG_CODE_WINDOW_MS } from "../identity/recovery.ts";
import { SIGN_UP_WINDOW_MS } from "../identity/sign-up.ts";

export interface Account {
  id: string;
  displayName: string;
}

export interface PasskeyCredential {
  id: string;
  accountId: string;
  publicKey: Uint8Array;
  signCount: number;
  transports: string[] | null;
  /** What Settings calls the device. Null for a passkey from before names. */
  name: string | null;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface Invite {
  id: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
  /** The hash of the recovery code that opened it, or null for a link the account made. */
  recoveryHash: string | null;
}

export interface RecoveryCode {
  accountId: string;
  createdAt: number;
}

export type ChallengePurpose = "register" | "authenticate";

export interface Challenge {
  challenge: string;
  accountId: string | null;
  purpose: ChallengePurpose;
  expiresAt: number;
}

/** The places for new accounts after a time, and the network that takes one. */
export interface SignUpLimit {
  network: string;
  since: number;
  max: number;
  maxPerNetwork: number;
}

export interface IdentityRepository {
  account(id: string): Promise<Account | null>;
  /** The passkeys that work, oldest first. */
  credentials(accountId: string): Promise<PasskeyCredential[]>;
  /** Null for a removed passkey too. */
  credential(id: string): Promise<PasskeyCredential | null>;
  /**
   * Store a new passkey and use up the invite that allowed it, all or nothing. An invite from a
   * recovery code also swaps that code for `nextCodeHash`. False when the invite was used or has
   * expired at `credential.createdAt`, or its code was replaced meanwhile.
   */
  register(
    credential: PasskeyCredential,
    invite: Invite,
    nextCodeHash: string | null,
  ): Promise<boolean>;
  /** Take a passkey off the account, and stop the links that wait to be opened. `last` when it is the only one, which stays. */
  removeCredential(
    accountId: string,
    id: string,
    now: number,
  ): Promise<"removed" | "last" | "unknown">;
  /**
   * Whether a session is still good. It ends with the passkey that opened it. One from before sessions
   * named their passkey ends when the account removes any.
   */
  sessionStands(accountId: string, passkeyId: string | null): Promise<boolean>;
  /** When the account's recovery code was made, or null. */
  recoveryCode(accountId: string): Promise<number | null>;
  /** Set the account's code. An earlier one stops at once. */
  saveRecoveryCode(
    accountId: string,
    codeHash: string,
    now: number,
  ): Promise<void>;
  recoveryByHash(codeHash: string): Promise<RecoveryCode | null>;
  /** Whether any account has this passkey, or had it. */
  knowsCredential(id: string): Promise<boolean>;
  /** How many sign-ups there were after a time, in all and from one network. Accounts that were deleted since count. */
  signUpsSince(
    since: number,
    network: string,
  ): Promise<{ all: number; network: number }>;
  /** Store an account with its first passkey and recovery code, or nothing when there is no place left. */
  createAccount(
    account: Account,
    credential: PasskeyCredential,
    codeHash: string,
    limit: SignUpLimit,
  ): Promise<boolean>;
  /** Count one try from an address before the code is looked up. Null when it has had too many wrong ones. */
  startAttempt(address: string, now: number): Promise<string | null>;
  /** The try was right, so it does not count. */
  forgetAttempt(id: string): Promise<void>;
  /** Record a successful assertion: the new sign count, the time, and a name where there is none yet. */
  recordCredentialUse(
    id: string,
    signCount: number,
    usedAt: number,
    name: string | null,
  ): Promise<void>;
  insertInvite(
    invite: Invite,
    tokenHash: string,
    mintedByPrefix: string | null,
  ): Promise<void>;
  inviteByHash(tokenHash: string): Promise<Invite | null>;
  /**
   * Keep a challenge until it is used or expires. Every other open ceremony goes on. Challenges that
   * expired and sign-ups older than a day are cleared with it.
   */
  insertChallenge(challenge: Challenge, now: number): Promise<void>;
  /** Remove one challenge and return it. Returns null when it is unknown, expired at `now`, or for another purpose. */
  consumeChallenge(
    challenge: string,
    purpose: ChallengePurpose,
    now: number,
  ): Promise<Challenge | null>;
}

function optionalNumber(value: unknown): number | null {
  return value == null ? null : Number(value);
}

function rowCredential(row: Record<string, unknown>): PasskeyCredential {
  const key = row.public_key;
  const publicKey =
    key instanceof Uint8Array
      ? key
      : key instanceof ArrayBuffer
        ? new Uint8Array(key)
        : new Uint8Array(key as ArrayLike<number>);
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    publicKey,
    signCount: Number(row.sign_count),
    transports:
      row.transports_json == null
        ? null
        : // Written by insertCredential below.
          (JSON.parse(String(row.transports_json)) as string[]),
    name: row.name == null ? null : String(row.name),
    createdAt: Number(row.created_at),
    lastUsedAt: optionalNumber(row.last_used_at),
  };
}

function rowInvite(row: Record<string, unknown>): Invite {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    consumedAt: optionalNumber(row.consumed_at),
    recoveryHash: row.recovery_hash == null ? null : String(row.recovery_hash),
  };
}

export class TursoIdentityRepository implements IdentityRepository {
  constructor(private db: Client) {}

  async account(id: string): Promise<Account | null> {
    const result = await this.db.execute({
      sql: "SELECT id, display_name FROM accounts WHERE id = ?",
      args: [id],
    });
    if (!result.rows.length) return null;
    return {
      id: String(result.rows[0].id),
      displayName: String(result.rows[0].display_name),
    };
  }

  async credentials(accountId: string): Promise<PasskeyCredential[]> {
    const result = await this.db.execute({
      sql: "SELECT * FROM passkey_credentials WHERE account_id = ? AND removed_at IS NULL ORDER BY created_at, id",
      args: [accountId],
    });
    return result.rows.map((row) =>
      rowCredential(row as Record<string, unknown>),
    );
  }

  async credential(id: string): Promise<PasskeyCredential | null> {
    const result = await this.db.execute({
      sql: "SELECT * FROM passkey_credentials WHERE id = ? AND removed_at IS NULL",
      args: [id],
    });
    if (!result.rows.length) return null;
    return rowCredential(result.rows[0] as Record<string, unknown>);
  }

  async register(
    credential: PasskeyCredential,
    invite: Invite,
    nextCodeHash: string | null,
  ): Promise<boolean> {
    const now = credential.createdAt;
    const [added] = await this.db.batch(
      [
        {
          sql: `INSERT INTO passkey_credentials(id, account_id, public_key, sign_count, transports_json, name, created_at, last_used_at)
            SELECT ?, account_id, ?, ?, ?, ?, ?, ? FROM sign_in_invites
            WHERE id = ? AND consumed_at IS NULL AND expires_at > ?
              AND (recovery_hash IS NULL OR recovery_hash IN (SELECT code_hash FROM recovery_codes))`,
          args: [
            credential.id,
            credential.publicKey,
            credential.signCount,
            credential.transports == null
              ? null
              : JSON.stringify(credential.transports),
            credential.name,
            now,
            credential.lastUsedAt,
            invite.id,
            now,
          ],
        },
        // Both steps look for the passkey, so they do nothing when it was not added.
        {
          sql: "UPDATE recovery_codes SET code_hash = ?, created_at = ? WHERE code_hash = ? AND EXISTS (SELECT 1 FROM passkey_credentials WHERE id = ?)",
          args: [
            nextCodeHash,
            now,
            nextCodeHash === null ? null : invite.recoveryHash,
            credential.id,
          ],
        },
        {
          sql: "UPDATE sign_in_invites SET consumed_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM passkey_credentials WHERE id = ?)",
          args: [now, invite.id, credential.id],
        },
      ],
      "immediate",
    );
    return added.rowsAffected === 1;
  }

  async removeCredential(
    accountId: string,
    id: string,
    now: number,
  ): Promise<"removed" | "last" | "unknown"> {
    const [removed] = await this.db.batch(
      [
        {
          sql: "UPDATE passkey_credentials SET removed_at = ? WHERE id = ? AND account_id = ? AND removed_at IS NULL AND (SELECT COUNT(*) FROM passkey_credentials WHERE account_id = ? AND removed_at IS NULL) > 1",
          args: [now, id, accountId, accountId],
        },
        // The device could have made a link for itself before it was removed.
        {
          sql: "UPDATE sign_in_invites SET consumed_at = ? WHERE account_id = ? AND consumed_at IS NULL AND EXISTS (SELECT 1 FROM passkey_credentials WHERE id = ? AND account_id = ? AND removed_at IS NOT NULL)",
          args: [now, accountId, id, accountId],
        },
      ],
      "immediate",
    );
    if (removed.rowsAffected) return "removed";
    const credential = await this.credential(id);
    return credential?.accountId === accountId ? "last" : "unknown";
  }

  async sessionStands(
    accountId: string,
    passkeyId: string | null,
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: `SELECT 1 FROM accounts WHERE id = ? AND CASE WHEN ? IS NULL
        THEN NOT EXISTS (SELECT 1 FROM passkey_credentials WHERE account_id = accounts.id AND removed_at IS NOT NULL)
        ELSE EXISTS (SELECT 1 FROM passkey_credentials WHERE account_id = accounts.id AND id = ? AND removed_at IS NULL) END`,
      args: [accountId, passkeyId, passkeyId],
    });
    return result.rows.length > 0;
  }

  async recoveryCode(accountId: string): Promise<number | null> {
    const result = await this.db.execute({
      sql: "SELECT created_at FROM recovery_codes WHERE account_id = ?",
      args: [accountId],
    });
    return result.rows.length ? Number(result.rows[0].created_at) : null;
  }

  async saveRecoveryCode(
    accountId: string,
    codeHash: string,
    now: number,
  ): Promise<void> {
    await this.db.execute({
      sql: "INSERT INTO recovery_codes(account_id, code_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at",
      args: [accountId, codeHash, now],
    });
  }

  async recoveryByHash(codeHash: string): Promise<RecoveryCode | null> {
    const result = await this.db.execute({
      sql: "SELECT account_id, created_at FROM recovery_codes WHERE code_hash = ?",
      args: [codeHash],
    });
    if (!result.rows.length) return null;
    return {
      accountId: String(result.rows[0].account_id),
      createdAt: Number(result.rows[0].created_at),
    };
  }

  async knowsCredential(id: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: "SELECT 1 FROM passkey_credentials WHERE id = ?",
      args: [id],
    });
    return result.rows.length > 0;
  }

  async signUpsSince(since: number, network: string) {
    const result = await this.db.execute({
      sql: "SELECT COUNT(*) AS everyone, COUNT(CASE WHEN address_hash = ? THEN 1 END) AS network FROM sign_ups WHERE signed_up_at > ?",
      args: [network, since],
    });
    const [row] = result.rows;
    return { all: Number(row.everyone), network: Number(row.network) };
  }

  async createAccount(
    account: Account,
    credential: PasskeyCredential,
    codeHash: string,
    { network, since, max, maxPerNetwork }: SignUpLimit,
  ): Promise<boolean> {
    const now = credential.createdAt;
    const signUp = crypto.randomUUID();
    // With no place left the first statement adds nothing, and then the others find nothing to add to.
    const [added] = await this.db.batch(
      [
        {
          sql: `INSERT INTO sign_ups(id, address_hash, signed_up_at) SELECT ?, ?, ?
            WHERE (SELECT COUNT(*) FROM sign_ups WHERE signed_up_at > ?) < ?
              AND (SELECT COUNT(*) FROM sign_ups WHERE signed_up_at > ? AND address_hash = ?) < ?`,
          args: [
            signUp,
            network,
            now,
            since,
            max,
            since,
            network,
            maxPerNetwork,
          ],
        },
        {
          sql: "INSERT INTO accounts(id, display_name, created_at) SELECT ?, ?, ? FROM sign_ups WHERE id = ?",
          args: [account.id, account.displayName, now, signUp],
        },
        {
          sql: "INSERT INTO passkey_credentials(id, account_id, public_key, sign_count, transports_json, name, created_at, last_used_at) SELECT ?, id, ?, ?, ?, ?, ?, ? FROM accounts WHERE id = ?",
          args: [
            credential.id,
            credential.publicKey,
            credential.signCount,
            credential.transports == null
              ? null
              : JSON.stringify(credential.transports),
            credential.name,
            now,
            credential.lastUsedAt,
            account.id,
          ],
        },
        {
          sql: "INSERT INTO recovery_codes(account_id, code_hash, created_at) SELECT id, ?, ? FROM accounts WHERE id = ?",
          args: [codeHash, now, account.id],
        },
      ],
      "immediate",
    );
    return added.rowsAffected === 1;
  }

  async startAttempt(address: string, now: number): Promise<string | null> {
    const id = crypto.randomUUID();
    const since = now - WRONG_CODE_WINDOW_MS;
    const [, added] = await this.db.batch(
      [
        {
          sql: "DELETE FROM recovery_attempts WHERE attempted_at <= ?",
          args: [since],
        },
        {
          sql: "INSERT INTO recovery_attempts(id, address, attempted_at) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM recovery_attempts WHERE address = ?) < ?",
          args: [id, address, now, address, MAX_WRONG_CODES],
        },
      ],
      "immediate",
    );
    return added.rowsAffected ? id : null;
  }

  async forgetAttempt(id: string): Promise<void> {
    await this.db.execute({
      sql: "DELETE FROM recovery_attempts WHERE id = ?",
      args: [id],
    });
  }

  async recordCredentialUse(
    id: string,
    signCount: number,
    usedAt: number,
    name: string | null,
  ): Promise<void> {
    await this.db.execute({
      sql: "UPDATE passkey_credentials SET sign_count = ?, last_used_at = ?, name = COALESCE(name, ?) WHERE id = ?",
      args: [signCount, usedAt, name, id],
    });
  }

  async insertInvite(
    invite: Invite,
    tokenHash: string,
    mintedByPrefix: string | null,
  ): Promise<void> {
    await this.db.execute({
      sql: "INSERT INTO sign_in_invites(id, account_id, token_hash, minted_by_token_prefix, created_at, expires_at, consumed_at, recovery_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      args: [
        invite.id,
        invite.accountId,
        tokenHash,
        mintedByPrefix,
        invite.createdAt,
        invite.expiresAt,
        invite.consumedAt,
        invite.recoveryHash,
      ],
    });
  }

  async inviteByHash(tokenHash: string): Promise<Invite | null> {
    const result = await this.db.execute({
      sql: "SELECT * FROM sign_in_invites WHERE token_hash = ?",
      args: [tokenHash],
    });
    if (!result.rows.length) return null;
    return rowInvite(result.rows[0] as Record<string, unknown>);
  }

  async insertChallenge(challenge: Challenge, now: number): Promise<void> {
    await this.db.execute({
      sql: "DELETE FROM webauthn_challenges WHERE expires_at <= ?",
      args: [now],
    });
    await this.db.execute({
      sql: "DELETE FROM sign_ups WHERE signed_up_at <= ?",
      args: [now - SIGN_UP_WINDOW_MS],
    });
    await this.db.execute({
      sql: "INSERT INTO webauthn_challenges(challenge, account_id, purpose, expires_at) VALUES (?, ?, ?, ?)",
      args: [
        challenge.challenge,
        challenge.accountId,
        challenge.purpose,
        challenge.expiresAt,
      ],
    });
  }

  async consumeChallenge(
    challenge: string,
    purpose: ChallengePurpose,
    now: number,
  ): Promise<Challenge | null> {
    const found = await this.db.execute({
      sql: "SELECT * FROM webauthn_challenges WHERE challenge = ?",
      args: [challenge],
    });
    const deleted = await this.db.execute({
      sql: "DELETE FROM webauthn_challenges WHERE challenge = ?",
      args: [challenge],
    });
    if (!found.rows.length || deleted.rowsAffected !== 1) return null;
    const row = found.rows[0] as Record<string, unknown>;
    if (String(row.purpose) !== purpose) return null;
    if (Number(row.expires_at) <= now) return null;
    return {
      challenge,
      accountId: row.account_id == null ? null : String(row.account_id),
      purpose,
      expiresAt: Number(row.expires_at),
    };
  }
}

/** In-memory adapter with the same semantics, for the database-free test application. */
export class MemoryIdentityRepository
  implements IdentityRepository, AccountMemory
{
  private accounts = new Map<string, Account>();
  private signUps: { network: string; at: number }[] = [];
  private credentialRows = new Map<string, PasskeyCredential>();
  private invites = new Map<string, Invite>();
  private inviteHashes = new Map<string, string>();
  private challenges = new Map<string, Challenge>();
  /** Passkeys the learner removed, with their account. */
  private removed = new Map<string, string>();
  private codes = new Map<string, { hash: string; createdAt: number }>();
  private attempts = new Map<string, { address: string; at: number }>();

  constructor(accounts: Account[] = []) {
    for (const account of accounts) this.accounts.set(account.id, account);
  }

  forgetAccount(accountId: string): void {
    this.accounts.delete(accountId);
    this.codes.delete(accountId);
    for (const rows of [this.credentialRows, this.invites, this.challenges]) {
      for (const [id, row] of rows) {
        if (row.accountId === accountId) rows.delete(id);
      }
    }
    for (const [id, owner] of this.removed) {
      if (owner === accountId) this.removed.delete(id);
    }
  }

  account(id: string): Promise<Account | null> {
    return Promise.resolve(this.accounts.get(id) ?? null);
  }

  credentials(accountId: string): Promise<PasskeyCredential[]> {
    return Promise.resolve(
      Array.from(this.credentialRows.values()).filter(
        (credential) => credential.accountId === accountId,
      ),
    );
  }

  credential(id: string): Promise<PasskeyCredential | null> {
    return Promise.resolve(this.credentialRows.get(id) ?? null);
  }

  register(
    credential: PasskeyCredential,
    { id, recoveryHash }: Invite,
    nextCodeHash: string | null,
  ): Promise<boolean> {
    const invite = this.invites.get(id);
    const now = credential.createdAt;
    const code = [...this.codes.values()].find(
      ({ hash }) => hash === recoveryHash,
    );
    if (
      !invite ||
      invite.consumedAt != null ||
      invite.expiresAt <= now ||
      (recoveryHash && !code)
    ) {
      return Promise.resolve(false);
    }
    if (
      this.credentialRows.has(credential.id) ||
      this.removed.has(credential.id)
    ) {
      return Promise.reject(new Error("credential already exists"));
    }
    this.credentialRows.set(credential.id, { ...credential });
    this.invites.set(id, { ...invite, consumedAt: now });
    if (code && nextCodeHash) {
      code.hash = nextCodeHash;
      code.createdAt = now;
    }
    return Promise.resolve(true);
  }

  async removeCredential(
    accountId: string,
    id: string,
    now: number,
  ): Promise<"removed" | "last" | "unknown"> {
    const mine = await this.credentials(accountId);
    if (!mine.some((credential) => credential.id === id)) return "unknown";
    if (mine.length === 1) return "last";
    this.credentialRows.delete(id);
    this.removed.set(id, accountId);
    for (const invite of this.invites.values()) {
      if (invite.accountId === accountId) invite.consumedAt ??= now;
    }
    return "removed";
  }

  sessionStands(accountId: string, passkeyId: string | null): Promise<boolean> {
    if (!this.accounts.has(accountId)) return Promise.resolve(false);
    return Promise.resolve(
      passkeyId === null
        ? ![...this.removed.values()].includes(accountId)
        : this.credentialRows.get(passkeyId)?.accountId === accountId,
    );
  }

  recoveryCode(accountId: string): Promise<number | null> {
    return Promise.resolve(this.codes.get(accountId)?.createdAt ?? null);
  }

  saveRecoveryCode(
    accountId: string,
    hash: string,
    createdAt: number,
  ): Promise<void> {
    this.codes.set(accountId, { hash, createdAt });
    return Promise.resolve();
  }

  recoveryByHash(codeHash: string): Promise<RecoveryCode | null> {
    for (const [accountId, { hash, createdAt }] of this.codes) {
      if (hash === codeHash) return Promise.resolve({ accountId, createdAt });
    }
    return Promise.resolve(null);
  }

  knowsCredential(id: string): Promise<boolean> {
    return Promise.resolve(this.credentialRows.has(id) || this.removed.has(id));
  }

  signUpsSince(since: number, network: string) {
    const recent = this.signUps.filter(({ at }) => at > since);
    return Promise.resolve({
      all: recent.length,
      network: recent.filter((signUp) => signUp.network === network).length,
    });
  }

  async createAccount(
    account: Account,
    credential: PasskeyCredential,
    hash: string,
    { network, since, max, maxPerNetwork }: SignUpLimit,
  ): Promise<boolean> {
    const made = await this.signUpsSince(since, network);
    if (made.all >= max || made.network >= maxPerNetwork) return false;
    if (
      this.credentialRows.has(credential.id) ||
      this.removed.has(credential.id)
    ) {
      throw new Error("credential already exists");
    }
    const { createdAt } = credential;
    this.accounts.set(account.id, account);
    this.signUps.push({ network, at: createdAt });
    this.credentialRows.set(credential.id, { ...credential });
    this.codes.set(account.id, { hash, createdAt });
    return true;
  }

  startAttempt(address: string, now: number): Promise<string | null> {
    for (const [id, { at }] of this.attempts) {
      if (at <= now - WRONG_CODE_WINDOW_MS) this.attempts.delete(id);
    }
    const mine = [...this.attempts.values()].filter(
      (attempt) => attempt.address === address,
    );
    if (mine.length >= MAX_WRONG_CODES) return Promise.resolve(null);
    const id = crypto.randomUUID();
    this.attempts.set(id, { address, at: now });
    return Promise.resolve(id);
  }

  forgetAttempt(id: string): Promise<void> {
    this.attempts.delete(id);
    return Promise.resolve();
  }

  recordCredentialUse(
    id: string,
    signCount: number,
    usedAt: number,
    name: string | null,
  ): Promise<void> {
    const credential = this.credentialRows.get(id);
    if (credential) {
      this.credentialRows.set(id, {
        ...credential,
        signCount,
        lastUsedAt: usedAt,
        name: credential.name ?? name,
      });
    }
    return Promise.resolve();
  }

  insertInvite(invite: Invite, tokenHash: string): Promise<void> {
    this.invites.set(invite.id, { ...invite });
    this.inviteHashes.set(tokenHash, invite.id);
    return Promise.resolve();
  }

  inviteByHash(tokenHash: string): Promise<Invite | null> {
    const id = this.inviteHashes.get(tokenHash);
    return Promise.resolve(id ? (this.invites.get(id) ?? null) : null);
  }

  insertChallenge(challenge: Challenge, now: number): Promise<void> {
    for (const [key, { expiresAt }] of this.challenges) {
      if (expiresAt <= now) this.challenges.delete(key);
    }
    this.signUps = this.signUps.filter(
      ({ at }) => at > now - SIGN_UP_WINDOW_MS,
    );
    this.challenges.set(challenge.challenge, { ...challenge });
    return Promise.resolve();
  }

  consumeChallenge(
    challenge: string,
    purpose: ChallengePurpose,
    now: number,
  ): Promise<Challenge | null> {
    const found = this.challenges.get(challenge);
    this.challenges.delete(challenge);
    if (!found || found.purpose !== purpose || found.expiresAt <= now) {
      return Promise.resolve(null);
    }
    return Promise.resolve(found);
  }
}
