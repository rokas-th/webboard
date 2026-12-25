import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlanId } from "../../domain/model";
import type { Registry } from "../../store/registry";
import { toastWithPlanAction } from "../planOffers";
import { UNDO } from "../run";
import type { PlanSelection } from "./selection";

export interface Made {
  id: PlanId;
  before: PlanId | null;
  text: string;
}

export function useMadeToast(registry: Registry, selection: PlanSelection, selected: PlanId | null): (made: Made) => void {
  const [made, setMade] = useState<Made | null>(null);
  const { main } = selection;
  const latest = useRef({ selection, selected });
  useLayoutEffect(() => {
    latest.current = { selection, selected };
  });
  useEffect(() => {
    if (made === null) return;
    const undo = async (): Promise<void> => {
      const { selection: now, selected: shown } = latest.current;
      const trashed = await now.trashOwn(made.id);
      if (!trashed || shown !== made.id || made.before === null) return;
      const before = registry.plans().find((l) => l.id === made.before);
      if (before !== undefined && !before.trashed) now.open(before.id);
    };
    if (selected !== made.id) {
      setMade(null);
      return;
    }
    if (main.k === "empty" || main.id !== made.id || main.k === "opening") return;
    if (main.k === "open") toastWithPlanAction(made.text, { label: UNDO, run: () => void undo() }, () => undefined);
    setMade(null);
  }, [registry, main, selected, made]);
  return setMade;
}
