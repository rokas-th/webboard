import { DurableObject } from 'cloudflare:workers';
import { newCode, normalizeCode, sha256Hex, type Failure, type Result } from './auth';
import { BAD_INVITE } from './shares';
import { hasColumn, int, text } from './sql';

export { DIRECTORY_NAME } from './places';

declare global {
  namespace Cloudflare {
    interface Env {
      Directory: DurableObjectNamespace<Directory>;
    }
  }
  interface Env {
    Directory: DurableObjectNamespace<Directory>;
  }
}

export const OPENING_MS = 30_000;
const UNOPENED_MS = 2 * OPENING_MS;
const LINK_CODE_LENGTH = 10;
const LINK_CODE_TTL_MS = 600_000;
const MAX_LIVE_LINK_CODES = 3;
const ACCOUNT_WINDOW_MS = 3_600_000;
const MAX_ACCOUNTS_PER_IP = 5;
const CLAIM_WINDOW_MS = 600_000;
const MAX_CLAIM_FAILURES_PER_IP = 5;
const PROOF_WINDOW_MS = 600_000;
const MAX_PROOFS_PER_IP = 60;
const MAX_PROOFS_PER_COPY = 30;
const MAX_LINKED_PER_ACCOUNT = 20;
const MAX_LINK_IDS = 10;
const LONGEST_WINDOW_MS = Math.max(ACCOUNT_WINDOW_MS, CLAIM_WINDOW_MS, PROOF_WINDOW_MS);

const BAD_LINK_CODE: Failure = {
  ok: false,
  status: 404,
  error: 'bad_code',
  message: 'The link code is wrong, used or expired. Show a new code on a device in the account.',
};

function limited(message: string, retryAfter: number): Failure {
  return { ok: false, status: 429, error: 'rate_limited', message, retryAfter };
}

export function directorySchema(sql: SqlStorage): void {
  sql.exec('CREATE TABLE IF NOT EXISTS purchases (key TEXT PRIMARY KEY, account TEXT NOT NULL)');
  if (!hasColumn(sql, 'purchases', 'proven')) {
    sql.exec('ALTER TABLE purchases ADD COLUMN proven INTEGER NOT NULL DEFAULT 1');
  }
  sql.exec('CREATE TABLE IF NOT EXISTS links (link_id TEXT PRIMARY KEY, account TEXT NOT NULL)');
  if (!hasColumn(sql, 'links', 'created_at')) {
    sql.exec('ALTER TABLE links ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0');
  }
  sql.exec('CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)');
  sql.exec('CREATE TABLE IF NOT EXISTS recovery (hash TEXT PRIMARY KEY, account TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS attempts (scope TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS attempts_scope ON attempts (scope, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS codes_account ON codes (account)');
  sql.exec('CREATE INDEX IF NOT EXISTS links_account ON links (account)');
  sql.exec('CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS share_codes (hash TEXT PRIMARY KEY, share TEXT NOT NULL, expires_at INTEGER NOT NULL)');
}

function retryAfter(sql: SqlStorage, scope: string, limit: number, window: number, now: number): number | null {
  const times = sql
    .exec('SELECT at FROM attempts WHERE scope = ? AND at > ? ORDER BY at', scope, now - window)
    .toArray()
    .map((row) => int(row, 'at'));
  return times.length < limit ? null : Math.ceil((times[times.length - limit] + window - now) / 1000);
}

function record(sql: SqlStorage, scope: string, now: number): void {
  sql.exec('DELETE FROM attempts WHERE at <= ?', now - LONGEST_WINDOW_MS);
  sql.exec('INSERT INTO attempts (scope, at) VALUES (?, ?)', scope, now);
}

interface Named {
  kind: 'named';
  account: string;
  used: boolean;
}

export type Attached = { kind: 'attached' } | { kind: 'wrong_account' } | { kind: 'held'; account: string } | Named;

export type Restored = { kind: 'held' | 'created'; account: string } | Named;

interface Holder {
  account: string;
  proven: boolean;
}

function holderOf(sql: SqlStorage, key: string): Holder | null {
  const rows = sql.exec('SELECT account, proven FROM purchases WHERE key = ?', key).toArray();
  return rows.length === 0 ? null : { account: text(rows[0], 'account'), proven: int(rows[0], 'proven') === 1 };
}

function holdsProven(sql: SqlStorage, account: string): boolean {
  return sql.exec('SELECT 1 FROM purchases WHERE account = ? AND proven = 1 LIMIT 1', account).toArray().length > 0;
}

function linkOwner(sql: SqlStorage, linkId: string): string | null {
  const rows = sql.exec('SELECT account FROM links WHERE link_id = ?', linkId).toArray();
  return rows.length === 0 ? null : text(rows[0], 'account');
}

function provePurchase(sql: SqlStorage, key: string, account: string): void {
  sql.exec(
    'INSERT INTO purchases (key, account, proven) VALUES (?, ?, 1) ON CONFLICT (key) DO UPDATE SET account = excluded.account, proven = 1',
    key,
    account,
  );
}

function linkedScope(account: string): string {
  return 'linked:' + account;
}

function forgetAccount(sql: SqlStorage, account: string): void {
  ['purchases', 'links', 'codes', 'recovery'].forEach((table) => sql.exec(`DELETE FROM ${table} WHERE account = ?`, account));
  sql.exec('DELETE FROM attempts WHERE scope = ?', linkedScope(account));
}

export class Directory extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => directorySchema(ctx.storage.sql));
  }

  async openAccount(accountId: string, linkId: string, ip: string): Promise<Result<{ account: string }>> {
    const now = Date.now();
    const scope = 'account:' + ip;
    return this.ctx.storage.transactionSync((): Result<{ account: string }> => {
      const sql = this.ctx.storage.sql;
      const wait = retryAfter(sql, scope, MAX_ACCOUNTS_PER_IP, ACCOUNT_WINDOW_MS, now);
      if (wait !== null) {
        return limited('Too many new accounts from this address.', wait);
      }
      record(sql, scope, now);
      sql.exec('INSERT INTO links (link_id, account, created_at) VALUES (?, ?, ?)', linkId, accountId, now);
      return { ok: true, value: { account: accountId } };
    });
  }

  async issueCode(account: string): Promise<Result<{ code: string; expiresAt: number }>> {
    const now = Date.now();
    const code = newCode(LINK_CODE_LENGTH);
    const hash = await sha256Hex(code);
    return this.ctx.storage.transactionSync((): Result<{ code: string; expiresAt: number }> => {
      const sql = this.ctx.storage.sql;
      sql.exec('DELETE FROM codes WHERE expires_at <= ?', now);
      const live = sql
        .exec('SELECT expires_at FROM codes WHERE account = ? AND used_at IS NULL ORDER BY expires_at', account)
        .toArray()
        .map((row) => int(row, 'expires_at'));
      if (live.length >= MAX_LIVE_LINK_CODES) {
        return limited('Three link codes are already live. Use one or wait until one expires.', Math.ceil((live[0] - now) / 1000));
      }
      const expiresAt = now + LINK_CODE_TTL_MS;
      sql.exec('INSERT INTO codes (hash, account, expires_at, used_at) VALUES (?, ?, ?, NULL)', hash, account, expiresAt);
      return { ok: true, value: { code: code.slice(0, 5) + '-' + code.slice(5), expiresAt } };
    });
  }

  async claimCode(code: string, ip: string): Promise<Result<{ account: string }>> {
    const now = Date.now();
    const hash = await sha256Hex(normalizeCode(code));
    const scope = 'claim:' + ip;
    return this.ctx.storage.transactionSync((): Result<{ account: string }> => {
      const sql = this.ctx.storage.sql;
      const found = sql
        .exec('SELECT account FROM codes WHERE hash = ? AND used_at IS NULL AND expires_at > ?', hash, now)
        .toArray();
      if (found.length > 0) {
        const account = text(found[0], 'account');
        const linked = linkedScope(account);
        const full = retryAfter(sql, linked, MAX_LINKED_PER_ACCOUNT, ACCOUNT_WINDOW_MS, now);
        if (full !== null) {
          return limited('Too many devices joined this account by a link code.', full);
        }
        record(sql, linked, now);
        sql.exec('UPDATE codes SET used_at = ? WHERE hash = ?', now, hash);
        return { ok: true, value: { account } };
      }
      const wait = retryAfter(sql, scope, MAX_CLAIM_FAILURES_PER_IP, CLAIM_WINDOW_MS, now);
      if (wait !== null) {
        return limited('Too many wrong link codes.', wait);
      }
      record(sql, scope, now);
      return BAD_LINK_CODE;
    });
  }

  async admitProof(copy: string, ip: string): Promise<Result<null>> {
    const now = Date.now();
    const scopes: [string, number][] = [
      ['proof:' + ip, MAX_PROOFS_PER_IP],
      ['proof:' + copy, MAX_PROOFS_PER_COPY],
    ];
    return this.ctx.storage.transactionSync((): Result<null> => {
      const sql = this.ctx.storage.sql;
      const waits = scopes.map(([scope, limit]) => retryAfter(sql, scope, limit, PROOF_WINDOW_MS, now)).filter((wait) => wait !== null);
      if (waits.length > 0) {
        return limited('This purchase was sent too often.', Math.max(...waits));
      }
      scopes.forEach(([scope]) => record(sql, scope, now));
      return { ok: true, value: null };
    });
  }

  async attachPurchase(key: string, account: string, linkId: string | null, released: string | null): Promise<Attached> {
    return this.ctx.storage.transactionSync((): Attached => {
      const sql = this.ctx.storage.sql;
      const holder = holderOf(sql, key);
      if (holder !== null && holder.proven && holder.account !== account) {
        return { kind: 'held', account: holder.account };
      }
      const named = holder?.account ?? (linkId === null ? account : linkOwner(sql, linkId));
      if (named === null) {
        return { kind: 'wrong_account' };
      }
      if (named !== account && named !== released) {
        return { kind: 'named', account: named, used: holdsProven(sql, named) };
      }
      provePurchase(sql, key, account);
      return { kind: 'attached' };
    });
  }

  async restorePurchase(
    key: string,
    linkId: string | null,
    fresh: { account: string; linkId: string },
    released: string | null,
    ip: string,
  ): Promise<Result<Restored>> {
    const now = Date.now();
    const scope = 'account:' + ip;
    return this.ctx.storage.transactionSync((): Result<Restored> => {
      const sql = this.ctx.storage.sql;
      const holder = holderOf(sql, key);
      if (holder !== null && holder.proven) {
        return { ok: true, value: { kind: 'held', account: holder.account } };
      }
      const wait = retryAfter(sql, scope, MAX_ACCOUNTS_PER_IP, ACCOUNT_WINDOW_MS, now);
      if (wait !== null) {
        return limited('Too many new accounts from this address.', wait);
      }
      const named = holder?.account ?? (linkId === null ? null : linkOwner(sql, linkId));
      if (named !== null && named !== released) {
        return { ok: true, value: { kind: 'named', account: named, used: holdsProven(sql, named) } };
      }
      record(sql, scope, now);
      sql.exec('INSERT INTO links (link_id, account, created_at) VALUES (?, ?, ?)', fresh.linkId, fresh.account, now);
      provePurchase(sql, key, fresh.account);
      return { ok: true, value: { kind: 'created', account: fresh.account } };
    });
  }

  async notifiedPurchase(key: string, linkId: string | null): Promise<string | null> {
    return this.ctx.storage.transactionSync((): string | null => {
      const sql = this.ctx.storage.sql;
      const holder = holderOf(sql, key);
      if (holder !== null) {
        return holder.account;
      }
      const named = linkId === null ? null : linkOwner(sql, linkId);
      if (named !== null) {
        sql.exec('INSERT INTO purchases (key, account, proven) VALUES (?, ?, 0)', key, named);
      }
      return named;
    });
  }

  async addLink(linkId: string, account: string): Promise<void> {
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec(
        'INSERT INTO links (link_id, account, created_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM links WHERE account = ?) ON CONFLICT (link_id) DO NOTHING',
        linkId,
        account,
        now,
        account,
      );
      sql.exec(
        'DELETE FROM links WHERE account = ? AND link_id NOT IN (SELECT link_id FROM links WHERE account = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)',
        account,
        account,
        MAX_LINK_IDS,
      );
    });
  }

  async knows(account: string): Promise<boolean> {
    return this.ctx.storage.sql.exec('SELECT 1 FROM links WHERE account = ? LIMIT 1', account).toArray().length > 0;
  }

  async addShare(shareId: string): Promise<void> {
    this.ctx.storage.sql.exec('INSERT INTO shares (id, created_at) VALUES (?, ?)', shareId, Date.now());
  }

  async knowsShare(shareId: string): Promise<boolean> {
    return this.ctx.storage.sql.exec('SELECT 1 FROM shares WHERE id = ?', shareId).toArray().length > 0;
  }

  async forgetShare(shareId: string): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('DELETE FROM share_codes WHERE share = ?', shareId);
      this.ctx.storage.sql.exec('DELETE FROM shares WHERE id = ?', shareId);
    });
  }

  async addShareCode(hash: string, shareId: string, expiresAt: number): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec('DELETE FROM share_codes WHERE expires_at <= ?', Date.now());
      sql.exec('INSERT INTO share_codes (hash, share, expires_at) VALUES (?, ?, ?)', hash, shareId, expiresAt);
    });
  }

  async findShareCode(code: string, ip: string): Promise<Result<{ shareId: string; hash: string }>> {
    const now = Date.now();
    const hash = await sha256Hex(normalizeCode(code));
    const scope = 'share-claim:' + ip;
    return this.ctx.storage.transactionSync((): Result<{ shareId: string; hash: string }> => {
      const sql = this.ctx.storage.sql;
      const found = sql.exec('SELECT share FROM share_codes WHERE hash = ? AND expires_at > ?', hash, now).toArray();
      if (found.length > 0) {
        return { ok: true, value: { shareId: text(found[0], 'share'), hash } };
      }
      const wait = retryAfter(sql, scope, MAX_CLAIM_FAILURES_PER_IP, CLAIM_WINDOW_MS, now);
      if (wait !== null) {
        return limited('Too many wrong invitation codes.', wait);
      }
      record(sql, scope, now);
      return BAD_INVITE;
    });
  }

  async forget(account: string): Promise<void> {
    this.ctx.storage.transactionSync(() => forgetAccount(this.ctx.storage.sql, account));
  }

  async forgetUnopened(account: string): Promise<boolean> {
    const now = Date.now();
    return this.ctx.storage.transactionSync((): boolean => {
      const sql = this.ctx.storage.sql;
      const opened = int(sql.exec('SELECT COALESCE(MAX(created_at), 0) AS at FROM links WHERE account = ?', account).one(), 'at');
      if (opened > now - UNOPENED_MS) {
        return false;
      }
      forgetAccount(sql, account);
      return true;
    });
  }
}
