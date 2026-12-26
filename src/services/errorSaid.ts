import { readPlatform } from "../platform";
import { BOOT, T } from "../text";
import { AppError, WordedError, type Said } from "./appError";

export const saidPlainly = (text: string): Said => ({ text, detail: null });

export const saidFor = (text: string, original: string): Said => ({ text, detail: BOOT.lang === "en" || text.includes(original) ? null : original });

const TOO_OLD: readonly string[] = ["sync.update_required", "share.update_required"];

export const saidBy = (code: string, message: string, words: (code: string, message: string) => string): Said =>
  TOO_OLD.includes(code) ? saidPlainly(T.errors.updateRequired[readPlatform(window).updates]) : saidFor(words(code, message), message);

export const codeSaid = (code: string, message: string): Said => saidBy(code, message, T.errors.byCode);

export function errorSaid(e: unknown): Said {
  if (e instanceof WordedError) return e.said;
  if (e instanceof AppError) return codeSaid(e.code, e.message);
  return saidPlainly(e instanceof Error ? e.message : String(e));
}

export const saidWhole = ({ text, detail }: Said): string => (detail === null ? text : T.errors.whole(text, detail));

export const errorWhole = (e: unknown): string => saidWhole(errorSaid(e));

export function wordedAround(code: string, say: (why: string) => string, inner: unknown): WordedError {
  const { text, detail } = errorSaid(inner);
  return new WordedError(code, { text: say(text), detail }, inner);
}
