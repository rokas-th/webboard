import { describe, expect, it } from "vitest";
import auth from "../../server/src/auth.ts?raw";
import directory from "../../server/src/directory.ts?raw";
import shares from "../../server/src/shares.ts?raw";
import { codeKind } from "./codes";

const lengthIn = (source: string, name: string): number => {
  const found = new RegExp(`^const ${name} = (\\d+);$`, "m").exec(source);
  if (found === null) throw new Error(`the server has no ${name}`);
  return Number(found[1]);
};

describe("codeKind", () => {
  it.each([
    ["ABCD-2345", "pair"],
    ["abcd2345", "pair"],
    [" ABCD 2345 ", "pair"],
    ["K7M2Q-9QXD4", "link"],
    ["k7m2q9qxd4", "link"],
    ["ABCD-EFGH-JKLM", "invite"],
    ["", null],
    ["ABCD-234", null],
    ["ABCD-23456", null],
    ["ABCD-EFGH-JKL", null],
    ["ABCD-EFGH-JKLM-N", null],
    ["ABCD_2345", null],
    ["ABC/2345", null],
  ] as const)("%j is %s", (code, kind) => {
    expect(codeKind(code)).toBe(kind);
  });

  it("goes by the lengths the server gives its codes", () => {
    const made = [lengthIn(auth, "CODE_LENGTH"), lengthIn(directory, "LINK_CODE_LENGTH"), lengthIn(shares, "INVITE_CODE_LENGTH")];
    expect(made.map((n) => codeKind("A".repeat(n)))).toEqual(["pair", "link", "invite"]);
    expect(auth).toContain("const code = newCode();");
    expect(directory).toContain("newCode(LINK_CODE_LENGTH)");
    expect(shares).toContain("newCode(INVITE_CODE_LENGTH)");
  });
});
