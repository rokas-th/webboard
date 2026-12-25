import type { RegionRef } from "../../domain/calendar";
import type { Widen } from "../widen";

export type Division = Extract<RegionRef, { src: "govuk" }>["division"];

const divisions: Readonly<Record<Division, string>> = {
  "england-and-wales": "England and Wales",
  scotland: "Scotland",
  "northern-ireland": "Northern Ireland",
};

const noRegion = "No holiday region";

const official = (region: RegionRef): string => {
  switch (region.src) {
    case "openholidays":
      return "Official · OpenHolidays";
    case "govuk":
      return "Official · GOV.UK";
    case "opm":
      return "Official · US OPM";
    case "ics":
      return `From ${region.name}`;
  }
};

const region = (r: RegionRef): string => {
  switch (r.src) {
    case "openholidays":
      return r.subdivision ?? r.country;
    case "govuk":
      return divisions[r.division];
    case "opm":
      return "US federal (OPM)";
    case "ics":
      return `“${r.name}”`;
  }
};

const closures = (n: number): string => (n === 0 ? "no closures" : n === 1 ? "1 closure" : `${n} closures`);

const impact = (endsChanged: number, movedLater: number): string => {
  if (endsChanged === 0 && movedLater === 0) return "Applying changes no dates in this plan.";
  const ends = `Applying changes the end date of ${endsChanged} ${endsChanged === 1 ? "item" : "items"}`;
  const moves = movedLater === 0 ? "" : `; ${movedLater} ${movedLater === 1 ? "moves" : "move"} later to keep ${movedLater === 1 ? "its" : "their"} dependencies`;
  return `${ends}${moves}. Done items keep their dates, and nothing moves earlier on its own.`;
};

export const calendar = {
  title: (plan: string): string => `Calendar · ${plan}`,
  discardAsk: "Discard calendar changes?",
  discardWhy: "Your calendar changes are not applied yet.",
  discard: "Discard changes",
  review: "Review changes…",
  reviewTitle: "Review changes",
  apply: "Apply",
  cancel: "Cancel",
  retry: "Try again",
  load: "Load",
  impact,
  summary: (of: RegionRef | null, workdays: string, closed: number): string => `${of === null ? noRegion : region(of)} · ${workdays} · ${closures(closed)}`,
  regionHead: "Region",
  workdays: "Working days",
  noWorkday: "A calendar needs at least one working day.",
  closure: {
    head: "Closures",
    none: "None. Add company closures, holidays you take as a team, or a release freeze.",
    remove: (name: string): string => `Remove ${name}`,
    name: "Day off name",
    nameExample: "Name, e.g. Team offsite",
    first: "First day",
    last: "Last day",
    add: "Add a day off",
    incomplete: "A day off needs a name and a first day.",
    lastNoDate: "The last day is not a date.",
    lastTooEarly: "The last day is before the first day.",
  },
  notice: {
    loading: (year: number): string => `Holidays for ${year} loading`,
    notLoaded: (year: number): string => `Holidays for ${year} not loaded — load`,
    ready: (year: number): string => `Holidays for ${year} ready — review`,
    changed: (days: number, year: number): string => `${days} ${days === 1 ? "day" : "days"} changed in the official calendar for ${year}`,
    retry: (year: number): string => `Holidays for ${year} not loaded — retry`,
    notAvailable: (year: number): string => `Holidays for ${year} not available — open calendar`,
    failed: (year: number): string => `Holidays for ${year} not loaded — open calendar`,
    notChecked: (year: number): string => `Holidays for ${year} not checked — retry`,
    tried: (why: string, time: string): string => `${why} Tried ${time}.`,
    lastFetched: (why: string, day: string): string => `${why} Last fetched ${day}.`,
  },
  days: {
    title: "Days off and holidays",
    span: (from: string, to: string): string => `Days off and holidays, ${from} – ${to}`,
    loading: (year: number): string => `${year} · loading…`,
    notLoaded: (year: number): string => `${year} · not loaded — dates use weekdays and closures`,
    tried: (time: string): string => `Tried ${time}`,
    none: "Nothing listed in this span.",
    work: "Work this day",
    off: "Count as a day off",
    remove: "Remove",
  },
  origin: {
    added: "Added by you",
    closure: "Closure",
    public: (from: RegionRef, worked: boolean): string => (worked ? `${official(from)} — you work this day` : official(from)),
    optional: (on: boolean): string => (on ? "Optional, turned on" : "Optional"),
    half: (on: boolean): string => (on ? "Half day, turned on" : "Half day"),
  },
  region: {
    none: noRegion,
    name: region,
    now: (r: RegionRef | null): string => (r === null ? noRegion : `Region: ${region(r)}`),
    source: "Holiday source",
    sources: { none: noRegion, openholidays: "OpenHolidays", govuk: "GOV.UK", opm: "US federal (OPM)", ics: "Calendar link (ICS)" },
    country: "Country",
    countryChoose: "Choose a country…",
    countriesLoading: "Loading countries…",
    subdivision: "Subdivision",
    subdivisionChoose: "Choose a region…",
    subdivisionsLoading: "Loading regions…",
    whole: "Whole country",
    division: "Division",
    divisionChoose: "Choose a division…",
    link: "Calendar link",
    linkExample: "https://…",
    linkName: "Calendar name",
    linkNameExample: "Name, e.g. Company holidays",
    linkIncomplete: "A calendar link needs a web address and a name.",
    linkLoading: "Loading the calendar…",
    linkEvents: "Calendar events",
  },
} as const;

export type CalendarText = Widen<typeof calendar>;
