import { readPlatform } from "../../platform";
import type { SyncStatus } from "../../services/ipc";
import type { SyncState } from "../../sync/manager";
import { useJoined } from "../../sync/SyncProvider";

type ErrorCode = Extract<SyncState, { kind: "error" }>["code"];

export const SIGNED_OUT: readonly ErrorCode[] = ["revoked", "unknown-account", "unauthorized"];

export const STORE_PANE_TELLS: readonly ErrorCode[] = ["lapsed", ...SIGNED_OUT];

export const inFirstSpace = (joined: SyncStatus | null): boolean => joined !== null && joined.space !== null && joined.space.account === undefined;

export function useStorePane(): boolean {
  const joined = useJoined();
  return readPlatform(window).updates === "store" && !inFirstSpace(joined);
}
