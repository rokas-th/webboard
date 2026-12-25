import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { refusal as REFUSAL } from "../../actions/copy";
import { newItemsIntent, type AddAt } from "../../actions/newItem";
import { goneSet } from "../../domain/derive";
import type { ItemId, PlanId } from "../../domain/model";
import type { ActionId } from "../../log/types";
import type { PlanSession } from "../../store/session";
import { useReadOnly } from "../common/readOnly";
import { DATE_UNREADABLE } from "../copy";
import type { Filtered } from "../filter/useFiltered";
import { useRun } from "../run";
import { AddField } from "./AddRow";
import { addAtOf, lostText, withAddSections } from "./addPlaces";
import { CellEditor } from "./CellEditor";
import { canEdit, cellText, nextCell, readCell, type CellAt, type CellMove, type EditCol } from "./cells";
import { columnById, rowContext, styleOf, type RowContext } from "./columns";
import { holdSections } from "./held";
import { ListNotice, NOTICE_MS, type Notice } from "./ListNotice";
import { planOrder, type ListModel, type ListSection } from "./model";
import type { ColumnId, ListPrefs } from "./prefs";
import { changedUnsavedText, editorLabel, goneUnsavedText, oldStaysText, savedHiddenManyText, savedHiddenText, tooManyLinesText } from "./text";
import type { RowFlash } from "./useRowFlash";

interface Draft {
  text: string;
  at: AddAt;
}

interface Hold {
  sig: string;
  sections: readonly ListSection[];
  added: ReadonlyMap<string, readonly ItemId[]>;
  edited: ReadonlySet<ItemId>;
  last: readonly ItemId[];
  follow: ItemId | null;
  action: ActionId | null;
}

interface OpenCell {
  n: number;
  at: CellAt;
  name: string;
  base: string;
  text: string;
}

export interface Landing {
  item: ItemId;
  focus: boolean;
}

interface Edit {
  plan: PlanId;
  drafts: ReadonlyMap<string, Draft>;
  focus: string | null;
  cell: OpenCell | null;
  land: Landing | null;
  hold: Hold | null;
  notice: Notice | null;
  bring: number;
  refocus: number;
}

type Patch = (change: (edit: Edit) => Partial<Edit>) => void;

export interface EditState {
  edit: Edit;
  patch: Patch;
}

type Saved = { k: "ok" } | { k: "refused"; message: string } | { k: "stopped" };

const OK: Saved = { k: "ok" };

const STOPPED: Saved = { k: "stopped" };

const LET_GO = "";

const NOT_A_LEAVE = ".cell-edit, .list-notice, td[data-cell]";

const NO_DRAFTS: ReadonlyMap<string, Draft> = new Map();

const NOTHING_ADDED: ReadonlyMap<string, readonly ItemId[]> = new Map();

const NONE_EDITED: ReadonlySet<ItemId> = new Set();

const blankEdit = (plan: PlanId): Edit => ({ plan, drafts: NO_DRAFTS, focus: null, cell: null, land: null, hold: null, notice: null, bring: 0, refocus: 0 });

export function useEditState(plan: PlanId): EditState {
  const [kept, setKept] = useState<Edit>(() => blankEdit(plan));
  if (kept.plan !== plan) setKept(blankEdit(plan));
  const patch = useCallback<Patch>((change) => setKept((was) => (was.plan === plan ? { ...was, ...change(was) } : was)), [plan]);
  return { edit: kept.plan === plan ? kept : blankEdit(plan), patch };
}

const without = (drafts: ReadonlyMap<string, Draft>, gone: (key: string) => boolean): ReadonlyMap<string, Draft> => new Map([...drafts].filter(([key]) => !gone(key)));

const calm = (notice: Notice | null): Notice | null => (notice !== null && notice.invalid && notice.field === null ? { ...notice, invalid: false } : notice);

const refusal = (text: string, field: string | null, invalid: boolean): Notice => ({ k: "bad", text, undo: null, field, invalid });

export const addKey = (plan: PlanId, section: ListSection): string => `add:${plan}:${section.key}`;

export function focusAdd(root: HTMLElement, key: string): void {
  const place = [...root.querySelectorAll<HTMLElement>("[data-add]")].find((n) => n.dataset.add === key);
  const input = place?.querySelector<HTMLInputElement>("input");
  if (input === null || input === undefined) throw new Error(`List: no field ${key} to focus`);
  input.focus({ preventScroll: true });
}

export interface CellHost {
  cols: readonly ColumnId[];
  selected: ItemId | null;
  select(item: ItemId): void;
}

export interface ListEditInput {
  session: PlanSession;
  state: EditState;
  ctx: RowContext;
  prefs: ListPrefs;
  filtered: Filtered;
  query: string;
  model: ListModel;
  selecting: boolean;
  flash: RowFlash;
  cells: CellHost | null;
}

export interface ListEdit {
  sections: readonly ListSection[];
  adds: ReadonlySet<string>;
  rows: number;
  focused: string | null;
  cell: CellAt | null;
  land: Landing | null;
  bring: number;
  refocus: number;
  field(section: ListSection): ReactNode;
  can(item: ItemId, col: ColumnId): col is EditCol;
  editor(): ReactNode;
  open(at: CellAt): void;
  leave(): void;
  onGrip(): void;
  notice: ReactNode;
}

export function useListEdit(p: ListEditInput): ListEdit {
  const { session, ctx, model, flash, cells } = p;
  const { edit, patch } = p.state;
  const { group, sort } = p.prefs;
  const { filter } = p.filtered.record;
  const blank = p.filtered.match === null;
  const readOnly = useReadOnly(session);
  const run = useRun(session);
  const noticeId = useId();
  const [pressed, setPressed] = useState(false);
  const editing = !readOnly && !p.selecting;
  const open = editing && p.query === "";
  const { cell } = edit;
  const field = useRef<HTMLInputElement>(null);
  const serial = useRef(0);
  const left = useRef(0);
  const sig = useMemo(() => JSON.stringify([group, sort, filter, p.query]), [group, sort, filter, p.query]);
  const hold = editing && edit.hold !== null && edit.hold.sig === sig ? edit.hold : null;
  const alive = useMemo(() => new Set(planOrder(ctx)), [ctx]);

  const sections = useMemo(() => {
    const live = open ? withAddSections(ctx, group, model.sections, blank) : model.sections;
    if (hold === null) return live;
    const ofKey = new Map(hold.sections.map((s) => [s.key, s.of]));
    const added = new Map(
      [...hold.added].filter(([key]) => {
        const of = ofKey.get(key);
        return of !== undefined && addAtOf(ctx, of) !== null;
      }),
    );
    return holdSections(hold.sections, live, (id) => alive.has(id), added);
  }, [ctx, group, model, open, blank, hold, alive]);

  const places = useMemo(
    () =>
      new Map(
        open
          ? sections.flatMap((s): [string, AddAt][] => {
              const at = addAtOf(ctx, s.of);
              return at === null ? [] : [[s.key, at]];
            })
          : [],
      ),
    [ctx, open, sections],
  );
  const adds = useMemo(() => new Set(places.keys()), [places]);
  const focused = edit.focus !== null && places.has(edit.focus) ? edit.focus : null;

  const holdRows = (was: Hold | null): Hold => ({
    sig,
    sections,
    added: was?.added ?? NOTHING_ADDED,
    edited: was?.edited ?? NONE_EDITED,
    last: was?.last ?? [],
    follow: was?.follow ?? null,
    action: was?.action ?? null,
  });

  const holdFor = (was: Hold | null, key: string, ids: readonly ItemId[], action: ActionId | null): Hold => {
    const added = new Map(was === null ? [] : was.added);
    added.set(key, [...(added.get(key) ?? []), ...ids]);
    return { ...holdRows(was), added, last: ids.length > 0 ? ids : (was?.last ?? []), follow: ids.length > 0 ? null : (was?.follow ?? null), action: action ?? was?.action ?? null };
  };

  const nameOf = (id: ItemId): string => {
    const item = ctx.view.plan.items.get(id);
    if (item === undefined) throw new Error(`List: no item ${id}`);
    return item.name;
  };

  const landingOf = (follow: ItemId | null, shown: ReadonlySet<ItemId>): Landing | null => {
    const active = document.activeElement;
    const focusedRow = active instanceof HTMLTableRowElement ? (active.dataset.lrow ?? null) : null;
    const item = focusedRow ?? (follow !== null && follow === cells?.selected ? follow : null);
    return item === null || !shown.has(item) ? null : { item, focus: focusedRow !== null };
  };

  const release = (): void => {
    const was = edit.hold;
    if (was === null) return;
    const shown = new Set(model.order);
    const hidden = [...new Set([...[...was.added.values()].flat(), ...was.edited])].filter((id) => alive.has(id) && !shown.has(id));
    const last = was.last.filter((id) => shown.has(id));
    if (last.length > 0) flash.show(last, "land");
    const land = landingOf(was.follow, shown);
    patch((e) => {
      if (hidden.length === 0 || e.notice?.k === "bad") return { hold: null, land };
      const text = hidden.length === 1 ? savedHiddenText(nameOf(hidden[0])) : savedHiddenManyText(hidden.length);
      const undo = hidden.length === was.last.length && hidden.every((id) => was.last.includes(id)) ? was.action : null;
      return { hold: null, land, notice: { k: "good", text, undo, field: e.notice?.field ?? null, invalid: false } };
    });
  };

  const holding = hold !== null;
  const stale = edit.hold !== null && hold === null;

  useEffect(() => {
    if (!holding) return;
    const downs = new Set<number>();
    const press = (e: PointerEvent): void => {
      downs.add(e.pointerId);
      setPressed(true);
    };
    const lift = (e: PointerEvent): void => {
      downs.delete(e.pointerId);
      setPressed(downs.size > 0);
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", lift, true);
      window.removeEventListener("pointercancel", lift, true);
      setPressed(false);
    };
  }, [holding]);

  useEffect(() => {
    if (edit.focus === null || places.has(edit.focus)) return;
    const reason = session.readOnlyReason;
    patch((e) => ({ focus: null, notice: reason === null ? e.notice : refusal(reason, null, false) }));
  }, [edit.focus, places, session, patch]);

  useEffect(() => {
    const lost = [...edit.drafts].flatMap(([key, d]) => {
      const text = lostText(ctx, d.at, d.text);
      return text === null ? [] : [{ key, text, blank: d.text.trim() === "" }];
    });
    if (lost.length === 0) return;
    const said = lost.filter((l) => !l.blank).map((l) => l.text);
    patch((e) => ({
      drafts: without(e.drafts, (key) => lost.some((l) => l.key === key)),
      notice: said.length === 0 ? e.notice : refusal(said.join(" "), null, false),
    }));
  }, [edit.drafts, ctx, patch]);

  const fresh = (): RowContext => {
    const view = session.view();
    return view === ctx.view ? ctx : { ...rowContext(view, ctx.notes, null, ctx.style), me: ctx.me };
  };

  const badInput = (): boolean => field.current !== null && field.current.validity.badInput;

  const typed = (c: OpenCell): boolean => c.text !== c.base || badInput();

  const lostCell = (now: RowContext, c: OpenCell): string | null => {
    const { item, col } = c.at;
    const { plan } = now.view;
    if (!plan.items.has(item) || goneSet(plan).has(item)) return goneUnsavedText(c.name);
    return canEdit(now, item, col) ? null : changedUnsavedText(c.name);
  };

  const save = (c: OpenCell): Saved => {
    const now = fresh();
    const lost = lostCell(now, c);
    if (lost !== null) {
      if (typed(c)) patch(() => ({ notice: refusal(lost, null, false) }));
      return STOPPED;
    }
    if (badInput()) return { k: "refused", message: DATE_UNREADABLE };
    const read = readCell(now, c.at, c.base, c.text, styleOf(now));
    if (read.k === "same") return OK;
    if (read.k === "refused") return read;
    const got = run.attempt(read.intent);
    if (got.k === "refused") return got;
    if (got.k === "choice") {
      patch(() => ({ notice: null }));
      return STOPPED;
    }
    const { action, toast } = got.built;
    const { item } = c.at;
    patch((e) => {
      const held = holdRows(e.hold);
      return {
        hold: { ...held, sig: e.hold?.sig ?? sig, edited: new Set([...held.edited, item]), last: [item], follow: item, action: action.id },
        notice: { k: "good", text: toast, undo: action.id, field: null, invalid: false },
      };
    });
    return OK;
  };

  const leave = (): boolean => {
    if (cell === null || left.current === cell.n) return true;
    left.current = cell.n;
    const got = save(cell);
    patch((e) => ({
      cell: e.cell?.n === cell.n ? null : e.cell,
      notice: got.k === "refused" ? refusal(got.message === REFUSAL.nothing ? got.message : oldStaysText(got.message), null, false) : calm(e.notice),
    }));
    return got.k !== "stopped";
  };

  const show = (now: RowContext, at: CellAt): void => {
    if (cells === null) throw new Error("List: this list has no cells to open");
    serial.current += 1;
    const n = serial.current;
    const base = cellText(now, at);
    const name = cellText(now, { item: at.item, col: "name" });
    patch((e) => ({ cell: { n, at, name, base, text: base }, land: null, hold: holdRows(e.hold), notice: calm(e.notice), bring: e.bring + 1 }));
    cells.select(at.item);
  };

  const openCell = (at: CellAt): void => {
    if (cell !== null && left.current !== cell.n && cell.at.item === at.item && cell.at.col === at.col) return;
    if (!leave()) return;
    const now = fresh();
    if (canEdit(now, at.item, at.col)) show(now, at);
    else cells?.select(at.item);
  };

  const close = (c: OpenCell): void => {
    left.current = c.n;
    patch((e) => ({ cell: null, land: { item: c.at.item, focus: true }, notice: calm(e.notice) }));
  };

  const move = (c: OpenCell, by: CellMove): void => {
    if (cells === null) throw new Error("List: this list has no cells to move between");
    const rows = sections.flatMap((s) => s.rows);
    const got = save(c);
    const idle = got.k === "refused" && got.message === REFUSAL.nothing;
    if (got.k === "refused") {
      patch((e) => ({ notice: refusal(got.message, null, !idle), bring: e.bring + 1 }));
      if (!idle) return;
    }
    if (got.k === "stopped") {
      close(c);
      return;
    }
    left.current = c.n;
    const now = fresh();
    const to = nextCell(rows, cells.cols, c.at, by, (id, col): col is EditCol => canEdit(now, id, col));
    if (to === null) close(c);
    else show(now, to);
  };

  const drop = (c: OpenCell, notice: Notice | null): void => {
    left.current = c.n;
    patch((e) => ({ cell: null, notice: notice ?? calm(e.notice) }));
  };

  useEffect(() => {
    if (cell === null || left.current === cell.n) return;
    const reason = session.readOnlyReason;
    if (reason !== null) {
      drop(cell, refusal(reason, null, false));
      return;
    }
    const lost = lostCell(ctx, cell);
    if (lost !== null) drop(cell, typed(cell) ? refusal(lost, null, false) : null);
    else if (p.selecting || stale || cells?.cols.includes(cell.at.col) !== true) leave();
  });

  const leaveNow = useRef(leave);

  useEffect(() => {
    leaveNow.current = leave;
  });

  const inCell = cell !== null;

  useEffect(() => {
    if (!inCell) return;
    const onClick = (e: MouseEvent): void => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(".pick-box") === null && e.target.closest(NOT_A_LEAVE) !== null) return;
      flushSync(() => void leaveNow.current());
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [inCell]);

  useEffect(() => {
    if (stale && !inCell) release();
  });

  useEffect(() => {
    if (!holding || focused !== null || inCell || pressed) return;
    const t = window.setTimeout(release, 0);
    return () => window.clearTimeout(t);
  });

  const { notice } = edit;

  useEffect(() => {
    if (notice === null || notice.k === "bad") return;
    const t = window.setTimeout(() => patch((e) => (e.notice === notice ? { notice: null } : {})), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice, patch]);

  const add = (key: string, at: AddAt, names: readonly string[]): void => {
    const view = session.view();
    const got = run.attempt(newItemsIntent(view, view.today, names, at));
    if (got.k === "choice") {
      patch(() => ({ notice: null }));
      return;
    }
    if (got.k === "refused") {
      patch((e) => ({ notice: refusal(got.message, key, true), bring: e.bring + 1 }));
      return;
    }
    const { action, newNotes, toast } = got.built;
    flash.show(newNotes, "land");
    patch((e) => ({
      drafts: without(e.drafts, (k) => k === key),
      hold: holdFor(e.hold, key, newNotes, action.id),
      notice: { k: "good", text: toast, undo: action.id, field: key, invalid: false },
      bring: e.bring + 1,
    }));
  };

  const undo = (): void => {
    const got = run.attemptUndo();
    const say = (next: Notice | null): void => patch(() => ({ notice: next }));
    if (got.k === "refused") say(refusal(got.message, notice?.field ?? null, false));
    else if (got.k === "done") say({ k: "good", text: got.built.toast, undo: null, field: notice?.field ?? null, invalid: false });
    else say(null);
  };

  const addField = (s: ListSection): ReactNode => {
    const at = places.get(s.key);
    if (at === undefined) return null;
    const { key } = s;
    return (
      <AddField
        section={s.title}
        text={edit.drafts.get(key)?.text ?? ""}
        focused={focused === key}
        refusal={notice !== null && notice.invalid && notice.field === key ? noticeId : null}
        onText={(text) =>
          patch((e) => ({
            drafts: text === "" ? without(e.drafts, (k) => k === key) : new Map([...e.drafts, [key, { text, at }]]),
            notice: e.notice !== null && e.notice.invalid && e.notice.field === key ? { ...e.notice, invalid: false } : e.notice,
          }))
        }
        onAdd={(names) => add(key, at, names)}
        onTooMany={(count) => patch((e) => ({ notice: refusal(tooManyLinesText(count), key, true), bring: e.bring + 1 }))}
        onFocus={() => patch((e) => ({ focus: key, hold: holdFor(e.hold, key, [], null) }))}
        onBlur={() => patch((e) => (e.focus === key ? { focus: null } : {}))}
      />
    );
  };

  const editor = (): ReactNode => {
    if (cell === null) throw new Error("List: no open cell to draw");
    return (
      <CellEditor
        key={cell.n}
        col={cell.at.col}
        label={editorLabel(columnById(cell.at.col).title, cell.name)}
        text={cell.text}
        refusal={notice !== null && notice.invalid && notice.field === null ? noticeId : null}
        field={field}
        onText={(text) => patch((e) => ({ cell: e.cell === null ? null : { ...e.cell, text }, notice: calm(e.notice) }))}
        onMove={(by) => move(cell, by)}
        onLeave={leave}
        onCancel={() => close(cell)}
      />
    );
  };

  const onGrip = (): void => {
    leave();
    patch((e) => (e.hold === null ? {} : { hold: { ...e.hold, sig: LET_GO, follow: null } }));
  };

  return {
    sections,
    adds,
    rows: sections.reduce((sum, s) => sum + s.rows.length, 0),
    focused,
    cell: cell === null ? null : cell.at,
    land: edit.land,
    bring: edit.bring,
    refocus: edit.refocus,
    field: addField,
    can: (id, col): col is EditCol => cells !== null && !readOnly && canEdit(ctx, id, col),
    editor,
    open: openCell,
    leave,
    onGrip,
    notice: (
      <ListNotice
        id={noticeId}
        session={session}
        notice={notice}
        onUndo={undo}
        onClose={() => patch(() => ({ notice: null }))}
        onRefocus={() => {
          const key = notice?.field ?? null;
          if (key !== null) patch((e) => ({ focus: key, hold: holdFor(e.hold, key, [], null), bring: e.bring + 1, refocus: e.refocus + 1 }));
        }}
      />
    ),
  };
}
