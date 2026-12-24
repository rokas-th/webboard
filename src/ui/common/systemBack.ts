import { flushSync } from "react-dom";
import { toast } from "../../design/ui/Toast";
import { leaveApp, listenForBack } from "../../services/back";
import { closeTopLayer, letGoOfFocus } from "./dismiss";
import { detailsOf, messageOf } from "./errorText";

export const SAVE_WAIT_MS = 3000;

export const STILL_SAVING = "WebBoard is still saving. Press Back again to leave.";

export const saveFailedLine = (message: string): string => `WebBoard could not save everything: ${message} Press Back again to leave.`;

type Saved = { k: "saved" } | { k: "late" } | { k: "failed"; error: unknown };

function failed(text: string, e: unknown): void {
  console.error(e);
  toast(text, "bad", detailsOf(e));
}

function savedInTime(save: () => Promise<void>): Promise<Saved> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ k: "late" }), SAVE_WAIT_MS);
    const settle = (saved: Saved): void => {
      clearTimeout(timer);
      resolve(saved);
    };
    save().then(
      () => settle({ k: "saved" }),
      (error: unknown) => settle({ k: "failed", error }),
    );
  });
}

export function backPress(save: () => Promise<void>): () => void {
  let leaving = false;
  let warned = false;
  const leave = async (): Promise<void> => {
    const saved = await savedInTime(save);
    const stay = saved.k !== "saved" && !warned;
    warned = stay;
    if (!stay) {
      await leaveApp();
      return;
    }
    if (saved.k === "failed") failed(saveFailedLine(messageOf(saved.error)), saved.error);
    else toast(STILL_SAVING);
  };
  return () => {
    if (flushSync(closeTopLayer)) {
      warned = false;
      return;
    }
    if (leaving || !flushSync(letGoOfFocus)) return;
    leaving = true;
    leave()
      .catch((e: unknown) => failed(messageOf(e), e))
      .finally(() => {
        leaving = false;
      });
  };
}

export function followSystemBack(save: () => Promise<void>): void {
  listenForBack(backPress(save)).catch((e: unknown) => failed(messageOf(e), e));
}
