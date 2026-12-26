import type * as Y from "yjs";
import { initialAction, normalizeName } from "../actions/build";
import { buildExample, EXAMPLE_LABEL, exampleYears } from "../actions/example";
import { Refused } from "../actions/intents";
import { nearYears, newPlanView, placeRows, tablePlanAction, type Placed } from "../actions/table";
import { regionKey, type Calendar, type HolidayYear, type RegionRef } from "../domain/calendar";
import { toDay, yearOf } from "../domain/dates";
import type { ItemId, PlanId, PlanState } from "../domain/model";
import type { ReadTable } from "../import/table/read";
import { newId } from "../log/ids";
import { LogState } from "../log/state";
import type { Action, ActionId, DeviceId } from "../log/types";
import { PlanIncomplete, projectPlan } from "../plan/project";
import { isOs, PHONE_MAX_SCREEN_SHORT, readPlatform, screenShort, type Os } from "../platform";
import { planRules } from "../plan/rules";
import { region as regionCodec, validateWrite } from "../plan/units";
import { WordedError, worded } from "../services/appError";
import { errorSaid, errorWhole, wordedAround } from "../services/errorSaid";
import { collected, notifyEach, systemClock, type Clock } from "../services/clock";
import { HolidayService } from "../services/holidays";
import { AppError, call, storeDelete, syncPurgePlan, type Membership, type OwnerMembership, type ShareRole, type ShareStage, type ShareState } from "../services/ipc";
import { LOCAL, PlanDoc } from "./doc";
import type { ImportResult } from "./file";
import { IndexDoc } from "./index-doc";
import { openPersisted, type PersistedDoc } from "./persist";
import { isShareId, newPlanId, SPACE_PREFIX } from "./plan-id";
import { readActions } from "./read-actions";
import type { Asked, NoteLedger } from "../sync/link";
import { movePlan } from "../sync/move";
import { shareOffered, syncOffered } from "../sync/offered";
import { SHARE_TEXT } from "../ui/share/text";
import { PlanSession, READ_ONLY, type SessionDeps } from "./session";
import { TemplateStore } from "./templates";
import { T } from "../text";
import type { Erased } from "../text/en/plans";

export interface NoteEdits {
  at: number;
  items: Readonly<Record<ItemId, number>>;
}

export interface Settings {
  v: 1;
  lastRegion: RegionRef | null;
  names: Record<PlanId, string>;
  syncedHeads?: Record<string, readonly ActionId[]>;
  noteEdits?: Readonly<Record<PlanId, NoteEdits>>;
  syncedNotes?: Readonly<Record<string, number>>;
  exampleOffered?: boolean;
  deviceName?: string;
  regionSoughtFrom?: number;
}

export interface DeviceInfo {
  deviceId: DeviceId;
  name: string;
  platform: Os;
}

export interface PlanShare {
  id: string;
  kind: Membership["kind"];
  role: ShareRole | null;
  state: ShareState | "unknown";
  stage?: ShareStage;
}

export interface PlanListing {
  id: PlanId;
  name: string | null;
  trashed: boolean;
  loaded: boolean;
  space: string | null;
  example: boolean;
  share?: PlanShare;
}

export const isGuestCopy = (l: PlanListing): boolean => l.share?.kind === "guest";

export interface EarlierPlans {
  count: number | null;
}

export interface GoneNotice {
  text: string;
  bad: boolean;
}

const TEXT = T.plans;
export const NOT_DAMAGED = TEXT.notDamaged;
const FOLLOW_WAIT_MS = 5000;
const LOCAL_INDEX = "local";
const PROBE = "probe";

const isIndexDoc = (id: string): boolean => id === LOCAL_INDEX || id.startsWith(SPACE_PREFIX);

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function bothSaid(first: AppError, second: AppError): WordedError {
  const both = [first, second].map(errorSaid);
  const details = both.flatMap((s) => (s.detail === null ? [] : [s.detail]));
  return new WordedError(first.code, { text: both.map((s) => s.text).join(" "), detail: details.length === 0 ? null : details.join(" ") }, first);
}

const createdAsExample = (log: LogState): boolean =>
  log.order().some((id) => {
    const a = log.get(id);
    return a !== undefined && a.par.length === 0 && a.lbl === EXAMPLE_LABEL;
  });

interface RegionChoice {
  at: number;
  region: RegionRef;
}

const regionsChosenOn = (dev: DeviceId, log: LogState): RegionChoice[] =>
  log.order().flatMap((id) => {
    const a = log.get(id);
    if (a === undefined || a.dev !== dev || a.meta !== undefined) return [];
    return a.w.flatMap((w) => {
      const region = w.u === "cr" ? regionCodec.dec(w.v) : null;
      return region === null ? [] : [{ at: a.at, region }];
    });
  });

export function defaultDeviceName(platform: DeviceInfo["platform"], shortSide: number): string {
  switch (platform) {
    case "ios":
      return shortSide < PHONE_MAX_SCREEN_SHORT ? "iPhone" : "iPad";
    case "macos":
      return "Mac";
    case "linux":
      return "Linux";
    case "windows":
      return "Windows";
    case "android":
      return shortSide < PHONE_MAX_SCREEN_SHORT ? T.sync.phone : T.sync.tablet;
  }
}

const isDeviceName = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && normalizeName(v) === v;

function parseSettings(raw: unknown): Settings {
  if (raw === null) return { v: 1, lastRegion: null, names: {} };
  const bad = (what: string): AppError => new AppError("settings.corrupt", `settings.json does not hold WebBoard settings: ${what}.`);
  if (typeof raw !== "object" || Array.isArray(raw)) throw bad("it is not an object");
  if (!("v" in raw) || raw.v !== 1) throw bad("its version is not 1");
  if (!("names" in raw) || typeof raw.names !== "object" || raw.names === null || Array.isArray(raw.names)) throw bad("names is not an object");
  const names = Object.fromEntries(
    Object.entries(raw.names).map(([id, name]): [string, string] => {
      if (typeof name !== "string") throw bad(`the name of plan ${id} is not text`);
      return [id, name];
    }),
  );
  if (!("lastRegion" in raw)) throw bad("lastRegion is missing");
  let lastRegion: RegionRef | null;
  try {
    lastRegion = regionCodec.dec(raw.lastRegion);
  } catch (e) {
    throw bad(`lastRegion is not a region: ${messageOf(e)}`);
  }
  if ("exampleOffered" in raw && typeof raw.exampleOffered !== "boolean") throw bad("exampleOffered is not true or false");
  if ("deviceName" in raw && !isDeviceName(raw.deviceName)) throw bad("deviceName is not a device name");
  if ("regionSoughtFrom" in raw && (typeof raw.regionSoughtFrom !== "number" || !Number.isFinite(raw.regionSoughtFrom))) throw bad("regionSoughtFrom is not a number");
  const entriesOf = (value: unknown, what: string): [string, unknown][] => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad(`${what} not an object`);
    return Object.entries(value);
  };
  const roundOf = (value: unknown, what: string): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw bad(`${what} is not a whole number above 0`);
    return value;
  };
  const headsIn = (value: unknown): Record<string, readonly ActionId[]> =>
    Object.fromEntries(
      entriesOf(value, "syncedHeads is").map(([doc, ids]): [string, readonly ActionId[]] => {
        if (!Array.isArray(ids) || !ids.every((x): x is string => typeof x === "string")) throw bad(`the synced heads of ${doc} are not a list of ids`);
        return [doc, ids];
      }),
    );
  const noteEditsIn = (plan: PlanId, value: unknown): NoteEdits => {
    const fields = new Map(entriesOf(value, `the note edits of ${plan} are`));
    const at = roundOf(fields.get("at"), `the note round of ${plan}`);
    const items = Object.fromEntries(
      entriesOf(fields.get("items"), `the edited notes of ${plan} are`).map(([item, value]): [ItemId, number] => {
        const round = roundOf(value, `the note round of item ${item} in ${plan}`);
        if (round > at) throw bad(`the note round of item ${item} in ${plan} is later than the round of the plan`);
        return [item, round];
      }),
    );
    return { at, items };
  };
  return {
    ...raw,
    v: 1,
    lastRegion,
    names,
    ...("syncedHeads" in raw ? { syncedHeads: headsIn(raw.syncedHeads) } : {}),
    ...("noteEdits" in raw
      ? { noteEdits: Object.fromEntries(entriesOf(raw.noteEdits, "noteEdits is").map(([plan, value]): [PlanId, NoteEdits] => [plan, noteEditsIn(plan, value)])) }
      : {}),
    ...("syncedNotes" in raw
      ? { syncedNotes: Object.fromEntries(entriesOf(raw.syncedNotes, "syncedNotes is").map(([room, value]): [string, number] => [room, roundOf(value, `the synced note round of ${room}`)])) }
      : {}),
  };
}

const omit = <T>(from: Readonly<Record<string, T>>, drop: (key: string) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(from).filter(([key]) => !drop(key)));

const withoutSearch = ({ regionSoughtFrom: _, ...s }: Settings): Settings => s;

const withoutPlan = (s: Settings, id: PlanId, ofPlan: (room: string) => boolean): Settings => ({
  ...s,
  names: omit(s.names, (x) => x === id),
  ...(s.syncedHeads === undefined ? {} : { syncedHeads: omit(s.syncedHeads, ofPlan) }),
  ...(s.noteEdits === undefined ? {} : { noteEdits: omit(s.noteEdits, (x) => x === id) }),
  ...(s.syncedNotes === undefined ? {} : { syncedNotes: omit(s.syncedNotes, ofPlan) }),
});

function parseDevice(raw: unknown): { deviceId: DeviceId; platform: DeviceInfo["platform"] } {
  if (
    typeof raw === "object" &&
    raw !== null &&
    "deviceId" in raw &&
    typeof raw.deviceId === "string" &&
    "platform" in raw &&
    isOs(raw.platform)
  ) {
    return { deviceId: raw.deviceId, platform: raw.platform };
  }
  throw new AppError("ipc.shape", "device_info answered an unexpected shape");
}

function parseList(raw: unknown): string[] {
  if (Array.isArray(raw) && raw.every((x): x is string => typeof x === "string")) return raw;
  throw new AppError("ipc.shape", "store_list answered an unexpected shape");
}

const sameDevices = (a: ReadonlyMap<DeviceId, string>, b: ReadonlyMap<DeviceId, string>): boolean =>
  a.size === b.size && [...a].every(([id, name]) => b.get(id) === name);

const sameIds = (a: readonly string[] | undefined, b: readonly string[]): boolean => a !== undefined && a.length === b.length && a.every((id, i) => id === b[i]);

const afterEither = (): void => undefined;

export class RegistryClosed extends Error {
  constructor(id: string) {
    super(`The registry closed while ${id} was loading`);
    this.name = "RegistryClosed";
  }
}

export class PlanGone extends Error {
  constructor(id: string) {
    super(`Plan ${id} was deleted forever`);
    this.name = "PlanGone";
  }
}

export interface Timer {
  set(run: () => void, ms: number): () => void;
}

const systemTimer: Timer = {
  set(run, ms) {
    const t = setTimeout(run, ms);
    return () => {
      clearTimeout(t);
    };
  },
};

interface HeldNotice {
  make(by: string | null): GoneNotice;
  cancel(): void;
}

interface Tracker {
  log: LogState;
  projected: boolean;
  example: boolean;
  off(): void;
}

export class Registry {
  readonly holidays: HolidayService;
  readonly templates = new TemplateStore();
  private readonly clock: Clock;
  private readonly deviceId: DeviceId;
  private readonly platform: DeviceInfo["platform"];
  private settings: Settings;
  private readonly fresh: boolean;
  private localIx: IndexDoc | null = null;
  private offLocal: (() => void) | null = null;
  private stored: readonly string[] = [];
  private spaceIds: readonly string[] = [];
  private readonly spaces = new Map<string, IndexDoc>();
  private attachedId: string | null = null;
  private hookedSpace: IndexDoc | null = null;
  private offSpace: (() => void) | null = null;
  private readonly attaching = new Map<string, Promise<IndexDoc>>();
  private readOnlySpace = false;
  private shares: readonly Membership[] = [];
  private uncertainRoles: ReadonlyMap<string, string | null> = new Map();
  private spaceJoined = true;
  private readonly memo = new Map<string, Promise<PersistedDoc>>();
  private readonly loaded = new Map<string, PersistedDoc>();
  private readonly docOffs = new Map<string, () => void>();
  private readonly trackers = new Map<PlanId, Tracker>();
  private readonly failed = new Map<PlanId, AppError>();
  private readonly indexFailed = new Map<string, AppError>();
  private readonly reloads = new Map<string, Promise<void>>();
  private readonly sessionMemo = new Map<PlanId, Promise<PlanSession>>();
  private readonly sessions = new Map<PlanId, PlanSession>();
  private readonly deviceCbs = new Set<() => void>();
  private readonly subscribers = new Set<() => void>();
  private lastDevices: ReadonlyMap<DeviceId, string> = new Map();
  private shownDevices: ReadonlyMap<DeviceId, string> = new Map();
  private settingsFailure: AppError | null = null;
  private settingsQueue: Promise<void> = Promise.resolve();
  private indexRepairPending = false;
  private readonly ownPurge = new Set<PlanId>();
  private readonly ownFailures = new Map<PlanId, AppError>();
  private readonly swept = new Set<PlanId>();
  private sweeping: Promise<void> | null = null;
  private sweepAgain = false;
  private goneNotices: GoneNotice[] = [];
  private readonly heldNotices = new Map<PlanId, HeldNotice>();
  private readonly followWaitMs: number;
  private readonly offered = syncOffered();
  private readonly timer: Timer;
  private readonly onErased: (id: PlanId) => void;
  private closed = false;
  private closing: Promise<void> | null = null;

  private constructor(
    clock: Clock,
    holidays: HolidayService,
    settings: Settings,
    fresh: boolean,
    device: { deviceId: DeviceId; platform: DeviceInfo["platform"] },
    followWaitMs: number,
    timer: Timer,
    onErased: (id: PlanId) => void,
  ) {
    this.clock = clock;
    this.followWaitMs = followWaitMs;
    this.timer = timer;
    this.onErased = onErased;
    this.holidays = holidays;
    this.settings = settings;
    this.fresh = fresh;
    this.deviceId = device.deviceId;
    this.platform = device.platform;
  }

  static async open(opts?: { clock?: Clock; holidays?: HolidayService; followWaitMs?: number; timer?: Timer; onErased?: (id: PlanId) => void }): Promise<Registry> {
    const clock = opts?.clock ?? systemClock;
    const saved = await call<unknown>("settings_read");
    const settings = parseSettings(saved);
    const device = parseDevice(await call<unknown>("device_info"));
    const stamped = readPlatform(window).os;
    if (device.platform !== stamped) {
      throw new AppError("platform.mismatch", `device_info answered the platform "${device.platform}", but the page was stamped "${stamped}" before it started.`);
    }
    const r = new Registry(clock, opts?.holidays ?? new HolidayService(() => clock.now()), settings, saved === null, device, opts?.followWaitMs ?? FOLLOW_WAIT_MS, opts?.timer ?? systemTimer, opts?.onErased ?? (() => undefined));
    try {
      await r.start();
      await r.offerExample();
    } catch (e) {
      await r.close().catch((c: unknown) => {
        throw Object.assign(new Error(`${messageOf(e)} (closing the plan list afterwards failed too: ${messageOf(c)})`), { cause: e, suppressed: c });
      });
      throw e;
    }
    void r.templates.load();
    return r;
  }

  private async start(): Promise<void> {
    const local = await this.openIndex(LOCAL_INDEX);
    this.localIx = local;
    if (!local.devices().has(this.deviceId)) {
      local.nameDevice(this.deviceId, this.settings.deviceName ?? defaultDeviceName(this.platform, screenShort(window)));
    }
    this.lastDevices = local.devices();
    this.offLocal = local.subscribe(() => this.onIndexChange());
    this.stored = parseList(await call<unknown>("store_list"));
    if (this.fresh && this.stored.some((id) => !isIndexDoc(id) && id !== PROBE)) this.settings = { ...this.settings, regionSoughtFrom: 0 };
    this.spaceIds = this.stored.filter((id) => id.startsWith(SPACE_PREFIX));
    await Promise.all(this.spaceIds.map((id) => this.openSpace(id)));
    this.adoptOrphans();
    await this.sweep();
  }

  private async offerExample(): Promise<void> {
    if (this.settings.exampleOffered === true) return;
    const spacesEmpty = this.spaceIds.every((id) => {
      const ix = this.spaces.get(id);
      return ix !== undefined && ix.plans().length === 0;
    });
    if (this.local.plans().length === 0 && spacesEmpty) {
      const id = await this.createExample();
      await this.loadedDoc(id).flush();
      await this.loadedDoc(LOCAL_INDEX).flush();
    }
    this.settings = { ...this.settings, exampleOffered: true };
    await this.writeSettings();
  }

  private adoptOrphans(): void {
    if (this.spaceIds.some((id) => !this.spaces.has(id))) return;
    const local = this.local;
    const indexes = [local, ...this.spaces.values()];
    this.stored.filter((id) => !isIndexDoc(id) && id !== PROBE && !isShareId(id) && !indexes.some((ix) => ix.lists(id))).forEach((id) => local.addPlan(id));
  }

  private async openIndex(id: string): Promise<IndexDoc> {
    const ix = await IndexDoc.open(id, this.deviceId, (d) => this.doc(d));
    if (this.loadedDoc(id).repairedTornTail) this.indexRepairPending = true;
    return ix;
  }

  private async openSpace(id: string): Promise<IndexDoc | null> {
    try {
      const ix = await this.openIndex(id);
      this.spaces.set(id, ix);
      return ix;
    } catch (e) {
      if (e instanceof AppError && this.indexFailed.get(id) === e) return null;
      throw e;
    }
  }

  private get local(): IndexDoc {
    if (this.localIx === null) throw new Error("The local plan list is not open");
    return this.localIx;
  }

  private loadedDoc(id: string): PersistedDoc {
    const d = this.loaded.get(id);
    if (d === undefined) throw new Error(`Document ${id} is not loaded`);
    return d;
  }

  isClosed(): boolean {
    return this.closed;
  }

  private usable(): void {
    if (this.closed) throw new Error("The registry is closed");
  }

  private emit(): void {
    notifyEach(this.subscribers);
  }

  private onIndexChange(): void {
    const devices = this.devices();
    const changed = !sameDevices(devices, this.lastDevices);
    this.lastDevices = devices;
    notifyEach([...(changed ? this.deviceCbs : []), ...this.subscribers]);
    void this.sweep();
  }

  private record(id: string, e: AppError): void {
    if (isIndexDoc(id)) this.indexFailed.set(id, e);
    else this.failed.set(id, e);
  }

  doc(id: string): Promise<PersistedDoc> {
    return this.load(id, true);
  }

  private goneHere(id: string): boolean {
    return !isIndexDoc(id) && id !== PROBE && (this.swept.has(id) || this.isGone(id));
  }

  private load(id: string, record: boolean, erasing = false): Promise<PersistedDoc> {
    this.usable();
    if (!erasing && this.goneHere(id)) return Promise.reject(new PlanGone(id));
    const memo = this.memo.get(id);
    if (memo !== undefined) return memo;
    const p: Promise<PersistedDoc> = openPersisted(id, { readOnly: !this.offered && id.startsWith(SPACE_PREFIX) }).then(
      (d) => this.adopt(id, p, d, record, erasing),
      (e: unknown) => this.loadFailed(id, p, record, e, []),
    );
    this.memo.set(id, p);
    return p;
  }

  private async adopt(id: string, p: Promise<PersistedDoc>, d: PersistedDoc, record: boolean, erasing = false): Promise<PersistedDoc> {
    if (this.closed || this.memo.get(id) !== p) {
      await d.discard();
      if (this.closed) throw new RegistryClosed(id);
      return this.load(id, record, erasing);
    }
    try {
      this.attach(id, d);
    } catch (e) {
      this.detach(id);
      const closing = await d.close().then(
        (): unknown[] => [],
        (c: unknown) => [c],
      );
      return this.loadFailed(id, p, record, e, closing);
    }
    return d;
  }

  private loadFailed(id: string, p: Promise<PersistedDoc>, record: boolean, e: unknown, also: readonly unknown[]): never {
    if (this.memo.get(id) === p) this.memo.delete(id);
    if (record && e instanceof AppError) {
      this.record(id, e);
      this.emit();
    }
    throw collected([e, ...also], (n, first) => T.plans.several.loading(n, id, first));
  }

  private attach(id: string, d: PersistedDoc): void {
    const offs: (() => void)[] = [];
    this.loaded.set(id, d);
    this.docOffs.set(id, () => offs.splice(0).forEach((off) => off()));
    offs.push(
      d.onError((e) => {
        if (!isIndexDoc(id)) this.failed.set(id, e);
        this.emit();
      }),
    );
    if (!isIndexDoc(id)) this.track(id, d, offs);
  }

  private track(id: PlanId, d: PersistedDoc, offs: (() => void)[]): void {
    const map = d.ydoc.getMap("actions");
    const tracker: Tracker = { log: new LogState(planRules), projected: false, example: false, off: () => map.unobserve(observer) };
    const feed = (ids: readonly string[]): void => {
      tracker.log.add(readActions(ids.map((k): readonly [string, unknown] => [k, map.get(k)]), validateWrite).ok);
      this.project(id, tracker);
    };
    const observer = (event: Y.YMapEvent<unknown>): void => feed([...event.keysChanged]);
    const notes = d.ydoc.getMap("notes");
    const noted = (events: readonly Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction): void => {
      if (!tr.local || tr.origin === LOCAL) return;
      this.markNotes(
        id,
        events.flatMap((e) => (e.path.length === 0 ? [...e.changes.keys.keys()] : [String(e.path[0])])),
      );
    };
    notes.observeDeep(noted);
    offs.push(() => notes.unobserveDeep(noted));
    this.trackers.set(id, tracker);
    map.observe(observer);
    offs.push(() => {
      tracker.off();
      if (this.trackers.get(id) === tracker) this.trackers.delete(id);
    });
    feed([...map.keys()]);
  }

  private markNotes(id: PlanId, items: readonly ItemId[]): void {
    const { at, items: marked } = this.settings.noteEdits?.[id] ?? { at: 1, items: {} };
    const fresh = items.filter((item) => marked[item] !== at);
    if (fresh.length === 0) return;
    const edits: NoteEdits = { at, items: { ...marked, ...Object.fromEntries(fresh.map((item) => [item, at])) } };
    this.settings = { ...this.settings, noteEdits: { ...this.settings.noteEdits, [id]: edits } };
    this.saveSettings();
  }

  noteLedger(doc: PlanId, room: string): NoteLedger {
    return {
      unsent: () => {
        const synced = this.settings.syncedNotes?.[room] ?? 0;
        return Object.values(this.settings.noteEdits?.[doc]?.items ?? {}).filter((at) => at > synced).length;
      },
      close: () => {
        const edits = this.settings.noteEdits?.[doc];
        if (edits === undefined) return 0;
        const { at, items } = edits;
        if (!Object.values(items).includes(at)) return at - 1;
        this.settings = { ...this.settings, noteEdits: { ...this.settings.noteEdits, [doc]: { at: at + 1, items } } };
        return at;
      },
    };
  }

  private project(id: PlanId, tracker: Tracker): void {
    let plan: PlanState;
    try {
      plan = projectPlan(id, tracker.log);
    } catch (e) {
      if (!(e instanceof PlanIncomplete)) throw e;
      tracker.projected = false;
      return;
    }
    const first = !tracker.projected;
    if (first) tracker.example = createdAsExample(tracker.log);
    tracker.projected = true;
    if (first) this.seekRegion(tracker.log);
    const named = this.cacheName(id, plan.name);
    if (first || named) this.emit();
  }

  private seekRegion(log: LogState): void {
    const from = this.settings.regionSoughtFrom;
    if (from === undefined) return;
    const last = regionsChosenOn(this.deviceId, log).reduce<RegionChoice | null>((best, c) => (c.at >= (best?.at ?? from) ? c : best), null);
    if (last === null) return;
    this.settings = { ...this.settings, lastRegion: last.region, regionSoughtFrom: last.at };
    this.saveSettings();
  }

  private endRegionSearch(): void {
    if (this.settings.regionSoughtFrom === undefined) return;
    this.settings = withoutSearch(this.settings);
    this.saveSettings();
  }

  private cacheName(id: PlanId, name: string): boolean {
    if (this.settings.names[id] === name) return false;
    this.settings = { ...this.settings, names: { ...this.settings.names, [id]: name } };
    this.saveSettings();
    return true;
  }

  private saveSettings(): void {
    void this.writeSettings().then(
      () => undefined,
      (e: unknown) => {
        if (!(e instanceof AppError)) throw e;
        this.settingsFailure = e;
        this.emit();
      },
    );
  }

  private writeSettings(): Promise<boolean> {
    const run = this.settingsQueue.then(() => call<null>("settings_write", { settings: this.settings }));
    this.settingsQueue = run.then(afterEither, afterEither);
    return run.then(() => {
      if (this.settingsFailure === null) return false;
      this.settingsFailure = null;
      this.emit();
      return true;
    });
  }

  private deps(): SessionDeps {
    return {
      persist: (id) => this.doc(id),
      holidays: this.holidays,
      clock: this.clock,
      device: this.deviceId,
      devices: () => this.devices(),
      onDevices: (cb) => {
        this.deviceCbs.add(cb);
        return () => {
          this.deviceCbs.delete(cb);
        };
      },
      onName: (id, name) => {
        if (this.cacheName(id, name)) this.emit();
      },
    };
  }

  get device(): DeviceInfo {
    const name = this.local.devices().get(this.deviceId);
    if (name === undefined) throw new Error(`Device ${this.deviceId} has no name in the local plan list`);
    return { deviceId: this.deviceId, name, platform: this.platform };
  }

  private spaceIndex(): IndexDoc | null {
    return this.attachedId === null ? null : (this.spaces.get(this.attachedId) ?? null);
  }

  private putSpace(id: string, ix: IndexDoc): void {
    this.spaces.set(id, ix);
    if (id === this.attachedId) this.hookSpace(ix);
  }

  private hookSpace(ix: IndexDoc): void {
    if (this.hookedSpace === ix) return;
    this.unhookSpace();
    this.hookedSpace = ix;
    this.offSpace = ix.subscribe(() => this.onIndexChange());
    this.applyReadOnly();
    this.onIndexChange();
  }

  private unhookSpace(): void {
    this.offSpace?.();
    this.offSpace = null;
    this.hookedSpace = null;
  }

  attachSpace(spaceId: string, joined = true): Promise<IndexDoc> {
    this.usable();
    if (this.spaceJoined !== joined) {
      this.spaceJoined = joined;
      this.emit();
    }
    const id = SPACE_PREFIX + spaceId;
    if (this.attachedId !== id) {
      this.unhookSpace();
      this.attachedId = id;
    }
    const open = this.spaces.get(id);
    if (open !== undefined) {
      this.hookSpace(open);
      return Promise.resolve(open);
    }
    const pending = this.attaching.get(id);
    if (pending !== undefined) return pending;
    const p = this.openIndex(id).then(
      (ix) => {
        this.attaching.delete(id);
        this.indexFailed.delete(id);
        this.putSpace(id, ix);
        this.adoptOrphans();
        return ix;
      },
      (e: unknown) => {
        this.attaching.delete(id);
        throw e;
      },
    );
    this.attaching.set(id, p);
    return p;
  }

  attachedSpace(): string | null {
    return this.attachedId !== null && this.spaceIndex() !== null ? this.attachedId.slice(SPACE_PREFIX.length) : null;
  }

  joinedSpace(): string | null {
    return this.spaceJoined && !this.readOnlySpace ? this.attachedSpace() : null;
  }

  setShares(shares: readonly Membership[], uncertainRoles: ReadonlyMap<string, string | null>): void {
    this.usable();
    this.shares = shares;
    this.uncertainRoles = uncertainRoles;
    this.applyReadOnly();
    this.emit();
  }

  private guestShare(id: string): PlanShare | null {
    if (!isShareId(id)) return null;
    const m = this.shares.find((s) => s.shareId === id);
    if (m === undefined || m.kind !== "guest") return { id, kind: "guest", role: null, state: "unknown" };
    return { id, kind: "guest", role: m.role, state: m.state };
  }

  private ownShare(plan: PlanId): PlanShare | null {
    const space = this.joinedSpace();
    const m = this.shares.find((s): s is OwnerMembership => s.kind === "owner" && s.plan === plan && s.state === "live" && s.space === space);
    return m === undefined ? null : { id: m.shareId, kind: "owner", role: "owner", state: "live", stage: m.stage };
  }

  shareMarks(): ReadonlyMap<PlanId, string> {
    return this.joinedSpace() === null ? new Map() : (this.spaceIndex()?.shareMarks() ?? new Map());
  }

  private joinedIndex(): IndexDoc {
    const ix = this.spaceIndex();
    if (ix === null || this.joinedSpace() === null) throw new Refused(READ_ONLY);
    return ix;
  }

  async markShared(plan: PlanId, shareId: string): Promise<void> {
    this.usable();
    const ix = this.joinedIndex();
    ix.markShared(plan, shareId);
    await this.loadedDoc(ix.id).flush();
  }

  async unmarkShared(plan: PlanId, shareId: string): Promise<void> {
    this.usable();
    const ix = this.joinedIndex();
    ix.unmarkShared(plan, shareId);
    await this.loadedDoc(ix.id).flush();
  }

  private guestCopies(): readonly string[] {
    return [...new Set([...this.shares.flatMap((s) => (s.kind === "guest" ? [s.shareId] : [])), ...this.stored.filter(isShareId)])];
  }

  readOnlyReasonOf(id: PlanId): string | null {
    const share = this.guestShare(id);
    if (share === null) return this.readOnlySpace && this.listsInSpace(id) !== null ? READ_ONLY : null;
    switch (share.state) {
      case "unknown":
        return SHARE_TEXT.unknown;
      case "removed":
        return SHARE_TEXT.removed;
      case "device-removed":
        return SHARE_TEXT.deviceRemoved;
      case "ended":
        return SHARE_TEXT.ended;
      case "live":
        if (share.role === "viewer") return SHARE_TEXT.viewer;
        return this.uncertainRoles.has(id) ? SHARE_TEXT.checking(this.uncertainRoles.get(id) ?? null) : null;
    }
  }

  private applyReadOnly(): void {
    [...this.sessions].forEach(([id, s]) => s.setReadOnly(this.readOnlyReasonOf(id)));
  }

  private listingOf(id: PlanId, trashed: boolean, space: string | null): PlanListing {
    const tracker = this.trackers.get(id);
    const loaded = tracker?.projected ?? false;
    const share = this.guestShare(id) ?? this.ownShare(id);
    return { id, name: this.settings.names[id] ?? null, trashed, loaded, space, example: loaded && tracker !== undefined && tracker.example, ...(share === null ? {} : { share }) };
  }

  private goneWriters(): ReadonlyMap<PlanId, DeviceId | null> {
    const all = [this.local, ...this.spaces.values()].flatMap((ix) => [...ix.gone()]).filter(([id]) => !isShareId(id));
    return new Map([...all.filter(([, by]) => by === null), ...all.filter(([, by]) => by !== null)]);
  }

  isGone(id: PlanId): boolean {
    return this.goneWriters().has(id);
  }

  private readSpacesList(id: PlanId): boolean {
    return [...this.spaces.values()].some((ix) => ix.plans().some((p) => p.id === id));
  }

  private isEarlier(id: PlanId): boolean {
    return !this.offered && this.readSpacesList(id);
  }

  earlierPlans(): EarlierPlans | null {
    if (this.offered || this.spaceIds.length === 0) return null;
    if (this.spaceIds.some((id) => (this.spaces.get(id)?.unreadable().length ?? 1) > 0)) return { count: null };
    const gone = this.goneWriters();
    const openable = new Set(this.local.plans().flatMap((p) => (p.trashed ? [] : [p.id])));
    const ids = new Set([...this.spaces.values()].flatMap((ix) => ix.plans().map((p) => p.id)).filter((id) => !isShareId(id) && !gone.has(id) && !openable.has(id)));
    if (ids.size === 0) return null;
    return { count: this.spaceIds.length === 1 ? ids.size : null };
  }

  plans(): readonly PlanListing[] {
    const ix = this.spaceIndex();
    const spaceId = this.attachedSpace();
    const gone = this.goneWriters();
    const inSpace = new Map((ix?.plans() ?? []).filter((p) => !isShareId(p.id) && !gone.has(p.id)).map((p) => [p.id, p.trashed]));
    const local = this.local.plans().filter((p) => !isShareId(p.id) && !gone.has(p.id) && !(p.trashed && this.isEarlier(p.id)));
    const localIds = new Set(local.map((p) => p.id));
    return [
      ...local.map((p) => {
        const t = inSpace.get(p.id);
        return t === undefined ? this.listingOf(p.id, p.trashed, null) : this.listingOf(p.id, t, spaceId);
      }),
      ...[...inSpace].filter(([id]) => !localIds.has(id)).map(([id, t]) => this.listingOf(id, t, spaceId)),
      ...this.guestCopies().map((id) => this.listingOf(id, false, null)),
    ];
  }

  strayShareCopies(): readonly string[] {
    return (this.spaceIndex()?.plans() ?? []).map((p) => p.id).filter(isShareId);
  }

  async removeGuestCopy(id: string): Promise<void> {
    this.usable();
    if (!isShareId(id)) throw new Error(`${id} is not a copy of a shared plan`);
    if (this.shares.some((s) => s.shareId === id)) throw new Error(`The membership of ${id} is not forgotten yet`);
    this.swept.add(id);
    try {
      await this.memo.get(id)?.then(afterEither, afterEither);
      await this.release(id);
      this.detach(id);
      let unsynced: AppError | null = null;
      try {
        await storeDelete(id);
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== "store.unsynced") throw e;
        unsynced = e;
      }
      this.stored = this.stored.filter((x) => x !== id);
      this.failed.delete(id);
      this.settings = withoutPlan(this.settings, id, (room) => room.startsWith(`${id}.`));
      this.saveSettings();
      if (unsynced !== null) throw unsynced;
    } finally {
      this.swept.delete(id);
      this.emit();
    }
  }

  private listsInSpace(id: PlanId): IndexDoc | null {
    const ix = this.spaceIndex();
    return ix !== null && ix.plans().some((p) => p.id === id) ? ix : null;
  }

  private addTarget(): IndexDoc {
    const ix = this.spaceIndex();
    return ix !== null && !this.readOnlySpace && this.spaceJoined ? ix : this.local;
  }

  session(id: PlanId): Promise<PlanSession> {
    this.usable();
    const memo = this.sessionMemo.get(id);
    if (memo !== undefined) return memo;
    const p: Promise<PlanSession> = this.openSession(id).then(
      (s) => {
        const close = s.close.bind(s);
        s.close = async () => {
          try {
            await close();
          } finally {
            if (this.sessions.get(id) === s) this.sessions.delete(id);
            if (this.sessionMemo.get(id) === p) this.sessionMemo.delete(id);
          }
        };
        this.sessions.set(id, s);
        s.setReadOnly(this.readOnlyReasonOf(id));
        this.emit();
        return s;
      },
      (e: unknown) => {
        if (this.sessionMemo.get(id) === p) this.sessionMemo.delete(id);
        throw e;
      },
    );
    this.sessionMemo.set(id, p);
    return p;
  }

  private async openSession(id: PlanId): Promise<PlanSession> {
    await this.doc(id);
    const tracker = this.trackers.get(id);
    if (tracker === undefined) throw new Error(`Plan ${id} is loaded without a name tracker`);
    if (!tracker.projected) throw worded("plan.incomplete", TEXT.incomplete);
    return PlanSession.open(id, this.deps());
  }

  openSessions(): readonly PlanSession[] {
    return [...this.sessions.values()];
  }

  localSpaces(): readonly string[] {
    return this.spaceIds.map((id) => id.slice(SPACE_PREFIX.length));
  }

  devices(): ReadonlyMap<DeviceId, string> {
    const ix = this.spaceIndex();
    const now = ix === null ? this.local.devices() : new Map([...this.local.devices(), ...ix.devices()]);
    if (!sameDevices(now, this.shownDevices)) this.shownDevices = now;
    return this.shownDevices;
  }

  private knownDevices(): ReadonlyMap<DeviceId, string> {
    return new Map([this.local, ...this.spaces.values()].flatMap((ix) => [...ix.devices()]));
  }

  indexUnreadable(): readonly string[] {
    const ix = this.spaceIndex();
    return [...this.local.unreadable(), ...(ix?.unreadable() ?? [])].map((u) => u.message);
  }

  nameThisDevice(name: string): string {
    this.usable();
    const normal = normalizeName(name);
    [this.local, this.spaceIndex()]
      .filter((ix): ix is IndexDoc => ix !== null && ix.devices().get(this.deviceId) !== normal)
      .forEach((ix) => ix.nameDevice(this.deviceId, normal));
    return normal;
  }

  renameDevice(name: string): void {
    const normal = this.nameThisDevice(name);
    if (this.settings.deviceName === normal) return;
    this.settings = { ...this.settings, deviceName: normal };
    this.saveSettings();
  }

  renamedDevice(): string | null {
    return this.settings.deviceName ?? null;
  }

  private async newCalendar(years: readonly number[]): Promise<Calendar> {
    const region = this.settings.lastRegion;
    if (region !== null) await this.holidays.warm(region, years);
    const rk = region === null ? null : regionKey(region);
    const holidays = new Map(
      years.flatMap((year): [number, HolidayYear][] => {
        const h = rk === null ? null : this.holidays.cached(rk, year);
        return h === null ? [] : [[year, h]];
      }),
    );
    return { region, workdays: [1, 2, 3, 4, 5], closures: new Map(), tuning: new Map(), holidays };
  }

  async createPlan(name: string): Promise<PlanId> {
    this.usable();
    const y = yearOf(toDay(this.clock.today()));
    const calendar = await this.newCalendar([y, y + 1]);
    const action = initialAction({ dev: this.deviceId, ses: newId(), now: this.clock.now(), name, calendar });
    const id = newPlanId();
    const doc = await this.load(id, false);
    new PlanDoc(doc.ydoc).append(action, []);
    this.addTarget().addPlan(id);
    await this.session(id);
    if (this.cacheName(id, normalizeName(name))) this.emit();
    return id;
  }

  async createPlanFrom(r: ImportResult): Promise<PlanId> {
    this.usable();
    const texts = r.newNotes.map((item): [ItemId, string] => {
      const text = r.notes.get(item);
      if (text === undefined) throw new Error(`The import lists a note for ${item} without its text`);
      return [item, text];
    });
    return this.writePlan(r.planId, { ...r.action, at: this.clock.now() }, r.newNotes, texts, () => this.addTarget());
  }

  async tableCalendar(years: readonly number[]): Promise<{ calendar: Calendar; missing: readonly number[] }> {
    this.usable();
    const y = yearOf(toDay(this.clock.today()));
    const asked = [...new Set([y, y + 1, ...nearYears(this.clock.today(), years)])].sort((a, b) => a - b);
    const calendar = await this.newCalendar(asked);
    return { calendar, missing: calendar.region === null ? [] : asked.filter((year) => !calendar.holidays.has(year)) };
  }

  placeNewTable(calendar: Calendar, read: ReadTable): Placed {
    this.usable();
    return this.newTable("Preview", calendar, read).placed;
  }

  async createPlanFromTable(name: string, calendar: Calendar, read: ReadTable): Promise<PlanId> {
    this.usable();
    const { planId, first, placed } = this.newTable(name, calendar, read);
    const texts = new Map(placed.notes);
    const notes = new Map(placed.newNotes.map((item): [ItemId, string] => [item, texts.get(item) ?? ""]));
    return this.createPlanFrom({ planId, action: tablePlanAction(first, placed), newNotes: placed.newNotes, notes, idMap: new Map() });
  }

  private newTable(name: string, calendar: Calendar, read: ReadTable): { planId: PlanId; first: Action; placed: Placed } {
    const planId = newPlanId();
    const first = initialAction({ dev: this.deviceId, ses: newId(), now: this.clock.now(), name, calendar });
    const view = newPlanView(first, planId, this.clock.today());
    return { planId, first, placed: placeRows({ view, into: "new", cachedHolidays: () => null }, read) };
  }

  async createExample(): Promise<PlanId> {
    this.usable();
    const today = this.clock.today();
    const calendar = await this.newCalendar(exampleYears(today));
    const id = newPlanId();
    const ex = buildExample({ id, dev: this.deviceId, ses: newId(), now: this.clock.now(), today, calendar });
    return this.writePlan(id, ex.action, ex.newNotes, [...ex.notes], () => this.local);
  }

  private async writePlan(id: PlanId, action: Action, newNotes: readonly ItemId[], texts: readonly (readonly [ItemId, string])[], target: () => IndexDoc): Promise<PlanId> {
    const doc = await this.load(id, false);
    const planDoc = new PlanDoc(doc.ydoc);
    doc.ydoc.transact(() => {
      planDoc.append(action, newNotes);
      texts.forEach(([item, text]) => planDoc.note(item).insert(0, text));
    }, LOCAL);
    target().addPlan(id);
    const session = await this.session(id);
    if (this.cacheName(id, session.view().plan.name)) this.emit();
    return id;
  }

  private planIndex(id: PlanId): IndexDoc {
    const ix = this.listsInSpace(id);
    if (ix === null) return this.local;
    if (this.readOnlySpace) throw new Refused(READ_ONLY);
    return ix;
  }

  trashPlan(id: PlanId): void {
    this.usable();
    if (isShareId(id)) throw new Refused(SHARE_TEXT.notYours);
    if (this.isEarlier(id)) throw new Refused(TEXT.earlier);
    if (this.ownShare(id) !== null || this.shareMarks().has(id)) throw new Refused(shareOffered() ? SHARE_TEXT.stopFirst : SHARE_TEXT.stopElsewhere);
    this.planIndex(id).trashPlan(id);
  }

  restorePlan(id: PlanId): void {
    this.usable();
    if (isShareId(id)) throw new Refused(SHARE_TEXT.notYours);
    if (this.isEarlier(id)) throw new Refused(TEXT.earlier);
    this.planIndex(id).restorePlan(id);
  }

  purgeRefusal(id: PlanId): string | null {
    if (isShareId(id)) return SHARE_TEXT.notYours;
    if (this.goneHere(id)) return TEXT.alreadyGone;
    if (this.isEarlier(id)) return TEXT.earlier;
    const listing = this.plans().find((p) => p.id === id);
    if (listing === undefined || !listing.trashed) return TEXT.notTrashed;
    if (listing.space !== null) return this.readOnlySpace ? READ_ONLY : null;
    if (this.readSpacesList(id)) return TEXT.connect;
    if (this.spaceIds.every((s) => this.spaces.has(s))) return null;
    return this.offered ? TEXT.unreadSpace : TEXT.unreadEarlier;
  }

  async purgePlan(id: PlanId, capRefused = false): Promise<void> {
    this.usable();
    if (this.ownPurge.has(id)) throw new Refused(TEXT.beingPurged);
    const refusal = this.purgeRefusal(id);
    if (refusal !== null) throw new Refused(refusal);
    const listing = this.plans().find((p) => p.id === id);
    if (listing === undefined) throw new Error(`Plan ${id} left the list while it was checked`);
    this.ownPurge.add(id);
    const thrown = await this.purgeSteps(id, listing, capRefused).then(
      (): unknown[] => [],
      (e: unknown) => [e],
    );
    this.ownPurge.delete(id);
    this.ownFailures.delete(id);
    try {
      this.emit();
    } catch (e) {
      thrown.push(e);
    }
    if (thrown.length > 0) throw collected(thrown, (n, first) => T.plans.several.purging(n, id, first));
  }

  private async purgeSteps(id: PlanId, listing: PlanListing, capRefused: boolean): Promise<void> {
    this.emit();
    let pending: AppError | null = null;
    if (listing.space !== null) {
      try {
        await syncPurgePlan(id).catch((e: unknown) => {
          if (!(e instanceof AppError) || e.code !== "sync.http") throw e;
          return syncPurgePlan(id);
        });
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        if (e.code === "sync.purge_pending") pending = e;
        else if (!(capRefused && e.code === "sync.unknown_plan")) throw e;
      }
    }
    [this.local, this.spaceIndex()].filter((ix): ix is IndexDoc => ix !== null && ix.lists(id)).forEach((ix) => ix.purgePlan(id));
    await this.sweep();
    const failure = this.ownFailures.get(id);
    if (failure !== undefined) throw pending === null ? failure : bothSaid(failure, pending);
    if (pending !== null) throw pending;
  }

  purging(id: PlanId): boolean {
    return this.ownPurge.has(id);
  }

  async markGone(doc: PlanId): Promise<void> {
    this.usable();
    const space = this.readOnlySpace ? null : this.spaceIndex();
    [this.local, space].filter((ix): ix is IndexDoc => ix !== null && ix.lists(doc)).forEach((ix) => ix.markGone(doc));
    await this.sweep();
  }

  takeGoneNotices(): readonly GoneNotice[] {
    return this.goneNotices.splice(0);
  }

  private sweep(): Promise<void> {
    if (this.sweeping !== null) {
      this.sweepAgain = true;
      return this.sweeping;
    }
    this.sweeping = this.runSweeps();
    return this.sweeping;
  }

  private async runSweeps(): Promise<void> {
    try {
      await Promise.resolve();
      do {
        this.sweepAgain = false;
        await this.sweepOnce();
      } while (this.sweepAgain && !this.closed);
    } catch (e) {
      if (!(e instanceof RegistryClosed && this.closed)) throw e;
    } finally {
      this.sweeping = null;
    }
  }

  private held(id: PlanId): boolean {
    const { names, syncedHeads, noteEdits, syncedNotes } = this.settings;
    return this.stored.includes(id) || this.loaded.has(id) || this.memo.has(id) || [names, syncedHeads, noteEdits, syncedNotes].some((kept) => kept?.[id] !== undefined);
  }

  private async sweepOnce(): Promise<void> {
    if (this.closed) return;
    const writers = this.offered ? this.goneWriters() : this.local.gone();
    [...this.heldNotices.keys()].filter((id) => (writers.get(id) ?? null) !== null).forEach((id) => this.settleNotice(id));
    const due = [...writers].filter(([id]) => !isIndexDoc(id) && id !== PROBE && this.held(id) && !this.swept.has(id));
    for (const [id, purger] of due) {
      if (this.closed) return;
      await this.erase(id, purger);
    }
  }

  private async erase(id: PlanId, purger: DeviceId | null): Promise<void> {
    this.swept.add(id);
    const local = this.local;
    if (local.lists(id) && !local.gone().has(id)) local.markGone(id);
    const own = this.ownPurge.has(id);
    const told = !own && purger !== this.deviceId;
    const check = told ? await this.unsynced(id) : false;
    const name = this.settings.names[id] ?? null;
    const erased = (by: string | null): Erased => ({
      name,
      elsewhere: told ? { device: by } : null,
      unsynced: check === true,
      unread: check instanceof AppError ? errorWhole(check) : null,
    });
    this.emit();
    const failed = (e: AppError, say: (what: Erased, why: string) => string): void => {
      if (own) this.ownFailures.set(id, wordedAround(e.code, (why) => say(erased(null), why), e));
      else this.tell(id, purger, (by) => ({ text: say(erased(by), errorWhole(e)), bad: true }));
      this.emit();
    };
    try {
      await this.release(id);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      failed(e, TEXT.notClosed);
      return;
    }
    this.detach(id);
    let unsyncedRemoval: AppError | null = null;
    try {
      await storeDelete(id);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.code !== "store.unsynced") {
        failed(e, TEXT.filesKept);
        return;
      }
      unsyncedRemoval = e;
    }
    this.stored = this.stored.filter((x) => x !== id);
    this.failed.delete(id);
    this.settings = withoutPlan(this.settings, id, (room) => room === id);
    const removal = unsyncedRemoval;
    if (told) {
      const kept = removal === null ? null : errorWhole(removal);
      this.tell(id, purger, (by) => ({ text: TEXT.erased(erased(by), kept), bad: check !== false || removal !== null }));
    } else if (removal !== null) {
      if (own) this.ownFailures.set(id, removal);
      else this.tell(id, purger, () => ({ text: errorWhole(removal), bad: true }));
    }
    try {
      await this.writeSettings();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      this.settingsFailure = e;
    }
    this.onErased(id);
    this.emit();
  }

  private tell(id: PlanId, purger: DeviceId | null, make: (by: string | null) => GoneNotice): void {
    if (purger !== null) {
      this.goneNotices.push(make(this.knownDevices().get(purger) ?? null));
      return;
    }
    this.heldNotices.set(id, { make, cancel: this.timer.set(() => this.settleNotice(id), this.followWaitMs) });
  }

  private settleNotice(id: PlanId): void {
    const held = this.heldNotices.get(id);
    if (held === undefined) throw new Error(`No notice is held for plan ${id}`);
    held.cancel();
    this.heldNotices.delete(id);
    const purger = this.goneWriters().get(id) ?? null;
    this.goneNotices.push(held.make(purger === null ? null : (this.knownDevices().get(purger) ?? null)));
    this.emit();
  }

  private async unsynced(id: PlanId): Promise<boolean | AppError> {
    if (this.noteLedger(id, id).unsent() > 0) return true;
    if (!this.trackers.has(id) && (this.stored.includes(id) || this.memo.has(id))) {
      try {
        await this.load(id, false, true);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        return e;
      }
    }
    const log = this.trackers.get(id)?.log;
    if (log === undefined) return false;
    const covered = new Set<ActionId>();
    const stack = [...(this.settings.syncedHeads?.[id] ?? [])];
    for (let a = stack.pop(); a !== undefined; a = stack.pop()) {
      if (covered.has(a)) continue;
      covered.add(a);
      stack.push(...(log.get(a)?.par ?? []));
    }
    return log.order().some((a) => !covered.has(a) && log.get(a)?.dev === this.deviceId);
  }

  movePlanToSpace(id: PlanId): void {
    this.usable();
    if (isShareId(id)) throw new Refused(SHARE_TEXT.notYours);
    if (this.readOnlySpace) throw new Refused(TEXT.moveReadOnly);
    const ix = this.spaceIndex();
    if (ix === null) throw new Error("No space is attached.");
    movePlan(id, this.local, ix);
  }

  movePlansToSpace(ids: readonly PlanId[]): number {
    this.usable();
    if (this.readOnlySpace) throw new Refused(TEXT.moveReadOnly);
    const ix = this.spaceIndex();
    if (ix === null) throw new Error("No space is attached.");
    const local = this.local.plans();
    const inSpace = new Set(ix.plans().map((p) => p.id));
    const live = new Set(local.filter((p) => !p.trashed).map((p) => p.id));
    const listed = new Set(local.map((p) => p.id));
    const stray = ids.find((id) => !listed.has(id) || !(live.has(id) || inSpace.has(id)));
    if (stray !== undefined) throw new Error(`Cannot move ${stray}: not a plan on this device.`);
    const half = [...inSpace].filter((id) => !isShareId(id) && live.has(id));
    half.forEach((id) => this.moveOne(id, ix, (why) => TEXT.moveUnfinished(this.settings.names[id] ?? id, why)));
    ids.forEach((id, at) => this.moveOne(id, ix, (why) => TEXT.movedPart(at, ids.length, this.settings.names[id] ?? id, why)));
    return new Set([...half, ...ids]).size;
  }

  private moveOne(id: PlanId, ix: IndexDoc, say: (why: string) => string): void {
    try {
      movePlan(id, this.local, ix);
    } catch (e) {
      throw wordedAround("move.partial", say, e);
    }
  }

  async setLastRegion(r: RegionRef): Promise<void> {
    this.usable();
    const { lastRegion: previous, regionSoughtFrom: sought } = this.settings;
    this.settings = { ...withoutSearch(this.settings), lastRegion: r };
    try {
      await this.writeSettings();
    } catch (e) {
      if (this.settings.lastRegion === r) this.settings = { ...this.settings, lastRegion: previous, ...(sought === undefined ? {} : { regionSoughtFrom: sought }) };
      throw e;
    }
  }

  async warm(): Promise<void> {
    for (const { id } of this.plans()) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (this.closed) return;
      if (this.memo.has(id) || this.failed.has(id) || this.goneHere(id)) continue;
      await this.doc(id).then(afterEither, (e: unknown) => {
        if (e instanceof RegistryClosed || e instanceof PlanGone) return;
        if (!(e instanceof AppError) || this.failed.get(id) !== e) throw e;
      });
    }
    this.endRegionSearch();
  }

  failures(): ReadonlyMap<PlanId, AppError> {
    return this.failed;
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  async retryPlan(id: PlanId): Promise<void> {
    this.usable();
    const d = this.loaded.get(id);
    this.failed.delete(id);
    this.emit();
    const attempt = d === undefined ? this.doc(id).then(afterEither) : d.retry();
    await attempt.then(afterEither, (e: unknown) => {
      if (!(e instanceof AppError) || this.failed.get(id) !== e) throw e;
    });
  }

  private indexStates(): [string, AppError | null][] {
    const attached = this.attachedId === null || this.spaceIds.includes(this.attachedId) ? [] : [this.attachedId];
    return [LOCAL_INDEX, ...this.spaceIds, ...attached].map((id) => [id, this.indexFailed.get(id) ?? this.loaded.get(id)?.error() ?? null]);
  }

  indexError(): AppError | null {
    return this.indexStates().find(([, e]) => e !== null)?.[1] ?? null;
  }

  indexErrorDoc(): string | null {
    return this.indexStates().find(([, e]) => e !== null)?.[0] ?? null;
  }

  indexErrorOf(doc: string): AppError | null {
    return this.indexFailed.get(doc) ?? this.loaded.get(doc)?.error() ?? null;
  }

  async retryIndex(): Promise<void> {
    this.usable();
    const failing = this.indexStates().flatMap(([id, e]) => (e === null ? [] : [id]));
    const results = await Promise.allSettled(failing.map((id) => this.retryIndexDoc(id)));
    this.emit();
    const thrown = results.flatMap((r, i) => (r.status === "rejected" && !this.indexRecorded(failing[i], r.reason) ? [r.reason] : []));
    if (thrown.length > 0) throw collected(thrown, T.plans.several.retrying);
  }

  private indexRecorded(id: string, e: unknown): boolean {
    return e instanceof AppError && (this.indexFailed.get(id) === e || this.loaded.get(id)?.error() === e);
  }

  private async retryIndexDoc(id: string): Promise<void> {
    const d = this.loaded.get(id);
    if (d !== undefined && d.error() !== null) {
      await d.retry();
      return;
    }
    if (id === LOCAL_INDEX) throw new Error("The local plan list failed without a loaded document");
    let ix: IndexDoc;
    try {
      ix = await this.openIndex(id);
    } catch (e) {
      if (e instanceof AppError) this.indexFailed.set(id, e);
      throw e;
    }
    this.indexFailed.delete(id);
    this.putSpace(id, ix);
    this.adoptOrphans();
  }

  spaceReadOnly(): boolean {
    return this.readOnlySpace;
  }

  setSpaceReadOnly(on: boolean): void {
    this.usable();
    if (this.readOnlySpace === on) return;
    this.readOnlySpace = on;
    this.applyReadOnly();
    this.emit();
  }

  syncedHeads(doc: string): readonly ActionId[] | null {
    return this.settings.syncedHeads?.[doc] ?? null;
  }

  async setSynced(room: string, asked: Asked): Promise<void> {
    this.usable();
    const { syncedHeads, syncedNotes } = this.settings;
    const sameNotes = asked.notes === 0 || syncedNotes?.[room] === asked.notes;
    if (this.settingsFailure === null && sameNotes && sameIds(syncedHeads?.[room], asked.heads)) return;
    this.settings = {
      ...this.settings,
      syncedHeads: { ...syncedHeads, [room]: [...asked.heads] },
      ...(sameNotes ? {} : { syncedNotes: { ...syncedNotes, [room]: asked.notes } }),
    };
    try {
      await this.writeSettings();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      this.settingsFailure = e;
      this.emit();
    }
  }

  async reloadFromServer(docId: string): Promise<void> {
    this.usable();
    const guest = this.guestShare(docId);
    if (guest === null && this.spaceReadOnly()) throw new Refused(READ_ONLY);
    if (guest !== null && guest.state !== "live") throw new Refused(this.readOnlyReasonOf(docId) ?? SHARE_TEXT.unknown);
    if (docId === LOCAL_INDEX) throw new Error("The local plan list is not loaded from the server");
    const inFlight = this.reloads.get(docId);
    if (inFlight !== undefined) return inFlight;
    const failure = docId.startsWith(SPACE_PREFIX) ? this.indexErrorOf(docId) : this.failed.get(docId);
    if (failure?.code !== "store.corrupt") throw new Refused(NOT_DAMAGED);
    const reload = Promise.resolve().then(() => this.reload(docId));
    this.reloads.set(docId, reload);
    this.emit();
    return reload;
  }

  private async reload(docId: string): Promise<void> {
    try {
      const p: Promise<PersistedDoc> = this.setAside(docId).then(
        () =>
          this.closed
            ? this.loadFailed(docId, p, false, new RegistryClosed(docId), [])
            : openPersisted(docId).then(
                (d) => this.adopt(docId, p, d, true),
                (e: unknown) => this.loadFailed(docId, p, true, e, []),
              ),
        (e: unknown) => this.loadFailed(docId, p, false, e, []),
      );
      this.memo.set(docId, p);
      await p;
      if (docId.startsWith(SPACE_PREFIX)) this.putSpace(docId, await this.openIndex(docId));
    } finally {
      this.reloads.delete(docId);
      this.emit();
    }
  }

  reloading(doc: string): boolean {
    return this.reloads.has(doc);
  }

  private async setAside(id: string): Promise<void> {
    await this.release(id);
    try {
      await call<null>("store_set_aside", { doc: id });
    } catch (e) {
      if (e instanceof AppError) {
        this.record(id, e);
        this.emit();
      }
      throw e;
    }
    this.failed.delete(id);
    this.indexFailed.delete(id);
  }

  private async release(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (session !== undefined) await session.close();
    const ix = this.spaces.get(id);
    const d = this.loaded.get(id);
    const before = d?.error() ?? null;
    this.unhook(id);
    if (ix !== undefined) {
      this.spaces.delete(id);
      if (this.hookedSpace === ix) this.unhookSpace();
      if (d === undefined) throw new Error(`Index ${id} is open without a loaded document`);
    }
    if (d === undefined) return;
    if (before !== null) {
      await (ix === undefined ? d.discard() : ix.discard());
      return;
    }
    await (ix === undefined ? d.close() : ix.close());
  }

  private detach(id: string): void {
    this.unhook(id);
    this.memo.delete(id);
  }

  private unhook(id: string): void {
    this.docOffs.get(id)?.();
    this.docOffs.delete(id);
    this.loaded.delete(id);
  }

  settingsError(): AppError | null {
    return this.settingsFailure;
  }

  async retrySettings(): Promise<void> {
    this.usable();
    let notified: boolean;
    try {
      notified = await this.writeSettings();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      this.settingsFailure = e;
      this.emit();
      return;
    }
    if (!notified) this.emit();
  }

  takeIndexRepairNotice(): string | null {
    if (!this.indexRepairPending) return null;
    this.indexRepairPending = false;
    return TEXT.listRepaired;
  }

  async flush(): Promise<void> {
    const docs = await Promise.allSettled([...this.loaded.values()].map((d) => d.flush()));
    await this.settingsQueue;
    await this.templates.settled();
    const thrown = [...new Set(docs.flatMap((r) => (r.status === "rejected" ? [r.reason] : [])))];
    if (thrown.length > 0) throw collected(thrown, T.plans.several.saving);
  }

  close(): Promise<void> {
    if (this.closing === null) this.closing = this.shutdown();
    return this.closing;
  }

  private async shutdown(): Promise<void> {
    this.closed = true;
    this.heldNotices.forEach((h) => h.cancel());
    this.heldNotices.clear();
    this.offLocal?.();
    this.offLocal = null;
    this.unhookSpace();
    const sweeps = await Promise.allSettled([this.sweeping ?? Promise.resolve()]);
    const sessions = await Promise.allSettled([...this.sessions.values()].map(async (s) => s.close()));
    const indexes = [...(this.localIx === null ? [] : [this.localIx]), ...this.spaces.values()];
    const indexDocs = await Promise.allSettled(indexes.map(async (ix) => ix.close()));
    const docs = [...this.loaded];
    docs.forEach(([id]) => this.detach(id));
    this.memo.clear();
    const planDocs = await Promise.allSettled(docs.map(async ([, d]) => d.close()));
    await this.settingsQueue;
    await this.templates.settled();
    const thrown = [...new Set([...sweeps, ...sessions, ...indexDocs, ...planDocs].flatMap((r) => (r.status === "rejected" ? [r.reason] : [])))];
    if (thrown.length > 0) throw collected(thrown, T.plans.several.closing);
  }
}
