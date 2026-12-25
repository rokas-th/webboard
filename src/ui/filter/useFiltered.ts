import { useMemo } from "react";
import type { PlanId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { toast } from "../../design/ui/Toast";
import { meFor } from "../device";
import { useDevice } from "../DeviceProvider";
import type { RowContext } from "../list/columns";
import { mineLine, type MineLine } from "../list/MineNote";
import type { Matcher } from "../search/match";
import { useUiValue } from "../state";
import { BLANK_FILTER, filterCount, filterMatcher, toggleValue, type FilterValue, type Only, type Others, type PlanFilter, type When } from "./filter";
import { filterContext, type Viewer } from "./show";
import { useFilter, writeFilter, type FilterRecord } from "./store";
import { noMatchInFilterText, noMatchText, NONE_FITS, VALUE_LIMIT } from "./text";
import { namesRemoved } from "./values";

export interface Filtered {
  ctx: RowContext;
  record: FilterRecord;
  match: Matcher | null;
  count: { shown: number; total: number };
  removed: boolean;
  mine: MineLine | null;
  empty: boolean;
}

const filteredOf = (view: PlanView, record: FilterRecord, { me, week }: Viewer): Filtered => {
  const ctx = filterContext(view, me);
  const match = filterMatcher(ctx, record.filter, week);
  const count = filterCount(ctx, match ?? (() => true));
  return {
    ctx,
    record,
    match,
    count,
    removed: namesRemoved(ctx, record.filter),
    mine: mineLine(record.filter.only, ctx.me),
    empty: match !== null && count.total > 0 && count.shown === 0 && ![...ctx.ghosts].some(match),
  };
};

export const noTaskFits = ({ match, count }: Filtered): boolean => match !== null && count.total > 0 && count.shown === 0;

export function useFiltered(view: PlanView): Filtered;
export function useFiltered(view: PlanView | null): Filtered | null;
export function useFiltered(view: PlanView | null): Filtered | null {
  const { prefs } = useDevice();
  const record = useFilter(view === null ? null : view.plan.id);
  const me = view === null ? null : meFor(prefs, view.plan.id);
  const week = prefs.week;
  return useMemo(() => (view === null ? null : filteredOf(view, record, { me, week })), [view, record, me, week]);
}

export function useViewer(plan: PlanId): Viewer {
  const { prefs } = useDevice();
  return { me: meFor(prefs, plan), week: prefs.week };
}

export function emptyListText({ match, empty }: Filtered, planText: string, tasks: number, rows: number, query: string): string | null {
  if (rows > 0) return null;
  if (tasks === 0) return planText;
  if (empty) return NONE_FITS;
  return match === null ? noMatchText(query) : noMatchInFilterText(query);
}

export interface FilterEdit {
  toggle(value: FilterValue): void;
  when(when: When): void;
  only(only: Only): void;
  others(others: Others): void;
  clear(): void;
}

export function useFilterEdit({ ctx, record }: Filtered): FilterEdit {
  const { setUi } = useUiValue();
  const write = (filter: PlanFilter): void => {
    writeFilter(window.localStorage, ctx.view.plan.id, { ...record, filter });
    setUi({ kept: null });
  };
  return {
    toggle: (value) => {
      const next = toggleValue(record.filter, value);
      if (next === null) toast(VALUE_LIMIT, "bad");
      else write(next);
    },
    when: (when) => write({ ...record.filter, when }),
    only: (only) => write({ ...record.filter, only }),
    others: (others) => writeFilter(window.localStorage, ctx.view.plan.id, { ...record, others }),
    clear: () => {
      writeFilter(window.localStorage, ctx.view.plan.id, { ...record, filter: BLANK_FILTER, view: null });
      setUi({ kept: null });
    },
  };
}
