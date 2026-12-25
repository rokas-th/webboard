import { describe, expect, it } from "vitest";
import { list, num, plural, years } from "./plural";

describe("years", () => {
  it.each([
    [[2028], "2028", "2028"],
    [[2030, 2028], "2028 and 2030", "2028 und 2030"],
    [[2028, 2030, 2031, 2032, 2032, 2034], "2028, 2030 to 2032 and 2034", "2028, 2030 bis 2032 und 2034"],
  ])("name %j", (all, en, de) => {
    expect([years("en", all), years("de", all)]).toEqual([en, de]);
  });
});

describe("plural", () => {
  it.each(["en", "de"] as const)("has one form for 1 and another for the rest in %s", (lang) => {
    expect([0, 1, 2, 21, 1234].map((n) => plural(lang, n, { one: "one", other: "other" }))).toEqual(["other", "one", "other", "other", "other"]);
  });
});

describe("num", () => {
  it("groups thousands the way Intl does for the language", () => {
    expect([num("en", 7), num("en", 1234)]).toEqual(["7", "1,234"]);
    expect(num("de", 1234)).toBe(new Intl.NumberFormat("de-CH").format(1234));
  });
});

describe("list", () => {
  it("joins with the word of the language before the last", () => {
    expect([[], ["a"], ["a", "b"], ["a", "b", "c"]].map((parts) => list("en", parts))).toEqual(["", "a", "a and b", "a, b and c"]);
    expect([[], ["a"], ["a", "b"], ["a", "b", "c"]].map((parts) => list("de", parts))).toEqual(["", "a", "a und b", "a, b und c"]);
  });
});
