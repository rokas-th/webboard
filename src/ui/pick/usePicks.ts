import { useEffect, useMemo, useRef } from "react";
import type { ItemId } from "../../domain/model";
import type { DeviceId } from "../../log/types";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { ghostIds } from "../ghosts";
import type { SetUi, UiState } from "../state";
import { toastRemoteTrashOf } from "../trashed";
import { clearPicks, extendPick, howOf, livePicks, NO_PICKS, pickAll, pickPress, startSelecting, type PickState, type PressKeys } from "./picks";

export interface PickApi {
  picks: ReadonlySet<ItemId>;
  active: boolean;
  has(id: ItemId): boolean;
  can(id: ItemId): boolean;
  box(id: ItemId, keys: PressKeys): void;
}

export interface Picking {
  state: PickState;
  pickable: readonly ItemId[];
  api: PickApi | null;
  press(id: ItemId, keys: PressKeys): boolean;
  only(id: ItemId): boolean;
  all(): void;
  extend(by: 1 | -1): void;
  toggleMode(): void;
  clear(): void;
}

export interface PickInput {
  ui: UiState;
  setUi: SetUi;
  pickable: readonly ItemId[] | null;
  view: PlanView | null;
  opensColumn(): boolean;
  onPruned(selected: ItemId | null): void;
}

export function usePicks({ ui, setUi, pickable, view, opensColumn, onPruned }: PickInput): Picking {
  const { picked, pickAnchor, selecting, selected } = ui;
  const ids = useMemo(() => (pickable === null ? null : new Set(pickable)), [pickable]);
  const state = useMemo(() => livePicks({ picked, pickAnchor, selecting, selected }, ids), [picked, pickAnchor, selecting, selected, ids]);
  const pruned = useRef(onPruned);
  useEffect(() => {
    pruned.current = onPruned;
  });
  useEffect(() => {
    if (state.picked === picked && state.selecting === selecting) return;
    pruned.current(state.selected);
    setUi({ ...state });
  }, [state, picked, selecting, setUi]);

  const leaf = (id: ItemId): boolean => {
    const item = view?.plan.items.get(id);
    if (item === undefined) throw new Error(`Select: no item ${id}`);
    return item.kind !== "group";
  };
  const live = (): readonly ItemId[] => {
    if (pickable === null) throw new Error("Select: nothing can be selected here");
    return pickable;
  };
  const from = (): PickState => (opensColumn() ? state : { ...state, selecting: true });
  const pick = (id: ItemId, keys: PressKeys, boxed: boolean): boolean => {
    if (ids === null || !ids.has(id)) return false;
    const how = howOf(keys, boxed || state.selecting, state.pickAnchor !== null && ids.has(state.pickAnchor));
    if (how === "only") return false;
    setUi({ ...pickPress(from(), id, how, live(), leaf) });
    return true;
  };
  return {
    state,
    pickable: pickable ?? [],
    api:
      ids === null
        ? null
        : {
            picks: state.picked,
            active: state.selecting || state.picked.size > 0 || (state.selected !== null && ids.has(state.selected)),
            has: (id) => state.picked.has(id) || state.selected === id,
            can: (id) => ids.has(id),
            box: (id, keys) => {
              if (!pick(id, keys, true)) throw new Error(`Select: ${id} has a tick box but cannot be selected`);
            },
          },
    press: (id, keys) => pick(id, keys, false),
    only: (id) => {
      if (!state.selecting) {
        setUi({ ...state, picked: NO_PICKS, pickAnchor: id, selected: id });
        return true;
      }
      if (ids?.has(id) !== true) return false;
      setUi({ ...pickPress({ ...state, picked: NO_PICKS, selected: null }, id, "toggle", live(), leaf) });
      return true;
    },
    all: () => {
      if (live().some(leaf)) setUi({ ...pickAll(from(), live(), leaf) });
    },
    extend: (by) => {
      const start = from();
      const next = extendPick(start, by, live(), leaf);
      if (next !== start) setUi({ ...next, follow: next.pickAnchor });
    },
    toggleMode: () => setUi({ ...(state.selecting ? clearPicks(state) : startSelecting(state, live())) }),
    clear: () => setUi({ ...clearPicks(state) }),
  };
}

export function usePicksLetGo(session: PlanSession | null, picks: ReadonlySet<ItemId>, device: DeviceId): void {
  const held = useRef(picks);
  useEffect(() => {
    held.current = picks;
  }, [picks]);
  useEffect(() => {
    if (session === null) return;
    return session.subscribe(() => {
      const view = session.view();
      const ghosts = ghostIds(view);
      const gone = [...held.current].filter((id) => view.plan.items.get(id)?.trashed === true && !ghosts.has(id));
      if (gone.length === 0) return;
      held.current = new Set([...held.current].filter((id) => !gone.includes(id)));
      toastRemoteTrashOf(session, gone, device);
    });
  }, [session, device]);
}
