import type { LanguageWorld } from "../ui/language";

const unexpected = (what: string) => (): never => {
  throw new Error(`This test does not change the language, but it asked to ${what}`);
};

export const NO_LANGUAGE: LanguageWorld = { flush: unexpected("flush"), settingsError: unexpected("read the settings error"), reload: unexpected("reload") };
