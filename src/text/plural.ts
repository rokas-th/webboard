import type { Lang } from "./lang";

export const LOCALE = { en: "en-GB", de: "de-CH" } as const;

const RULES: Readonly<Record<Lang, Intl.PluralRules>> = { en: new Intl.PluralRules(LOCALE.en), de: new Intl.PluralRules(LOCALE.de) };

const AND: Readonly<Record<Lang, string>> = { en: "and", de: "und" };

const UP_TO: Readonly<Record<Lang, string>> = { en: "to", de: "bis" };

export function plural(lang: Lang, n: number, forms: { one: string; other: string }): string {
  const form = RULES[lang].select(n);
  if (form !== "one" && form !== "other") throw new Error(`No text for the plural form ${form} in ${lang}`);
  return forms[form];
}

export const num = (lang: Lang, n: number): string => n.toLocaleString(LOCALE[lang]);

export const list = (lang: Lang, parts: readonly string[]): string =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} ${AND[lang]} ${parts[parts.length - 1]}`;

export function years(lang: Lang, all: readonly number[]): string {
  const sorted = [...new Set(all)].sort((a, b) => a - b);
  const starts = sorted.filter((y) => !sorted.includes(y - 1));
  const ends = sorted.filter((y) => !sorted.includes(y + 1));
  return list(
    lang,
    starts.flatMap((from, i) => (ends[i] - from > 1 ? [`${from} ${UP_TO[lang]} ${ends[i]}`] : from === ends[i] ? [`${from}`] : [`${from}`, `${ends[i]}`])),
  );
}
