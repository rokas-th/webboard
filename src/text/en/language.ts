import type { Widen } from "../widen";

export const language = {
  unreadable: "The saved language could not be read; WebBoard follows the system.",
  failed: (why: string): string => `WebBoard could not start: its language setting could not be loaded (${why}).`,
  kept: (why: string): string => `The language was not changed, because WebBoard could not save everything: ${why}`,
  nativeKept: (why: string): string => `The menu bar and the file dialogs kept their language: ${why}`,
} as const;

export type LanguageText = Widen<typeof language>;
