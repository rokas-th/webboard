import { T } from "../../text";
import { years as yearList } from "../../text/plural";

export interface FailedHolidays {
  year: number;
  reason: string;
}

const sentence = (text: string): string => (/[.!?…]\)?$/.test(text) ? text : `${text}.`);

const namedYear = (reason: string, year: number): { head: string; tail: string } | null => {
  const named = `not ${year}`;
  const at = reason.lastIndexOf(` ${named}`) + 1;
  const tail = reason.slice(at + named.length);
  return at > 0 && /^[.)]+$/.test(tail) ? { head: reason.slice(0, at), tail } : null;
};

function reasonsText(failed: readonly FailedHolidays[]): string {
  const parts = failed.map(({ year, reason }) => {
    const whole = sentence(reason);
    return { year, whole, named: namedYear(whole, year) };
  });
  const said = parts.map(({ whole, named }) => {
    if (named === null) return whole;
    const alike = parts.filter((o) => o.named !== null && o.named.head === named.head && o.named.tail === named.tail);
    return `${named.head}not ${yearList("en", alike.map((o) => o.year))}${named.tail}`;
  });
  return [...new Set(said)].join(" ");
}

export const COPY_TEXT = {
  ...T.plans.copy,
  retry: T.common.tryAgain,
  nameOf: T.names.copyOf,
  yearsFailed: (failed: readonly FailedHolidays[]): string => T.plans.copy.yearsFailed(failed.map((f) => f.year), reasonsText(failed)),
};

export const NEW_PLAN_TEXT = T.plans.create;

export const TEMPLATE_TEXT = { ...T.plans.templates, retry: T.common.tryAgain, nameOf: T.names.templateOf };
