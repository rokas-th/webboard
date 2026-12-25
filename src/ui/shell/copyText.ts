import { q } from "../../actions/copy";

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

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
  yearFailed: (year: number, reason: string): string => `Holidays for ${year} could not be loaded: ${sentence(reason)} The dates are worked out without them.`,
  made: (name: string): string => `Plan ${q(name)} created.`,
  closed: (name: string): string => `${q(name)} is no longer open, so nothing was copied.`,
} as const;
