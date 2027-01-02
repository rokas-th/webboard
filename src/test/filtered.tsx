import { BareDetail } from "./detail";
import type { ItemId } from "../domain/model";
import { usePlanView, type PlanSession } from "../store/session";
import { useFiltered } from "../ui/filter/useFiltered";
import { PhoneBoard } from "../ui/phone/PhoneBoard";
import { PhoneFilter } from "../ui/phone/PhoneFilter";
import { PhoneList } from "../ui/phone/PhoneList";
import { DEFAULT_PRINT, type PrintOptions } from "../ui/print/options";
import { PrintSheet } from "../ui/print/PrintSheet";
import { Timeline, type OutlineControl } from "../ui/timeline/Timeline";

export function FilteredList(p: { session: PlanSession; onOpen: (item: ItemId) => void }) {
  const filtered = useFiltered(usePlanView(p.session));
  return (
    <>
      <PhoneFilter filtered={filtered} select={null} />
      <BareDetail>
        <PhoneList session={p.session} filtered={filtered} pick={null} onOpen={p.onOpen} />
      </BareDetail>
    </>
  );
}

export function FilteredBoard(p: { session: PlanSession }) {
  const filtered = useFiltered(usePlanView(p.session));
  return (
    <>
      <PhoneFilter filtered={filtered} select={null} />
      <PhoneBoard session={p.session} filtered={filtered} />
    </>
  );
}

export function FilteredTimeline(p: { session: PlanSession; outline: OutlineControl; readOnly?: boolean }) {
  const filtered = useFiltered(usePlanView(p.session));
  return <Timeline session={p.session} filtered={filtered} outline={p.outline} readOnly={p.readOnly} />;
}

const PLAIN_PRINT: PrintOptions = { ...DEFAULT_PRINT, person: false };

const NO_FOLDS: ReadonlySet<ItemId> = new Set();

export function FilteredPrint(p: { session: PlanSession; options?: PrintOptions; collapsed?: ReadonlySet<ItemId>; onDone(): void }) {
  return <PrintSheet filtered={useFiltered(usePlanView(p.session))} options={p.options ?? PLAIN_PRINT} collapsed={p.collapsed ?? NO_FOLDS} onDone={p.onDone} />;
}
