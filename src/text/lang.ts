export type Lang = "en" | "de";

export const LANGUAGE_KEY = "webboard.language";

const LANGS: readonly Lang[] = ["en", "de"];

/** WebBoard 1.1.0 could save "system", which meant English. */
const ENGLISH_OF_1_1_0 = "system";

export interface Boot {
  lang: Lang;
  unreadable: boolean;
  failure: { cause: unknown } | null;
}

export interface LanguageSource {
  storage(): Pick<Storage, "getItem">;
}

export function parseLanguage(raw: string): Lang | null {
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
  if (at === ENGLISH_OF_1_1_0) return "en";
  return LANGS.find((l) => l === at) ?? null;
}

export function bootLanguage(source: LanguageSource | null): Boot {
  const english: Boot = { lang: "en", unreadable: false, failure: null };
  if (source === null) return english;
  try {
    const raw = source.storage().getItem(LANGUAGE_KEY);
    if (raw === null) return english;
    const lang = parseLanguage(raw);
    return lang === null ? { ...english, unreadable: true } : { ...english, lang };
  } catch (cause) {
    return { ...english, failure: { cause } };
  }
}
