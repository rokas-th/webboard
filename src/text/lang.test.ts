import { describe, expect, it } from "vitest";
import { bootLanguage, LANGUAGE_KEY, langOf, parseLanguage, systemLang, type LangChoice } from "./lang";

const stored = (raw: string | null, languages: readonly string[] = ["en-US"]) => ({
  storage: (): Pick<Storage, "getItem"> => ({ getItem: (key) => (key === LANGUAGE_KEY ? raw : null) }),
  languages,
});

describe("parseLanguage", () => {
  it.each<[string, LangChoice]>([
    ['{"v":1,"at":"system"}', "system"],
    ['{"v":1,"at":"en"}', "en"],
    ['{"at":"de","v":1}', "de"],
  ])("reads %s", (raw, choice) => {
    expect(parseLanguage(raw)).toBe(choice);
  });

  it.each(["", "{", "null", "[]", '"de"', '{"v":1}', '{"at":"de"}', '{"v":2,"at":"de"}', '{"v":1,"at":"fr"}', '{"v":1,"at":7}', '{"v":1,"at":"de","extra":true}'])("refuses %s", (raw) => {
    expect(parseLanguage(raw)).toBeNull();
  });
});

describe("systemLang", () => {
  it.each<[readonly string[], string]>([
    [["de-CH", "en"], "de"],
    [["de"], "de"],
    [["DE-AT"], "de"],
    [["en-US", "de"], "en"],
    [["fr", "de"], "en"],
    [["den"], "en"],
    [[], "en"],
  ])("reads %j as %s", (languages, lang) => {
    expect(systemLang(languages)).toBe(lang);
  });
});

describe("langOf", () => {
  it("takes the chosen language whatever the system says", () => {
    expect([langOf("de", ["en-US"]), langOf("en", ["de-CH"])]).toEqual(["de", "en"]);
  });

  it("stays English on a German system until the person chooses Deutsch", () => {
    expect(langOf("system", ["de-CH"])).toBe("en");
  });
});

describe("bootLanguage", () => {
  it("is English outside a page", () => {
    expect(bootLanguage(null)).toEqual({ choice: "system", lang: "en", unreadable: false, failure: null });
  });

  it("follows the system without a saved choice", () => {
    expect(bootLanguage(stored(null))).toEqual({ choice: "system", lang: "en", unreadable: false, failure: null });
  });

  it("takes the saved choice", () => {
    expect(bootLanguage(stored('{"v":1,"at":"de"}'))).toEqual({ choice: "de", lang: "de", unreadable: false, failure: null });
  });

  it("says that a saved choice is unreadable and follows the system", () => {
    expect(bootLanguage(stored('{"v":1,"at":"de","x":1}'))).toEqual({ choice: "system", lang: "en", unreadable: true, failure: null });
  });

  it("carries what storage threw instead of throwing it", () => {
    const denied = new Error("The operation is insecure.");
    const fails = (): never => {
      throw denied;
    };
    expect(bootLanguage({ storage: fails, languages: ["de"] })).toEqual({ choice: "system", lang: "en", unreadable: false, failure: { cause: denied } });
    expect(bootLanguage({ storage: () => ({ getItem: fails }), languages: ["de"] }).failure).toEqual({ cause: denied });
  });
});
