import { useEffect, useRef, useState } from "react";
import { normalizeName } from "../../actions/build";
import { Refused } from "../../actions/intents";
import type { PlanId } from "../../domain/model";
import { useShares, useSyncRegistry } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import { usePaneCommand } from "../sync/command";
import { DEFAULT_SERVER } from "../sync/SetupPane";
import { SHARE_TEXT } from "./text";

export function JoinShareDialog(p: { onOpened(id: PlanId): void; onClose(): void }) {
  const registry = useSyncRegistry();
  const shares = useShares();
  const [code, setCode] = useState("");
  const [name, setName] = useState(registry.device.name);
  const cmd = usePaneCommand("share-join");
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const join = (): void =>
    cmd.run(async () => {
      const typed = code.trim();
      if (typed === "") throw new Refused(SHARE_TEXT.joinCodeEmpty);
      const id = await shares.join(DEFAULT_SERVER, typed, normalizeName(name));
      toast(SHARE_TEXT.joined);
      if (!shown.current) return;
      p.onClose();
      if (registry.plans().some((l) => l.id === id)) p.onOpened(id);
    });
  return (
    <Dialog label={SHARE_TEXT.joinTitle} onClose={p.onClose}>
      <div className="sync-form">
        <p className="share-text">{SHARE_TEXT.joinText}</p>
        <label className="sync-field">
          <span>{SHARE_TEXT.joinCode}</span>
          <input type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={SHARE_TEXT.joinCodeForm} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="sync-field">
          <span>{SHARE_TEXT.joinDevice}</span>
          <input type="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="sync-buttons">
          <button type="button" className="button-primary" {...inFlight(cmd.busy, join)}>
            {SHARE_TEXT.joinConfirm}
          </button>
        </div>
        {cmd.errors.map((m, i) => (
          <p key={i} className="sync-error bad" role="alert">
            {m}
          </p>
        ))}
      </div>
    </Dialog>
  );
}
