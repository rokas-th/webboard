import { describe, expect, it } from "vitest";
import vectors from "../test/fixtures/base64.json";
import { base64Of } from "./base64";

const bytesOf = (text: string): number[] => [...atob(text)].map((c) => c.charCodeAt(0));

describe("base64Of", () => {
  it.each(vectors)("writes the text Rust reads back: $base64", ({ bytes, base64 }) => {
    expect(base64Of(Uint8Array.from(bytes))).toBe(base64);
  });

  it("encodes the bytes of a view, not of the buffer under it", () => {
    const whole = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    expect(bytesOf(base64Of(whole.subarray(1, 5)))).toEqual([2, 3, 4, 5]);
  });

  it.each([0, 1, 2])("keeps every byte of a plan of several megabytes, %i past a multiple of three", (over) => {
    const plan = Uint8Array.from({ length: 3 * 700_000 + over }, (_, i) => (i * 31 + (i >> 8)) & 255);
    const back = Uint8Array.from(atob(base64Of(plan)), (c) => c.charCodeAt(0));
    expect(back.length).toBe(plan.length);
    expect(back.every((b, i) => b === plan[i])).toBe(true);
  });
});
