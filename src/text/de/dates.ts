import type { DatesText } from "../en/dates";

export const dates: DatesText = {
  months: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
  weekdays: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
  day: (weekday, date) => `${weekday} ${date}`,
};
