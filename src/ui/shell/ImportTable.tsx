import { useContext, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { normalizeName } from "../../actions/build";
import { importedPlanToast } from "../../actions/copy";
import { yearsOf, type Placed } from "../../actions/table";
import type { Calendar } from "../../domain/calendar";
import type { PlanId } from "../../domain/model";
import { guessColumns, type Field, type Picks } from "../../import/table/columns";
import { columnName, DATE_ORDERS } from "../../import/table/problems";
import { dateCells, readRows, type ReadTable } from "../../import/table/read";
import { decodeTable, parseTable, TableError, type Table } from "../../import/table/text";
import { guessOrder, type DateOrder } from "../../import/table/values";
import { toast } from "../../design/ui/Toast";
import { inFlight } from "../../design/ui/inFlight";
import { CANCEL_LABEL } from "../../services/alert";
import { AppError } from "../../services/ipc";
import { pickTable } from "../../store/file";
import type { Registry } from "../../store/registry";
import { usePlanViewOf, type PlanSession } from "../../store/session";
import { countedConflicts } from "../choices/HeadCounts";
import { Dialog } from "../common/Dialog";
import { useCloseGuard } from "../common/dismiss";
import { Sheet } from "../common/Sheet";
import { useDevice } from "../DeviceProvider";
import { offerBuilt, OpenChoice } from "../run";
import type { Made } from "./madeToast";
import { surfaced } from "./selection";
import { closeTable, finishTable, isOtherTable, isTableShown, patchTable, takeTablePlan, useTableAsk, useTablePlan, type Into, type TableAsk, type TableDraft } from "./tableDraft";
import { TABLE_FIELDS, TABLE_HEADS, TABLE_MORE_FIELDS, TABLE_TEXT } from "./tableText";
import { toastError } from "../common/toastError";
import { errorWhole } from "../../services/errorSaid";

const PREVIEW_ROWS = 8;

type Outcome<T> = { ok: true; value: T } | { ok: false; message: string };

const NOTHING_READ: ReadTable = { rows: [], problems: [] };

const attempt = <T,>(make: () => T): Outcome<T> => {
  try {
    return { ok: true, value: make() };
  } catch (e) {
    return { ok: false, message: e instanceof TableError ? errorWhole(e) : surfaced(e) };
  }
};

const presetName = (file: string | undefined): string => {
  const bare = (file ?? "").replace(/\.[^.]*$/, "").trim();
  return bare === "" ? TABLE_TEXT.presetName : bare;
};

const signature = (placed: Placed): string => JSON.stringify([placed.rows.map((r) => [r.n, r.cells]), placed.problems.map((x) => x.text)]);

interface Question<T> {
  key: string;
  load(): Promise<T>;
}

function useAnswer<T>(question: Question<T> | null): Outcome<T> | null {
  const asked = question === null ? null : question.key;
  const latest = useRef(question);
  const [answer, setAnswer] = useState<{ asked: string; outcome: Outcome<T> } | null>(null);
  useLayoutEffect(() => {
    latest.current = question;
  });
  useEffect(() => {
    const { current: open } = latest;
    if (asked === null || open === null) return;
    const current = { yes: true };
    const take = (outcome: Outcome<T>): void => {
      if (current.yes) setAnswer({ asked, outcome });
    };
    open.load().then(
      (value) => take({ ok: true, value }),
      (e: unknown) => take({ ok: false, message: surfaced(e) }),
    );
    return () => {
      current.yes = false;
    };
  }, [asked]);
  return answer !== null && answer.asked === asked ? answer.outcome : null;
}

interface TableColumns {
  head: string;
  picks: Picks;
  guessed: Picks;
  order: DateOrder;
  chosenOrder: DateOrder | null;
}

function useColumns(table: Table | null, draft: TableDraft): TableColumns | null {
  const { region: locale } = useDevice();
  const { columns } = draft;
  return useMemo(() => {
    if (table === null) return null;
    const head = JSON.stringify(table.head);
    const guessed = guessColumns(table.head);
    const own = columns !== null && columns.head === head ? columns : null;
    const picks = own?.picks ?? guessed;
    const chosenOrder = own?.order ?? null;
    return { head, guessed, picks, chosenOrder, order: chosenOrder ?? guessOrder(dateCells(table, picks), locale) };
  }, [table, columns, locale]);
}

function ColumnSelect(p: { field: Field; label: string; table: Table; picks: Picks; onPick(field: Field, at: number | null): void }) {
  return (
    <label className="table-select">
      <span>{p.label}</span>
      <select value={p.picks[p.field] ?? ""} onChange={(e) => p.onPick(p.field, e.target.value === "" ? null : Number(e.target.value))}>
        <option value="">{TABLE_TEXT.notThere}</option>
        {p.table.head.map((_, at) => (
          <option key={at} value={at}>
            {columnName(p.table.head, at)}
          </option>
        ))}
      </select>
    </label>
  );
}

const isOrder = (value: string): value is DateOrder => value in DATE_ORDERS;

function Columns(p: { table: Table; columns: TableColumns; more: boolean; onChange(patch: Partial<TableDraft>): void }) {
  const { table, columns } = p;
  const pick = (field: Field, at: number | null): void => {
    const kept = Object.fromEntries(Object.entries(columns.picks).filter(([f, was]) => f !== field && was !== at));
    p.onChange({ columns: { head: columns.head, picks: at === null ? kept : { ...kept, [field]: at }, order: columns.chosenOrder } });
  };
  const setOrder = (value: string): void => {
    if (!isOrder(value)) throw new Error(`ImportTable: ${JSON.stringify(value)} is no order of dates`);
    p.onChange({ columns: { head: columns.head, picks: columns.picks, order: value } });
  };
  const selects = (fields: typeof TABLE_FIELDS) => fields.map(([field, label]) => <ColumnSelect key={field} field={field} label={label} table={table} picks={columns.picks} onPick={pick} />);
  return (
    <div className="table-columns">
      <p className="table-line">{TABLE_TEXT.columns}</p>
      <div className="table-map">
        {selects(TABLE_FIELDS)}
        <label className="table-select">
          <span>{TABLE_TEXT.dates}</span>
          <select value={columns.order} onChange={(e) => setOrder(e.target.value)}>
            {Object.entries(DATE_ORDERS).map(([order, text]) => (
              <option key={order} value={order}>
                {text}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="table-further" open={p.more}>
        <summary
          onClick={(e) => {
            e.preventDefault();
            p.onChange({ more: !p.more });
          }}
        >
          {TABLE_TEXT.more}
        </summary>
        <div className="table-map">{selects(TABLE_MORE_FIELDS)}</div>
      </details>
    </div>
  );
}

function Destination(p: { plan: { name: string }; into: Into | null; blocked: string | null; onInto(into: Into): void }) {
  const group = useId();
  const reason = useId();
  const row = (into: Into, text: string, blocked: string | null) => (
    <label className={p.into === into ? "step-pick-row on" : "step-pick-row"}>
      <input type="radio" name={group} value={into} checked={p.into === into} disabled={blocked !== null} aria-describedby={blocked === null ? undefined : reason} onChange={() => p.onInto(into)} />
      <span className="step-pick-name">{text}</span>
    </label>
  );
  return (
    <div className="table-into" role="radiogroup" aria-label={TABLE_TEXT.into}>
      <span className="table-label" aria-hidden="true">
        {TABLE_TEXT.into}
      </span>
      {row("new", TABLE_TEXT.newPlan, null)}
      {row("this", TABLE_TEXT.thisPlan(p.plan.name), p.blocked)}
      {p.blocked !== null && (
        <p id={reason} className="table-blocked">
          {p.blocked}
        </p>
      )}
    </div>
  );
}

function Preview(p: { placed: Placed }) {
  const { rows, problems } = p.placed;
  const others = rows.length - PREVIEW_ROWS;
  return (
    <>
      {rows.length > 0 && (
        <div className="table-preview">
          <table>
            <thead>
              <tr>
                {TABLE_HEADS.map(([field, text]) => (
                  <th key={field} scope="col">
                    {text}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, PREVIEW_ROWS).map((row) => (
                <tr key={row.n}>
                  {TABLE_HEADS.map(([field]) => (
                    <td key={field} className={(field === "start" || field === "days") && row.bad.has(field) ? "bad" : undefined}>
                      {row.cells[field] === "" ? TABLE_TEXT.noCell : row.cells[field]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {others > 0 && <p className="table-more">{TABLE_TEXT.others(others)}</p>}
      {problems.length > 0 && (
        <div className="table-problems">
          <p>{TABLE_TEXT.check}</p>
          <ul>
            {problems.map((problem, i) => (
              <li key={i}>{problem.text}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const Alert = (p: { text: string }) => (
  <p className="table-error bad" role="alert">
    {p.text}
  </p>
);

interface Host {
  registry: Registry;
  session: PlanSession | null;
}

function ImportBody(p: Host & { ask: TableAsk }) {
  const { registry, ask } = p;
  const { key, draft, plan } = ask;
  const openChoice = useContext(OpenChoice);
  if (openChoice === null) throw new Error("ImportTable needs an OpenChoice provider");
  const session = plan !== null && p.session !== null && p.session.view().plan.id === plan.id ? p.session : null;
  const view = usePlanViewOf(session);
  const blocked = plan === null ? null : session === null ? TABLE_TEXT.closed(plan.name) : session.readOnlyReason;
  const barred = plan === null || blocked !== null;
  const into: Into | null = barred ? (draft.into === "this" && plan !== null ? null : "new") : draft.into;

  const change = (patch: Partial<TableDraft>): void => patchTable(key, { changed: false, error: null, ...patch });

  const text = useDeferredValue(draft.text);
  const parsed = useMemo(() => attempt(() => parseTable(text)), [text]);
  const table = parsed.ok ? parsed.value : null;
  const columns = useColumns(table, draft);
  const named = columns !== null && columns.picks.name !== undefined;
  const read = useMemo(() => (table === null || columns === null || !named ? NOTHING_READ : readRows(table, columns.picks, columns.order)), [table, columns, named]);

  const years = useMemo(() => yearsOf(read), [read]);
  const forNew = useAnswer(into === "new" && named ? { key: years.join(","), load: () => registry.tableCalendar(years) } : null);
  const holidays = into === "this" && named && session !== null ? session.tableHolidays(read) : null;
  const unloaded = holidays === null ? [] : holidays.unloaded;
  const forThis = useAnswer(unloaded.length === 0 ? null : holidays);
  const settled = unloaded.length === 0 || (forThis !== null && forThis.ok);
  const calendar = forNew !== null && forNew.ok ? forNew.value.calendar : null;
  const placed = useMemo((): Outcome<Placed> | null => {
    if (!named) return null;
    if (into === "this" && settled && session !== null && view !== null) return attempt(() => session.placeTable(read));
    if (into === "new" && calendar !== null) return attempt(() => registry.placeNewTable(calendar, read));
    return null;
  }, [named, into, settled, session, view, calendar, read, registry]);
  const ready = placed !== null && placed.ok ? placed.value : null;
  const failed = [placed, forNew, forThis].flatMap((o) => (o !== null && !o.ok ? [o.message] : []));

  const loading = (into === "new" && named && forNew === null) || (unloaded.length > 0 && forThis === null);
  const missing = forNew !== null && forNew.ok ? forNew.value.missing : forThis !== null && forThis.ok ? unloaded : [];
  const lacking = ready === null ? [] : ready.lacking.filter((y) => !missing.includes(y));

  useCloseGuard(draft.text.trim() !== "" && !draft.busy ? { title: TABLE_TEXT.discardTitle, message: TABLE_TEXT.discardMessage } : null);

  const setText = (next: string): void => change({ text: next, fileError: null, ...(next === "" || (draft.file !== null && isOtherTable(draft.text, next)) ? { file: null } : {}) });
  const chooseFile = async (): Promise<void> => {
    patchTable(key, { picking: true });
    try {
      const picked = await pickTable();
      if (picked === null) return;
      const { text: found, encoding } = decodeTable(picked.bytes, picked.name);
      change({ text: found.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), file: { name: picked.name, encoding }, fileError: null });
    } catch (e) {
      const message = e instanceof TableError ? errorWhole(e) : surfaced(e);
      if (isTableShown(key)) change({ fileError: message });
      else toast(message, "bad");
    } finally {
      patchTable(key, { picking: false });
    }
  };

  const importHere = (shown: Placed, target: PlanSession): void => {
    const built = attempt(() => (signature(target.placeTable(read)) === signature(shown) ? target.importTable(read) : null));
    if (!built.ok) {
      change({ error: built.message });
      return;
    }
    if (built.value === null) {
      change({ changed: true });
      return;
    }
    closeTable();
    offerBuilt(target, openChoice, built.value);
  };
  const conflictsOf = async (id: PlanId): Promise<number> => countedConflicts((await registry.session(id)).view()).length;
  const importNew = async (days: Calendar): Promise<void> => {
    change({ busy: true });
    try {
      const name = normalizeName(draft.name ?? presetName(draft.file?.name));
      const id = await registry.createPlanFromTable(name, days, read);
      const conflicts = await conflictsOf(id).catch((e: unknown) => {
        if (!(e instanceof AppError)) throw e;
        toastError(e);
        return 0;
      });
      finishTable(key, { id, before: plan === null ? null : plan.id, text: importedPlanToast(name, read.rows.length, conflicts) });
    } catch (e) {
      const message = surfaced(e);
      if (isTableShown(key)) change({ error: message });
      else toast(message, "bad");
    } finally {
      patchTable(key, { busy: false });
    }
  };
  const press = (): void => {
    if (ready === null) return;
    if (into === "this" && session !== null) importHere(ready, session);
    if (into === "new" && calendar !== null) void importNew(calendar);
  };

  const n = read.rows.length;
  const summary = table === null ? null : !named ? TABLE_TEXT.chooseName : into === null ? TABLE_TEXT.chooseInto : TABLE_TEXT.ready(n, table.lines.length);
  const more = columns !== null && (draft.more ?? TABLE_MORE_FIELDS.some(([field]) => columns.guessed[field] !== undefined));
  const guessedFile = draft.file !== null && draft.file.encoding === "windows-1252" ? draft.file.name : null;
  return (
    <>
      <div className="table-scroll">
        <div className="table-source">
          <div className="table-choose">
            <button type="button" {...inFlight(draft.picking || draft.busy, () => void chooseFile())}>
              {TABLE_TEXT.choose}
            </button>
            {draft.file !== null && <span className="table-file">{draft.file.name}</span>}
          </div>
          {draft.fileError !== null && <Alert text={draft.fileError} />}
          {guessedFile !== null && <p className="table-note">{TABLE_TEXT.guessedEncoding(guessedFile)}</p>}
          <p className="table-line">{TABLE_TEXT.paste}</p>
          <textarea
            className="table-text"
            aria-label={TABLE_TEXT.text}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
            readOnly={draft.busy}
            value={draft.text}
            onChange={(e) => setText(e.target.value)}
          />
          {!parsed.ok && <Alert text={parsed.message} />}
        </div>
        {table !== null && columns !== null && <Columns table={table} columns={columns} more={more} onChange={change} />}
        {plan !== null && <Destination plan={plan} into={into} blocked={blocked} onInto={(next) => change({ into: next })} />}
        {into === "new" && (
          <label className="sync-field">
            <span>{TABLE_TEXT.planName}</span>
            <input type="text" autoComplete="off" readOnly={draft.busy} value={draft.name ?? presetName(draft.file?.name)} onChange={(e) => change({ name: e.target.value })} />
          </label>
        )}
        <div className="table-days" aria-live="polite">
          {loading && <p className="table-calendar">{TABLE_TEXT.loading}</p>}
          {missing.length > 0 && <p className="table-calendar">{TABLE_TEXT.missing(missing)}</p>}
          {lacking.length > 0 && <p className="table-calendar">{TABLE_TEXT.lacking(lacking)}</p>}
        </div>
        {ready !== null && <Preview placed={ready} />}
      </div>
      <div className="table-foot">
        {draft.changed && <Alert text={TABLE_TEXT.changed} />}
        {[...failed, ...(draft.error === null ? [] : [draft.error])].map((message) => (
          <Alert key={message} text={message} />
        ))}
        <p className="table-summary" aria-live="polite">
          {summary}
        </p>
        <div className="modal-actions">
          <button type="button" onClick={closeTable}>
            {CANCEL_LABEL}
          </button>
          <button type="button" className="button-primary" disabled={n === 0 || into === null} {...inFlight(draft.busy || ready === null || text !== draft.text, press)}>
            {TABLE_TEXT.confirm(n)}
          </button>
        </div>
      </div>
    </>
  );
}

export function ImportTable(p: Host & { frame?: "dialog" | "sheet"; onOpen(id: PlanId): void; onMade(made: Made): void }) {
  const { onOpen, onMade } = p;
  const ask = useTableAsk();
  const made = useTablePlan();
  useEffect(() => {
    if (made === null) return;
    const plan = takeTablePlan();
    if (plan === null) return;
    onOpen(plan.id);
    onMade(plan);
  }, [made, onOpen, onMade]);
  if (ask === null) return null;
  const body = <ImportBody registry={p.registry} session={p.session} ask={ask} />;
  if (p.frame === "sheet") {
    return (
      <Sheet open title={TABLE_TEXT.title} onClose={closeTable}>
        <div className="table-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={TABLE_TEXT.title} size="table" onClose={closeTable}>
      {body}
    </Dialog>
  );
}
