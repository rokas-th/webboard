import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { stepsOf } from "../../domain/steps";
import type { ItemId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { usePlanView, type PlanSession } from "../../store/session";
import type { PickRow, PickSection } from "../common/ContextMenu";
import { CloseGlyph, useBackLayer } from "../common/dismiss";
import { pointAbove, usePickMenu } from "../common/pickMenu";
import { planGroupPath } from "../list/groups";
import { NOT_IN_A_GROUP } from "../list/text";
import { heldOf } from "../people/assign";
import { useRun } from "../run";
import { outlineItems } from "../timeline/rows";
import { runBulk, type BulkEdit } from "./bulkRun";
import { PICK_TEXT } from "./text";

export const SELBAR_HEIGHT = "--selbar-h";

interface Choice {
  id: string;
  title: string;
  edit: BulkEdit;
  checked?: boolean;
}

type Choices = readonly (readonly Choice[])[];

type MenuKey = "step" | "assign" | "dates" | "group";

const stepChoices = (view: PlanView): Choices => [stepsOf(view.plan).map((s) => ({ id: `step:${s.id}`, title: s.name, edit: { t: "step", step: s.id } }))];

function personChoices(view: PlanView, ids: readonly ItemId[]): Choices {
  const held = ids.filter((id) => view.plan.items.get(id)?.kind !== "group").map((id) => new Set(heldOf(view, id)));
  const people = view.people.people.map((p): Choice => {
    const all = held.length > 0 && held.every((h) => h.has(p.id));
    return { id: `person:${p.id}`, title: p.name, checked: all, edit: { t: "assign", person: p.id, adding: !all } };
  });
  return [people, [{ id: "nobody", title: PICK_TEXT.nobody, edit: { t: "nobody" } }]];
}

function dateChoices(view: PlanView): Choices {
  const week = view.plan.calendar.workdays.length;
  const by = (id: string, title: string, days: number): Choice => ({ id, title, edit: { t: "move", days } });
  return [
    [
      by("week-earlier", PICK_TEXT.weekEarlier, -week),
      by("day-earlier", PICK_TEXT.dayEarlier, -1),
      by("day-later", PICK_TEXT.dayLater, 1),
      by("week-later", PICK_TEXT.weekLater, week),
      by("two-weeks-later", PICK_TEXT.twoWeeksLater, 2 * week),
    ],
  ];
}

const groupChoices = (view: PlanView): Choices => [
  outlineItems(view)
    .filter((i) => i.kind === "group")
    .map((i): Choice => ({ id: `group:${i.id}`, title: planGroupPath(view.plan, i.id), edit: { t: "group", group: i.id } })),
  [{ id: "no-group", title: NOT_IN_A_GROUP, edit: { t: "group", group: null } }],
];

interface MenuSpec {
  key: MenuKey;
  label: string;
  heading: string;
  choices(view: PlanView, ids: readonly ItemId[]): Choices;
}

const MENUS: readonly MenuSpec[] = [
  { key: "step", label: PICK_TEXT.step, heading: PICK_TEXT.stepMenu, choices: stepChoices },
  { key: "assign", label: PICK_TEXT.assign, heading: PICK_TEXT.assignMenu, choices: personChoices },
  { key: "dates", label: PICK_TEXT.dates, heading: PICK_TEXT.datesMenu, choices: dateChoices },
  { key: "group", label: PICK_TEXT.group, heading: PICK_TEXT.groupMenu, choices: groupChoices },
];

const ARROWS: readonly string[] = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

const rowOf = (c: Choice): PickRow => ({ id: c.id, title: c.title, checked: c.checked === true, checkable: c.checked !== undefined });

const sectionsOf = (choices: Choices): readonly PickSection[] => choices.filter((s) => s.length > 0).map((s) => ({ title: null, rows: s.map(rowOf) }));

export interface SelectionBarProps {
  session: PlanSession;
  picks: ReadonlySet<ItemId>;
  anchor: ItemId | null;
  onClear(): void;
  onFocusLost(anchor: ItemId | null): void;
}

export function SelectionBar(p: SelectionBarProps) {
  const view = usePlanView(p.session);
  const { run } = useRun(p.session);
  const menu = usePickMenu(PICK_TEXT.bar);
  const host = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(0);
  const latest = useRef(p);
  useLayoutEffect(() => {
    latest.current = p;
  });
  useBackLayer(bar, true, p.onClear);

  useLayoutEffect(() => {
    const el = bar.current;
    if (el === null) throw new Error("Select: the bar rendered without its element");
    const root = document.documentElement;
    const measure = (): void => root.style.setProperty(SELBAR_HEIGHT, `${el.offsetHeight}px`);
    measure();
    root.dataset.selbar = "";
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty(SELBAR_HEIGHT);
      delete root.dataset.selbar;
    };
  }, []);

  useLayoutEffect(() => {
    const el = host.current;
    if (el === null) throw new Error("Select: the bar rendered without its host");
    return () => {
      if (el.contains(document.activeElement)) latest.current.onFocusLost(latest.current.anchor);
    };
  }, []);

  const edit = (e: BulkEdit): void => void runBulk(p.session, run, [...latest.current.picks], e);

  const openMenu = (spec: MenuSpec, anchor: HTMLElement): void => {
    const choices = spec.choices(view, [...p.picks]);
    const onChosen = (id: string): void => {
      const chosen = choices.flat().find((c) => c.id === id);
      if (chosen === undefined) throw new Error(`Select: the ${spec.key} menu has no row ${id}`);
      edit(chosen.edit);
    };
    menu.open(spec.key, anchor, pointAbove(anchor), sectionsOf(choices), onChosen, spec.heading, spec.heading);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!ARROWS.includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (stop < MENUS.length) openMenu(MENUS[stop], buttons[stop]);
      return;
    }
    buttons[(stop + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length].focus();
  };

  const at = (i: number) => ({ tabIndex: stop === i ? 0 : -1, onFocus: () => setStop(i) });

  const menuButton = (spec: MenuSpec, i: number): ReactNode => (
    <button key={spec.key} type="button" className="tool-btn" data-bulk={spec.key} aria-haspopup="menu" aria-expanded={menu.openFor === spec.key} {...at(i)} onClick={(e) => openMenu(spec, e.currentTarget)}>
      {spec.label}
    </button>
  );

  return (
    <div ref={host} className="selbar-host">
      <div ref={bar} className="selbar" role="toolbar" aria-label={PICK_TEXT.bar} onKeyDown={onKeyDown}>
        <span className="selbar-count" role="status">
          {PICK_TEXT.count(p.picks.size)}
        </span>
        {MENUS.map(menuButton)}
        <button type="button" className="tool-btn button-danger" data-bulk="trash" {...at(MENUS.length)} onClick={() => edit({ t: "trash" })}>
          {PICK_TEXT.remove}
        </button>
        <button type="button" className="selbar-close" aria-label={PICK_TEXT.clear} title={PICK_TEXT.clear} {...at(MENUS.length + 1)} onClick={p.onClear}>
          <CloseGlyph />
        </button>
      </div>
      {menu.node}
    </div>
  );
}
