import { fmtNear, fmtShort, toIso, weekday, type DateStyle, type Day, type IsoDate } from "../../domain/dates";
import { T } from "../../text";

const { weekdays, day } = T.dates;

export const dayLabel = (d: Day, style: DateStyle): string => day(weekdays[weekday(d) - 1], fmtShort(toIso(d), style));

export const dayLabelNear = (d: Day, today: IsoDate, style: DateStyle): string => day(weekdays[weekday(d) - 1], fmtNear(toIso(d), today, style));
