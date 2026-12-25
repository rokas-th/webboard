import type { PhoneText } from "../en/phone";
import { count, ended, pending } from "./words";

const viewsStay = "Die Ansichten bleiben am unteren Rand des Bildschirms.";

export const phone: PhoneText = {
  emptyPlan: "Noch keine Einträge. Fügen Sie einen mit «+» hinzu.",
  plan: "Plan",
  calendar: "Arbeitskalender",
  changeCalendar: "Arbeitskalender ändern…",
  file: "Datei",
  tabBar: {
    installFailed: (why) => `Die Tab-Leiste konnte nicht eingerichtet werden: ${ended(why)} ${viewsStay}`,
    setFailed: (why) => `Die Tab-Leiste folgt der App nicht mehr: ${ended(why)} ${viewsStay}`,
  },
  choice: { keep: "Behalten", showMoves: " · zeigen, was verschoben wird" },
  status: {
    title: "Status",
    noRegion: "Keine Feiertagsregion – Termine rechnen nur mit Wochentagen und Betriebsferien",
    chooseRegion: "Region wählen",
    receiving: (n) => `Wird empfangen… · ${pending(n)}`,
    choices: (n) => `${count(n, "offene Entscheidung", "offene Entscheidungen")} · Wählen…`,
    openChoices: "Offene Entscheidungen",
    more: (n) => ` · +${count(n, "weitere", "weitere")}`,
  },
};
