import { useId, useLayoutEffect, useMemo, useRef, type ButtonHTMLAttributes, type MouseEvent as ReactMouseEvent } from "react";
import type { ItemId } from "../../domain/model";
import { useNotes, usePlanView, type PlanSession } from "../../store/session";
import { T } from "../../text";
import type { PickSection } from "../common/ContextMenu";
import { useRoomAboveKeyboard } from "../common/keyboard";
import { pointBelow, usePickMenu } from "../common/pickMenu";
import { columnById, rowContext, type RowContext } from "../list/columns";
import { statusLabel, type StatusLabel } from "../list/groups";
import { groupOfRow, groupSection, ListBar } from "../list/ListBar";
import { listModel, planOrder, sortClick, type ListSection } from "../list/model";
import type { RowSpot } from "../list/rowDrop";
import { nearBox } from "../list/useRowDrag";
import { addKey, focusAdd, useEditState, useListEdit } from "../list/useListEdit";
import { useRowFlash } from "../list/useRowFlash";
import { useRowMoves } from "../list/useRowMoves";
import { useListPrefs, writeListPrefs, type ColumnId, type ListPrefs } from "../list/prefs";
import { itemsText, META_SEP, NO_DATES, BY_HAND, SORT_AND_GROUP, SORT_BY, sortedKeyText, spanText, STATUS_TEXT } from "../list/text";
import { assigneeName } from "../people/assign";
import { moreText, UNASSIGNED } from "../people/text";
import { Highlight } from "../search/Highlight";
import { searchMatcher } from "../search/match";
import { DrawnMark, keysOf } from "../pick/PickBox";
import type { PickApi } from "../pick/usePicks";
import { SearchBox } from "../search/SearchField";
import { countText } from "../search/text";
import { emptyListText, type Filtered } from "../filter/useFiltered";
import { useDateStyle, useMe } from "../DeviceProvider";
import { useRowMenu } from "../itemMenu/useRowMenu";
import { useUiValue } from "../state";
import { PhoneNoneFits } from "./PhoneFilter";

export const PHONE_EMPTY_PLAN = T.phone.emptyPlan;

const PLAN_ROW = "order";

const SORT_PREFIX = "sort:";

const whoText = (ctx: RowContext, id: ItemId): string => {
  const list = ctx.view.people.assignees.get(id) ?? [];
  const [first] = list;
  if (first === undefined) return UNASSIGNED;
  return list.length > 1 ? `${assigneeName(first)} ${moreText(list.length - 1)}` : assigneeName(first);
};

const whenText = (ctx: RowContext, id: ItemId): string => {
  const start = columnById("start").value(ctx, id);
  const end = columnById("end").value(ctx, id);
  if (start === "") return NO_DATES;
  return end === "" || end === start ? start : spanText(start, end);
};

const ALARMS: Readonly<Partial<Record<StatusLabel, string>>> = { conflict: "st conflict", held: "st held", late: "st late" };

const leadText = (ctx: RowContext, id: ItemId): string => [columnById("step").value(ctx, id), whoText(ctx, id)].join(META_SEP);

const sortSection = (prefs: ListPrefs): PickSection => {
  const primary = prefs.sort[0];
  return {
    title: SORT_BY,
    rows: [
      { id: PLAN_ROW, title: BY_HAND, checked: primary === undefined, checkable: true },
      ...prefs.cols.map((c) => {
        const title = columnById(c.id).title;
        const on = primary !== undefined && primary.id === c.id;
        return { id: `${SORT_PREFIX}${c.id}`, title: on ? sortedKeyText(title, primary.dir) : title, checked: on, checkable: true };
      }),
    ],
  };
};

const sortedBy = (prefs: ListPrefs, row: string): ListPrefs => {
  if (row === PLAN_ROW) return { ...prefs, sort: [] };
  const col = prefs.cols.find((c) => `${SORT_PREFIX}${c.id}` === row);
  if (col === undefined) throw new Error(`PhoneList: the Sort by row ${JSON.stringify(row)} names no shown column`);
  const id: ColumnId = col.id;
  return sortClick(prefs, id, false);
};

function SortGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <line x1="3" y1="4" x2="13" y2="4" />
      <line x1="3" y1="8" x2="10" y2="8" />
      <line x1="3" y1="12" x2="7" y2="12" />
    </svg>
  );
}

interface PhoneListProps {
  session: PlanSession;
  filtered: Filtered;
  pick: PickApi | null;
  onOpen(item: ItemId): void;
}

export function PhoneList(p: PhoneListProps) {
  const view = usePlanView(p.session);
  const plan = view.plan.id;
  const prefs = useListPrefs(plan);
  const { ui, setUi } = useUiValue();
  const q = ui.query.trim();
  const notesSeen = useNotes(p.session, q !== "");
  const menu = usePickMenu(SORT_AND_GROUP);
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const session = p.session;
  const style = useDateStyle();
  const me = useMe(plan);
  const ctx: RowContext = useMemo(() => rowContext(view, (id) => session.note(id).toString(), me, style), [view, session, notesSeen, me, style]);
  const match = useMemo(() => searchMatcher(ctx, q), [ctx, q]);
  const { filtered } = p;
  const filter = filtered.match;
  const kept = ui.kept;
  const model = useMemo(() => listModel(ctx, prefs, { filter, kept, search: match }), [ctx, prefs, filter, kept, match]);
  const listed = useMemo(() => planOrder(ctx).length, [ctx]);
  const dayoff = new Set(view.derived.conflicts.flatMap((c) => (c.kind === "dayoff" ? [c.item] : [])));

  const setPrefs = (next: ListPrefs): void => {
    writeListPrefs(window.localStorage, plan, next);
  };

  const rootEl = (): HTMLDivElement => {
    const el = root.current;
    if (el === null) throw new Error("PhoneList: the list is not rendered");
    return el;
  };

  const scroller = (): HTMLElement => {
    const el = rootEl().closest<HTMLElement>(".phone-main");
    if (el === null) throw new Error("PhoneList: rendered outside the phone's scroller");
    return el;
  };

  const flash = useRowFlash();
  const state = useEditState(session, plan);
  const edit = useListEdit({ session, state, ctx, prefs, filtered, query: q, model, selecting: p.pick !== null, flash, cells: null });
  const { notice } = state.edit;
  const brought = useRef(edit.bring);
  const refocused = useRef(edit.refocus);

  useLayoutEffect(() => {
    if (notice === null) return;
    const el = scroller();
    const box = rootEl().querySelector(".list-notice");
    if (box === null) throw new Error("PhoneList: the notice is not rendered");
    el.style.scrollPaddingBottom = `${box.getBoundingClientRect().height}px`;
    return () => {
      el.style.scrollPaddingBottom = "";
    };
  }, [notice]);

  const bringField = (): void => {
    if (edit.focused === null) return;
    const li = [...rootEl().querySelectorAll<HTMLElement>("[data-add]")].find((n) => n.dataset.add === edit.focused);
    if (li === undefined) throw new Error(`PhoneList: no field ${edit.focused} to bring into view`);
    li.scrollIntoView({ block: "nearest" });
  };

  useLayoutEffect(() => {
    if (brought.current === edit.bring) return;
    brought.current = edit.bring;
    bringField();
  }, [edit.bring, edit.focused]);

  useRoomAboveKeyboard(edit.focused !== null, scroller, bringField);

  useLayoutEffect(() => {
    if (refocused.current === edit.refocus) return;
    refocused.current = edit.refocus;
    if (edit.focused !== null) focusAdd(rootEl(), edit.focused);
  }, [edit.refocus, edit.focused]);

  const spotAt = (x: number, y: number): RowSpot | null => {
    if (!nearBox(scroller().getBoundingClientRect(), x, y)) return null;
    const parts = [...rootEl().querySelectorAll<HTMLElement>("[data-psec-head], [data-lrow], [data-add]")].map((el) => ({ el, r: el.getBoundingClientRect() }));
    const away = (r: DOMRect): number => Math.max(r.top - y, y - r.bottom, 0);
    const [first, ...rest] = parts;
    if (first === undefined) return null;
    const { el, r } = rest.reduce((best, part) => (away(part.r) < away(best.r) || (away(part.r) === 0 && y >= part.r.top) ? part : best), first);
    const section = el.dataset.psecHead;
    if (section !== undefined) return { k: "head", section };
    const { add } = el.dataset;
    if (add !== undefined) {
      const under = edit.sections.find((s) => s.key === add);
      if (under === undefined) throw new Error(`PhoneList: the field ${add} stands in no section`);
      const { rows } = under;
      return rows.length === 0 ? { k: "head", section: add } : { k: "row", item: rows[rows.length - 1], after: true };
    }
    const item = el.dataset.lrow;
    if (item === undefined) throw new Error("PhoneList: a row without its item");
    return { k: "row", item, after: y >= (r.top + r.bottom) / 2 };
  };

  const moves = useRowMoves({
    session,
    ctx,
    prefs,
    model,
    pick: p.pick,
    flash,
    onGrip: edit.onGrip,
    onPrefs: setPrefs,
    scroller,
    bounds: () => scroller().getBoundingClientRect(),
    hit: spotAt,
    settle: (item, focus, scroll) => {
      const li = [...rootEl().querySelectorAll<HTMLElement>("[data-lrow]")].find((n) => n.dataset.lrow === item);
      if (li === undefined) return true;
      if (scroll) li.scrollIntoView({ block: "nearest" });
      const button = li.querySelector<HTMLButtonElement>(".prow");
      if (button === null) throw new Error(`PhoneList: row ${item} has no button`);
      if (focus) button.focus({ preventScroll: true });
      return true;
    },
  });

  const rowMenu = useRowMenu(session, false, moves.menuMoves);

  const openSort = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    const anchor = e.currentTarget;
    menu.open("sort", anchor, pointBelow(anchor), [sortSection(prefs), groupSection(prefs)], (row) =>
      setPrefs(row === PLAN_ROW || row.startsWith(SORT_PREFIX) ? sortedBy(prefs, row) : { ...prefs, group: groupOfRow(row) }),
    );
  };

  const line = moves.aim === null ? null : moves.aim.line;

  const pressOf = (id: ItemId): ButtonHTMLAttributes<HTMLButtonElement> => {
    const { pick } = p;
    if (pick === null) return { onClick: () => p.onOpen(id), onKeyDown: (e) => void (rowMenu.onKey(e, id) || moves.onKey(e, id)) };
    if (!pick.can(id)) return { "aria-disabled": true };
    return { onKeyDown: (e) => void rowMenu.onKey(e, id), role: "checkbox", "aria-checked": pick.has(id), onClick: (e) => pick.box(id, keysOf(e)) };
  };

  const row = (id: ItemId) => {
    const item = ctx.view.plan.items.get(id);
    if (item === undefined) throw new Error(`PhoneList: no item ${id}`);
    const on = p.pick?.has(id) === true;
    const ghost = ctx.ghosts.has(id);
    const classes = ["prow", ghost ? "ghost-row" : "", dayoff.has(id) ? "dayoff" : "", ui.selected === id || on ? "selected" : "", moves.isLifted(id) ? "row-lifted" : ""].filter((c) => c !== "").join(" ");
    const label = statusLabel(ctx.view, id);
    const alarm = ghost ? undefined : ALARMS[label];
    const nameId = `${base}-name-${id}`;
    const metaId = `${base}-meta-${id}`;
    return (
      <li key={id} data-lrow={id} data-insert={line !== null && line.row === id ? line.side : undefined} data-flash={flash.of(id)}>
        {moves.grip(id)}
        <button type="button" className={classes} aria-labelledby={nameId} aria-describedby={metaId} {...rowMenu.handlers(id)} {...pressOf(id)}>
          {p.pick?.can(id) === true && <DrawnMark on={on} />}
          <span id={nameId} className="prow-name">
            {item.kind === "milestone" ? "◆ " : null}
            <Highlight text={item.name} q={q} />
          </span>
          <span id={metaId} className="prow-meta">
            {alarm !== undefined && <span className={alarm}>{STATUS_TEXT[label]}</span>}
            {ghost ? (
              columnById("status").value(ctx, id)
            ) : (
              <>
                <span className="prow-lead">{`${alarm === undefined ? "" : META_SEP}${leadText(ctx, id)}`}</span>
                <span className="prow-when">{`${META_SEP}${whenText(ctx, id)}`}</span>
              </>
            )}
          </span>
        </button>
      </li>
    );
  };

  const heading = (s: ListSection) => {
    if (s.title === "") return null;
    const group = s.group;
    const classes = moves.aim !== null && moves.aim.lit === s.key ? "psec-title lit" : "psec-title";
    if (group !== null && p.pick === null) {
      return (
        <button type="button" className={classes} data-psec-head={s.key} {...rowMenu.handlers(group)} onKeyDown={(e) => void rowMenu.onKey(e, group)} onClick={() => p.onOpen(group)}>
          {s.title}
        </button>
      );
    }
    return (
      <h2 className={classes} data-psec-head={s.key}>
        {s.swatch !== null && <span className="swatch" style={{ "--step": `var(--s-${s.swatch})` }} />}
        {s.title}
      </h2>
    );
  };

  const noneFits = filtered.empty && edit.rows === 0 && state.edit.hold === null;
  const empty = noneFits ? null : emptyListText(filtered, PHONE_EMPTY_PLAN, listed, edit.rows, q);
  const count = q !== "" ? countText(model.shown, model.fits) : filter === null ? itemsText(model.fits) : null;

  return (
    <div className={["phone-list", ...(moves.movable ? ["rows-move"] : []), ...(p.pick === null ? [] : ["rows-pick", "picking"])].join(" ")} ref={root}>
      <div className="plist-top">
        <SearchBox
          query={ui.query}
          count={null}
          ask={ui.searchAsk}
          onQuery={(query) => setUi({ query })}
          onFirst={() => {
            const el = document.activeElement;
            if (el instanceof HTMLElement) el.blur();
          }}
        />
        <button
          type="button"
          className="icon-button"
          data-list="sort"
          aria-label={SORT_AND_GROUP}
          title={SORT_AND_GROUP}
          aria-haspopup="menu"
          aria-expanded={menu.openFor !== null}
          onClick={openSort}
        >
          <SortGlyph />
        </button>
      </div>
      <ListBar prefs={prefs} count={count} tools={false} onPrefs={setPrefs} />
      {moves.note}
      {noneFits && <PhoneNoneFits filtered={filtered} />}
      {edit.sections.map((s) => (
        <section key={s.key} className="psec">
          {heading(s)}
          <ul className="prows">
            {s.rows.map(row)}
            {edit.adds.has(s.key) && (
              <li key={addKey(plan, s)} className="padd" data-add={s.key}>
                {edit.field(s)}
              </li>
            )}
          </ul>
        </section>
      ))}
      {empty !== null && <p className="dim">{empty}</p>}
      {edit.notice}
      {moves.label}
      {menu.node}
      {rowMenu.node}
    </div>
  );
}
