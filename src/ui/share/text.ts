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
  none: "Nothing shared yet.",
  open: "Open a shared plan…",
  joinTitle: "Open a shared plan",
  joinText: "No account and no purchase. You get this one plan, nothing else of the owner's.",
  joinCode: "Invite code",
  joinCodeForm: "XXXX-XXXX-XXXX",
  joinDevice: "Device name",
  joinConfirm: "Open plan",
  joinCodeEmpty: "The invite code is empty. Type the code the owner gave you.",
  joined: "Plan opened. It appears under Shared.",
  joinedUnread: (error: string): string => `The code was accepted, but the list of shared plans on this computer could not be read. WebBoard tries again by itself. ${error}`,
  joinedUnlisted: "The code was accepted, but the plan is not in the list of shared plans on this computer.",
  ownPlan: "This plan is already yours.",
  ownPlanLeft: (error: string): string => `This plan is already yours. The extra membership could not be removed: ${error}`,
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
  share: "Share…",
  stopFirst: "Stop sharing this plan first.",
  stopElsewhere: "This plan is shared. Stop sharing on your Mac or Linux computer first.",
  halted: "Sync started again before this was finished. Try again.",
  notListed: "This plan is not in your plan list, so it cannot be shared.",
  notShared: "This plan is not shared any more.",
  pending: "Another of your computers is setting up the sharing. This one will join in a minute.",
  cancelStart: "Do not share from here",
  ownLapsed: "Your subscription has ended. Renew it to share.",
  ownDeviceRemoved: "This computer was removed from the sharing of this plan. Changes from others do not arrive here directly.",
  connectToShare: "Connect to the internet to share this plan.",
  connectToStop: "Connect to the internet to stop sharing.",
  stopBehind: "People's latest changes may not have arrived on this computer. Stop anyway?",
  stopLapsed: "Your subscription has ended, so this computer cannot check the server's copy. The plan on this computer is kept.",
  stopUnchecked: (error: string | null): string => `This computer cannot check the server's copy. The plan on this computer is kept.${error === null ? "" : ` ${error}`}`,
  stopDamaged: "This plan could not be read on this computer, so WebBoard only checks that your sync space holds a copy, not that the copy is complete.",
  stopRunning: "WebBoard is already stopping the sharing.",
  ownKeyMissing: "This computer has no key for the sharing of this plan.",
  manage: "Sharing…",
  manageOf: (plan: string | null): string => `Sharing… ${plan ?? "Shared plan"}`,
  ownFault: (plan: string | null, error: string): string => `${plan === null ? "A plan" : `“${plan}”`}: ${error}`,
  yourName: "Your name",
  yourNameHint: "The people you invite see it next to the plan.",
  yourNameEmpty: "Your name is empty. Type the name the others should see.",
  startText: "You invite each person with a code. Only they can open this plan. Your other plans stay invisible to them.",
  alsoMoves: "Sharing also moves this plan to your sync space.",
  start: "Share this plan",
  needsSync: "Sharing needs WebBoard Sync on this computer. People you invite do not pay.",
  setUpSync: "Set up sync",
  turnOnSync: "Turn on sync",
  openSync: "Open sync",
  syncBroken: "Sync on this computer needs attention before a plan can be shared.",
  filling: "WebBoard is sending the plan to the server and checks that it arrived. You can invite people after that.",
  shareUnfinished: "Sharing is not finished.",
  tryAgain: "Try again",
  ownDevices: "Your own devices open this plan through your sync space.",
  viaComputer: "Changes from your iPhone, iPad or an older WebBoard reach the others while WebBoard runs on a Mac or Linux computer of yours.",
  invite: "+ Invite a person",
  inviteName: "Their name",
  inviteNameEmpty: "Their name is empty. Type the name of the person you invite.",
  inviteRole: "They may",
  mayEdit: "Edit",
  mayView: "View only",
  inviteShow: "Show invite code",
  inviteHint: "Works once, for 7 days, for this plan only. Read it to them or send it. You see here when it was used.",
  inviteFor: (name: string): string => `Invite code for ${name}`,
  invitesTitle: "Open invitations",
  inviteLost: "Code not shown again. Cancel it and invite again if it was lost.",
  inviteUntil: (when: string): string => `Valid until ${when}`,
  inviteCancel: "Cancel invitation",
  inviteCancelOf: (name: string): string => `Cancel the invitation for ${name}`,
  inviteCanceled: (name: string): string => `Invitation for ${name} canceled`,
  yes: "Yes",
  no: "No",
  roleOf: (name: string): string => `Role of ${name}`,
  rename: "Rename",
  renameOf: (name: string): string => `New name of ${name}`,
  renameSave: "Save name",
  removePerson: "Remove",
  removeAsk: (name: string): string => `Remove ${name}? ${name} loses access at once and keeps a read-only copy of the plan as it is now.`,
  removeYes: (name: string): string => `Remove ${name}`,
  personRemoved: (name: string): string => `${name} removed`,
  stop: "Stop sharing",
  stopAsk: "Everyone else keeps a read-only copy. The plan stays in your plans with everything in it.",
  stopping: "WebBoard is stopping the sharing.",
  stopUnfinished: "Stopping is not finished.",
  stopped: "Sharing stopped. The plan is back under Plans, with everything in it.",
  erasing: "Sharing has stopped. The server is still erasing its copy.",
  syncReading: "WebBoard is reading the state of sync on this computer.",
  roleChanged: (name: string): string => `Role changed. It applies at once for ${name}.`,
  renamed: (name: string): string => `Renamed to ${name}`,
  nameEmpty: "The name is empty.",
  shareTitle: (plan: string): string => `Share · ${plan}`,
  deviceInvite: (name: string | null): string => (name === null ? "Another device" : `Another device of ${name}`),
  noName: "Without a name",
  rolesTitle: "What a role may do",
  chipFault: "Sharing needs attention",
  changesBy: "Show changes by",
  everyone: "All",
  unknownPerson: "Unknown person",
  nameComing: "Name not loaded yet",
  goneName: (name: string): string => `${name} (removed)`,
  noChangesByYou: "None of the changes here is recorded as yours.",
  namesOldServer: "Names are not available yet. The sync server has to be updated first.",
  namesOffline: "This computer is offline. Names of newer changes appear when it is connected again.",
  namesOfflineNone: "This computer is offline and has no names saved for this plan yet.",
  namesOver: "This copy no longer updates. The names are the last ones it received.",
  namesFailed: (error: string): string => `The names could not be loaded. ${error}`,
  countUnknown: (error: string): string => `The number of people could not be read: ${error}`,
} as const;

export const ROLE_LABEL: Readonly<Record<ShareRole, string>> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

export const ROLE_TABLE: readonly { what: string; owner: boolean; editor: boolean; viewer: boolean }[] = [
  { what: "See the plan", owner: true, editor: true, viewer: true },
  { what: "Change tasks and dates", owner: true, editor: true, viewer: false },
  { what: "Add their own second device", owner: true, editor: true, viewer: true },
  { what: "Invite or remove people", owner: true, editor: false, viewer: false },
  { what: "Delete the plan for everyone", owner: true, editor: false, viewer: false },
];

const ENDED_CHIP: Readonly<Record<Exclude<PlanShare["state"], "live">, string>> = {
  removed: "Access ended",
  "device-removed": "Device removed",
  ended: "Sharing ended",
  unknown: "Not syncing",
};

export function shareTag(share: PlanShare, owner: string | null, people: number | null = null): string {
  if (share.kind === "owner") return people === null ? "SHARED" : people === 1 ? "1 PERSON" : `${people} PEOPLE`;
  if (share.state !== "live" && share.state !== "unknown") return "ENDED";
  return owner === null ? "SHARED" : `FROM ${owner.toUpperCase()}`;
}

export const ownShareLabel = (share: PlanShare | undefined, people: number | null): string => {
  if (share === undefined) return "SHARE…";
  return people === null ? "SHARED" : `SHARED · ${people}`;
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
