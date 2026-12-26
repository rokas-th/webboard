import { fmtFull, localToday } from "../../domain/dates";
import { useLicence } from "../../sync/SyncProvider";
import { T } from "../../text";
import { useDateStyle } from "../DeviceProvider";

export function useEraseText(say: (date: string) => string): string | null {
  const style = useDateStyle();
  const { entitlement, dateUnread } = useLicence().view;
  const at = entitlement?.eraseAt;
  if (at !== undefined) return say(fmtFull(localToday(new Date(at)), style));
  return dateUnread ? T.sync.store.eraseUnread : null;
}

export function EraseLine(p: { className: string }) {
  const text = useEraseText(T.sync.store.erased);
  return text === null ? null : <p className={p.className}>{text}</p>;
}
