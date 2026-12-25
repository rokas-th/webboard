import type { LinkType } from "../../domain/model";
import type { Widen } from "../widen";
import { quoted as q, workingDays } from "./words";

const early: Readonly<Record<LinkType, (pred: string) => string>> = {
  FS: (pred) => `Started before ${pred} finished`,
  SS: (pred) => `Started before ${pred} started`,
  FF: (pred) => `Finished before ${pred} finished`,
  SF: (pred) => `Finished before ${pred} started`,
};

export const timeline = {
  today: "TODAY",
  task: "Task",
  daysHead: "Days",
  hideOutline: "Hide the outline",
  showOutline: "Show the outline",
  resizeOutline: "Resize the outline",
  noHolidays: (year: number): string => `No holiday data for ${year} — dates use weekdays and closures`,
  week: (week: number, day: number): string => `W${week} · ${day}`,
  rows: "Plan rows",
  collapse: (group: string): string => `Collapse ${group}`,
  expand: (group: string): string => `Expand ${group}`,
  days: (n: number): string => `${n}d`,
  early: (type: LinkType, pred: string): string => early[type](q(pred)),
  milestone: (name: string, day: string): string => `${name} · ${day}`,
  bar: (name: string, from: string, to: string, days: number): string => `${name} · ${from} – ${to} · ${workingDays(days)}`,
  tooEarly: "starts before its predecessor allows",
  late: "late",
  slip: (days: number): string => `${days > 0 ? "+" : ""}${days}d vs baseline`,
  done: "done",
  progress: (percent: number): string => `${percent}%`,
  moves: (n: number): string => `moves ${n}`,
} as const;

export type TimelineText = Widen<typeof timeline>;
