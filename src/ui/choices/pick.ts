import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Refused, type Built } from "../../actions/intents";
import type { Pick, ResolveOptions } from "../../actions/resolve";
import type { PlanState } from "../../domain/model";
import type { UnitKey } from "../../log/types";
import type { Choice } from "../../plan/choices";
import { toast } from "../../design/ui/Toast";
import { unitSubject } from "./describe";

export const SETTLED = "This choice was settled meanwhile.";
export const CHOICE_TITLE = "Choose which to keep";

export const DEFAULTS: ResolveOptions = { pushFromPredecessors: true, returnPushed: true };

export type Picks = ReadonlyMap<UnitKey, string>;

export const NO_PICKS: Picks = new Map();

export interface ChoiceDraft {
  kept: string | null;
  opts: ResolveOptions;
  perItem: boolean;
  picks: Picks;
}

export interface ChoiceStash {
  key: string;
  draft: ChoiceDraft;
}

export const ChoiceStashes = createContext<RefObject<ChoiceStash | null> | null>(null);

const NO_DRAFT: ChoiceDraft = { kept: null, opts: DEFAULTS, perItem: false, picks: NO_PICKS };

export function useChoiceDraft(plan: PlanState, choice: Choice, side: string | undefined): [ChoiceDraft, (patch: Partial<ChoiceDraft>) => void] {
  const stash = useContext(ChoiceStashes);
  if (stash === null) throw new Error("useChoiceDraft needs a ChoiceStashes provider");
  const key = `${plan.id}:${choice.id}:${side ?? ""}`;
  const [draft, setDraft] = useState<ChoiceDraft>(() => (stash.current !== null && stash.current.key === key ? stash.current.draft : NO_DRAFT));
  useLayoutEffect(() => {
    stash.current = { key, draft };
  });
  return [draft, (patch) => setDraft((d) => ({ ...d, ...patch }))];
}

const NO_DROPS: readonly string[] = [];

export const droppedPickText = (subject: string): string => `Your pick for ${subject} no longer applies.`;

export const pickOf = (side: string, perUnit: Picks): Pick => (perUnit.size === 0 ? { side } : { side, perUnit });

export const livePicks = (choice: Choice, perUnit: Picks, plan: PlanState): { live: Picks; dropped: readonly string[] } => {
  const applies = ([u, side]: [UnitKey, string]): boolean => choice.units.includes(u) && choice.sides.some((s) => s.key === side && s.values.has(u));
  const live = [...perUnit].filter(applies);
  if (live.length === perUnit.size) return { live: perUnit, dropped: NO_DROPS };
  return { live: new Map(live), dropped: [...perUnit].filter((e) => !applies(e)).map(([u]) => unitSubject(u, plan)) };
};

export function usePicks(choice: Choice, plan: PlanState, picks: Picks, setPicks: (next: Picks) => void): Picks {
  const { live, dropped } = livePicks(choice, picks, plan);
  useEffect(() => {
    if (dropped.length === 0) return;
    dropped.forEach((subject) => toast(droppedPickText(subject)));
    setPicks(live);
  }, [dropped, live]);
  return live;
}

export function useSettledClose(gone: boolean, onClose: () => void): (write: () => Built) => () => Built {
  const told = useRef(false);
  const closed = useRef(false);
  useEffect(() => {
    if (!gone || closed.current) return;
    closed.current = true;
    if (!told.current) toast(SETTLED);
    onClose();
  }, [gone, onClose]);
  return useCallback(
    (write: () => Built) => (): Built => {
      try {
        return write();
      } catch (e) {
        if (e instanceof Refused && e.message === SETTLED) told.current = true;
        throw e;
      }
    },
    [],
  );
}
