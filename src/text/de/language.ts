import type { LanguageText } from "../en/language";
import { ended } from "./words";

export const language: LanguageText = {
  unreadable: "Die gespeicherte Sprache konnte nicht gelesen werden; WebBoard startet auf Englisch.",
  failed: (why) => `WebBoard konnte nicht starten: Die Spracheinstellung konnte nicht geladen werden (${why}).`,
  kept: (why) => `Die Sprache wurde nicht geändert, weil WebBoard nicht alles speichern konnte: ${ended(why)}`,
  nativeKept: (why) => `Menüleiste und Dateidialoge bleiben in der bisherigen Sprache: ${ended(why)}`,
};
