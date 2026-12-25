import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { inFlight } from "../../design/ui/inFlight";
import { usesNativeMenu } from "../../services/nativeMenu";
import type { Registry } from "../../store/registry";
import type { TemplateId } from "../../store/templates";
import { moved } from "../common/menu";
import { openingFocus } from "../common/openingFocus";
import { pointBelow, usePickMenu } from "../common/pickMenu";
import { PopUnder } from "../common/PopUnder";
import { NEW_PLAN_TEXT } from "./copyText";
import { templateList, useTemplates } from "./templateFlows";

export interface OpenPlanSource {
  name: string;
  onDuplicate(): void;
}

interface Row {
  id: string;
  title: string;
  run(): void;
}

const ROW = ".new-plan-row";

function NewPlanPopover(p: { anchor: HTMLElement; rows: readonly Row[]; onPick(row: Row): void; onClose(): void }) {
  const body = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = body.current;
    const first = root === null ? null : root.querySelector<HTMLElement>(ROW);
    if (root === null || first === null) throw new Error("New plan: the popover has no row to focus");
    openingFocus(root, first).focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      p.onClose();
      return;
    }
    const tab = e.key === "Tab";
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>(tab ? "button" : ROW)];
    const at = stops.findIndex((b) => b === document.activeElement);
    const to = moved(tab ? (e.shiftKey ? "ArrowUp" : "ArrowDown") : e.key, at, stops.length);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    stops[to].focus();
  };

  return (
    <PopUnder title={NEW_PLAN_TEXT.title} anchor={p.anchor} body={body} onKeyDown={onKeyDown} onClose={p.onClose}>
      <ul className="filter-list">
        {p.rows.map((row) => (
          <li key={row.id}>
            <button type="button" className="filter-row filter-when new-plan-row" onClick={() => p.onPick(row)}>
              <span className="filter-row-text">{row.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </PopUnder>
  );
}

export function NewPlanMenu(p: { registry: Registry; creating: boolean; source: OpenPlanSource | null; onEmpty(): void; onTemplate(id: TemplateId): void }) {
  const templates = templateList(useTemplates(p.registry));
  const menu = usePickMenu(NEW_PLAN_TEXT.title);
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const native = usesNativeMenu();
  const { source } = p;
  const rows: readonly Row[] = [
    { id: "empty", title: NEW_PLAN_TEXT.empty, run: p.onEmpty },
    ...templates.map((t) => ({ id: `template:${t.id}`, title: NEW_PLAN_TEXT.fromTemplate(t.name), run: () => p.onTemplate(t.id) })),
    ...(source === null ? [] : [{ id: "this", title: NEW_PLAN_TEXT.fromPlan(source.name), run: source.onDuplicate }]),
  ];

  const open = (): void => {
    const toggle = button.current;
    if (toggle === null) throw new Error("New plan: opened without its button");
    if (!native) {
      setAnchor(toggle);
      return;
    }
    const section = { title: null, rows: rows.map(({ id, title }) => ({ id, title, checked: false, checkable: false })) };
    menu.open("new", toggle, pointBelow(toggle), [section], (id) => {
      const row = rows.find((r) => r.id === id);
      if (row === undefined) throw new Error(`New plan: no row ${id}`);
      row.run();
    });
  };
  const pick = (row: Row): void => {
    flushSync(() => setAnchor(null));
    row.run();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="button-primary new-plan"
        aria-haspopup={native ? "menu" : "dialog"}
        aria-expanded={native ? menu.openFor !== null : anchor !== null}
        {...inFlight(p.creating, open)}
      >
        {p.creating ? <span className="dim">{NEW_PLAN_TEXT.creating}</span> : NEW_PLAN_TEXT.button}
      </button>
      {menu.node}
      {anchor !== null && <NewPlanPopover anchor={anchor} rows={rows} onPick={pick} onClose={() => setAnchor(null)} />}
    </>
  );
}
