import { useState } from "react";
import { normalizeName } from "../../actions/build";
import { syncSetup } from "../../services/ipc";
import { useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { T } from "../../text";
import { inFlight } from "../../design/ui/inFlight";
import { enrolNamedThenRestart, usePaneCommand } from "./command";

export const DEFAULT_SERVER = "https://webboard.rokass.org";

const TEXT = T.sync.form;

export function SetupPane() {
  const registry = useSyncRegistry();
  const { restart } = useSyncState();
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [secret, setSecret] = useState("");
  const [name, setName] = useState(registry.device.name);
  const cmd = usePaneCommand("setup", "enrol");
  const create = (): void =>
    cmd.run(async () => {
      const deviceName = normalizeName(name);
      await enrolNamedThenRestart(
        async () => {
          await syncSetup(server, secret, deviceName);
          setSecret("");
        },
        () => registry.renameDevice(deviceName),
        restart,
        TEXT.created,
      );
    });
  return (
    <div className="sync-form">
      <label className="sync-field">
        <span>{TEXT.server}</span>
        <input type="url" value={server} onChange={(e) => setServer(e.target.value)} />
      </label>
      <label className="sync-field">
        <span>{TEXT.secret}</span>
        <input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
      </label>
      <label className="sync-field">
        <span>{TEXT.device}</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="sync-buttons">
        <button type="button" className="button-primary" {...inFlight(cmd.busy, create)}>
          {TEXT.create}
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
