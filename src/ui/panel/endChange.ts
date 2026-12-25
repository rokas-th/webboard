import type { Intent } from "../../actions/intents";
import type { WorkCalendar } from "../../domain/calendar";
import { fmtNear, toDay, toIso, type DateStyle, type IsoDate } from "../../domain/dates";
import type { ItemId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { endBeforeStart, endOnDayOff } from "../copy";

export type EndChange = { k: "write"; intent: Intent } | { k: "refused"; message: string };

export function endChange(view: PlanView, cal: WorkCalendar, item: ItemId, next: IsoDate, style: DateStyle): EndChange {
  const start = view.derived.start.get(item);
  if (start === undefined) throw new Error(`endChange: scheduled item ${item} has no derived start`);
  const day = toDay(next);
  if (day < start) return { k: "refused", message: endBeforeStart(fmtNear(toIso(start), view.today, style)) };
  if (!cal.isWork(day)) return { k: "refused", message: endOnDayOff(fmtNear(next, view.today, style)) };
  return { k: "write", intent: { t: "resize", item, dur: cal.workBetween(start, day) } };
}
