import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { Connection, ConnectionContext, WSMessage } from 'partyserver';
import { YServer } from 'y-partyserver';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  CHUNK_BYTES,
  COMPACT_DELAY_MS,
  DEVICE_HEADER,
  FULL_HEADER,
  MAX_MESSAGE_BYTES,
  MAX_PLAN_BYTES,
  MEMBER_HEADER,
  ROLE_CHANGE_HEADER,
  ROLE_HEADER,
  WARN_SHARE,
} from './limits';
import { isListRoom, shareOfRoom, spaceOf } from './places';
import { deletesIn, freedBy, growthOf, insertsIn, measuredGrowth, waitingGrowth, type Sent } from './size';
import { foldSpans, spansIn, spansWithout, type Span } from './spans';
import { blob, hasColumn, hasTable, int, text } from './sql';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const DEVICE_ID = /^[A-Za-z0-9_-]{11}$/;
const ROLES: readonly string[] = ['owner', 'editor', 'viewer'];
const WRITER_TAGS: readonly string[] = ['r:owner', 'r:editor'];
const DEVICE_TAG = 'd:';
const MEMBER_TAG = 'm:';
const VIEWER_TAG = 'r:viewer';
const ROLE_CHANGE = /^[0-9]{1,15}$/;
const MAX_SPAN_BYTES = 65_536;
const MAX_AUTHOR_ROWS = 20_000;
const MAX_AUTHOR_BYTES = 16 * 1024 * 1024;
const FILL_ROW = 1;
const PAGE_ROWS = 2_000;
const PAGE_BYTES = 524_288;
const AWARENESS_IDS = '__ypsAwarenessIds';
const VIEWER_CLIENT = 'viewerClient';

type Frame =
  | { kind: 'step1'; decoder: decoding.Decoder }
  | { kind: 'step2'; update: Uint8Array }
  | { kind: 'update'; update: Uint8Array }
  | { kind: 'awareness'; update: Uint8Array }
  | { kind: 'unknown' };

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => {
    out.set(part, offset);
    return offset + part.length;
  }, 0);
  return out;
}

function chunks(bytes: Uint8Array): ArrayBuffer[] {
  return Array.from({ length: Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES)) }, (_, i) => {
    const slice = bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    const part = new Uint8Array(slice.length);
    part.set(slice);
    return part.buffer;
  });
}

function bytesOf(message: ArrayBuffer | ArrayBufferView): Uint8Array {
  return message instanceof ArrayBuffer
    ? new Uint8Array(message)
    : new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
}

function deviceOf(request: Request): string {
  const device = request.headers.get(DEVICE_HEADER);
  if (device === null || !DEVICE_ID.test(device)) {
    throw new Error(`The ${DEVICE_HEADER} header is missing or not a device id`);
  }
  return device;
}

interface ShareSocket {
  member: string;
  role: string;
  change: number;
}

interface Authored {
  inserts: Span[];
  deletes: Span[];
}

interface Applied {
  authored: Authored;
  known: boolean;
}

interface StoredAuthored {
  inserts: string;
  deletes: string;
}

export interface AuthorsPage {
  authors: { member: string; spans: Span[] }[];
  from: number;
  next: number;
  more: boolean;
}

interface AuthorRow {
  id: number;
  member: string;
  spans: Span[];
}

function shareSocket(request: Request, room: string): ShareSocket | null {
  if (shareOfRoom(room) === null) {
    return null;
  }
  const member = request.headers.get(MEMBER_HEADER);
  const role = request.headers.get(ROLE_HEADER);
  const change = request.headers.get(ROLE_CHANGE_HEADER);
  if (member === null || !DEVICE_ID.test(member) || role === null || !ROLES.includes(role) || change === null || !ROLE_CHANGE.test(change)) {
    throw new Error(`The connection to share room ${room} does not name a member and a role`);
  }
  return { member, role, change: Number(change) };
}

export const TOMBSTONE_KEEP_MS = 86_400_000;

export type Erased = 'plan' | 'account';

interface Closing {
  code: number;
  reason: string;
}

const PLAN_DELETED: Closing = { code: 4410, reason: 'Plan deleted' };
const SYNC_LAPSED: Closing = { code: 4402, reason: 'Sync lapsed' };

interface Presence {
  client: number;
  clock: number;
  state: string;
}

function presencesIn(update: Uint8Array): Presence[] {
  const decoder = decoding.createDecoder(update);
  const presences: Presence[] = [];
  const count = decoding.readVarUint(decoder);
  while (presences.length < count) {
    presences.push({ client: decoding.readVarUint(decoder), clock: decoding.readVarUint(decoder), state: decoding.readVarString(decoder) });
  }
  return presences;
}

function presenceFrame({ client, clock, state }: Presence): Uint8Array {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, 1);
  encoding.writeVarUint(update, client);
  encoding.writeVarUint(update, clock);
  encoding.writeVarString(update, state);
  const frame = encoding.createEncoder();
  encoding.writeVarUint(frame, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(frame, encoding.toUint8Array(update));
  return encoding.toUint8Array(frame);
}

function stateOf(conn: Connection, key: string): unknown {
  const state: unknown = conn.state;
  return typeof state === 'object' && state !== null ? Reflect.get(state, key) : undefined;
}

function userTags(conn: Connection): string[] {
  return conn.tags.filter((tag) => tag !== conn.id);
}

function heldBy({ store }: Y.Doc): Span[] {
  return [...store.clients.keys()].map((client): Span => [client, 0, Y.getState(store, client)]);
}

function waitingIn({ store }: Y.Doc): Authored {
  return {
    inserts: store.pendingStructs === null ? [] : insertsIn(Y.decodeUpdateV2(store.pendingStructs.update).structs),
    deletes: store.pendingDs === null ? [] : deletesIn(Y.decodeUpdateV2(store.pendingDs).ds),
  };
}

function holds(document: Y.Doc, waiting: Authored, own: Authored): boolean {
  const held = heldBy(document);
  return (
    spansWithout(own.inserts, [...held, ...waiting.inserts]).length === 0 && spansWithout(own.deletes, [...held, ...waiting.deletes]).length === 0
  );
}

function authoredBy(transaction: Y.Transaction): Authored {
  const inserts = [...transaction.afterState].flatMap(([client, end]): Span[] => {
    const start = transaction.beforeState.get(client) ?? 0;
    return end > start ? [[client, start, end - start]] : [];
  });
  return { inserts, deletes: deletesIn(transaction.deleteSet) };
}

function stored({ inserts, deletes }: Authored): StoredAuthored | null {
  const row = { inserts: JSON.stringify(inserts), deletes: JSON.stringify(deletes) };
  return row.inserts.length + row.deletes.length > MAX_SPAN_BYTES ? null : row;
}

function joined(earlier: Authored, later: Authored): StoredAuthored | null {
  const inserts = foldSpans([...earlier.inserts, ...later.inserts]);
  return inserts.length > earlier.inserts.length ? null : stored({ inserts, deletes: foldSpans([...earlier.deletes, ...later.deletes]) });
}

function closedSocket(code: number, reason: string): Response {
  const pair = new WebSocketPair();
  pair[1].accept();
  pair[1].close(code, reason);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

function isEmptyUpdate(update: Uint8Array): boolean {
  return update.length === 2 && update[0] === 0 && update[1] === 0;
}

function readFrame(bytes: Uint8Array): Frame {
  const decoder = decoding.createDecoder(bytes);
  const type = decoding.readVarUint(decoder);
  if (type === MESSAGE_AWARENESS) {
    return { kind: 'awareness', update: decoding.readVarUint8Array(decoder) };
  }
  if (type !== MESSAGE_SYNC) {
    return { kind: 'unknown' };
  }
  const subtype = decoding.readVarUint(decoder);
  if (subtype === syncProtocol.messageYjsSyncStep1) {
    return { kind: 'step1', decoder };
  }
  if (subtype === syncProtocol.messageYjsSyncStep2) {
    return { kind: 'step2', update: decoding.readVarUint8Array(decoder) };
  }
  if (subtype === syncProtocol.messageYjsUpdate) {
    return { kind: 'update', update: decoding.readVarUint8Array(decoder) };
  }
  return { kind: 'unknown' };
}

export class Room extends YServer {
  static options = { hibernate: true };

  readonly account = {
    note: (bytes: number): Promise<boolean> => {
      const share = shareOfRoom(this.name);
      return share === null
        ? spaceOf(this.env, this.name.slice(0, this.name.indexOf('.'))).noteBytes(this.name, bytes)
        : spaceOf(this.env, share).noteShareBytes(this.name, bytes);
    },
  };

  stateBytes = 0;

  private accountFull = false;

  private measured = false;

  private near = false;

  private untold = false;

  private asking: Promise<boolean> | null = null;

  private readonly lines = new Map<string, Promise<void>>();

  private loaded = false;

  private tombstone: 'unread' | 'none' | 'erasing' | 'stored' = 'unread';

  private farewell: Closing = PLAN_DELETED;

  private hasTombstone(): boolean {
    const sql = this.ctx.storage.sql;
    if (sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gone'").toArray().length === 0) {
      return false;
    }
    const [row] = sql.exec('SELECT * FROM gone LIMIT 1').toArray();
    if (row === undefined) {
      return false;
    }
    this.farewell = 'code' in row && int(row, 'code') === SYNC_LAPSED.code ? SYNC_LAPSED : PLAN_DELETED;
    return true;
  }

  private isGone(): boolean {
    if (this.tombstone === 'unread') {
      this.tombstone = this.hasTombstone() ? 'stored' : 'none';
    }
    return this.tombstone !== 'none';
  }

  private tables(): void {
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS snapshot (part INTEGER PRIMARY KEY, data BLOB NOT NULL)');
    sql.exec(
      'CREATE TABLE IF NOT EXISTS updates (id INTEGER NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, part))',
    );
    sql.exec('CREATE TABLE IF NOT EXISTS revoked (device TEXT PRIMARY KEY)');
    if (shareOfRoom(this.name) !== null) {
      sql.exec('CREATE TABLE IF NOT EXISTS roles (member TEXT PRIMARY KEY, change INTEGER NOT NULL)');
      sql.exec(
        'CREATE TABLE IF NOT EXISTS authors (id INTEGER PRIMARY KEY AUTOINCREMENT, member TEXT NOT NULL, at INTEGER NOT NULL, inserts TEXT NOT NULL, deletes TEXT NOT NULL, truncated INTEGER NOT NULL)',
      );
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return super.fetch(request);
    }
    try {
      if (this.isGone()) {
        return closedSocket(this.farewell.code, this.farewell.reason);
      }
      deviceOf(request);
      shareSocket(request, this.name);
      this.load();
    } catch (error) {
      console.error(`Room ${this.name} failed while opening a connection:`, error);
      return closedSocket(4500, 'Server error');
    }
    return super.fetch(request);
  }

  private load(): void {
    if (this.loaded || this.isGone()) {
      return;
    }
    this.tables();
    const sql = this.ctx.storage.sql;
    const snapshot = concat(sql.exec('SELECT data FROM snapshot ORDER BY part').toArray().map((row) => blob(row.data)));
    const rows = sql.exec('SELECT id, data FROM updates ORDER BY id, part').toArray();
    const updates = [...Map.groupBy(rows, (row) => int(row, 'id')).values()].map((parts) =>
      concat(parts.map((row) => blob(row.data))),
    );
    if (snapshot.length > 0) {
      Y.applyUpdate(this.document, snapshot);
    }
    updates.forEach((update) => Y.applyUpdate(this.document, update));
    this.stateBytes = updates.reduce(
      (sum, update) => sum + growthOf(update, Y.decodeUpdate(update), null),
      snapshot.length + waitingGrowth(this.document),
    );
    this.measured = updates.length === 0;
    this.near = this.measured && this.isNear();
    this.untold = [...this.getConnections()].length > 0;
    this.loaded = true;
  }

  async onLoad(): Promise<undefined> {
    this.load();
    if (this.isUncounted() && (await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + COMPACT_DELAY_MS);
    }
    return undefined;
  }

  private isUncounted(): boolean {
    return !this.isGone() && this.name.includes('.') && this.stateBytes > 0 && !hasTable(this.ctx.storage.sql, 'noted');
  }

  async onMessage(conn: Connection, message: WSMessage): Promise<void> {
    const earlier = this.lines.get(conn.id);
    const turn = earlier === undefined ? this.handle(conn, message) : earlier.then(() => this.handle(conn, message));
    this.lines.set(conn.id, turn);
    try {
      await turn;
    } finally {
      if (this.lines.get(conn.id) === turn) {
        this.lines.delete(conn.id);
      }
    }
  }

  private async handle(conn: Connection, message: WSMessage): Promise<void> {
    try {
      await this.receive(conn, message);
    } catch (error) {
      console.error(`Room ${this.name} failed while handling a message:`, error);
      try {
        conn.close(4500, 'Server error');
      } catch (closing) {
        console.error(`Room ${this.name} could not close the socket after that failure:`, closing);
      }
    }
  }

  private async receive(conn: Connection, message: WSMessage): Promise<void> {
    if (conn.readyState !== WebSocket.READY_STATE_OPEN) {
      return;
    }
    if (this.isGone()) {
      conn.close(this.farewell.code, this.farewell.reason);
      return;
    }
    if (typeof message === 'string') {
      conn.close(1007, 'Malformed message');
      return;
    }
    const bytes = bytesOf(message);
    if (bytes.length > MAX_MESSAGE_BYTES) {
      conn.close(4413, 'Message too large');
      return;
    }
    let frame: Frame;
    try {
      frame = readFrame(bytes);
    } catch (error) {
      console.error(`Room ${this.name} refused a malformed message:`, error);
      conn.close(1007, 'Malformed message');
      return;
    }
    if (frame.kind === 'unknown') {
      conn.close(1007, 'Malformed message');
      return;
    }
    if (frame.kind === 'awareness') {
      if (this.isViewer(conn)) {
        this.relayPresence(conn, frame.update);
      } else {
        this.handleMessage(conn, message);
      }
      return;
    }
    if (frame.kind === 'step1') {
      this.answerStep1(conn, frame.decoder);
      return;
    }
    if (this.mayWrite(conn) && !isEmptyUpdate(frame.update)) {
      await this.store(conn, frame);
    }
  }

  private mayWrite(conn: Connection): boolean {
    return shareOfRoom(this.name) === null || userTags(conn).some((tag) => WRITER_TAGS.includes(tag));
  }

  private isViewer(conn: Connection): boolean {
    return shareOfRoom(this.name) !== null && userTags(conn).includes(VIEWER_TAG);
  }

  private relayPresence(conn: Connection, update: Uint8Array): void {
    let presences: Presence[];
    try {
      presences = presencesIn(update);
    } catch (error) {
      console.error(`Room ${this.name} refused a malformed awareness message:`, error);
      conn.close(1007, 'Malformed message');
      return;
    }
    const client = this.viewerClient(conn, presences);
    presences.filter((presence) => presence.client === client).forEach((presence) => this.handleMessage(conn, presenceFrame(presence)));
  }

  private viewerClient(conn: Connection, presences: readonly Presence[]): number | null {
    const bound = stateOf(conn, VIEWER_CLIENT);
    if (typeof bound === 'number') {
      return bound;
    }
    const [first] = presences;
    if (presences.length !== 1 || first.state === 'null' || this.isHeldElsewhere(conn, first.client)) {
      return null;
    }
    conn.setState((state: unknown) => ({ ...(typeof state === 'object' ? state : null), [VIEWER_CLIENT]: first.client }));
    return first.client;
  }

  private isHeldElsewhere(conn: Connection, client: number): boolean {
    const device = userTags(conn).find((tag) => tag.startsWith(DEVICE_TAG));
    return [...this.getConnections()]
      .filter((other) => other.id !== conn.id && !userTags(other).some((tag) => tag === device))
      .some((other) => {
        const held = stateOf(other, AWARENESS_IDS);
        return stateOf(other, VIEWER_CLIENT) === client || (Array.isArray(held) && held.includes(client));
      });
  }

  private applyAuthored(conn: Connection, update: Uint8Array, sent: Sent): Applied {
    const waiting = waitingIn(this.document);
    const authored: Authored[] = [];
    const note = (transaction: Y.Transaction): void => {
      if (transaction.origin === conn) {
        authored.push(authoredBy(transaction));
      }
    };
    this.document.on('afterTransaction', note);
    try {
      Y.applyUpdate(this.document, update, conn);
    } finally {
      this.document.off('afterTransaction', note);
    }
    const inserts = authored.flatMap((each) => each.inserts);
    const deletes = authored.flatMap((each) => each.deletes);
    const own = { inserts: insertsIn(sent.structs), deletes: deletesIn(sent.ds) };
    return {
      authored: {
        inserts: spansWithout(inserts, [...spansWithout(inserts, own.inserts), ...waiting.inserts]),
        deletes: spansWithout(deletes, waiting.deletes),
      },
      known: inserts.length === 0 && deletes.length === 0 && holds(this.document, waiting, own),
    };
  }

  private memberOf(conn: Connection): string {
    const tag = userTags(conn).find((candidate) => candidate.startsWith(MEMBER_TAG));
    if (tag === undefined) {
      throw new Error(`A socket of share room ${this.name} has no member`);
    }
    return tag.slice(MEMBER_TAG.length);
  }

  private credit(member: string): number {
    const sql = this.ctx.storage.sql;
    const row = sql
      .exec("INSERT INTO authors (member, at, inserts, deletes, truncated) VALUES (?, ?, '[]', '[]', 1) RETURNING id", member, Date.now())
      .one();
    return int(row, 'id');
  }

  private describe(author: number, member: string, { authored, known }: Applied): void {
    const { sql } = this.ctx.storage;
    if (known) {
      sql.exec('DELETE FROM authors WHERE id = ?', author);
      return;
    }
    if (authored.inserts.length === 0 && authored.deletes.length === 0) {
      return;
    }
    this.ctx.storage.transactionSync(() => {
      const earlier = this.describedBefore(author, member);
      const both = earlier === null ? null : joined(earlier.authored, authored);
      if (earlier !== null && both !== null) {
        sql.exec('DELETE FROM authors WHERE id = ?', earlier.id);
      }
      const row = both ?? stored(authored);
      if (row !== null) {
        sql.exec('UPDATE authors SET inserts = ?, deletes = ?, truncated = 0 WHERE id = ?', row.inserts, row.deletes, author);
      }
    });
  }

  private describedBefore(author: number, member: string): { id: number; authored: Authored } | null {
    const [row] = this.ctx.storage.sql
      .exec('SELECT id, member, inserts, deletes, truncated FROM authors WHERE id > ? AND id < ? ORDER BY id DESC LIMIT 1', FILL_ROW, author)
      .toArray();
    if (row === undefined || text(row, 'member') !== member || int(row, 'truncated') === 1) {
      return null;
    }
    return { id: int(row, 'id'), authored: { inserts: spansIn(text(row, 'inserts')), deletes: spansIn(text(row, 'deletes')) } };
  }

  private answerStep1(conn: Connection, decoder: decoding.Decoder): void {
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, MESSAGE_SYNC);
    try {
      syncProtocol.readSyncStep1(decoder, reply, this.document);
    } catch (error) {
      console.error(`Room ${this.name} refused a malformed sync step 1:`, error);
      conn.close(1007, 'Malformed message');
      return;
    }
    conn.send(encoding.toUint8Array(reply));
  }

  private async store(conn: Connection, frame: { kind: 'step2' | 'update'; update: Uint8Array }): Promise<void> {
    const update = frame.update;
    let sent: Sent;
    try {
      sent = Y.decodeUpdate(update);
    } catch (error) {
      console.error(`Room ${this.name} refused a malformed update:`, error);
      conn.close(1007, 'Malformed update');
      return;
    }
    let growth = this.growthBy(frame, sent);
    if (growth === null) {
      return;
    }
    if (this.accountFull && !isListRoom(this.name) && !this.shrinks(growth, sent)) {
      const full = await this.stillFull();
      if (conn.readyState !== WebSocket.READY_STATE_OPEN) {
        return;
      }
      if (this.isGone()) {
        conn.close(this.farewell.code, this.farewell.reason);
        return;
      }
      if (full) {
        conn.close(4413, 'Account full');
        return;
      }
      growth = this.growthBy(frame, sent);
      if (growth === null) {
        return;
      }
    }
    if (!this.fits(growth) && this.isEmpty()) {
      try {
        growth = measuredGrowth(update);
      } catch (error) {
        console.error(`Room ${this.name} could not measure a first update:`, error);
        conn.close(1007, 'Malformed update');
        return;
      }
    }
    if (!this.fits(growth) && !(this.stateBytes + growth <= MAX_MESSAGE_BYTES && this.shrinks(growth, sent))) {
      conn.close(4413, 'Plan full');
      return;
    }
    const member = shareOfRoom(this.name) === null ? null : this.memberOf(conn);
    let id: number;
    let author: number | null;
    try {
      ({ id, author } = this.append(update, member));
    } catch (error) {
      console.error(`Room ${this.name} could not store an update:`, error);
      conn.close(4500, 'Server could not store the update');
      return;
    }
    let applied: Applied | null = null;
    try {
      if (author === null) {
        Y.applyUpdate(this.document, update, conn);
      } else {
        applied = this.applyAuthored(conn, update, sent);
      }
    } catch (error) {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec('DELETE FROM updates WHERE id = ?', id);
        if (author !== null) {
          this.ctx.storage.sql.exec('DELETE FROM authors WHERE id = ?', author);
        }
      });
      console.error(`Room ${this.name} could not apply update ${id} and dropped it:`, error);
      conn.close(1007, 'Malformed update');
      return;
    }
    this.stateBytes += growth;
    this.measured = false;
    if (author !== null && member !== null && applied !== null) {
      this.describe(author, member, applied);
    }
    this.watchSize();
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + COMPACT_DELAY_MS);
    }
  }

  private growthBy(frame: { kind: 'step2' | 'update'; update: Uint8Array }, sent: Sent): number | null {
    if (frame.kind === 'update') {
      return growthOf(frame.update, sent, null);
    }
    const held = Y.snapshot(this.document);
    return Y.snapshotContainsUpdate(held, frame.update) ? null : growthOf(frame.update, sent, deletesIn(held.ds));
  }

  private shrinks(growth: number, { structs, ds }: Sent): boolean {
    const deletes = deletesIn(ds);
    return deletes.length > 0 && (structs.length === 0 || growth < freedBy(this.document, deletes));
  }

  private isEmpty(): boolean {
    const { store } = this.document;
    return store.clients.size === 0 && store.pendingStructs === null && store.pendingDs === null;
  }

  private stillFull(): Promise<boolean> {
    this.asking ??= this.askAccount().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  private async askAccount(): Promise<boolean> {
    if (!this.measured) {
      this.compact();
    }
    this.accountFull = await this.account.note(this.heldBytes());
    return this.accountFull;
  }

  private fits(growth: number): boolean {
    if (this.stateBytes + growth > MAX_PLAN_BYTES && !this.measured) {
      this.compact();
    }
    return this.stateBytes + growth <= MAX_PLAN_BYTES;
  }

  private isNear(): boolean {
    return this.stateBytes >= MAX_PLAN_BYTES * WARN_SHARE;
  }

  private watchSize(): boolean {
    if (this.isNear() && !this.near && !this.measured) {
      this.compact();
    }
    if (this.isNear() === this.near && !(this.untold && this.measured)) {
      return false;
    }
    this.near = this.isNear();
    this.untold = false;
    this.broadcastCustomMessage(this.sizeMessage());
    return true;
  }

  private sizeMessage(): string {
    return JSON.stringify({ kind: 'size', near: this.near, used: this.stateBytes, most: MAX_PLAN_BYTES });
  }

  private append(update: Uint8Array, member: string | null): { id: number; author: number | null } {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => {
      const id = int(sql.exec('SELECT COALESCE(MAX(id), 0) + 1 AS next FROM updates').one(), 'next');
      chunks(update).forEach((data, part) => sql.exec('INSERT INTO updates (id, part, data) VALUES (?, ?, ?)', id, part, data));
      return { id, author: member === null ? null : this.credit(member) };
    });
  }

  getConnectionTags(_conn: Connection, ctx: ConnectionContext): string[] {
    const share = shareSocket(ctx.request, this.name);
    return [DEVICE_TAG + deviceOf(ctx.request), ...(share === null ? [] : [MEMBER_TAG + share.member, 'r:' + share.role])];
  }

  onConnect(conn: Connection, ctx: ConnectionContext): void {
    try {
      this.admit(conn, ctx);
    } catch (error) {
      console.error(`Room ${this.name} failed while opening a connection:`, error);
      try {
        conn.close(4500, 'Server error');
      } catch (closing) {
        console.error(`Room ${this.name} could not close the socket after that failure:`, closing);
      }
    }
  }

  private admit(conn: Connection, ctx: ConnectionContext): void {
    if (this.isGone()) {
      conn.close(this.farewell.code, this.farewell.reason);
      return;
    }
    const device = ctx.request.headers.get(DEVICE_HEADER);
    const revoked = this.ctx.storage.sql.exec('SELECT 1 FROM revoked WHERE device = ?', device).toArray().length > 0;
    if (revoked) {
      conn.close(4403, 'Device removed');
      return;
    }
    const share = shareSocket(ctx.request, this.name);
    if (share !== null && this.roleChangeOf(share.member) > share.change) {
      conn.close(4409, 'Role changed');
      return;
    }
    if (this.stateBytes > MAX_MESSAGE_BYTES) {
      this.compact();
    }
    if (this.stateBytes > MAX_MESSAGE_BYTES) {
      conn.close(4413, 'Too large to sync');
      return;
    }
    this.accountFull = ctx.request.headers.get(FULL_HEADER) !== null;
    super.onConnect(conn, ctx);
    if (!this.watchSize() && this.near) {
      this.sendCustomMessage(conn, this.sizeMessage());
    }
  }

  async onAlarm(): Promise<void> {
    if (this.isGone()) {
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!this.measured) {
      this.compact();
    }
    this.watchSize();
    if (this.name.includes('.')) {
      this.accountFull = await this.account.note(this.heldBytes());
      if (!this.isGone()) {
        this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS noted (at INTEGER NOT NULL)');
      }
    }
  }

  private heldBytes(): number {
    if (shareOfRoom(this.name) === null) {
      return this.stateBytes;
    }
    const authors = this.ctx.storage.sql.exec('SELECT COALESCE(SUM(length(inserts) + length(deletes)), 0) AS n FROM authors').one();
    return this.stateBytes + int(authors, 'n');
  }

  private compact(): void {
    const sql = this.ctx.storage.sql;
    const compacted = this.ctx.storage.transactionSync(() => {
      const maxId = int(sql.exec('SELECT COALESCE(MAX(id), 0) AS maxId FROM updates').one(), 'maxId');
      const encoded = Y.encodeStateAsUpdate(this.document);
      sql.exec('DELETE FROM snapshot');
      chunks(encoded).forEach((data, part) => sql.exec('INSERT INTO snapshot (part, data) VALUES (?, ?)', part, data));
      sql.exec('DELETE FROM updates WHERE id <= ?', maxId);
      if (shareOfRoom(this.name) !== null) {
        this.trimAuthors();
      }
      return encoded.length;
    });
    this.stateBytes = compacted + waitingGrowth(this.document);
    this.measured = true;
  }

  private trimAuthors(): void {
    this.ctx.storage.sql.exec(
      'DELETE FROM authors WHERE id <= (SELECT MAX(id) FROM (SELECT id, SUM(length(inserts) + length(deletes)) OVER (ORDER BY id DESC) AS held, ROW_NUMBER() OVER (ORDER BY id DESC) AS place FROM authors) WHERE held > ? OR place > ?)',
      MAX_AUTHOR_BYTES,
      MAX_AUTHOR_ROWS,
    );
  }

  async closeDevice(deviceId: string): Promise<number> {
    if (this.isGone()) {
      return 0;
    }
    this.tables();
    this.ctx.storage.sql.exec('INSERT INTO revoked (device) VALUES (?) ON CONFLICT (device) DO NOTHING', deviceId);
    const open = [...this.getConnections('d:' + deviceId)];
    open.forEach((conn) => conn.close(4403, 'Device removed'));
    return open.length;
  }

  private roleChangeOf(member: string): number {
    const rows = this.ctx.storage.sql.exec('SELECT change FROM roles WHERE member = ?', member).toArray();
    return rows.length === 0 ? 0 : int(rows[0], 'change');
  }

  async changeRole(member: string, change: number): Promise<number> {
    if (this.isGone()) {
      return 0;
    }
    if (shareOfRoom(this.name) === null) {
      throw new Error(`Room ${this.name} is not a share room and has no roles`);
    }
    this.tables();
    this.ctx.storage.sql.exec(
      'INSERT INTO roles (member, change) VALUES (?, ?) ON CONFLICT (member) DO UPDATE SET change = MAX(change, excluded.change)',
      member,
      change,
    );
    const open = [...this.getConnections(MEMBER_TAG + member)];
    open.forEach((conn) => conn.close(4409, 'Role changed'));
    return open.length;
  }

  async authors(after: number): Promise<AuthorsPage> {
    if (this.isGone()) {
      return { authors: [], from: after, next: after, more: false };
    }
    if (shareOfRoom(this.name) === null) {
      throw new Error(`Room ${this.name} is not a share room and has no authors`);
    }
    this.tables();
    const newest = int(this.ctx.storage.sql.exec('SELECT COALESCE(MAX(id), 0) AS newest FROM authors').one(), 'newest');
    const from = after > newest ? 0 : after;
    const rows = this.authorRows(from);
    const next = rows.at(-1)?.id ?? from;
    const written = Map.groupBy(
      rows.filter(({ spans }) => spans.length > 0),
      ({ member }) => member,
    );
    const authors = [...written].map(([member, own]) => ({ member, spans: foldSpans(own.flatMap(({ spans }) => spans)) }));
    return { authors, from, next, more: next < newest };
  }

  private authorRows(from: number): AuthorRow[] {
    const rows: AuthorRow[] = [];
    let bytes = 0;
    for (const row of this.ctx.storage.sql.exec(
      'SELECT id, member, inserts, truncated FROM authors WHERE id > ? ORDER BY id LIMIT ?',
      from,
      PAGE_ROWS,
    )) {
      const id = int(row, 'id');
      const inserts = text(row, 'inserts');
      const told = id !== FILL_ROW && int(row, 'truncated') === 0;
      rows.push({ id, member: text(row, 'member'), spans: told ? spansIn(inserts) : [] });
      bytes += inserts.length;
      if (bytes > PAGE_BYTES) {
        break;
      }
    }
    return rows;
  }

  async lapse(): Promise<number> {
    const open = [...this.getConnections()];
    open.forEach((conn) => conn.close(SYNC_LAPSED.code, SYNC_LAPSED.reason));
    return open.length;
  }

  async restoreDevice(deviceId: string): Promise<void> {
    if (this.isGone()) {
      return;
    }
    this.tables();
    this.ctx.storage.sql.exec('DELETE FROM revoked WHERE device = ?', deviceId);
  }

  private rename(farewell: Closing): void {
    const sql = this.ctx.storage.sql;
    if (!hasColumn(sql, 'gone', 'code')) {
      sql.exec(`ALTER TABLE gone ADD COLUMN code INTEGER NOT NULL DEFAULT ${PLAN_DELETED.code}`);
    }
    sql.exec('UPDATE gone SET code = ?', farewell.code);
    this.farewell = farewell;
  }

  async purge(erased: Erased = 'plan'): Promise<number> {
    const farewell = erased === 'account' ? SYNC_LAPSED : PLAN_DELETED;
    const open = [...this.getConnections()];
    if (this.isGone() && this.tombstone === 'stored') {
      if (this.farewell !== farewell) {
        this.rename(farewell);
      }
      open.forEach((conn) => conn.close(farewell.code, farewell.reason));
      if ((await this.ctx.storage.getAlarm()) === null) {
        await this.ctx.storage.setAlarm(Date.now() + TOMBSTONE_KEEP_MS);
      }
      return open.length;
    }
    this.tombstone = 'erasing';
    this.farewell = farewell;
    open.forEach((conn) => conn.close(farewell.code, farewell.reason));
    await this.ctx.storage.deleteAll();
    this.ctx.storage.sql.exec('CREATE TABLE gone (at INTEGER NOT NULL, code INTEGER NOT NULL)');
    this.ctx.storage.sql.exec('INSERT INTO gone (at, code) VALUES (?, ?)', Date.now(), farewell.code);
    await this.ctx.storage.setAlarm(Date.now() + TOMBSTONE_KEEP_MS);
    this.tombstone = 'stored';
    return open.length;
  }
}
