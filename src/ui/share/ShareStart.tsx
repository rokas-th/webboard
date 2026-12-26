import { useState } from "react";
import { normalizeName } from "../../actions/build";
import { Refused } from "../../actions/intents";
import { AppError } from "../../services/ipc";
import type { PlanListing } from "../../store/registry";
import { docName, useJoined, useShares, useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { inFlight } from "../../design/ui/inFlight";
import { canMoveToSpace } from "../shell/moving";
import type { SyncPane } from "../state";
import { usePaneCommand } from "../sync/command";
import { useEraseDate } from "../sync/EraseLine";
import { syncMessage } from "../sync/SyncPanes";
import { Errors } from "./People";
import { T } from "../../text";
import { SHARE_TEXT } from "./text";

export function Hint(p: { lines: readonly string[]; bad?: boolean; action: string; onAction(): void }) {
  return (
    <>
      {p.lines.map((line) => (
        <p key={line} className={p.bad === true ? "share-text bad" : "share-text"}>
          {line}
        </p>
      ))}
      <div className="sync-buttons">
        <button type="button" className="button-primary" onClick={p.onAction}>
          {p.action}
        </button>
      </div>
    </>
  );
}

function StartForm(p: { listing: PlanListing; me: string }) {
  const shares = useShares();
  const [name, setName] = useState(p.me);
  const cmd = usePaneCommand("share-start");
  const start = (): void =>
    cmd.run(async () => {
      if (name.trim() === "") throw new Refused(SHARE_TEXT.yourNameEmpty);
      try {
        await shares.share(p.listing.id, normalizeName(name));
      } catch (e) {
        if (!(e instanceof AppError) || shares.starting(p.listing.id) === null) throw e;
      }
    });
  return (
    <div className="sync-form">
      <p className="share-text">{SHARE_TEXT.startText}</p>
      {p.listing.space === null && <p className="share-text">{SHARE_TEXT.alsoMoves}</p>}
      <label className="sync-field">
        <span>{SHARE_TEXT.yourName}</span>
        <input type="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="share-text dim">{SHARE_TEXT.yourNameHint}</p>
      <div className="sync-buttons">
        <button type="button" className="button-primary" {...inFlight(cmd.busy, start)}>
          {SHARE_TEXT.start}
        </button>
      </div>
      <Errors messages={cmd.errors} />
    </div>
  );
}

export function ShareStart(p: { listing: PlanListing; me: string; onSync(pane: SyncPane | null): void }) {
  const registry = useSyncRegistry();
  const { state } = useSyncState();
  const joined = useJoined();
  const erased = useEraseDate();
  const openSync = (): void => p.onSync(null);
  const broken = (
    <Hint bad lines={state.kind === "error" ? [SHARE_TEXT.syncBroken, syncMessage(state, docName(registry))] : [SHARE_TEXT.syncBroken]} action={SHARE_TEXT.openSync} onAction={openSync} />
  );
  if (joined === null) return state.kind === "error" ? broken : <p className="share-text dim">{SHARE_TEXT.syncReading}</p>;
  if (joined.revoked) return broken;
  if (joined.space === null) return <Hint lines={[SHARE_TEXT.needsSync]} action={SHARE_TEXT.setUpSync} onAction={() => p.onSync("setup")} />;
  if (joined.space.syncOff === true) return <Hint lines={[SHARE_TEXT.needsSync]} action={SHARE_TEXT.turnOnSync} onAction={openSync} />;
  if (state.kind === "error" && state.code === "lapsed") return <Hint bad lines={[SHARE_TEXT.ownLapsed, ...(erased === null ? [] : [T.sync.store.erased(erased)])]} action={SHARE_TEXT.openSync} onAction={openSync} />;
  if (!canMoveToSpace(registry, state)) return broken;
  return <StartForm listing={p.listing} me={p.me} />;
}
