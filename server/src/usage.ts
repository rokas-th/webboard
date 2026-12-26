import { MAX_ACCOUNT_BYTES } from './limits';
import { hasTable, int, metaValue } from './sql';

const START_WINDOW_MS = 86_400_000;
export const MAX_SHARE_STARTS = 100;

function limitsApply(sql: SqlStorage): boolean {
  return metaValue(sql, 'account') !== null;
}

export function noteBytes(sql: SqlStorage, doc: string, bytes: number): void {
  sql.exec('CREATE TABLE IF NOT EXISTS room_bytes (doc TEXT PRIMARY KEY, bytes INTEGER NOT NULL)');
  sql.exec('INSERT INTO room_bytes (doc, bytes) VALUES (?, ?) ON CONFLICT (doc) DO UPDATE SET bytes = excluded.bytes', doc, bytes);
}

export function dropBytes(sql: SqlStorage, doc: string): void {
  if (hasTable(sql, 'room_bytes')) {
    sql.exec('DELETE FROM room_bytes WHERE doc = ?', doc);
  }
}

export function isFull(sql: SqlStorage): boolean {
  if (!limitsApply(sql) || !hasTable(sql, 'room_bytes')) {
    return false;
  }
  return int(sql.exec('SELECT COALESCE(SUM(bytes), 0) AS n FROM room_bytes').one(), 'n') >= MAX_ACCOUNT_BYTES;
}

export function shareStartWait(sql: SqlStorage, now: number): number | null {
  if (!limitsApply(sql) || !hasTable(sql, 'share_starts')) {
    return null;
  }
  const times = sql
    .exec('SELECT at FROM share_starts WHERE at > ? ORDER BY at', now - START_WINDOW_MS)
    .toArray()
    .map((row) => int(row, 'at'));
  return times.length < MAX_SHARE_STARTS ? null : Math.ceil((times[times.length - MAX_SHARE_STARTS] + START_WINDOW_MS - now) / 1000);
}

export function countShareStart(sql: SqlStorage, now: number): void {
  if (!limitsApply(sql)) {
    return;
  }
  sql.exec('CREATE TABLE IF NOT EXISTS share_starts (at INTEGER NOT NULL)');
  sql.exec('DELETE FROM share_starts WHERE at <= ?', now - START_WINDOW_MS);
  sql.exec('INSERT INTO share_starts (at) VALUES (?)', now);
}
