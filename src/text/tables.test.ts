import { describe, expect, it } from "vitest";
import { SAMPLES, spoken } from "../test/textSamples";
import { de, DE_MISSING } from "./de";
import { en, type Text } from "./en";

const isArea = (k: string): k is keyof Text => k in en;

const AREAS = Object.keys(en).filter(isArea);

const TRANSLATED = AREAS.filter((a) => !DE_MISSING.includes(a));

const areasOf = (table: Text): Partial<Text> => Object.fromEntries(TRANSLATED.map((a) => [a, table[a]]));

const german = Object.entries(spoken(areasOf(de)));

const VERBATIM = /"x"/g;

const DATE = /(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\b(\d{1,2}) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?: \d{4})?/g;

const asGermanSample = (v: unknown): unknown => {
  if (typeof v === "string") return v.replace(DATE, "Mo $1. Nov.").replace("Disk full.", "Die Datei fehlt. (Disk full.)");
  if (Array.isArray(v)) return v.map(asGermanSample);
  return typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, asGermanSample(x)])) : v;
};

const inSentences = Object.entries(spoken(areasOf(de), asGermanSample(SAMPLES)));

const saying = (pattern: RegExp, texts = german): string[] => texts.filter(([, text]) => pattern.test(text.replace(VERBATIM, "X"))).map(([path, text]) => `${path}: ${text}`);

const OPEN_ENDED = "das Fenster ist weg";

const withoutStop = (v: unknown): unknown => {
  if (typeof v === "string") return v.replace(/Disk full\.?|Offline\./, OPEN_ENDED);
  if (Array.isArray(v)) return v.map(withoutStop);
  return typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutStop(x)])) : v;
};

const NO_END = new RegExp(`${OPEN_ENDED} \\p{Lu}`, "u");

const TWO_ENDS = /\.\.|\.\)\.|…\./;

const SAYS_DU = /(^|[.!?:;] )(Gehe?|Wähle|Gib|Öffne|Tippe|Ziehe?|Klicke?|Drücke?)(?=$|[^\p{L}])/u;

const ONE_OF_MANY = /(^|[^\d.,’–])1 (Einträge|Aufgaben|Arbeitstage|Konflikte|Verknüpfungen|Tage|Notizen|Personen|Änderungen)(?!\p{L})/u;

describe("the German texts", () => {
  it("name exactly the areas that still speak English", () => {
    expect(AREAS.filter((a) => de[a] === en[a])).toEqual(DE_MISSING);
  });

  it("are there for every area", () => {
    expect(DE_MISSING).toEqual([]);
  });

  it("have a value for every English one", () => {
    expect(german.map(([path]) => path)).toEqual(Object.keys(spoken(areasOf(en))));
    const english = spoken(areasOf(en));
    expect(german.filter(([path, text]) => text.trim() === "" && english[path] !== "")).toEqual([]);
  });

  it("use ss, Sie and «…»", () => {
    expect(saying(/ß|ẞ/)).toEqual([]);
    expect(saying(/(^|[^\p{L}])(du|dich|dir|dein\p{L}*|euch|euer|eure\p{L}*)(?=$|[^\p{L}])/iu)).toEqual([]);
    expect(saying(SAYS_DU)).toEqual([]);
    expect(saying(/[“”„"]|«\s|\s»/)).toEqual([]);
  });

  it("end a sentence once, also after a date or an error", () => {
    expect(inSentences.filter(([, text]) => text.includes("Mo 9. Nov."))).not.toEqual([]);
    expect(inSentences.filter(([, text]) => text.includes("(Disk full.)"))).not.toEqual([]);
    expect(saying(TWO_ENDS, inSentences)).toEqual([]);
  });

  it("end an error that has no full stop before the next sentence", () => {
    const texts = Object.entries(spoken(areasOf(de), withoutStop(SAMPLES)));
    expect(texts.filter(([, text]) => text.includes(`${OPEN_ENDED}. `))).not.toEqual([]);
    expect(saying(NO_END, texts)).toEqual([]);
  });

  it("count one thing in the singular", () => {
    expect(saying(ONE_OF_MANY)).toEqual([]);
  });

  it("use one dash", () => {
    expect(saying(/—/)).toEqual([]);
  });

  it("are caught when they end twice or count one as many", () => {
    expect(["am 9. Nov..", "voll. (Disk full.).", "Laden….", "bis 9. Nov.; danach"].map((text) => TWO_ENDS.test(text))).toEqual([true, true, true, false]);
    expect(["1 Einträge", "21 Einträge", "1 Eintrag", "1 Personennamen"].map((text) => ONE_OF_MANY.test(text))).toEqual([true, false, false, false]);
  });

  it("are caught when they break one of those rules", () => {
    expect(["Gehe zu", "Fertig. Wähle einen Plan.", "Gehen Sie zu", "Ziehen Sie einen Eintrag"].map((text) => SAYS_DU.test(text))).toEqual([true, true, false, false]);
    expect([/ß|ẞ/.test("Schließen"), /(^|[^\p{L}])dein\p{L}*/iu.test("In deinem Plan"), /[“”„"]/.test("„A“")]).toEqual([true, true, true]);
  });
});
