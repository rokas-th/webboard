import { invoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { readPlatform } from "../platform";
import type { ShareAuthors } from "../sync/authors";
import { AppError } from "./appError";
import { base64Of } from "./base64";

export { AppError };

function commandError(e: unknown): e is { code: string; message: string } {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    typeof e.code === "string" &&
    "message" in e &&
    typeof e.message === "string"
  );
}

const kindOf = (x: unknown): string => (typeof x === "object" ? "an object" : `a ${typeof x}`);

const printed = (x: unknown): string => {
  try {
    return String(x);
  } catch {
    return `${kindOf(x)} that cannot be printed`;
  }
};

// Tauri on Android turns every request body into JSON, so raw bytes never reach Rust there.
const sendable = (args?: InvokeArgs): InvokeArgs | undefined =>
  ArrayBuffer.isView(args) && readPlatform(window).os === "android" ? { bytes: base64Of(args) } : args;

export async function call<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  try {
    return await invoke<T>(cmd, sendable(args), options);
  } catch (e) {
    if (commandError(e)) throw new AppError(e.code, e.message);
    throw new AppError("ipc.failed", `${cmd}: ${e instanceof Error ? e.message : printed(e)}`);
  }
}

const shapeOf = (x: unknown): string => (x === null ? "null" : Array.isArray(x) ? "an array" : x instanceof Uint8Array ? "a Uint8Array" : typeof x);

export async function callBytes(cmd: string, args?: InvokeArgs): Promise<Uint8Array> {
  const out = await call<unknown>(cmd, args);
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  throw new AppError("ipc.shape", `${cmd} answered ${shapeOf(out)} instead of raw bytes`);
}

export async function callName(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<string | null> {
  const out = await call<unknown>(cmd, args, options);
  if (out === null || (typeof out === "string" && out !== "")) return out;
  throw new AppError("ipc.shape", `${cmd} answered ${out === "" ? "an empty string" : shapeOf(out)} instead of a file name or null`);
}

export const answerOf = (x: unknown): string => {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return `${kindOf(x)} JSON cannot show`;
  }
};

export async function callNull(cmd: string, args?: InvokeArgs): Promise<void> {
  const out = await call<unknown>(cmd, args);
  if (out !== null) throw new AppError("ipc.shape", `${cmd} answered ${answerOf(out)} instead of null`);
}

export interface SpaceInfo {
  server: string;
  spaceId: string;
  deviceId: string;
  deviceName: string;
  account?: string;
  linkId?: string;
  syncOff?: true;
}

export type Product = "webboard" | "webhub" | "websync" | "unknown";
export type PurchaseProvider = "apple" | "paddle" | "manual" | "owner" | "unknown";

export interface ProductAccess {
  state: "active" | "grace" | "ending" | "unknown";
  until: number | null;
  renews: boolean;
  via: PurchaseProvider;
}

export interface PurchaseSource {
  provider: PurchaseProvider;
  plan: string;
  state: "active" | "grace" | "lapsed" | "revoked" | "unknown";
  until: number | null;
  renews: boolean;
}

export interface Entitlement {
  products: Partial<Record<Product, ProductAccess>>;
  sources: PurchaseSource[];
  devices: number;
  deviceLimit: number;
  eraseAt?: number;
}

export interface SyncStatus {
  space: SpaceInfo | null;
  revoked: boolean;
}

export interface PairCode {
  code: string;
  expiresAt: number;
}

export interface Ticket {
  ticket: string;
  expiresAt: number;
}

export interface DeviceEntry {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

export const syncSetup = (server: string, secret: string, deviceName: string): Promise<SpaceInfo> =>
  call<SpaceInfo>("sync_setup", { server, secret, deviceName });

export const syncPairJoin = (server: string, code: string, deviceName: string): Promise<SpaceInfo> =>
  call<SpaceInfo>("sync_pair_join", { server, code, deviceName });

export const syncPairCode = (): Promise<PairCode> => call<PairCode>("sync_pair_code");

export const syncTicket = (doc: string): Promise<Ticket> => call<Ticket>("sync_ticket", { doc });

export const syncDevices = (): Promise<DeviceEntry[]> => call<DeviceEntry[]>("sync_devices");

export async function syncRemoveDevice(id: string): Promise<void> {
  await call<null>("sync_remove_device", { id });
}

export const syncStatus = (): Promise<SyncStatus> => call<SyncStatus>("sync_status");

export async function syncMarkRevoked(): Promise<void> {
  await call<null>("sync_mark_revoked");
}

export async function syncReset(): Promise<void> {
  await call<null>("sync_reset");
}

export async function syncPurgePlan(doc: string): Promise<void> {
  await call<null>("sync_purge_plan", { doc });
}

export const syncCreateAccount = (server: string, deviceName: string): Promise<SpaceInfo> =>
  call<SpaceInfo>("sync_create_account", { server, deviceName });

export const syncLinkClaim = (server: string, code: string, deviceName: string): Promise<SpaceInfo> =>
  call<SpaceInfo>("sync_link_claim", { server, code, deviceName });

export const syncLinkCode = (): Promise<PairCode> => call<PairCode>("sync_link_code");

export const syncEntitlement = (): Promise<Entitlement> => call<Entitlement>("sync_entitlement");

export async function syncDeleteAccount(): Promise<void> {
  await call<null>("sync_delete_account");
}

export const syncTurnOn = (): Promise<SpaceInfo> => call<SpaceInfo>("sync_turn_on");

export type GuestRole = "editor" | "viewer";
export type ShareRole = "owner" | GuestRole;
export type ShareState = "live" | "removed" | "device-removed" | "ended";
export type ShareStage = "filling" | "shared" | "ending";

interface MembershipBase {
  server: string;
  shareId: string;
  plan: string;
  memberId: string;
  deviceId: string;
  state: ShareState;
}

export interface GuestMembership extends MembershipBase {
  kind: "guest";
  role: GuestRole;
  ownerName?: string;
}

export interface OwnerMembership extends MembershipBase {
  kind: "owner";
  space: string;
  stage: ShareStage;
}

export type Membership = GuestMembership | OwnerMembership;

export interface ShareMember {
  id: string;
  name: string;
  role: ShareRole;
  devices: { id: string; name: string; lastSeenAt: number }[];
  removed: boolean;
}

export interface ShareInvite {
  id: string;
  kind: "person" | "device";
  role: ShareRole | null;
  name: string | null;
  member: string | null;
  expiresAt: number;
}

export interface ShareView {
  plan: string;
  role: ShareRole;
  members: ShareMember[];
  invites?: ShareInvite[];
}

export type InviteAsk = { kind: "person"; name: string; role: GuestRole } | { kind: "device" };

export interface InviteCode {
  id: string;
  code: string;
  expiresAt: number;
}

export interface MemberState {
  memberId: string;
  name: string;
  role: ShareRole;
}

export const shareList = (): Promise<Membership[]> => call<Membership[]>("share_list");

export const shareClearEndedTokens = (): Promise<void> => callNull("share_clear_ended_tokens");

export const shareStart = (plan: string, ownerName: string, deviceName: string): Promise<OwnerMembership> =>
  call<OwnerMembership>("share_start", { plan, ownerName, deviceName });

export const shareAdopt = (shareId: string, plan: string, deviceName: string): Promise<OwnerMembership> =>
  call<OwnerMembership>("share_adopt", { shareId, plan, deviceName });

export const shareClaim = (server: string, code: string, deviceName: string): Promise<GuestMembership> =>
  call<GuestMembership>("share_claim", { server, code, deviceName });

export const shareTicket = (shareId: string): Promise<Ticket> => call<Ticket>("share_ticket", { shareId });

export const shareView = (shareId: string): Promise<ShareView> => call<ShareView>("share_view", { shareId });

export const shareAuthors = (shareId: string): Promise<ShareAuthors> => call<ShareAuthors>("share_authors", { shareId });

export const shareAuthorsHeld = (shareId: string): Promise<ShareAuthors | null> => call<ShareAuthors | null>("share_authors_held", { shareId });

export const shareInvite = (shareId: string, ask: InviteAsk): Promise<InviteCode> => call<InviteCode>("share_invite", { shareId, ask });

export const shareCancelInvite = (shareId: string, invite: string): Promise<void> => callNull("share_cancel_invite", { shareId, invite });

export const shareEditMember = (shareId: string, member: string, edit: { name?: string; role?: GuestRole }): Promise<MemberState> =>
  call<MemberState>("share_edit_member", { shareId, member, ...edit });

export const shareRemoveMember = (shareId: string, member: string): Promise<void> => callNull("share_remove_member", { shareId, member });

export const shareRemoveDevice = (shareId: string, device: string): Promise<void> => callNull("share_remove_device", { shareId, device });

export const shareStage = (shareId: string, stage: ShareStage): Promise<void> => callNull("share_stage", { shareId, stage });

export const shareEnd = (shareId: string): Promise<void> => callNull("share_end", { shareId });

export const shareForget = (shareId: string): Promise<void> => callNull("share_forget", { shareId });

export interface StoreProduct {
  id: string;
  name: string;
  displayPrice: string;
  period: { unit: "day" | "week" | "month" | "year"; value: number } | null;
}

export interface LicenceProducts {
  products: StoreProduct[];
  missing: string[];
}

export interface LicencePurchase {
  outcome: "purchased" | "pending" | "cancelled";
  entitlement: Entitlement | null;
  created: SpaceInfo | null;
}

export interface LicenceFailure {
  code: string;
  message: string;
}

export interface LicenceRestore {
  outcome: "restored" | "nothing" | "cancelled" | "failed";
  entitlement: Entitlement | null;
  joined: SpaceInfo | null;
  unverified: number;
  failed: LicenceFailure[];
}

export interface LicenceStatus {
  products: string[];
  unverified: number;
  entitlement: Entitlement | null;
  claimable: boolean;
  failed: LicenceFailure[];
}

export type LicenceChanged =
  | { kind: "posted"; entitlement: Entitlement }
  | { kind: "unclaimed"; productId: string }
  | { kind: "failed"; code: string; message: string };

export const LICENCE_CHANGED = "licence-changed";

function storeOnly(cmd: string): void {
  const { updates, sync } = readPlatform(window);
  if (updates !== "store" || sync === "absent") throw new AppError("licence.platform", `${cmd} exists only in App Store builds with sync; this build sells no In-App Purchase`);
}

export async function licenceProducts(): Promise<LicenceProducts> {
  storeOnly("licence_products");
  return call<LicenceProducts>("licence_products");
}

export async function licencePurchase(productId: string, server: string, deviceName: string): Promise<LicencePurchase> {
  storeOnly("licence_purchase");
  return call<LicencePurchase>("licence_purchase", { productId, server, deviceName });
}

export async function licenceRestore(server: string, deviceName: string, newAccount: boolean): Promise<LicenceRestore> {
  storeOnly("licence_restore");
  return call<LicenceRestore>("licence_restore", { server, deviceName, newAccount });
}

export async function licenceStatus(): Promise<LicenceStatus> {
  storeOnly("licence_status");
  return call<LicenceStatus>("licence_status");
}

export async function licenceManage(): Promise<void> {
  storeOnly("licence_manage");
  await callNull("licence_manage");
}

export const templatesRead = (): Promise<unknown> => call<unknown>("templates_read");

export const templatesWrite = (templates: unknown): Promise<void> => callNull("templates_write", { templates });

export const templatesReset = (): Promise<void> => callNull("templates_reset");

export async function storeDelete(doc: string): Promise<void> {
  await call<null>("store_delete", { doc });
}
