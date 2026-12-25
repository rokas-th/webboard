import { useEffect, useReducer } from "react";
import { Refused } from "../../actions/intents";
import type { Clock } from "../../services/clock";
import { liveItems } from "../../store/copyPlan";
import type { Registry } from "../../store/registry";
import { usePlanView, type PlanSession } from "../../store/session";
import { chipText } from "../../sync/manager";
import { T } from "../../text";
import { syncOffered } from "../../sync/offered";
import { docName, useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { CalendarBody, type CalendarReview } from "../calendar/CalendarDialog";
import { Sheet } from "../common/Sheet";
import { useDevice } from "../DeviceProvider";
import { toast } from "../../design/ui/Toast";
import { Baselines } from "../panel/Baselines";
import { calendarSummary } from "../panel/calendarText";
import { History } from "../panel/History";
import { commitPlanName } from "../panel/planName";
import { TextField } from "../panel/TextField";
import { Trash } from "../panel/Trash";
import { useRun } from "../run";
import { COPY_TEXT, TEMPLATE_TEXT } from "../shell/copyText";
import { canMoveToSpace } from "../shell/moving";
import { exportFlow } from "../shell/fileFlows";
import type { PlanFiles } from "../shell/selection";
import { useUiValue } from "../state";
import { ImportButton, SettingsRow } from "./PlansSheet";
import { useReadOnly } from "../common/readOnly";

export function CalendarSheet(p: { session: PlanSession; registry: Registry; clock: Clock; review?: CalendarReview; onClose(): void }) {
  return (
    <Sheet open title={T.phone.calendar} onClose={p.onClose}>
      <div className="calendar-sheet">
        <CalendarBody session={p.session} registry={p.registry} clock={p.clock} review={p.review} frame="sheet" onClose={p.onClose} />
      </div>
    </Sheet>
  );
}

function SyncSection(p: { session: PlanSession; onClose(): void }) {
  const { state } = useSyncState();
  const registry = useSyncRegistry();
  const { setUi } = useUiValue();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => registry.subscribe(bump), [registry]);
  const id = p.session.view().plan.id;
  const listing = registry.plans().find((l) => l.id === id);
  const movable = listing !== undefined && listing.space === null && listing.share === undefined && canMoveToSpace(registry, state);
  const move = (): void => {
    try {
      registry.movePlanToSpace(id);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      toast(e.message, "bad");
      return;
    }
    toast(T.plans.list.movedToSpace(1));
  };
  return (
    <>
      <h2>{T.sync.label}</h2>
      <button
        type="button"
        className="choice-row sync-row"
        onClick={() => {
          setUi({ settings: "sync", syncPane: null });
          p.onClose();
        }}
      >
        <span className="sync-row-label">{T.sync.label}</span> <span className="sync-row-state">{chipText(state, docName(registry))}</span>
      </button>
      {movable && (
        <div className="actions">
          <button type="button" className="button-small" onClick={move}>
            {T.plans.list.toSpace}
          </button>
        </div>
      )}
    </>
  );
}

export function PlanSheet(p: { session: PlanSession; files: PlanFiles; onDuplicate(): void; onSaveTemplate(): void; onClose(): void }) {
  const view = usePlanView(p.session);
  const readOnly = useReadOnly(p.session);
  const run = useRun(p.session);
  const { setUi } = useUiValue();
  const week = useDevice().prefs.week;
  const plan = view.plan;
  const closing = (ask: () => void) => (): void => {
    p.onClose();
    ask();
  };
  const rename = (next: string): boolean => commitPlanName(run, plan.name, next);
  return (
    <Sheet open title={T.phone.plan} onClose={p.onClose}>
      <div className="panel plan-sheet">
        <TextField className="title-input" label={T.plans.list.name} value={plan.name} readOnly={readOnly} onCommit={rename} />
        <History session={p.session} readOnly={readOnly} />
        <Trash view={view} readOnly={readOnly} run={run} />
        <Baselines view={view} readOnly={readOnly} run={run} titled />
        <h2>{T.phone.calendar}</h2>
        <p className="val-line">{calendarSummary(plan.calendar, week)}</p>
        <div className="actions">
          <button
            type="button"
            className="button-small"
            onClick={() => {
              setUi({ settings: "working-time" });
              p.onClose();
            }}
          >
            {T.phone.changeCalendar}
          </button>
        </div>
        {syncOffered() && <SyncSection session={p.session} onClose={p.onClose} />}
        <h2>{T.phone.file}</h2>
        <div className="actions">
          {liveItems(plan).length > 0 && (
            <>
              <button type="button" className="button-small" onClick={closing(p.onDuplicate)}>
                {COPY_TEXT.menu}
              </button>
              <button type="button" className="button-small" onClick={closing(p.onSaveTemplate)}>
                {TEMPLATE_TEXT.saveMenu}
              </button>
            </>
          )}
          <button type="button" className="button-small" onClick={() => void exportFlow(p.session)}>
            {T.plans.file.export}
          </button>
          <ImportButton files={p.files} />
        </div>
        <SettingsRow hasPlan onClose={p.onClose} />
      </div>
    </Sheet>
  );
}
