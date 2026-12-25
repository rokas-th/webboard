import type { LogDate } from "../../domain/logDate";
import type { SideDevice } from "../../plan/side";
import { dayText, items, quoted as q } from "./words";

export const unnamedDevice = (id: string): string => `Gerät ${id}`;

export const devices = (of: readonly SideDevice[]): string => of.map((d) => `${d.name ?? unnamedDevice(d.id.slice(0, 4))}${d.earlier ? " (frühere Kopie)" : ""}`).join(" + ");

export function starts(item: string, start: LogDate | null, moves: number): string {
  const head = start === null ? `${q(item)} ohne Start` : `${q(item)} ab ${dayText(start)} eingeplant`;
  if (moves === 0) return head;
  return `${head}, ${items(moves)} ${moves === 1 ? "verschiebt" : "verschieben"} sich`;
}
