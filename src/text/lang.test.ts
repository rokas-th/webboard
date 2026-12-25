import { describe, expect, it } from "vitest";
import { bootLanguage, LANGUAGE_KEY, parseLanguage, type Lang } from "./lang";

const stored = (raw: string | null) => ({
  storage: (): Pick<Storage, "getItem"> => ({ getItem: (key) => (key === LANGUAGE_KEY ? raw : null) }),
});

describe("parseLanguage", () => {
  it.each<[string, Lang]>([
    ['{"v":1,"at":"en"}', "en"],
    ['{"at":"de","v":1}', "de"],
  ])("reads %s", (raw, choice) => {
    expect(parseLanguage(raw)).toBe(choice);
  });

  it("reads the System choice of WebBoard 1.1.0 as the English it showed", () => {
    expect(parseLanguage('{"v":1,"at":"system"}')).toBe("en");
  });

  it.each(["", "{", "null", "[]", '"de"', '{"v":1}', '{"at":"de"}', '{"v":2,"at":"de"}', '{"v":1,"at":"fr"}', '{"v":1,"at":7}', '{"v":1,"at":"de","extra":true}'])("refuses %s", (raw) => {
    expect(parseLanguage(raw)).toBeNull();
  });
});

describe("bootLanguage", () => {
  it("is English outside a page", () => {
    expect(bootLanguage(null)).toEqual({ lang: "en", unreadable: false, failure: null });
  });

  it("is English without a saved choice", () => {
    expect(bootLanguage(stored(null))).toEqual({ lang: "en", unreadable: false, failure: null });
  });

  it("takes the saved choice", () => {
    expect(bootLanguage(stored('{"v":1,"at":"de"}'))).toEqual({ lang: "de", unreadable: false, failure: null });
  });

  it("says that a saved choice is unreadable and starts in English", () => {
    expect(bootLanguage(stored('{"v":1,"at":"de","x":1}'))).toEqual({ lang: "en", unreadable: true, failure: null });
  });

  it("carries what storage threw instead of throwing it", () => {
    const denied = new Error("The operation is insecure.");
    const fails = (): never => {
      throw denied;
    };
    expect(bootLanguage({ storage: fails })).toEqual({ lang: "en", unreadable: false, failure: { cause: denied } });
    expect(bootLanguage({ storage: () => ({ getItem: fails }) }).failure).toEqual({ cause: denied });
  });
});
