import * as Y from "yjs";
import { fixedClock } from "../services/clock";
import type { OwnerMembership, ShareInvite, ShareMember } from "../services/ipc";
import { Registry } from "../store/registry";
import { SyncManager } from "../sync/manager";
import type { ProviderFactory } from "../sync/provider";
import { ShareManager } from "../sync/shares";
import { FakeProvider } from "./fakeProvider";
import { argsOf, ip, IX, ixAct, NOW, own, seedIndex, seedPlan, SP, SPACE, syncWorld, TODAY, type SyncWorld } from "./syncWorld";
import { tauri, type Answer } from "./tauriMock";

export const HOME_PLAN = "planAAAAAAA";
export const HOME_SHARE = "s-shareAAAAAA";
export const HOME_ROOM = `${HOME_SHARE}.${HOME_PLAN}`;

const never = new Promise<never>(() => undefined);

type Room = { ydoc: Y.Doc; providers: Set<RoomProvider> };

class RoomProvider extends FakeProvider {
  private off: () => void = () => undefined;

  constructor(
    private readonly home: ShareHome,
    host: string,
    room: string,
    ydoc: Y.Doc,
    params: () => Promise<Record<string, string>>,
  ) {
    super(host, room, ydoc, params, false);
  }

  override async connect(): Promise<void> {
    await super.connect();
    if (this.calls.includes("destroy") || this.home.closedRooms.has(this.doc)) return;
    const room = this.home.room(this.doc);
    this.detach();
    this.emitStatus("connected");
    this.deliver(Y.encodeStateAsUpdate(room.ydoc));
    const out = (update: Uint8Array, origin: unknown): void => {
      if (origin !== this) Y.applyUpdate(room.ydoc, update, this);
    };
    const back = (update: Uint8Array, origin: unknown): void => {
      if (origin !== this) this.deliver(update);
    };
    if (!this.home.deafRooms.has(this.doc)) {
      Y.applyUpdate(room.ydoc, Y.encodeStateAsUpdate(this.ydoc), this);
      this.ydoc.on("update", out);
    }
    room.ydoc.on("update", back);
    room.providers.add(this);
    this.off = () => {
      this.ydoc.off("update", out);
      room.ydoc.off("update", back);
      room.providers.delete(this);
    };
    this.emitSynced(true);
  }

  private detach(): void {
    this.off();
    this.off = () => undefined;
  }

  override disconnect(): void {
    this.detach();
    super.disconnect();
  }

  override destroy(): void {
    this.detach();
    super.destroy();
  }

  hangUp(code: number): void {
    this.detach();
    this.closeWith(code, "");
    void this.connect().catch(() => undefined);
  }
}

export interface Run {
  r: Registry;
  own: SyncManager;
  m: ShareManager;
  stop(): void;
}

export class ShareHome {
  readonly world: SyncWorld;
  readonly rooms = new Map<string, Room>();
  readonly closedRooms = new Set<string>();
  readonly deafRooms = new Set<string>();
  readonly made: RoomProvider[] = [];
  readonly log: string[] = [];
  disk: OwnerMembership[] = [];
  served: "none" | "live" | "ended" = "none";
  members: ShareMember[] = [{ id: "memberAAAAA", name: "Mira", role: "owner", devices: [{ id: "deviceAAAAA", name: "Mac", lastSeenAt: 0 }], removed: false }];
  invites: ShareInvite[] = [];
  online = true;
  crash: { at: number; when: "before" | "after" } | null = null;
  crashed = false;
  joined = true;

  constructor(o: { local?: boolean; answers?: Record<string, Answer> } = {}) {
    this.world = syncWorld({ answers: { ...this.shareAnswers(), ...o.answers } });
    this.world.status = () => ({ space: this.joined ? SPACE : null, revoked: false });
    seedIndex(this.world.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ...(o.local === true ? [ixAct("l-P", ["l-n"], [ip(HOME_PLAN, false)])] : [])]);
    seedIndex(this.world.mem, IX, o.local === true ? [ixAct("s-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device")] : [ixAct("s-P", [], [ip(HOME_PLAN, false)])]);
    seedPlan(this.world.mem, HOME_PLAN, "Harbour", { items: ["A", "B"] });
    this.guard();
  }

  private fail(code: string, message: string): never {
    throw { code, message };
  }

  private membership(stage: OwnerMembership["stage"]): OwnerMembership {
    return { server: SPACE.server, shareId: HOME_SHARE, plan: HOME_PLAN, memberId: "memberAAAAA", deviceId: "deviceAAAAA", kind: "owner", space: SP, stage, state: "live" };
  }

  private keep(m: OwnerMembership): OwnerMembership {
    this.disk = [...this.disk.filter((s) => s.shareId !== m.shareId), m];
    return m;
  }

  private shareAnswers(): Record<string, Answer> {
    return {
      share_list: () => this.disk,
      share_start: () => {
        if (this.served === "ended") return this.fail("share.pending", "Pending.");
        this.served = "live";
        const held = this.disk.find((s) => s.shareId === HOME_SHARE);
        return this.keep(held ?? this.membership("filling"));
      },
      share_adopt: () => {
        if (this.served !== "live") return this.fail("share.ended", "This plan is not shared any more.");
        return this.keep(this.membership("shared"));
      },
      share_stage: (args) => {
        const { stage } = argsOf({ args });
        if (stage !== "filling" && stage !== "shared" && stage !== "ending") throw new Error(`share_stage got ${String(stage)}`);
        this.keep({ ...this.membership(stage), stage });
        return null;
      },
      share_ticket: () => {
        if (this.served !== "live") {
          this.disk = this.disk.map((s) => ({ ...s, state: "ended" }));
          return this.fail("share.ended", "This plan is not shared any more.");
        }
        return { ticket: "tk_share", expiresAt: 0 };
      },
      share_view: () => (this.served === "live" ? { plan: HOME_PLAN, role: "owner", members: this.members, invites: this.invites } : this.fail("share.ended", "This plan is not shared any more.")),
      share_end: () => {
        this.served = "ended";
        this.hangUp(HOME_ROOM, 4410);
        return null;
      },
      share_forget: (args) => {
        const { shareId } = argsOf({ args });
        if (!this.disk.some((s) => s.shareId === shareId)) return this.fail("share.unknown", "Unknown share.");
        this.disk = this.disk.filter((s) => s.shareId !== shareId);
        return null;
      },
    };
  }

  private guard(): void {
    Object.entries(tauri.answers).forEach(([cmd, answer]) => {
      tauri.answers[cmd] = (args, options) => {
        if (this.crashed) return never;
        const nth = this.log.length;
        this.log.push(cmd);
        const hit = this.crash !== null && this.crash.at === nth;
        if (hit && this.crash?.when === "before") {
          this.crashed = true;
          return never;
        }
        if (!hit) return answer(args, options);
        try {
          answer(args, options);
        } finally {
          this.crashed = true;
        }
        return never;
      };
    });
  }

  room(name: string): Room {
    const held = this.rooms.get(name);
    if (held !== undefined) return held;
    const fresh: Room = { ydoc: new Y.Doc(), providers: new Set() };
    this.rooms.set(name, fresh);
    return fresh;
  }

  hangUp(name: string, code: number): void {
    [...this.room(name).providers].forEach((p) => p.hangUp(code));
  }

  readonly factory: ProviderFactory = (host, room, ydoc, params) => {
    const p = new RoomProvider(this, host, room, ydoc, params);
    this.made.push(p);
    return p;
  };

  async start(): Promise<Run> {
    this.crash = null;
    this.crashed = false;
    const r = await Registry.open({ clock: fixedClock(TODAY, NOW) });
    const deps = { factory: this.factory, registry: r, online: () => this.online, onlineChange: () => () => undefined, now: () => Date.now() };
    const mine = new SyncManager({ ...deps, sessions: () => r.openSessions() });
    await mine.start();
    const m = new ShareManager({ ...deps, own: mine });
    await m.start();
    return {
      r,
      own: mine,
      m,
      stop: () => {
        m.stop();
        mine.stop();
      },
    };
  }
}
