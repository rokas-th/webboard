import { useRef, useState } from "react";
import { newItemIntent } from "../../actions/newItem";
import type { IsoDate } from "../../domain/dates";
import type { ItemId, ItemKind } from "../../domain/model";
import { usePlanView, type PlanSession } from "../../store/session";
import { T } from "../../text";
import { HeldChip } from "../choices/HeldChip";
import { NewItemMenu } from "../common/NewItemMenu";
import { pressStep } from "../../design/ui/stepFocus";
import { createdItem, NEW_NAME } from "../palette/commands";
import { useRun } from "../run";
import type { PlanFiles } from "../shell/selection";
import { SyncChip } from "../shell/SyncChip";
import { useUiValue } from "../state";
import { PlanSheet } from "./PlanSheet";
import { useReadOnly } from "../common/readOnly";

function PlanTools(p: { session: PlanSession; files: PlanFiles; today(): IsoDate; onChoose(choice: string): void; onCreated(id: ItemId): void; onDuplicate(): void; onSaveTemplate(): void }) {
  const view = usePlanView(p.session);
  const readOnly = useReadOnly(p.session);
  const run = useRun(p.session);
  const { ui } = useUiValue();
  const [sheet, setSheet] = useState(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const redoButton = useRef<HTMLButtonElement>(null);
  const create = (kind: ItemKind): void => {
    const built = run.run(newItemIntent(p.session.view(), p.today(), kind, NEW_NAME[kind], { parent: null, after: null }));
    if (built !== null) p.onCreated(createdItem(built));
  };
  return (
    <>
      <span className="phone-plan-name">{view.plan.name}</span>
      <HeldChip view={view} onChoose={p.onChoose} />
      <NewItemMenu label="+" className="button-primary phone-add" disabled={readOnly} onPick={create} />
      <button
        ref={undoButton}
        type="button"
        className="button-small phone-glyph"
        aria-label={T.common.undo}
        title={T.common.undo}
        disabled={readOnly || !p.session.canUndo()}
        onClick={(e) => pressStep(e.currentTarget, () => run.undo(), redoButton, "PhoneTopBar")}
      >
        ↶
      </button>
      <button
        ref={redoButton}
        type="button"
        className="button-small phone-glyph"
        aria-label={T.common.redo}
        title={T.common.redo}
        disabled={readOnly || !p.session.canRedo()}
        onClick={(e) => pressStep(e.currentTarget, () => run.redo(), undoButton, "PhoneTopBar")}
      >
        ↷
      </button>
      <SyncChip compact />
      <button type="button" className="button-small phone-more" aria-label={T.phone.plan} aria-haspopup="dialog" onClick={() => setSheet(true)}>
        ⋯
      </button>
      {sheet && ui.dialog === null && <PlanSheet session={p.session} files={p.files} onDuplicate={p.onDuplicate} onSaveTemplate={p.onSaveTemplate} onClose={() => setSheet(false)} />}
    </>
  );
}

export function PhoneTopBar(p: {
  name: string | null;
  session: PlanSession | null;
  files: PlanFiles;
  today(): IsoDate;
  onPlans(): void;
  onChoose(choice: string): void;
  onCreated(id: ItemId): void;
  onDuplicate(): void;
  onSaveTemplate(): void;
}) {
  return (
    <header className="phone-head">
      <button type="button" className="button-small" onClick={p.onPlans}>
        {T.plans.list.title}
      </button>
      {p.session !== null ? (
        <PlanTools
          key={p.session.view().plan.id}
          session={p.session}
          files={p.files}
          today={p.today}
          onChoose={p.onChoose}
          onCreated={p.onCreated}
          onDuplicate={p.onDuplicate}
          onSaveTemplate={p.onSaveTemplate}
        />
      ) : (
        <>
          {p.name !== null && <span className="phone-plan-name">{p.name}</span>}
          <SyncChip compact />
        </>
      )}
    </header>
  );
}
