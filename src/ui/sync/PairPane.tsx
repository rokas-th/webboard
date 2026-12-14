import { useEffect, useRef, useState } from "react";
import { syncPairCode, type PairCode } from "../../services/ipc";
import { inFlight } from "../common/inFlight";
import { usePaneCommand } from "./command";
import { clockTime } from "./time";

export function PairPane() {
  const [code, setCode] = useState<PairCode | null>(null);
  const [expired, setExpired] = useState(false);
  const cmd = usePaneCommand("pair");
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (code === null) return;
    const block = shown.current;
    if (block === null) throw new Error("PairPane: the pairing code is not rendered");
    block.focus();
  }, [code]);
  useEffect(() => {
    if (code === null) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, code.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);
  const show = (): void =>
    cmd.run(async () => {
      const next = await syncPairCode();
      setExpired(false);
      setCode(next);
    });
  return (
    <div className="sync-form">
      {code !== null && !expired && (
        <div ref={shown} className="sync-code" tabIndex={-1}>
          <p className="sync-code-value">{code.code}</p>
          <p>{`Expires at ${clockTime(code.expiresAt)}`}</p>
          <p className="dim">Single use. Enter it on the new device.</p>
        </div>
      )}
      {code !== null && expired && <p className="dim">Code expired</p>}
      {(code === null || expired) && (
        <div className="sync-buttons">
          <button type="button" className="button-primary" {...inFlight(cmd.busy, show)}>
            {code === null ? "Show pairing code" : "Show a new code"}
          </button>
        </div>
      )}
      {cmd.errors.map((m, i) => (
        <p key={i} className="sync-error bad">
          {m}
        </p>
      ))}
    </div>
  );
}
