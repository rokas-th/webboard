import { fmtFull, fmtShort, LOG_STYLE, type DateStyle, type IsoDate } from "../../domain/dates";
import type { PlanView } from "../../store/doc";
import { BOOT, T } from "../../text";
import type { Run } from "../run";
import { useDateStyle } from "../DeviceProvider";
import { useUiValue } from "../state";
import { TextField } from "./TextField";

const TEXT = T.panel.baselines;

const NAME_STYLE: DateStyle = BOOT.lang === "de" ? { format: "system", order: "dm-de" } : LOG_STYLE;

export const baselineDefault = (today: IsoDate): string => T.names.baseline(fmtFull(today, NAME_STYLE));

export function Baselines(p: { view: PlanView; readOnly: boolean; run: Run; titled: boolean }) {
  const { ui, setUi } = useUiValue();
  const style = useDateStyle();
  const list = [...p.view.plan.baselines.values()].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1));
  return (
    <>
      {p.titled && <h2>{TEXT.title}</h2>}
      {list.length > 0 && (
        <div className="baselines">
          {list.map((b) => {
            const shown = ui.baseline === b.id;
            return (
              <div key={b.id} className={shown ? "baseline-row shown" : "baseline-row"} data-baseline={b.id}>
                <TextField
                  className="baseline-name"
                  label={TEXT.name}
                  value={b.name}
                  readOnly={p.readOnly}
                  onCommit={(next) => p.run.run({ t: "baseline", op: "rename", id: b.id, name: next }) !== null}
                />
                <span className="baseline-at">{fmtShort(b.at, style)}</span>
                <button type="button" className="button-small" aria-pressed={shown} onClick={() => setUi({ baseline: shown ? null : b.id })}>
                  {shown ? TEXT.hide : TEXT.show}
                </button>
                {!p.readOnly && (
                  <button type="button" className="button-small" onClick={() => p.run.run({ t: "baseline", op: "remove", id: b.id })}>
                    {TEXT.remove}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {list.length === 0 && (
        <div className="baselines-none">
          <h3>{T.panel.baselinesNone.title}</h3>
          <p>{T.panel.baselinesNone.what}</p>
        </div>
      )}
      {!p.readOnly && (
        <div className="actions">
          <button type="button" className="button-small" onClick={() => p.run.run({ t: "baseline", op: "save", name: baselineDefault(p.view.today) })}>
            {TEXT.save}
          </button>
        </div>
      )}
    </>
  );
}
