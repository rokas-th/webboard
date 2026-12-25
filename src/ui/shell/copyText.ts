import { q } from "../../actions/copy";

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

export interface FailedHolidays {
  year: number;
  reason: string;
}

const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

function yearsText(years: readonly number[]): string {
  const sorted = [...new Set(years)].sort((a, b) => a - b);
  const starts = sorted.filter((y) => !sorted.includes(y - 1));
  const ends = sorted.filter((y) => !sorted.includes(y + 1));
  return listed(starts.flatMap((from, i) => (ends[i] - from > 1 ? [`${from} to ${ends[i]}`] : from === ends[i] ? [`${from}`] : [`${from}`, `${ends[i]}`])));
}

function reasonsText(failed: readonly FailedHolidays[]): string {
  const parts = failed.map(({ year, reason }) => {
    const whole = sentence(reason);
    const tail = `not ${year}.`;
    return whole.endsWith(` ${tail}`) ? { year, text: whole.slice(0, -tail.length), namesYear: true } : { year, text: whole, namesYear: false };
  });
  const said = parts.map((p) => (p.namesYear ? `${p.text}not ${yearsText(parts.filter((o) => o.namesYear && o.text === p.text).map((o) => o.year))}.` : p.text));
  return [...new Set(said)].join(" ");
}

export const COPY_TEXT = {
  menu: "Duplicate plan…",
  emptyPlan: "This plan is empty",
  title: "Duplicate plan",
  name: "Name",
  start: "Starts on",
  takeAlong: "Take along",
  people: "People and who is assigned",
  notes: "Notes",
  progress: "Progress (steps stay as they are)",
  notCopied: "History, baselines, Trash and sharing are not copied.",
  confirm: "Duplicate",
  retry: "Try again",
  noDates: "This plan has no dates, so there is no start to choose.",
  openChoices: "This plan has open choices. The copy takes the version shown now.",
  nameOf: (plan: string): string => `${plan} copy`,
  range: (from: string, to: string): string => `The new plan runs from ${from} to ${to}. Task lengths in working days stay the same.`,
  loading: (years: readonly number[]): string => `Loading holidays for ${years.join(", ")}…`,
  yearsFailed: (failed: readonly FailedHolidays[]): string => `Holidays for ${yearsText(failed.map((f) => f.year))} could not be loaded: ${reasonsText(failed)} The dates are worked out without them.`,
  made: (name: string): string => `Plan ${q(name)} created.`,
  closed: (name: string): string => `${q(name)} is no longer open, so nothing was copied.`,
} as const;
