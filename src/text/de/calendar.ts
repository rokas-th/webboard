import type { RegionRef } from "../../domain/calendar";
import type { CalendarText, Division } from "../en/calendar";
import { amount, count, itemsDative, movedLater, quoted as q } from "./words";

const divisions: Readonly<Record<Division, string>> = {
  "england-and-wales": "England und Wales",
  scotland: "Schottland",
  "northern-ireland": "Nordirland",
};

const noRegion = "Keine Feiertagsregion";

const opm = "US-Bundesfeiertage (OPM)";

const official = (region: RegionRef): string => {
  switch (region.src) {
    case "openholidays":
      return "Offiziell · OpenHolidays";
    case "govuk":
      return "Offiziell · GOV.UK";
    case "opm":
      return "Offiziell · US OPM";
    case "ics":
      return `Aus ${q(region.name)}`;
  }
};

const region = (r: RegionRef): string => {
  switch (r.src) {
    case "openholidays":
      return r.subdivision ?? r.country;
    case "govuk":
      return divisions[r.division];
    case "opm":
      return opm;
    case "ics":
      return q(r.name);
  }
};

const impact = (endsChanged: number, later: number): string => {
  if (endsChanged === 0 && later === 0) return "Das Anwenden ändert keine Termine in diesem Plan.";
  const ends = `Das Anwenden ändert das Ende von ${itemsDative(endsChanged)}`;
  const moves = later === 0 ? "" : `; ${movedLater(later)}, damit ${later === 1 ? "seine" : "ihre"} Verknüpfungen weiter gelten`;
  return `${ends}${moves}. Erledigte Einträge behalten ihre Termine, und nichts wird von selbst nach vorne verschoben.`;
};

export const calendar: CalendarText = {
  title: (plan) => `Arbeitskalender · ${plan}`,
  discardAsk: "Änderungen am Arbeitskalender verwerfen?",
  discardWhy: "Ihre Änderungen am Arbeitskalender sind noch nicht angewendet.",
  discard: "Änderungen verwerfen",
  review: "Änderungen prüfen…",
  reviewTitle: "Änderungen prüfen",
  apply: "Anwenden",
  cancel: "Abbrechen",
  retry: "Erneut versuchen",
  load: "Laden",
  impact,
  summary: (of, workdays, closed) => `${of === null ? noRegion : region(of)} · ${workdays} · Betriebsferien: ${closed === 0 ? "keine" : amount(closed)}`,
  regionHead: "Region",
  workdays: "Arbeitstage",
  noWorkday: "Ein Arbeitskalender braucht mindestens einen Arbeitstag.",
  closure: {
    head: "Betriebsferien",
    none: "Keine. Fügen Sie Betriebsferien, gemeinsame freie Tage oder einen Release-Stopp hinzu.",
    remove: (name) => `${q(name)} entfernen`,
    name: "Name des freien Tags",
    nameExample: "Name, z. B. Team-Klausur",
    first: "Erster Tag",
    last: "Letzter Tag",
    add: "Freien Tag hinzufügen",
    incomplete: "Ein freier Tag braucht einen Namen und einen ersten Tag.",
    lastNoDate: "Der letzte Tag ist kein Datum.",
    lastTooEarly: "Der letzte Tag liegt vor dem ersten.",
  },
  notice: {
    loading: (year) => `Feiertage für ${year} werden geladen`,
    notLoaded: (year) => `Feiertage für ${year} nicht geladen – laden`,
    ready: (year) => `Feiertage für ${year} bereit – prüfen`,
    changed: (days, year) => `${count(days, "Tag", "Tage")} im offiziellen Kalender für ${year} geändert`,
    retry: (year) => `Feiertage für ${year} nicht geladen – erneut versuchen`,
    notAvailable: (year) => `Feiertage für ${year} nicht verfügbar – Arbeitskalender öffnen`,
    failed: (year) => `Feiertage für ${year} nicht geladen – Arbeitskalender öffnen`,
    notChecked: (year) => `Feiertage für ${year} nicht geprüft – erneut versuchen`,
    tried: (why, time) => `${why} Letzter Versuch: ${time}.`,
    lastFetched: (why, day) => `${why} Zuletzt geladen: ${day}.`,
  },
  days: {
    title: "Freie Tage und Feiertage",
    span: (from, to) => `Freie Tage und Feiertage, ${from} – ${to}`,
    loading: (year) => `${year} · wird geladen…`,
    notLoaded: (year) => `${year} · nicht geladen – Termine rechnen nur mit Wochentagen und Betriebsferien`,
    tried: (time) => `Letzter Versuch: ${time}`,
    none: "In diesem Zeitraum ist nichts aufgeführt.",
    work: "An diesem Tag arbeiten",
    off: "Als freien Tag zählen",
    remove: "Entfernen",
  },
  origin: {
    added: "Von Ihnen hinzugefügt",
    closure: "Betriebsferien",
    public: (from, worked) => (worked ? `${official(from)} – Sie arbeiten an diesem Tag` : official(from)),
    optional: (on) => (on ? "Optional, eingeschaltet" : "Optional"),
    half: (on) => (on ? "Halber Tag, eingeschaltet" : "Halber Tag"),
  },
  region: {
    none: noRegion,
    name: region,
    now: (r) => (r === null ? noRegion : `Region: ${region(r)}`),
    source: "Feiertagsquelle",
    sources: { none: noRegion, openholidays: "OpenHolidays", govuk: "GOV.UK", opm, ics: "Kalenderlink (ICS)" },
    country: "Land",
    countryChoose: "Land wählen…",
    countriesLoading: "Länder werden geladen…",
    subdivision: "Region im Land",
    subdivisionChoose: "Region wählen…",
    subdivisionsLoading: "Regionen werden geladen…",
    whole: "Ganzes Land",
    division: "Landesteil",
    divisionChoose: "Landesteil wählen…",
    link: "Kalenderlink",
    linkExample: "https://…",
    linkName: "Name des Kalenders",
    linkNameExample: "Name, z. B. Feiertage der Firma",
    linkIncomplete: "Ein Kalenderlink braucht eine Webadresse und einen Namen.",
    linkLoading: "Der Kalender wird geladen…",
    linkEvents: "Termine im Kalender",
  },
};
