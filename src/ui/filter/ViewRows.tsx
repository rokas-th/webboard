import type { RefObject } from "react";
import type { SavedView } from "./store";
import { ALL_TASKS, CHOSEN, VIEWS } from "./text";
import { ViewMenu } from "./ViewMenu";
import { ViewName } from "./ViewName";
import { ViewsTrouble } from "./ViewsTrouble";
import type { ViewEdit } from "./views";
import type { PlanId } from "../../domain/model";

export function ViewRows({ plan, edit, root }: { plan: PlanId; edit: ViewEdit; root: RefObject<HTMLElement | null> }) {
  const { views, active, changed } = edit;
  const id = active === null ? "" : active.id;

  const row = (view: SavedView | null) => {
    const key = view === null ? "" : view.id;
    const on = key === id;
    return (
      <li key={key} className="view-row">
        <button type="button" className="filter-row filter-when" data-view-id={key} aria-pressed={on} onClick={() => edit.show(view)}>
          <span className="filter-check" aria-hidden="true">
            {on ? CHOSEN : ""}
          </span>
          <span className="filter-row-text">
            <ViewName name={view === null ? ALL_TASKS : view.name} changed={on && changed} />
          </span>
        </button>
        {on && <ViewMenu edit={edit} root={root} className="button-small view-more" />}
      </li>
    );
  };

  return (
    <fieldset className="filter-part">
      <legend>{VIEWS}</legend>
      <ul className="filter-list">
        {row(null)}
        {views.map(row)}
      </ul>
      <ViewsTrouble plan={plan} read={edit.read} root={root} frame="sheet" />
    </fieldset>
  );
}
