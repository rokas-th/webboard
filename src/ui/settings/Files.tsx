import { useId } from "react";
import type { Clock } from "../../services/clock";
import { usePlanView, type PlanSession } from "../../store/session";
import { T } from "../../text";
import { meFor } from "../device";
import { useDevice } from "../DeviceProvider";
import { ImportButton } from "../phone/PlansSheet";
import { exportFlow, exportIcsFlow, exportListCsvFlow } from "../shell/fileFlows";
import type { PlanFiles } from "../shell/selection";
import { openTable } from "../shell/tableDraft";
import { TABLE_TEXT } from "../shell/tableText";
import { Row } from "../../design/ui/Row";
import { FILES_LABELS } from "./sections";

const SECTION = "files";

const TEXT = T.settings.files;

export const { noPlanExport: NO_PLAN_EXPORT, noPlanIcs: NO_PLAN_ICS, csvLine: CSV_LINE, backupHint: BACKUP_HINT, icsHint } = TEXT;

function IcsRow(p: { session: PlanSession; clock: Clock }) {
  const view = usePlanView(p.session);
  const hint = useId();
  return (
    <Row section={SECTION} row="ics" label={FILES_LABELS.ics} rowClassName="files-row" hint={{ id: hint, text: icsHint(view.plan.name) }}>
      <button type="button" aria-describedby={hint} onClick={() => void exportIcsFlow(p.session, p.clock)}>
        {TEXT.icsExport}
      </button>
    </Row>
  );
}

function BackupRow(p: { backup(): void }) {
  const hint = useId();
  return (
    <Row section={SECTION} row="backup" label={FILES_LABELS.backup} rowClassName="files-row" hint={{ id: hint, text: BACKUP_HINT }}>
      <button type="button" aria-describedby={hint} onClick={p.backup}>
        {TEXT.backUp}
      </button>
    </Row>
  );
}

export function Files(p: { session: PlanSession | null; files: PlanFiles; clock: Clock; backup(): void }) {
  const prefs = useDevice().prefs;
  const session = p.session;
  return (
    <>
      <Row section={SECTION} row="import" label={FILES_LABELS.import}>
        <ImportButton files={p.files} />
      </Row>
      <Row section={SECTION} row="table" label={FILES_LABELS.table}>
        <button type="button" onClick={() => openTable(session)}>
          {TABLE_TEXT.menu}
        </button>
      </Row>
      <Row section={SECTION} row="export" label={FILES_LABELS.export} className={session === null ? undefined : "settings-export"}>
        {session === null ? (
          <span className="settings-value dim">{NO_PLAN_EXPORT}</span>
        ) : (
          <>
            <div className="actions">
              <button type="button" onClick={() => void exportFlow(session)}>
                {TEXT.planExport}
              </button>
              <button type="button" onClick={() => void exportListCsvFlow(session, { me: meFor(prefs, session.view().plan.id), week: prefs.week })}>
                {TEXT.csvExport}
              </button>
            </div>
            <p className="settings-value dim">{CSV_LINE}</p>
          </>
        )}
      </Row>
      {session === null ? (
        <Row section={SECTION} row="ics" label={FILES_LABELS.ics} rowClassName="files-row">
          <span className="settings-value dim">{NO_PLAN_ICS}</span>
        </Row>
      ) : (
        <IcsRow session={session} clock={p.clock} />
      )}
      <BackupRow backup={p.backup} />
    </>
  );
}
