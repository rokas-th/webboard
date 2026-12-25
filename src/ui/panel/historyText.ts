import type { Preview } from "../../actions/intents";
import { fmtShort, localToday, type DateStyle, type IsoDate } from "../../domain/dates";
import { T } from "../../text";

const two = (n: number): string => String(n).padStart(2, "0");

export function historyTime(at: number, today: IsoDate, style: DateStyle): string {
  const when = new Date(at);
  const time = `${two(when.getHours())}:${two(when.getMinutes())}`;
  const day = localToday(when);
  return day === today ? time : `${fmtShort(day, style)} ${time}`;
}

export const revertImpact = (p: { itemsChanged: number; movedLater: number }): string => T.panel.history.impact(p.itemsChanged, p.movedLater);

export const labelText = (lbl: string): string => T.actions.label.recorded(lbl);

export function revertText(lbl: string, p: Preview): readonly string[] {
  return [labelText(lbl), revertImpact(p), ...p.kept];
}
