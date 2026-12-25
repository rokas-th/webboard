import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import { version } from "../../../package.json";
import type { UpdateState, Updates } from "../../store/updates";
import { clockTime } from "../sync/time";
import { T } from "../../text";

export const UpdatesContext = createContext<Updates | null>(null);

export function useUpdates(): Updates | null {
  return useContext(UpdatesContext);
}

export function useUpdateState(updates: Updates | null): UpdateState | null {
  const subscribe = useCallback((cb: () => void) => (updates === null ? () => undefined : updates.subscribe(cb)), [updates]);
  const snapshot = useCallback(() => (updates === null ? null : updates.state()), [updates]);
  return useSyncExternalStore(subscribe, snapshot);
}

type Tone = "plain" | "amber" | "bad";

interface Line {
  text: string;
  tone: Tone;
  control: { label: string; act: "check" | "install" } | null;
}

const TEXT = T.shell.version;

export const { unpublished: UNPUBLISHED } = TEXT;

function lineOf(s: UpdateState): Line | null {
  switch (s.k) {
    case "idle":
    case "closeFailed":
    case "restartFailed":
    case "installerFailed":
      return null;
    case "checking":
      return { text: TEXT.checking, tone: "plain", control: null };
    case "current":
      return { text: TEXT.current(clockTime(s.at)), tone: "plain", control: null };
    case "unpublished":
      return { text: UNPUBLISHED, tone: "plain", control: null };
    case "available":
      return { text: TEXT.available(s.version), tone: "amber", control: { label: TEXT.install, act: "install" } };
    case "downloading":
      return { text: TEXT.downloading(s.version, s.percent), tone: "plain", control: null };
    case "installing":
      return { text: TEXT.installing(s.version), tone: "plain", control: null };
    case "checkFailed":
      return { text: TEXT.checkFailed(s.message), tone: "bad", control: { label: T.common.tryAgain, act: "check" } };
    case "installFailed":
      return { text: TEXT.installFailed(s.version, s.message), tone: "bad", control: { label: T.common.tryAgain, act: "install" } };
  }
}

export const installOffered = (s: UpdateState): boolean => lineOf(s)?.control?.act === "install";

export function UpdateLine(p: { updates: Updates }) {
  const state = useUpdateState(p.updates);
  if (state === null) throw new Error("UpdateLine: the update store gave no state");
  const line = lineOf(state);
  const control = line?.control ?? null;
  return (
    <div className="update-line">
      <p className="update-version">{T.shell.app(version)}</p>
      {line !== null && (
        <p className={line.tone === "plain" ? "update-status" : `update-status ${line.tone}`} title={line.text}>
          {line.text}
        </p>
      )}
      {control !== null && (
        <button type="button" className="button-small" onClick={() => void (control.act === "install" ? p.updates.install() : p.updates.check())}>
          {control.label}
        </button>
      )}
    </div>
  );
}
