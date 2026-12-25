import { useEffect, useRef, useState } from "react";
import { syncPairCode, type PairCode } from "../../services/ipc";
import { T } from "../../text";
import { inFlight } from "../../design/ui/inFlight";
import { usePaneCommand } from "./command";
import { clockTime } from "./time";

export interface CodeWords {
  hint: string;
  show: string;
  again: string;
}

const TEXT = T.sync.code;

export function PairPane() {
  return <CodePane pane="pair" issue={syncPairCode} words={TEXT.pair} />;
}

export function CodePane(p: { pane: string; issue(): Promise<PairCode>; words: CodeWords }) {
  const [code, setCode] = useState<PairCode | null>(null);
  const [expired, setExpired] = useState(false);
  const cmd = usePaneCommand(p.pane);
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
      const next = await p.issue();
      setExpired(false);
      setCode(next);
    });
  return (
    <div className="sync-form">
      {code !== null && !expired && (
        <div ref={shown} className="sync-code" tabIndex={-1}>
          <p className="sync-code-value">{code.code}</p>
          <p>{TEXT.expires(clockTime(code.expiresAt))}</p>
          <p className="dim">{p.words.hint}</p>
        </div>
      )}
      {code !== null && expired && <p className="dim">{TEXT.expired}</p>}
      {(code === null || expired) && (
        <div className="sync-buttons">
          <button type="button" className="button-primary" {...inFlight(cmd.busy, show)}>
            {code === null ? p.words.show : p.words.again}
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
