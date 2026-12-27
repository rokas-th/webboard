import { createContext, useContext, useMemo } from "react";
import { toastOf } from "../actions/copy";
import { HeldRefused, Refused, type Built, type Intent } from "../actions/intents";
import { OfferRefused } from "../actions/undo";
import type { PlanSession } from "../store/session";
import { T } from "../text";
import { requestUndo } from "./choices/undo";
import { toast } from "../design/ui/Toast";
import { toastWithPlanAction } from "./planOffers";

export type OpenChoiceFn = (choice: string, side?: string) => void;

export const OpenChoice = createContext<OpenChoiceFn | null>(null);

export const WITH_UNDO = Symbol("with undo");

export type Say = string | typeof WITH_UNDO | ((built: Built) => string);

type Done = { k: "done"; built: Built };

type Stopped = { k: "refused"; message: string; nothing?: true } | { k: "choice" };

type Nothing = { k: "nothing" };

export type Attempt = Done | Stopped;

export interface Run {
  run(i: Intent, say?: Say): Built | null;
  attempt(i: Intent): Attempt;
  undo(): Built | null;
  attemptUndo(): Attempt | Nothing;
  redo(): Built | null;
}

export const UNDO = T.common.undo;

type Exec = (write: () => Built | null, say?: (built: Built) => void) => Built | null;

const done = (built: Built): Done => ({ k: "done", built });

const doneOrNothing = (built: Built | null): Done | Nothing => (built === null ? { k: "nothing" } : done(built));

const attemptWith =
  (session: PlanSession, open: OpenChoiceFn) =>
  <T>(write: () => T): T | Stopped => {
    const reason = session.readOnlyReason;
    if (reason !== null) return { k: "refused", message: reason };
    try {
      return write();
    } catch (e) {
      if (e instanceof HeldRefused) {
        open(e.choice);
        return { k: "choice" };
      }
      if (e instanceof OfferRefused) {
        open(e.offer.choice, e.offer.side);
        return { k: "choice" };
      }
      if (e instanceof Refused) return { k: "refused", message: e.message, ...(e.kind === "nothing" ? { nothing: true } : {}) };
      throw e;
    }
  };

const execWith = (session: PlanSession, open: OpenChoiceFn): Exec => {
  const attempt = attemptWith(session, open);
  return (write, say = (built) => toast(built.toast)) => {
    const got = attempt(() => doneOrNothing(write()));
    if (got.k === "refused") toast(got.message, "bad");
    if (got.k !== "done") return null;
    say(got.built);
    return got.built;
  };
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

const saidText = (say: Say, built: Built): string => {
  if (say === WITH_UNDO) return built.toast;
  return toastOf(typeof say === "string" ? say : say(built), built.sentences);
};

export function runWith(session: PlanSession, open: OpenChoiceFn): Run {
  const exec = execWith(session, open);
  const attempt = attemptWith(session, open);
  const askUndo = (): Built | null => requestUndo(session, (o) => open(o.choice, o.side));
  const undo = (): Built | null => exec(askUndo);
  return {
    run: (i, say) => exec(() => session.apply(i), say === undefined ? undefined : (built) => offerUndo(session, built, saidText(say, built), undo)),
    attempt: (i) => attempt(() => done(session.apply(i))),
    undo,
    attemptUndo: () => attempt(() => doneOrNothing(askUndo())),
    redo: () => exec(() => session.redo()),
  };
}

export const offerBuilt = (session: PlanSession, open: OpenChoiceFn, built: Built): void => offerUndo(session, built, built.toast, () => void runWith(session, open).undo());

export function useRun(session: PlanSession): Run {
  const open = useOpenChoice();
  return useMemo(() => runWith(session, open), [session, open]);
}
