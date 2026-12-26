import { shareRoom } from './places';
import { hasTable, text } from './sql';
import { dropBytes } from './usage';

export const MAX_SHARES = 20;
export const ENDED_KEEP_MS = 365 * 86_400_000;

export interface SharedPlan {
  id: string;
  plan: string;
}

export function sharesOf(sql: SqlStorage): SharedPlan[] {
  if (!hasTable(sql, 'shares')) {
    return [];
  }
  return sql
    .exec('SELECT id, plan FROM shares ORDER BY created_at, id')
    .toArray()
    .map((row) => ({ id: text(row, 'id'), plan: text(row, 'plan') }));
}

export function shareRooms(sql: SqlStorage): string[] {
  return sharesOf(sql).map(({ id, plan }) => shareRoom(id, plan));
}

export function listShare(sql: SqlStorage, now: number, shared: SharedPlan): void {
  sql.exec('CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, plan TEXT NOT NULL, created_at INTEGER NOT NULL)');
  sql.exec('INSERT INTO shares (id, plan, created_at) VALUES (?, ?, ?)', shared.id, shared.plan, now);
}

export type PendingKind = 'opening' | 'ending';

export interface PendingShare extends SharedPlan {
  kind: PendingKind;
  device: string;
}

export function markPending(sql: SqlStorage, id: string, kind: PendingKind, device: string): void {
  sql.exec('CREATE TABLE IF NOT EXISTS share_pending (share TEXT PRIMARY KEY, kind TEXT NOT NULL, device TEXT NOT NULL)');
  sql.exec(
    'INSERT INTO share_pending (share, kind, device) VALUES (?, ?, ?) ON CONFLICT (share) DO UPDATE SET kind = excluded.kind, device = excluded.device',
    id,
    kind,
    device,
  );
}

export function markOpened(sql: SqlStorage, id: string): void {
  sql.exec("DELETE FROM share_pending WHERE share = ? AND kind = 'opening'", id);
}

function pendingKind(row: Record<string, SqlStorageValue>): PendingKind {
  const kind = text(row, 'kind');
  if (kind !== 'opening' && kind !== 'ending') {
    throw new Error(`Storage holds ${kind} where the state of a pending share belongs`);
  }
  return kind;
}

export function pendingShares(sql: SqlStorage): PendingShare[] {
  if (!hasTable(sql, 'share_pending')) {
    return [];
  }
  return sql
    .exec('SELECT shares.id AS id, plan, kind, device FROM share_pending JOIN shares ON shares.id = share_pending.share ORDER BY created_at, shares.id')
    .toArray()
    .map((row) => ({ id: text(row, 'id'), plan: text(row, 'plan'), kind: pendingKind(row), device: text(row, 'device') }));
}

function recordEnded(sql: SqlStorage, now: number, id: string): void {
  sql.exec('CREATE TABLE IF NOT EXISTS ended_shares (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  sql.exec('DELETE FROM ended_shares WHERE at <= ?', now - ENDED_KEEP_MS);
  sql.exec('INSERT INTO ended_shares (id, at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', id, now);
}

export function hasEnded(sql: SqlStorage, id: string): boolean {
  return hasTable(sql, 'ended_shares') && sql.exec('SELECT 1 FROM ended_shares WHERE id = ?', id).toArray().length > 0;
}

export function unlistShare(sql: SqlStorage, now: number, id: string): void {
  sharesOf(sql)
    .filter((shared) => shared.id === id)
    .forEach(({ plan }) => {
      dropBytes(sql, shareRoom(id, plan));
      recordEnded(sql, now, id);
    });
  if (hasTable(sql, 'shares')) {
    sql.exec('DELETE FROM shares WHERE id = ?', id);
  }
  if (hasTable(sql, 'share_removals')) {
    sql.exec('DELETE FROM share_removals WHERE share = ?', id);
  }
  if (hasTable(sql, 'share_pending')) {
    sql.exec('DELETE FROM share_pending WHERE share = ?', id);
  }
}

export interface ShareRemoval {
  share: string;
  device: string;
}

export function queueRemovals(sql: SqlStorage, device: string): void {
  const listed = sharesOf(sql);
  if (listed.length === 0) {
    return;
  }
  sql.exec('CREATE TABLE IF NOT EXISTS share_removals (share TEXT NOT NULL, device TEXT NOT NULL, PRIMARY KEY (share, device))');
  listed.forEach(({ id }) => sql.exec('INSERT INTO share_removals (share, device) VALUES (?, ?) ON CONFLICT (share, device) DO NOTHING', id, device));
}

export function removalsOf(sql: SqlStorage): ShareRemoval[] {
  if (!hasTable(sql, 'share_removals')) {
    return [];
  }
  return sql
    .exec('SELECT share, device FROM share_removals ORDER BY device, share')
    .toArray()
    .map((row) => ({ share: text(row, 'share'), device: text(row, 'device') }));
}

export function dropRemoval(sql: SqlStorage, { share, device }: ShareRemoval): void {
  if (hasTable(sql, 'share_removals')) {
    sql.exec('DELETE FROM share_removals WHERE share = ? AND device = ?', share, device);
  }
}
