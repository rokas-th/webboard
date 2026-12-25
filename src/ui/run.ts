import { createContext, useContext, useMemo } from "react";
import { toastOf } from "../actions/copy";
import { HeldRefused, Refused, type Built, type Intent } from "../actions/intents";
import { OfferRefused } from "../actions/undo";
import type { PlanSession } from "../store/session";
import { requestUndo } from "./choices/undo";
import { toast } from "../design/ui/Toast";
import { toastWithPlanAction } from "./planOffers";

export type OpenChoiceFn = (choice: string, side?: string) => void;

export const OpenChoice = createContext<OpenChoiceFn | null>(null);

export type Say = string | ((built: Built) => string);

export interface Run {
  run(i: Intent, say?: Say): Built | null;
  undo(): Built | null;
  redo(): Built | null;
}

export const UNDO = "Undo";

type Exec = (write: () => Built | null, done?: (built: Built) => void) => Built | null;

const execWith =
  (session: PlanSession, open: OpenChoiceFn): Exec =>
  (write, done) => {
    const reason = session.readOnlyReason;
    if (reason !== null) {
      toast(reason, "bad");
      return null;
    }
    let built: Built | null;
    try {
      built = write();
    } catch (e) {
      if (e instanceof HeldRefused) {
        open(e.choice);
        return null;
      }
      if (e instanceof OfferRefused) {
        open(e.offer.choice, e.offer.side);
        return null;
      }
      if (e instanceof Refused) {
        toast(e.message, "bad");
        return null;
      }
      throw e;
    }
    if (built !== null && done === undefined) toast(built.toast);
    if (built !== null) done?.(built);
    return built;
  };

function useOpenChoice(): OpenChoiceFn {
  const open = useContext(OpenChoice);
  if (open === null) throw new Error("useRun needs an OpenChoice provider");
  return open;
}

export function useExec(session: PlanSession): Exec {
  const open = useOpenChoice();
  return useMemo(() => execWith(session, open), [session, open]);
}

const offerUndo = (session: PlanSession, built: Built, text: string, undo: () => void): void => {
  let stop: () => void = () => undefined;
  const withdraw = toastWithPlanAction(text, { label: UNDO, run: undo }, () => stop());
  stop = session.subscribe(() => {
    if (session.nextUndo() !== built.action.id) withdraw();
  });
};

export function runWith(session: PlanSession, open: OpenChoiceFn): Run {
  const exec = execWith(session, open);
  const undo = (): Built | null => exec(() => requestUndo(session, (o) => open(o.choice, o.side)));
  return {
    run: (i, say) => exec(() => session.apply(i), say === undefined ? undefined : (built) => offerUndo(session, built, toastOf(typeof say === "string" ? say : say(built), built.sentences), undo)),
    undo,
    redo: () => exec(() => session.redo()),
  };
}

export const offerBuilt = (session: PlanSession, open: OpenChoiceFn, built: Built): void => offerUndo(session, built, built.toast, () => void runWith(session, open).undo());

export function useRun(session: PlanSession): Run {
  const open = useOpenChoice();
  return useMemo(() => runWith(session, open), [session, open]);
}
