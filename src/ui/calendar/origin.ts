import type { ListedDay, RegionRef } from "../../domain/calendar";
import { T } from "../../text";

const TEXT = T.calendar.origin;

const scoped = (label: string, scope: string | null): string => (scope === null ? label : `${label} · ${scope}`);

export function originLabel(day: ListedDay, region: RegionRef | null, scope: string | null): string {
  switch (day.kind) {
    case "added":
      return TEXT.added;
    case "closure":
      return TEXT.closure;
    case "public":
    case "optional":
    case "half":
      if (region === null) throw new Error(`A fetched day on ${day.date} needs a holiday region`);
      return scoped(day.kind === "public" ? TEXT.public(region, day.tuned) : TEXT[day.kind](day.counted || day.tuned), scope);
  }
}
