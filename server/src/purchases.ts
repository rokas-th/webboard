import { dueAfter, RECHECK_MS, type AppleWrite } from './apple';
import { grantsOf, PRODUCTS, type Product } from './catalogue';
import { entitlement, heldThrough, PROVIDERS, SOURCE_STATES, type Entitlement, type Provider, type Source, type SourceState } from './entitlement';
import { shareRooms } from './share-list';
import { hasTable, int, metaValue, text } from './sql';

const DAY_MS = 86_400_000;

export const OWNER_PLAN = 'owner';
export const RETENTION_MS = 90 * DAY_MS;
export const EMPTY_ACCOUNT_MS = 7 * DAY_MS;
export const SEEN_EVENT_MS = 30 * DAY_MS;
const RELEASED_MS = 600_000;

export const ENVIRONMENTS = ['production', 'sandbox'] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

export interface SourceInput {
  id: string;
  provider: Provider;
  environment: Environment;
  plan: string;
  state: SourceState;
  until: number;
  renews: boolean;
  providerRef: string | null;
  eventAt: number;
}

export interface ProductView {
  state: 'active' | 'grace' | 'ending';
  until: number | null;
  renews: boolean;
  via: Provider | typeof OWNER_PLAN;
}

export interface SourceView {
  provider: Provider | typeof OWNER_PLAN;
  plan: string;
  state: SourceState;
  until: number | null;
  renews: boolean;
}

export interface EntitlementView {
  products: Partial<Record<Product, ProductView>>;
  sources: SourceView[];
}

export type Step = { kind: 'idle' } | { kind: 'close'; account: string; rooms: string[] } | { kind: 'erase' };

function isOneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return (allowed as readonly string[]).includes(value);
}

export function isAccount(sql: SqlStorage): boolean {
  return metaValue(sql, 'account') !== null;
}

function hasSourcesTable(sql: SqlStorage): boolean {
  return hasTable(sql, 'sources');
}

function sourcesTable(sql: SqlStorage): void {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, provider TEXT NOT NULL, environment TEXT NOT NULL, plan TEXT NOT NULL, grants TEXT NOT NULL, state TEXT NOT NULL, until INTEGER NOT NULL, renews INTEGER NOT NULL, provider_ref TEXT, event_at INTEGER NOT NULL, checked_at INTEGER NOT NULL, created_at INTEGER NOT NULL)',
  );
}

function grantsFrom(stored: string): Product[] {
  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed) || !parsed.every((product) => typeof product === 'string' && isOneOf(product, PRODUCTS))) {
    throw new Error(`Storage holds grants ${stored} that are not products`);
  }
  return parsed;
}

function stored<T extends string>(row: Record<string, SqlStorageValue>, column: string, allowed: readonly T[]): T {
  const value = text(row, column);
  if (!isOneOf(value, allowed)) {
    throw new Error(`Storage holds ${value} in ${column}, which is not one of ${allowed.join(', ')}`);
  }
  return value;
}

export function sourcesOf(sql: SqlStorage): Source[] {
  if (!hasSourcesTable(sql)) {
    return [];
  }
  return sql
    .exec('SELECT provider, plan, grants, state, until, renews FROM sources ORDER BY created_at, id')
    .toArray()
    .map((row) => ({
      provider: stored(row, 'provider', PROVIDERS),
      plan: text(row, 'plan'),
      grants: grantsFrom(text(row, 'grants')),
      state: stored(row, 'state', SOURCE_STATES),
      until: int(row, 'until'),
      renews: int(row, 'renews') === 1,
    }));
}

function entitlementOf(sql: SqlStorage, now: number): Entitlement {
  return entitlement(sourcesOf(sql), now);
}

export function holdsSync(sql: SqlStorage, now: number): boolean {
  return !isAccount(sql) || entitlementOf(sql, now).webboard !== undefined;
}

function checkInput(input: SourceInput): readonly Product[] {
  if (!isOneOf(input.provider, PROVIDERS) || !input.id.startsWith(input.provider + ':') || input.id.length === input.provider.length + 1) {
    throw new Error(`Space: purchase id ${input.id} does not name its provider ${input.provider}`);
  }
  if (!isOneOf(input.environment, ENVIRONMENTS) || !isOneOf(input.state, SOURCE_STATES)) {
    throw new Error(`Space: purchase ${input.id} has an unknown environment or state`);
  }
  if (!Number.isSafeInteger(input.until) || !Number.isSafeInteger(input.eventAt)) {
    throw new Error(`Space: purchase ${input.id} has a time that is not a whole number of milliseconds`);
  }
  const grants = grantsOf(input.plan);
  if (grants === null) {
    throw new Error(`Space: purchase ${input.id} names plan ${input.plan}, which is not in the catalogue`);
  }
  return grants;
}

export function writeSource(sql: SqlStorage, now: number, input: SourceInput): 'stored' | 'stale' {
  if (!isAccount(sql)) {
    throw new Error('Space: the original space holds no purchases');
  }
  if (metaValue(sql, 'erasing') !== null) {
    throw new Error('Space: the account is being erased and takes no purchase');
  }
  const grants = checkInput(input);
  sourcesTable(sql);
  const newer = sql.exec('SELECT 1 FROM sources WHERE id = ? AND event_at > ?', input.id, input.eventAt).toArray();
  if (newer.length > 0) {
    return 'stale';
  }
  sql.exec(
    'INSERT INTO sources (id, provider, environment, plan, grants, state, until, renews, provider_ref, event_at, checked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET environment = excluded.environment, plan = excluded.plan, grants = excluded.grants, state = excluded.state, until = excluded.until, renews = excluded.renews, provider_ref = excluded.provider_ref, event_at = excluded.event_at, checked_at = excluded.checked_at',
    input.id,
    input.provider,
    input.environment,
    input.plan,
    JSON.stringify(grants),
    input.state,
    input.until,
    input.renews ? 1 : 0,
    input.providerRef,
    input.eventAt,
    now,
    now,
  );
  return 'stored';
}

function appleTables(sql: SqlStorage): void {
  sql.exec('CREATE TABLE IF NOT EXISTS seen_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS apple_checks (id TEXT PRIMARY KEY, environment TEXT NOT NULL, bundle_id TEXT NOT NULL, due INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS released (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
}

export type AppleOutcome = 'stored' | 'stale' | 'repeat' | 'erasing' | 'released' | 'absent';

export type RecheckOutcome = 'planned' | 'erasing' | 'released' | 'absent';

export type WrittenBy = 'holder' | 'notice';

function wasReleased(sql: SqlStorage, now: number, id: string): boolean {
  return sql.exec('SELECT 1 FROM released WHERE id = ? AND at > ?', id, now - RELEASED_MS).toArray().length > 0;
}

export function writeApple(sql: SqlStorage, now: number, write: AppleWrite, by: WrittenBy): AppleOutcome {
  if (!isAccount(sql)) {
    return 'absent';
  }
  if (metaValue(sql, 'erasing') !== null) {
    return 'erasing';
  }
  appleTables(sql);
  if (by === 'holder') {
    sql.exec('DELETE FROM released WHERE id = ?', write.input.id);
  } else if (wasReleased(sql, now, write.input.id)) {
    return 'released';
  }
  if (write.eventId !== null) {
    sql.exec('DELETE FROM seen_events WHERE at <= ?', now - SEEN_EVENT_MS);
    if (sql.exec('SELECT 1 FROM seen_events WHERE id = ?', write.eventId).toArray().length > 0) {
      return 'repeat';
    }
  }
  const outcome = writeSource(sql, now, write.input);
  if (write.eventId !== null) {
    sql.exec('INSERT INTO seen_events (id, at) VALUES (?, ?)', write.eventId, now);
  }
  if (outcome === 'stored') {
    scheduleCheck(sql, write.input.id, write.input.environment, write.bundleId, dueAfter(write.input, write.confirmed, now));
  }
  return outcome;
}

export function scheduleCheck(sql: SqlStorage, id: string, environment: Environment, bundleId: string, due: number | null): void {
  if (due === null) {
    sql.exec('DELETE FROM apple_checks WHERE id = ?', id);
    return;
  }
  sql.exec(
    'INSERT INTO apple_checks (id, environment, bundle_id, due) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET environment = excluded.environment, bundle_id = excluded.bundle_id, due = excluded.due',
    id,
    environment,
    bundleId,
    due,
  );
}

export function recheckSoon(sql: SqlStorage, now: number, id: string, environment: Environment, bundleId: string): RecheckOutcome {
  if (!isAccount(sql)) {
    return 'absent';
  }
  if (metaValue(sql, 'erasing') !== null) {
    return 'erasing';
  }
  appleTables(sql);
  if (wasReleased(sql, now, id)) {
    return 'released';
  }
  const planned = appleChecks(sql).find((check) => check.id === id);
  scheduleCheck(sql, id, environment, bundleId, Math.min(now + RECHECK_MS, planned?.due ?? Infinity));
  return 'planned';
}

export function releaseSource(sql: SqlStorage, now: number, id: string): void {
  if (!isAccount(sql)) {
    return;
  }
  appleTables(sql);
  if (hasSourcesTable(sql)) {
    sql.exec('DELETE FROM sources WHERE id = ?', id);
  }
  scheduleCheck(sql, id, 'production', '', null);
  sql.exec('DELETE FROM released WHERE at <= ?', now - RELEASED_MS);
  sql.exec('INSERT INTO released (id, at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at', id, now);
}

export function isPlanned(sql: SqlStorage, id: string): boolean {
  return appleChecks(sql).some((check) => check.id === id);
}

export interface AppleCheck {
  id: string;
  originalTransactionId: string;
  environment: Environment;
  bundleId: string;
  due: number;
}

export function appleChecks(sql: SqlStorage): AppleCheck[] {
  if (!hasTable(sql, 'apple_checks')) {
    return [];
  }
  return sql
    .exec('SELECT id, environment, bundle_id, due FROM apple_checks ORDER BY due, id')
    .toArray()
    .map((row) => ({
      id: text(row, 'id'),
      originalTransactionId: text(row, 'id').slice('apple:'.length),
      environment: stored(row, 'environment', ENVIRONMENTS),
      bundleId: text(row, 'bundle_id'),
      due: int(row, 'due'),
    }));
}

export function entitlementView(sql: SqlStorage, now: number): EntitlementView {
  if (!isAccount(sql)) {
    const owned: ProductView = { state: 'active', until: null, renews: false, via: OWNER_PLAN };
    return {
      products: Object.fromEntries(PRODUCTS.map((product) => [product, owned])),
      sources: [{ provider: OWNER_PLAN, plan: OWNER_PLAN, state: 'active', until: null, renews: false }],
    };
  }
  const sources = sourcesOf(sql);
  return {
    products: entitlement(sources, now),
    sources: sources.map(({ provider, plan, state, until, renews }) => ({ provider, plan, state, until, renews })),
  };
}

function metaTime(sql: SqlStorage, key: string): number | null {
  const value = metaValue(sql, key);
  if (value === null) {
    return null;
  }
  const time = Number(value);
  if (!Number.isSafeInteger(time)) {
    throw new Error(`Storage holds ${value} in meta ${key} where a time belongs`);
  }
  return time;
}

export function eraseDate(sql: SqlStorage, now: number): number | null {
  const sources = sourcesOf(sql);
  if (!isAccount(sql) || sources.length === 0 || Object.keys(entitlement(sources, now)).length > 0) {
    return null;
  }
  return (metaTime(sql, 'lapsed_at') ?? now) + RETENTION_MS;
}

function openRooms(sql: SqlStorage): string[] {
  const joined = sql
    .exec('SELECT DISTINCT doc FROM joins ORDER BY doc')
    .toArray()
    .map((row) => text(row, 'doc'));
  return [...joined, ...shareRooms(sql)];
}

function lastSeen(sql: SqlStorage): number {
  const row = sql.exec('SELECT MAX(last_seen_at) AS seen FROM devices').one();
  if (row.seen === null) {
    throw new Error('Space: the account has no device');
  }
  return int(row, 'seen');
}

function closePending(sql: SqlStorage, held: Entitlement): boolean {
  return held.webboard === undefined && metaValue(sql, 'rooms_closed_at') === null && openRooms(sql).length > 0;
}

function emptySince(sql: SqlStorage, sourceCount: number): number | null {
  if (sourceCount > 0) {
    return null;
  }
  return lastSeen(sql);
}

function eraseDue(sql: SqlStorage, sourceCount: number, now: number): boolean {
  const lapsedAt = metaTime(sql, 'lapsed_at');
  const empty = emptySince(sql, sourceCount);
  return (lapsedAt !== null && now >= lapsedAt + RETENTION_MS) || (empty !== null && now >= empty + EMPTY_ACCOUNT_MS);
}

export function reviewStep(sql: SqlStorage, now: number): Step {
  const account = metaValue(sql, 'account');
  if (account === null) {
    return { kind: 'idle' };
  }
  if (metaValue(sql, 'erasing') !== null) {
    return { kind: 'erase' };
  }
  const sources = sourcesOf(sql);
  const held = entitlement(sources, now);
  if (held.webboard !== undefined) {
    sql.exec("DELETE FROM meta WHERE key = 'rooms_closed_at'");
  }
  if (Object.keys(held).length > 0) {
    sql.exec("DELETE FROM meta WHERE key = 'lapsed_at'");
  } else if (sources.length > 0) {
    sql.exec("INSERT INTO meta (key, value) VALUES ('lapsed_at', ?) ON CONFLICT (key) DO NOTHING", String(now));
  }
  if (eraseDue(sql, sources.length, now)) {
    return { kind: 'erase' };
  }
  return closePending(sql, held) ? { kind: 'close', account, rooms: openRooms(sql) } : { kind: 'idle' };
}

export function markRoomsClosed(sql: SqlStorage, now: number): void {
  sql.exec("INSERT INTO meta (key, value) VALUES ('rooms_closed_at', ?) ON CONFLICT (key) DO NOTHING", String(now));
}

export function nextReview(sql: SqlStorage, now: number, retryMs: number): number | null {
  if (!isAccount(sql)) {
    return null;
  }
  if (metaValue(sql, 'erasing') !== null) {
    return now + retryMs;
  }
  const sources = sourcesOf(sql);
  const held = entitlement(sources, now);
  const lapsedAt = metaTime(sql, 'lapsed_at');
  const empty = emptySince(sql, sources.length);
  const times = [
    ...Object.values(held).map((holding) => heldThrough(holding) + 1),
    ...(closePending(sql, held) ? [now + retryMs] : []),
    ...(lapsedAt === null ? [] : [lapsedAt + RETENTION_MS]),
    ...(empty === null ? [] : [empty + EMPTY_ACCOUNT_MS]),
    ...appleChecks(sql).map((check) => check.due),
  ];
  return times.length === 0 ? null : Math.min(...times);
}
