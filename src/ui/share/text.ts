import type { ShareRole } from "../../services/ipc";
import type { PlanShare } from "../../store/registry";
import type { ShareSyncState } from "../../sync/shares";

const changes = (n: number): string => `${n} ${n === 1 ? "change" : "changes"}`;

export const SHARE_TEXT = {
  viewer: "You can view this plan. Ask the owner if you need to edit.",
  removed: "The owner ended your access. You keep this copy to read and export, and it no longer updates.",
  deviceRemoved: "This device was removed from the shared plan. You keep this copy to read and export, and it no longer updates.",
  ended: "The owner stopped sharing this plan. You keep this copy to read and export, and it no longer updates.",
  lapsed: "The owner's subscription has ended, so this plan is not syncing. Your changes stay on this computer and are sent when it resumes.",
  lapsedViewer: "The owner's subscription has ended, so this plan is not syncing.",
  notArrived: "This shared plan had not arrived on this computer.",
  unsent: (n: number): string => `${changes(n)} you made before that ${n === 1 ? "was" : "were"} not sent and ${n === 1 ? "is" : "are"} only on this computer.`,
  unsentUnknown: "WebBoard could not check whether changes you made before that were sent. They may be only on this computer.",
  keyKept: (error: string): string => `The key of an ended shared plan could not be deleted from this computer. WebBoard tries again at the next start. ${error}`,
  checking: (error: string | null): string =>
    error === null
      ? "WebBoard is checking your role in this shared plan. It is read-only until the server answers."
      : `WebBoard is checking your role in this shared plan and tries again. It is read-only until the server answers. The last try failed: ${error}`,
  unknown: "WebBoard cannot tell whether you may edit this shared plan, so it is read-only.",
  notYours: "This plan is shared with you, so it cannot be moved to the Trash or to your sync space.",
  tooLarge: "This shared plan is too large to sync. It keeps working on this device; export it to keep a copy.",
  rejected: "The server refused a change to this shared plan from this device. Update WebBoard, then try again.",
  store: "The server could not store a change to this shared plan. Try again; if it repeats, export it.",
  strayInSpace: "A shared copy was added to your sync space by an older WebBoard. It is ignored here.",
  remove: "Remove from this computer",
  removeText: "The copy of this shared plan on this computer is deleted. Changes that are only on this computer are lost. This cannot be undone.",
  removeConfirm: "Remove",
  section: "Shared",
  none: "Nothing shared with you yet.",
  open: "Open a shared plan…",
  joinTitle: "Open a shared plan",
  joinText: "No account and no purchase. You get this one plan, nothing else of the owner's.",
  joinCode: "Invite code",
  joinCodeForm: "XXXX-XXXX-XXXX",
  joinDevice: "Device name",
  joinConfirm: "Open plan",
  joinCodeEmpty: "The invite code is empty. Type the code the owner gave you.",
  joined: "Plan opened. It appears under Shared.",
  peopleOf: (plan: string): string => `Share · ${plan}`,
  peopleText: "Only the people below can open this plan. Your other plans stay invisible to them.",
  peopleLoading: "Loading…",
  you: "You",
  noDevices: "No device",
  addDevice: "Add another device",
  addDeviceAgain: "Show a new code",
  addDeviceHint: "Single use, for 10 minutes. On your other computer choose “Open a shared plan…” and type it there.",
  leave: "Leave this plan",
  leaveAsk: "Leave this plan? All your devices lose access, and the copy on this computer is deleted. Only the owner can invite you again.",
  leaveUnsent: (n: number): string => `${changes(n)} that ${n === 1 ? "was" : "were"} not sent ${n === 1 ? "is" : "are"} lost.`,
  leaveUnknown: "Changes that were not sent are lost.",
  left: (plan: string): string => `You left ${plan}`,
} as const;

export const ROLE_LABEL: Readonly<Record<ShareRole, string>> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

const ENDED_CHIP: Readonly<Record<Exclude<PlanShare["state"], "live">, string>> = {
  removed: "Access ended",
  "device-removed": "Device removed",
  ended: "Sharing ended",
  unknown: "Not syncing",
};

export function shareTag(share: PlanShare, owner: string | null): string {
  if (share.state !== "live" && share.state !== "unknown") return "ENDED";
  return owner === null ? "SHARED" : `FROM ${owner.toUpperCase()}`;
}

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
      return "Sync paused — the owner’s subscription ended";
    case "limited":
      return "Server asked to wait — retrying";
    case "unreachable":
      return `Server unreachable since ${since(s.since)}`;
    case "keychain":
      return "Keychain unavailable";
    case "unauthorized":
      return "The key of this shared plan does not work";
    case "too-large":
      return "Too large to sync";
    case "rejected":
      return "The server refused a change from this device";
    case "store-failed":
      return `Server could not store changes since ${since(s.since)}`;
    case "local-failed":
      return "The list of shared plans could not be used";
    case "failed":
    case "revoked":
    case "unknown-account":
    case "not-configured":
      return s.message === null ? "Sync stopped" : `Sync stopped: ${s.message}`;
  }
}

export function shareChip(share: PlanShare, s: ShareSyncState): string {
  if (share.state !== "live") return ENDED_CHIP[share.state];
  switch (s.kind) {
    case "off":
      return "Not syncing";
    case "synced":
      return "Synced";
    case "syncing":
      return "Syncing";
    case "receiving":
      return "Receiving…";
    case "offline":
      if (s.waiting === 0 || share.role === "viewer") return "Offline";
      return s.waiting === "unknown" ? "Offline — changes may be waiting" : `Offline — ${changes(s.waiting)} waiting`;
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

const LOUD: readonly string[] = ["keychain", "unauthorized", "too-large", "rejected", "store-failed", "local-failed", "failed"];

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
    ...(loud ? [s.message ?? errorChip(s)] : []),
    ...(readOnly === null ? [] : [readOnly]),
    ...kept,
  ];
  if (lines.length === 0) return null;
  return { lines, bad: loud, export: loud || kept.length > 0, remove: false };
}
