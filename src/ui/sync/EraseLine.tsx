import { fmtFull, localToday } from "../../domain/dates";
import { useLicence } from "../../sync/SyncProvider";
import { T } from "../../text";
import { useDateStyle } from "../DeviceProvider";

export function useEraseDate(): string | null {
  const style = useDateStyle();
  const at = useLicence().view.entitlement?.eraseAt;
  return at === undefined ? null : fmtFull(localToday(new Date(at)), style);
}

export function EraseLine(p: { className: string }) {
  const date = useEraseDate();
  return date === null ? null : <p className={p.className}>{T.sync.store.erased(date)}</p>;
}
