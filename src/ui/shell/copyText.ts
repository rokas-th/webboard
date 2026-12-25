import { q } from "../../actions/copy";

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

export interface FailedHolidays {
  year: number;
  reason: string;
}

const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

export function yearsText(years: readonly number[]): string {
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

export const NEW_PLAN_TEXT = {
  button: "New plan…",
  creating: "Creating…",
  title: "New plan",
  empty: "Empty plan",
  fromTemplate: (name: string): string => `From template: ${name}`,
  fromPlan: (name: string): string => `From this plan: ${name}`,
} as const;

export const TEMPLATE_TEXT = {
  heading: "Templates",
  saveMenu: "Save as template…",
  saveTitle: "Save as template",
  saveConfirm: "Save",
  name: "Name",
  keeps:
    "A template keeps groups, tasks, lengths, order, links and notes. It leaves out people, progress and real dates; you pick a start date when you use it. It is kept on this device and is not in “Back up…”.",
  use: "New plan from this template",
  useConfirm: "Create",
  noDates: "This template has no dates, so there is no start to choose.",
  gone: "The template was deleted, so no plan was created.",
  rename: "Rename…",
  renameTitle: "Rename template",
  renameConfirm: "Rename",
  remove: "Delete template",
  retry: "Try again",
  startNew: "Start a new list",
  fileKept: "The old file is kept.",
  nameOf: (plan: string): string => `${plan} template`,
  useTitle: (name: string): string => `New plan from ${q(name)}`,
  useCommand: (name: string): string => `New plan from ${q(name)}…`,
  menuOf: (name: string): string => `Template menu for ${name}`,
  made: (plan: string): string => `Plan ${q(plan)} created from the template.`,
  saved: (name: string): string => `Template ${q(name)} saved.`,
  deleted: (name: string): string => `Template ${q(name)} deleted. No plan was changed.`,
  planClosed: (name: string): string => `${q(name)} is no longer open, so no template was saved.`,
} as const;
