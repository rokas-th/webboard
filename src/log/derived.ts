import { sha256 } from "./sha256";

const ID = /^[A-Za-z0-9_-]+$/;
const LENGTH = 11;

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export function derivedId(plan: string, source: string): string {
  if (!ID.test(plan)) throw new Error(`Cannot derive an item id from plan id ${JSON.stringify(plan)}`);
  if (!ID.test(source)) throw new Error(`Cannot derive an item id from source id ${JSON.stringify(source)}`);
  return base64url(sha256(new TextEncoder().encode(`${plan}:${source}`))).slice(0, LENGTH);
}
