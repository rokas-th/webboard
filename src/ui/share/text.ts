import type { ShareRole } from "../../services/ipc";
import type { PlanShare } from "../../store/registry";
import type { ShareSyncState } from "../../sync/shares";
import { T } from "../../text";
import { faultWhole } from "../../sync/faultSaid";

export const SHARE_TEXT = T.share;

const { may, tag, chip } = SHARE_TEXT;

export const ROLE_LABEL: Readonly<Record<ShareRole, string>> = SHARE_TEXT.role;

export const ROLE_TABLE: readonly { what: string; owner: boolean; editor: boolean; viewer: boolean }[] = [
  { what: may.see, owner: true, editor: true, viewer: true },
  { what: may.change, owner: true, editor: true, viewer: false },
  { what: may.device, owner: true, editor: true, viewer: true },
  { what: may.invite, owner: true, editor: false, viewer: false },
  { what: may.delete, owner: true, editor: false, viewer: false },
];

const ENDED_CHIP: Readonly<Record<Exclude<PlanShare["state"], "live">, string>> = SHARE_TEXT.over;

export function shareTag(share: PlanShare, owner: string | null, people: number | null = null): string {
  if (share.kind === "owner") return people === null ? tag.shared : tag.people(people);
  if (share.state !== "live" && share.state !== "unknown") return tag.ended;
  return owner === null ? tag.shared : tag.from(owner);
}

export const ownShareLabel = (share: PlanShare | undefined, people: number | null): string => {
  if (share === undefined) return tag.share;
  return people === null ? tag.shared : tag.sharedWith(people);
};

export function shareRole(share: PlanShare): string {
  if (share.state !== "live") return ENDED_CHIP[share.state].toUpperCase();
  if (share.role === null) throw new Error(`The live share ${share.id} has no role`);
  return ROLE_LABEL[share.role].toUpperCase();
}

const since = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function errorChip(s: Extract<ShareSyncState, { kind: "error" }>): string {
  switch (s.code) {
    case "lapsed":
      return chip.lapsed;
    case "limited":
      return chip.limited;
    case "unreachable":
      return chip.unreachable(since(s.since));
    case "keychain":
      return chip.keychain;
    case "unauthorized":
      return chip.unauthorized;
    case "too-large":
      return chip.tooLarge;
    case "account-full":
      return chip.accountFull;
    case "rejected":
      return chip.rejected;
    case "store-failed":
      return chip.storeFailed(since(s.since));
    case "local-failed":
      return chip.localFailed;
    case "failed":
    case "revoked":
    case "unknown-account":
    case "not-configured":
      return chip.stopped(faultWhole(s));
  }
}

export function shareChip(share: PlanShare, s: ShareSyncState): string {
  if (share.state !== "live") return ENDED_CHIP[share.state];
  switch (s.kind) {
    case "off":
      return chip.off;
    case "synced":
      return chip.synced;
    case "syncing":
      return chip.syncing;
    case "receiving":
      return chip.receiving;
    case "offline":
      if (s.waiting === 0 || share.role === "viewer") return chip.offline;
      return chip.waiting(s.waiting === "unknown" ? null : s.waiting);
    case "error":
      return errorChip(s);
  }
}

const notSent = (n: number | "unknown"): readonly string[] => (n === 0 ? [] : [n === "unknown" ? SHARE_TEXT.unsentUnknown : SHARE_TEXT.unsent(n)]);

const ENDS: Readonly<Record<"removed" | "device-removed" | "ended", string>> = {
  removed: SHARE_TEXT.removed,
  "device-removed": SHARE_TEXT.deviceRemoved,
  ended: SHARE_TEXT.ended,
};

const LOUD: readonly string[] = ["keychain", "unauthorized", "too-large", "account-full", "rejected", "store-failed", "local-failed", "failed"];

export interface ShareNotice {
  lines: readonly string[];
  bad: boolean;
  export: boolean;
  remove: boolean;
}

export function shareNotice(share: PlanShare, s: ShareSyncState, waiting: number | "unknown", readOnly: string | null): ShareNotice | null {
  if (share.state === "unknown") return { lines: [SHARE_TEXT.unknown], bad: true, export: true, remove: true };
  if (share.state !== "live") return { lines: [ENDS[share.state], ...notSent(waiting)], bad: true, export: true, remove: true };
  const viewer = share.role === "viewer";
  const lapsed = s.kind === "error" && s.code === "lapsed";
  const loud = s.kind === "error" && LOUD.includes(s.code);
  const settled = s.kind === "error" || s.kind === "offline";
  const kept = viewer && (waiting !== "unknown" || settled) ? notSent(waiting) : [];
  const lines = [
    ...(lapsed ? [viewer ? SHARE_TEXT.lapsedViewer : SHARE_TEXT.lapsed] : []),
    ...(loud ? [faultWhole(s) ?? errorChip(s)] : []),
    ...(readOnly === null ? [] : [readOnly]),
    ...kept,
  ];
  if (lines.length === 0) return null;
  return { lines, bad: loud, export: loud || kept.length > 0, remove: false };
}
