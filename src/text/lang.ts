export type Lang = "en" | "de";

export type LangChoice = "system" | Lang;

export const LANGUAGE_KEY = "webboard.language";

const CHOICES: readonly LangChoice[] = ["system", "en", "de"];

const FOLLOWS_SYSTEM: boolean = false;

export interface Boot {
  choice: LangChoice;
  lang: Lang;
  unreadable: boolean;
  failure: { cause: unknown } | null;
}

export interface LanguageSource {
  storage(): Pick<Storage, "getItem">;
  languages: readonly string[];
}

export function parseLanguage(raw: string): LangChoice | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  if (Object.keys(v).sort().join(",") !== "at,v") return null;
  if (!("v" in v) || v.v !== 1 || !("at" in v)) return null;
  const { at } = v;
  return CHOICES.find((c) => c === at) ?? null;
}

export const systemLang = (languages: readonly string[]): Lang => (languages.length > 0 && /^de(-|$)/i.test(languages[0]) ? "de" : "en");

export function langOf(choice: LangChoice, languages: readonly string[]): Lang {
  if (choice !== "system") return choice;
  return FOLLOWS_SYSTEM ? systemLang(languages) : "en";
}

export function bootLanguage(source: LanguageSource | null): Boot {
  if (source === null) return { choice: "system", lang: "en", unreadable: false, failure: null };
  const system: Boot = { choice: "system", lang: langOf("system", source.languages), unreadable: false, failure: null };
  try {
    const raw = source.storage().getItem(LANGUAGE_KEY);
    if (raw === null) return system;
    const choice = parseLanguage(raw);
    return choice === null ? { ...system, unreadable: true } : { choice, lang: langOf(choice, source.languages), unreadable: false, failure: null };
  } catch (cause) {
    return { ...system, failure: { cause } };
  }
}
