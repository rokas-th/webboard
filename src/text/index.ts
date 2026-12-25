import { de } from "./de";
import { en, type Text } from "./en";
import { bootLanguage, type Boot } from "./lang";

export type { Text } from "./en";

export const BOOT: Boot = bootLanguage(typeof window === "undefined" ? null : { storage: () => window.localStorage, languages: window.navigator.languages });

export const T: Text = BOOT.lang === "de" ? de : en;

export const OTHER: Text = BOOT.lang === "de" ? en : de;
