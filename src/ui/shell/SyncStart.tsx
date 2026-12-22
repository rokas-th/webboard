import { syncOffered } from "../../sync/offered";
import type { SyncPane } from "../state";

export function SyncStart(p: { onSync(pane: SyncPane): void }) {
  if (!syncOffered()) return null;
  return (
    <>
      <button type="button" onClick={() => p.onSync("join")}>
        Join with a code
      </button>
      <button type="button" onClick={() => p.onSync("setup")}>
        Set up sync
      </button>
    </>
  );
}
