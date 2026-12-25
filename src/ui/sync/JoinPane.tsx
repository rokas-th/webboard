import { useState } from "react";
import { normalizeName } from "../../actions/build";
import { syncPairJoin } from "../../services/ipc";
import { useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { T } from "../../text";
import { inFlight } from "../../design/ui/inFlight";
import { enrolNamedThenRestart, usePaneCommand } from "./command";
import { DEFAULT_SERVER } from "./SetupPane";

const TEXT = T.sync.form;

export function JoinPane() {
  const registry = useSyncRegistry();
  const { restart } = useSyncState();
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [code, setCode] = useState("");
  const [name, setName] = useState(registry.device.name);
  const cmd = usePaneCommand("join", "enrol");
  const join = (): void =>
    cmd.run(async () => {
      const deviceName = normalizeName(name);
      await enrolNamedThenRestart(
        async () => {
          await syncPairJoin(server, code, deviceName);
        },
        () => registry.renameDevice(deviceName),
        restart,
        TEXT.joined,
      );
    });
  return (
    <div className="sync-form">
      <label className="sync-field">
        <span>{TEXT.server}</span>
        <input type="url" value={server} onChange={(e) => setServer(e.target.value)} />
      </label>
      <label className="sync-field">
        <span>{TEXT.code}</span>
        <input type="text" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <label className="sync-field">
        <span>{TEXT.device}</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="sync-buttons">
        <button type="button" className="button-primary" {...inFlight(cmd.busy, join)}>
          {TEXT.join}
        </button>
      </div>
      {cmd.errors.map((m, i) => (
        <p key={i} className="sync-error bad">
          {m}
        </p>
      ))}
    </div>
  );
}
