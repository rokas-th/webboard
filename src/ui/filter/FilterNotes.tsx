import { MineNote } from "../list/MineNote";
import { REMOVED_VALUE } from "./text";
import type { Filtered } from "./useFiltered";

export function FilterNotes({ filtered }: { filtered: Filtered }) {
  if (!filtered.removed && filtered.mine === null) return null;
  return (
    <div className="filter-notes">
      {filtered.removed && <p role="status">{REMOVED_VALUE}</p>}
      {filtered.mine !== null && <MineNote line={filtered.mine} />}
    </div>
  );
}
