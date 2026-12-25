import { useRef, useState } from "react";
import { Sheet } from "../common/Sheet";
import { FilterNotes } from "../filter/FilterNotes";
import { MoreParts, OthersRadios, ValueTicks, WhenRadios } from "../filter/FilterParts";
import { NoneFits } from "../filter/NoneFits";
import { ALL_TASKS, CLEAR, DATES, FILTER, filterButton, OTHER_TASKS, PERSON, SAVE_AS_VIEW, shortTasksText, STEP, tasksText } from "../filter/text";
import { useFilterEdit, type Filtered } from "../filter/useFiltered";
import { partsInUse } from "../filter/values";
import { ViewName } from "../filter/ViewName";
import { ViewRows } from "../filter/ViewRows";
import { useFocusAfterSave, useViewEdit, type TabPatch } from "../filter/views";
import { SelectButton, type SelectMode } from "../pick/SelectButton";
import { useUiValue } from "../state";
import { phoneViewPatch } from "./views";

const phoneTab: TabPatch = (from, to) => phoneViewPatch(from, to) ?? {};

export function PhoneFilter({ filtered, select }: { filtered: Filtered; select: SelectMode | null }) {
  const [open, setOpen] = useState(false);
  const parts = useRef<HTMLDivElement>(null);
  const { ui } = useUiValue();
  const edit = useFilterEdit(filtered);
  const views = useViewEdit(filtered, phoneTab);
  useFocusAfterSave(parts, views.savable);
  const { ctx, record, match, count } = filtered;
  if (count.total === 0) return null;

  const clear = (): void => {
    const first = parts.current?.querySelector("input");
    if (first === null || first === undefined) throw new Error("PhoneFilter: the sheet has nothing to focus");
    first.focus();
    edit.clear();
  };

  return (
    <>
      <div className="phone-filter">
        <span className="phone-filter-name">
          <ViewName name={views.active === null ? ALL_TASKS : views.active.name} changed={views.changed} />
        </span>
        <button type="button" className={match === null ? "tool-btn" : "tool-btn on"} data-filter="open" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          {filterButton(partsInUse(ctx, record.filter))}
        </button>
        {select !== null && <SelectButton {...select} />}
        {match !== null && (
          <span className="filter-count" role="status">
            {(select?.on === true ? shortTasksText : tasksText)(count.shown, count.total)}
          </span>
        )}
      </div>
      <FilterNotes filtered={filtered} />
      <Sheet open={open} title={FILTER} onClose={() => setOpen(false)}>
        <div ref={parts} className="filter-sheet">
          <ViewRows plan={ctx.view.plan.id} edit={views} root={parts} />
          <fieldset className="filter-part">
            <legend>{PERSON}</legend>
            <ValueTicks filtered={filtered} edit={edit} field="assignee" />
          </fieldset>
          <fieldset className="filter-part">
            <legend>{STEP}</legend>
            <ValueTicks filtered={filtered} edit={edit} field="step" />
          </fieldset>
          <fieldset className="filter-part">
            <legend>{DATES}</legend>
            <WhenRadios filtered={filtered} edit={edit} />
          </fieldset>
          <MoreParts filtered={filtered} edit={edit} />
          {ui.view === "timeline" && (
            <fieldset className="filter-part">
              <legend>{OTHER_TASKS}</legend>
              <OthersRadios filtered={filtered} edit={edit} />
            </fieldset>
          )}
          {match !== null && (
            <div className="actions">
              <button type="button" className="button-small" data-filter="clear" onClick={clear}>
                {CLEAR}
              </button>
              {views.savable && (
                <button type="button" className="button-small save-view" data-filter="save" aria-haspopup="dialog" onClick={views.ask}>
                  {SAVE_AS_VIEW}
                </button>
              )}
            </div>
          )}
        </div>
      </Sheet>
    </>
  );
}

export function PhoneNoneFits({ filtered }: { filtered: Filtered }) {
  const edit = useFilterEdit(filtered);
  const clear = (): void => {
    const button = document.querySelector<HTMLElement>('.phone-filter [data-filter="open"]');
    if (button === null) throw new Error("PhoneFilter: no Filter button to focus");
    button.focus();
    edit.clear();
  };
  return <NoneFits onClear={clear} />;
}
