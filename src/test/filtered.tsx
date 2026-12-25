import type { ItemId } from "../domain/model";
import { usePlanView, type PlanSession } from "../store/session";
import { useFiltered } from "../ui/filter/useFiltered";
import { PhoneBoard } from "../ui/phone/PhoneBoard";
import { PhoneFilter } from "../ui/phone/PhoneFilter";
import { PhoneList } from "../ui/phone/PhoneList";

export function FilteredList(p: { session: PlanSession; onOpen: (item: ItemId) => void }) {
  const filtered = useFiltered(usePlanView(p.session));
  return (
    <>
      <PhoneFilter filtered={filtered} />
      <PhoneList session={p.session} filtered={filtered} onOpen={p.onOpen} />
    </>
  );
}

export function FilteredBoard(p: { session: PlanSession }) {
  const filtered = useFiltered(usePlanView(p.session));
  return (
    <>
      <PhoneFilter filtered={filtered} />
      <PhoneBoard session={p.session} filtered={filtered} />
    </>
  );
}
