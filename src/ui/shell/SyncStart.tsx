import { shareOffered, syncOffered } from "../../sync/offered";
import { SHARE_TEXT } from "../share/text";
import type { SyncPane } from "../state";

export function SyncStart(p: { onSync(pane: SyncPane): void; onJoinShare?: () => void }) {
  if (!syncOffered()) return null;
  return (
    <>
      <button type="button" onClick={() => p.onSync("join")}>
        Join with a code
      </button>
      <button type="button" onClick={() => p.onSync("setup")}>
        Set up sync
      </button>
      {shareOffered() && p.onJoinShare !== undefined && (
        <button type="button" onClick={p.onJoinShare}>
          {SHARE_TEXT.open}
        </button>
      )}
    </>
  );
}
