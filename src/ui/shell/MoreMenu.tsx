import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { readPlatform } from "../../platform";
import type { Zoom } from "../state";
import type { PickRow, PickSection } from "../common/ContextMenu";
import { pointBelowEnd, usePickMenu } from "../common/pickMenu";
import type { DisplayMenu } from "./display";
import { ZOOMS } from "./zooms";
import { SEARCH_ROW } from "../search/text";
import { T } from "../../text";

const TEXT = T.shell.toolbar;

type Props = {
  zoom: Zoom | null;
  onZoom(z: Zoom): void;
  onToday: (() => void) | null;
  onSettings(): void;
  onPlan: (() => void) | null;
  onSearch: (() => void) | null;
  display: DisplayMenu | null;
  onFocusDropped(): void;
};

const ZOOM_ID = "zoom-";

const DISPLAY_ID = "display:";

function useFocusReport(box: RefObject<HTMLElement | null>, p: Props): void {
  const onFocusDropped = useRef(p.onFocusDropped);
  useLayoutEffect(() => {
    onFocusDropped.current = p.onFocusDropped;
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) throw new Error("MoreMenu: mounted without its box");
    return () => {
      if (el.contains(document.activeElement)) onFocusDropped.current();
    };
  }, [box]);
}

function useRowSetChange(p: Props, open: boolean, close: () => void): void {
  const displayRows = p.display === null ? "" : p.display.sections.flatMap((s) => s.rows.map((r) => r.id)).join(",");
  const rowSet = [p.zoom !== null, p.onToday !== null, p.onPlan !== null, p.onSearch !== null, displayRows].join(" ");
  const seenRows = useRef(rowSet);
  useEffect(() => {
    if (seenRows.current === rowSet) return;
    seenRows.current = rowSet;
    if (open) close();
  }, [rowSet, open, close]);
}

const row = (id: string, title: string): PickRow => ({ id, title, checked: false, checkable: false });

function moreSections(p: Props): PickSection[] {
  const { zoom } = p;
  const zooms: PickSection[] =
    zoom === null ? [] : [{ title: T.shell.zoom.title, rows: ZOOMS.map((z) => ({ id: `${ZOOM_ID}${z.zoom}`, title: z.name, checked: z.zoom === zoom, checkable: true })) }];
  const rest = [...(p.onToday === null ? [] : [row("today", TEXT.goToday)]), row("settings", TEXT.settings), ...(p.onPlan === null ? [] : [row("plan", T.phone.plan)])];
  const search: PickSection[] = p.onSearch === null ? [] : [{ title: null, rows: [row("search", SEARCH_ROW)] }];
  const display: PickSection[] =
    p.display === null ? [] : p.display.sections.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ ...r, id: `${DISPLAY_ID}${r.id}` })) }));
  return [...search, ...display, ...zooms, { title: null, rows: rest }];
}

const present = <T,>(run: T | null, id: string): T => {
  if (run === null) throw new Error(`MoreMenu: the menu chose ${JSON.stringify(id)}, a row it no longer has`);
  return run;
};

function runRow(p: Props, id: string): void {
  const zoom = ZOOMS.find((z) => `${ZOOM_ID}${z.zoom}` === id);
  if (zoom !== undefined) {
    p.onZoom(zoom.zoom);
    return;
  }
  if (id.startsWith(DISPLAY_ID)) {
    present(p.display, id).run(id.slice(DISPLAY_ID.length));
    return;
  }
  if (id === "today") present(p.onToday, id)();
  else if (id === "settings") p.onSettings();
  else if (id === "plan") present(p.onPlan, id)();
  else if (id === "search") present(p.onSearch, id)();
  else throw new Error(`MoreMenu: the menu chose ${JSON.stringify(id)}, which is no row of the More menu`);
}

export function MoreMenu(p: Props) {
  const { os, idiom } = readPlatform(window);
  if (idiom === null) throw new Error(`MoreMenu: rendered on ${os}, but only a tablet's toolbar folds into More`);
  const menu = usePickMenu(TEXT.more);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  useLayoutEffect(() => {
    latest.current = p;
  });
  const open = menu.openFor !== null;
  useFocusReport(box, p);
  useRowSetChange(p, open, menu.close);
  return (
    <div className="plan-menu" ref={box}>
      <button
        type="button"
        className="glyph-button"
        data-tb="more"
        aria-label={TEXT.more}
        title={TEXT.more}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          const anchor = e.currentTarget;
          menu.open("more", anchor, pointBelowEnd(anchor), moreSections(p), (id) => runRow(latest.current, id));
        }}
      >
        ⋯
      </button>
      {menu.node}
    </div>
  );
}
