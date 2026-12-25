import type { LogDate } from "../../domain/logDate";
import { fmtFull, fmtShort, type DateStyle } from "../../domain/dates";
import type { StepColour } from "../../domain/model";
import { names as english } from "../en/names";
import { num, plural } from "../plural";
import { names } from "./names";

const MINUS = "−";

const SYSTEM: DateStyle = { format: "system", order: "dm-de" };

const LEAP_YEAR = 2000;

const STEP_NAMES: ReadonlyMap<string, string> = new Map([
  [english.virtualStep.now, names.virtualStep.now],
  [english.virtualStep.next, names.virtualStep.next],
  [english.virtualStep.later, names.virtualStep.later],
  [english.virtualStep.done, names.virtualStep.done],
]);

const two = (n: number): string => String(n).padStart(2, "0");

export const amount = (n: number): string => `${n < 0 ? MINUS : ""}${num("de", Math.abs(n))}`;

export const signed = (n: number): string => `${n < 0 ? "" : "+"}${amount(n)}`;

export const count = (n: number, one: string, other: string): string => `${amount(n)} ${plural("de", Math.abs(n), { one, other })}`;

export const quoted = (name: string): string => `«${name}»`;

export const link = (from: string, to: string): string => `${quoted(from)} → ${quoted(to)}`;

export const items = (n: number): string => count(n, "Eintrag", "Einträge");

export const itemsDative = (n: number): string => count(n, "Eintrag", "Einträgen");

export const tasks = (n: number): string => count(n, "Aufgabe", "Aufgaben");

export const workingDays = (n: number): string => count(n, "Arbeitstag", "Arbeitstage");

export const conflicts = (n: number): string => count(n, "Konflikt", "Konflikte");

export const changes = (n: number): string => count(n, "Änderung", "Änderungen");

export const pending = (n: number): string => `${changes(n)} ausstehend`;

export const movedLater = (n: number): string => `${amount(n)} ${plural("de", n, { one: "wird", other: "werden" })} nach hinten verschoben`;

export const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export const ended = (text: string): string => (/[.!?…]\)?$/.test(text) ? text : `${text}.`);

export const dayText = ({ y, m, d }: LogDate): string => {
  const iso = `${String(y ?? LEAP_YEAR).padStart(4, "0")}-${two(m)}-${two(d)}`;
  return y === null ? fmtShort(iso, SYSTEM) : fmtFull(iso, SYSTEM);
};

export const stepName = (stored: string): string => STEP_NAMES.get(stored) ?? stored;

export const colours: Readonly<Record<StepColour, string>> = {
  cyan: "Cyan",
  violet: "Violett",
  magenta: "Magenta",
  lime: "Limette",
  amber: "Bernstein",
  coral: "Koralle",
  sky: "Himmelblau",
  slate: "Schiefer",
  orchid: "Orchidee",
};
