import { useEffect, type RefObject } from "react";
import type { SavedView } from "./store";
import { ALL_TASKS, VIEWS } from "./text";
import { ViewMenu } from "./ViewMenu";
import { ViewName } from "./ViewName";
import { activeButton, type ViewEdit } from "./views";

export function ViewsBar({ edit, root }: { edit: ViewEdit; root: RefObject<HTMLDivElement | null> }) {
  const { views, active, changed } = edit;
  const id = active === null ? "" : active.id;
  useEffect(() => {
    if (root.current !== null) activeButton(root.current).scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [root, id]);

  const button = (view: SavedView | null) => {
    const key = view === null ? "" : view.id;
    const on = key === id;
    return (
      <button key={key} type="button" className="view-btn" data-view-id={key} aria-pressed={on} onClick={() => edit.show(view)}>
        <ViewName name={view === null ? ALL_TASKS : view.name} changed={on && changed} />
      </button>
    );
  };

  return (
    <div ref={root} className="views-bar" role="group" aria-label={VIEWS}>
      <span className="filter-title" aria-hidden="true">
        {VIEWS}
      </span>
      <div className="views-row">
        {button(null)}
        {views.map(button)}
      </div>
      <ViewMenu edit={edit} root={root} className="tool-btn view-more" />
    </div>
  );
}
