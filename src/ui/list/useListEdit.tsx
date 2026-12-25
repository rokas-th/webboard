import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { newItemsIntent, type AddAt } from "../../actions/newItem";
import type { ItemId, PlanId } from "../../domain/model";
import type { ActionId } from "../../log/types";
import type { PlanSession } from "../../store/session";
import { useReadOnly } from "../common/readOnly";
import type { Filtered } from "../filter/useFiltered";
import { useRun } from "../run";
import { AddField } from "./AddRow";
import { addAtOf, lostText, withAddSections } from "./addPlaces";
import type { RowContext } from "./columns";
import { holdSections } from "./held";
import { ListNotice, NOTICE_MS, type Notice } from "./ListNotice";
import { planOrder, type ListModel, type ListSection } from "./model";
import type { ListPrefs } from "./prefs";
import { savedHiddenManyText, savedHiddenText, tooManyLinesText } from "./text";
import type { RowFlash } from "./useRowFlash";

interface Draft {
  text: string;
  at: AddAt;
}

interface Hold {
  sig: string;
  sections: readonly ListSection[];
  added: ReadonlyMap<string, readonly ItemId[]>;
  last: readonly ItemId[];
  action: ActionId | null;
}

interface Edit {
  plan: PlanId;
  drafts: ReadonlyMap<string, Draft>;
  focus: string | null;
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

const NO_DRAFTS: ReadonlyMap<string, Draft> = new Map();

const blankEdit = (plan: PlanId): Edit => ({ plan, drafts: NO_DRAFTS, focus: null, hold: null, notice: null, bring: 0, refocus: 0 });

export function useEditState(plan: PlanId): EditState {
  const [kept, setKept] = useState<Edit>(() => blankEdit(plan));
  if (kept.plan !== plan) setKept(blankEdit(plan));
  const patch = useCallback<Patch>((change) => setKept((was) => (was.plan === plan ? { ...was, ...change(was) } : was)), [plan]);
  return { edit: kept.plan === plan ? kept : blankEdit(plan), patch };
}

const without = (drafts: ReadonlyMap<string, Draft>, gone: (key: string) => boolean): ReadonlyMap<string, Draft> => new Map([...drafts].filter(([key]) => !gone(key)));

const refusal = (text: string, field: string | null, invalid: boolean): Notice => ({ k: "bad", text, undo: null, field, invalid });

export const addKey = (plan: PlanId, section: ListSection): string => `add:${plan}:${section.key}`;

export function focusAdd(root: HTMLElement, key: string): void {
  const place = [...root.querySelectorAll<HTMLElement>("[data-add]")].find((n) => n.dataset.add === key);
  const input = place?.querySelector<HTMLInputElement>("input");
  if (input === null || input === undefined) throw new Error(`List: no field ${key} to focus`);
  input.focus({ preventScroll: true });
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
}

export interface ListEdit {
  sections: readonly ListSection[];
  adds: ReadonlySet<string>;
  rows: number;
  focused: string | null;
  bring: number;
  refocus: number;
  field(section: ListSection): ReactNode;
  onGrip(): void;
  notice: ReactNode;
}

export function useListEdit(p: ListEditInput): ListEdit {
  const { session, ctx, model, flash } = p;
  const { edit, patch } = p.state;
  const { group, sort } = p.prefs;
  const { filter } = p.filtered.record;
  const blank = p.filtered.match === null;
  const readOnly = useReadOnly(session);
  const run = useRun(session);
  const noticeId = useId();
  const [pressed, setPressed] = useState(false);
  const open = !readOnly && !p.selecting && p.query === "";
  const sig = useMemo(() => JSON.stringify([group, sort, filter, p.query]), [group, sort, filter, p.query]);
  const hold = open && edit.hold !== null && edit.hold.sig === sig ? edit.hold : null;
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

  const holdFor = (was: Hold | null, key: string, ids: readonly ItemId[], action: ActionId | null): Hold => {
    const added = new Map(was === null ? [] : was.added);
    added.set(key, [...(added.get(key) ?? []), ...ids]);
    return { sig, sections, added, last: ids.length > 0 ? ids : (was?.last ?? []), action: action ?? was?.action ?? null };
  };

  const nameOf = (id: ItemId): string => {
    const item = ctx.view.plan.items.get(id);
    if (item === undefined) throw new Error(`List: no item ${id}`);
    return item.name;
  };

  const release = (): void => {
    const was = edit.hold;
    if (was === null) return;
    const shown = new Set(model.order);
    const hidden = [...was.added.values()].flat().filter((id) => alive.has(id) && !shown.has(id));
    const last = was.last.filter((id) => shown.has(id));
    if (last.length > 0) flash.show(last, "land");
    patch((e) => {
      if (hidden.length === 0 || e.notice?.k === "bad") return { hold: null };
      const text = hidden.length === 1 ? savedHiddenText(nameOf(hidden[0])) : savedHiddenManyText(hidden.length);
      const undo = hidden.length === was.last.length && hidden.every((id) => was.last.includes(id)) ? was.action : null;
      return { hold: null, notice: { k: "good", text, undo, field: e.notice?.field ?? null, invalid: false } };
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

  useEffect(() => {
    if (stale) release();
  });

  useEffect(() => {
    if (!holding || focused !== null || pressed) return;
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

  const field = (s: ListSection): ReactNode => {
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

  return {
    sections,
    adds,
    rows: sections.reduce((sum, s) => sum + s.rows.length, 0),
    focused,
    bring: edit.bring,
    refocus: edit.refocus,
    field,
    onGrip: release,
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
