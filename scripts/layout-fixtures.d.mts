import type { Platform } from "../src/platform";

export function buildFixtures(): Record<string, { docs: Record<string, Uint8Array>; platform: Platform; ipc: Record<string, unknown>; newDoc?: Uint8Array }>;
export function encodeLoad(l: { torn?: boolean; snapshot?: Uint8Array; records?: readonly Uint8Array[]; lastSeq: number }): Uint8Array;
export function encodeTuple(a: { dev: string; ses: string; at: number; par: readonly string[]; lbl: string; w: readonly { u: string; v: unknown; c: string }[]; meta?: Readonly<Record<string, string>> }): unknown[];
export function orderKey(n: number): string;
export const LONG_NAMES: readonly string[];
export const SHARE_GONE: string;
export const SHARE_OLD_SERVER: { code: string; message: string };
export const CONVERTED_FILE: string;
export const OUT_OF_RANGE: { code: string; message: string };
export const TABBAR_NO_IMAGE: { code: string; message: string };
export const UNREADABLE_ID: string;
export const UNREADABLE_LINE: string;
export const UPDATE_VERSION: string;
export const UPDATE_CHECK_FAILED: string;
export const UPDATE_NO_ENTRY: string;
export const STEP_QA: string;
export const STEP_GONE: string;
