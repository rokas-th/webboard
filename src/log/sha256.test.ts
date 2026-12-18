import { describe, expect, it } from "vitest";
import { derivedId } from "./derived";
import { sha256 } from "./sha256";

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const webHash = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

describe("sha256", () => {
  it("matches the published test vectors", () => {
    expect(hex(sha256(utf8("")))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hex(sha256(utf8("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(hex(sha256(utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("matches Web Crypto's SHA-256 at every length around the block edges", async () => {
    const inputs = Array.from({ length: 200 }, (_, n) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) & 0xff));
    const want = await Promise.all(inputs.map(webHash));
    inputs.forEach((bytes, n) => expect(hex(sha256(bytes))).toBe(hex(want[n])));
  });
});

describe("derivedId", () => {
  it("is the first 11 base64url characters of sha256 of the plan id, a colon and the source id", async () => {
    const digest = await webHash(utf8("planMesa001:t12"));
    const want = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").slice(0, 11);
    expect(derivedId("planMesa001", "t12")).toBe(want);
    expect(derivedId("planMesa001", "t12")).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it("differs by plan and by source id", () => {
    expect(derivedId("planA", "t1")).not.toBe(derivedId("planB", "t1"));
    expect(derivedId("planA", "t1")).not.toBe(derivedId("planA", "t2"));
  });

  it("refuses ids that are not ids", () => {
    expect(() => derivedId("plan:A", "t1")).toThrow("plan:A");
    expect(() => derivedId("planA", "")).toThrow("source id");
  });
});
