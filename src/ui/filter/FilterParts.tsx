import { useId, useRef } from "react";
import type { MeState } from "../../domain/me";
import { mineTitle } from "../people/text";
import { ONLIES, OTHERS, sameValue, WHENS, type FilterField, type Only } from "./filter";
import { MORE_TITLES, ONLY_HINTS, ONLY_LABELS, OTHERS_ARE, OTHERS_ENDINGS, OTHERS_IN_TIMELINE, OTHERS_LABELS, SHOW, WHEN_LABELS } from "./text";
import type { Filtered, FilterEdit } from "./useFiltered";
import { choicesOf, type Choice } from "./values";

export interface PartProps {
  filtered: Filtered;
  edit: FilterEdit;
}

export function ValueTicks(p: PartProps & { field: FilterField }) {
  const list = useRef<HTMLUListElement>(null);
  const { ctx, record } = p.filtered;
  const flip = (choice: Choice): void => {
    if (choice.removed) {
      const first = list.current?.querySelector("input");
      if (first === null || first === undefined) throw new Error(`Filter: no first ${p.field} to focus`);
      first.focus();
    }
    p.edit.toggle(choice.value);
  };
  return (
    <ul ref={list} className="filter-list">
      {choicesOf(ctx, record.filter, p.field).map((choice) => (
        <li key={choice.value.v ?? ""}>
          <label className={choice.removed ? "filter-row removed" : "filter-row"}>
            <input type="checkbox" checked={record.filter.values.some((x) => sameValue(x, choice.value))} onChange={() => flip(choice)} />
            <span className="filter-row-text">{choice.label}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const onlyHint = (only: Only, me: MeState): string | undefined => (only === "mine" && me.kind === "live" ? mineTitle(me.person.name) : (ONLY_HINTS[only] ?? undefined));

function OnlyRadios({ filtered, edit }: PartProps) {
  const name = useId();
  const { ctx, record } = filtered;
  const offered = ONLIES.filter((only) => only !== "mine" || ctx.me.kind !== "none" || record.filter.only === "mine");
  return (
    <ul className="filter-list">
      {offered.map((only) => (
        <li key={only}>
          <label className="filter-row" title={onlyHint(only, ctx.me)}>
            <input type="radio" name={name} checked={record.filter.only === only} onChange={() => edit.only(only)} />
            <span className="filter-row-text">{ONLY_LABELS[only]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function WhenRadios({ filtered, edit }: PartProps) {
  const name = useId();
  return (
    <ul className="filter-list">
      {WHENS.map((when) => (
        <li key={when}>
          <label className="filter-row">
            <input type="radio" name={name} checked={filtered.record.filter.when === when} onChange={() => edit.when(when)} />
            <span className="filter-row-text">{WHEN_LABELS[when]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function OthersRadios({ filtered, edit }: PartProps) {
  const name = useId();
  return (
    <ul className="filter-list">
      {OTHERS.map((others) => (
        <li key={others}>
          <label className="filter-row">
            <input type="radio" name={name} checked={filtered.record.others === others} onChange={() => edit.others(others)} />
            <span className="filter-row-text">{OTHERS_LABELS[others]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function OthersSwitch({ filtered, edit }: PartProps) {
  return (
    <div className="filter-others">
      <span>{OTHERS_ARE}</span>
      <div className="seg" role="group" aria-label={OTHERS_IN_TIMELINE}>
        {OTHERS.map((others) => {
          const on = filtered.record.others === others;
          return (
            <button key={others} type="button" className={on ? "active" : undefined} aria-pressed={on} data-others={others} onClick={() => edit.others(others)}>
              {OTHERS_ENDINGS[others]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MoreParts(p: PartProps) {
  return (
    <>
      <fieldset className="filter-part">
        <legend>{SHOW}</legend>
        <OnlyRadios {...p} />
      </fieldset>
      <fieldset className="filter-part">
        <legend>{MORE_TITLES.kind}</legend>
        <ValueTicks {...p} field="kind" />
      </fieldset>
      <fieldset className="filter-part">
        <legend>{MORE_TITLES.group}</legend>
        <ValueTicks {...p} field="group" />
      </fieldset>
    </>
  );
}
