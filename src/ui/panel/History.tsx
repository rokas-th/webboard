import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Preview } from "../../actions/intents";
import { OfferRefused } from "../../actions/undo";
import type { ActionId } from "../../log/types";
import { usePlanView, type HistoryEntry, type PlanSession } from "../../store/session";
import type { AuthorBook, AuthorName } from "../../sync/authors";
import { T } from "../../text";
import { Dialog } from "../common/Dialog";
import { Sheet } from "../common/Sheet";
import { OpenChoice, useExec } from "../run";
import { SHARE_TEXT } from "../share/text";
import { useUiValue } from "../state";
import { useDateStyle } from "../DeviceProvider";
import { authorChoices, personColour, type Author } from "./historyAuthor";
import { historyTime, labelText, revertText } from "./historyText";
import { useHistoryAuthors, useNamedShare, type AuthoredEntry, type NamedShare } from "./useHistoryAuthors";

const TEXT = T.panel.history;

export const HISTORY_PAGE = 50;

const entryOf = (session: PlanSession, id: ActionId): HistoryEntry => {
  const found = session.history().find((e) => e.id === id);
  if (found === undefined) throw new Error(`History: no action ${id}`);
  return found;
};

interface HistoryProps {
  session: PlanSession;
  readOnly: boolean;
}

function HistoryList<T>(p: HistoryProps & { named?: boolean; rows: readonly T[]; entryOf(row: T): HistoryEntry; children(row: T, time: ReactNode): ReactNode }) {
  const view = usePlanView(p.session);
  const style = useDateStyle();
  const exec = useExec(p.session);
  const { setUi } = useUiValue();
  const [shown, setShown] = useState(HISTORY_PAGE);
  const offer = (id: ActionId): void => {
    exec(() => {
      p.session.previewRevert(id);
      setUi({ dialog: { t: "revert", id } });
      return null;
    });
  };
  return (
    <>
      <ul className={p.named === true ? "history history-named" : "history"}>
        {p.rows.slice(0, shown).map((row) => {
          const e = p.entryOf(row);
          return (
            <li key={e.id} className={e.active ? undefined : "inactive"} data-action={e.id}>
              <span className="hist-text">{p.children(row, <span className="when">{historyTime(e.at, view.today, style)}</span>)}</span>
              {!p.readOnly && !e.root && (
                <button type="button" className="button-small" aria-label={e.active ? TEXT.revert : TEXT.bringBack} onClick={() => offer(e.id)}>
                  {e.active ? TEXT.revertShort : TEXT.bringBackShort}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {p.rows.length > shown && (
        <div className="actions">
          <button type="button" className="button-small" onClick={() => setShown(shown + HISTORY_PAGE)}>
            {TEXT.older}
          </button>
        </div>
      )}
    </>
  );
}

const same = (e: HistoryEntry): HistoryEntry => e;

function PlainHistory(p: HistoryProps) {
  const view = usePlanView(p.session);
  const entries = useMemo(() => p.session.history(), [p.session, view]);
  return (
    <HistoryList session={p.session} readOnly={p.readOnly} rows={entries} entryOf={same}>
      {(e, time) => (
        <>
          {time}
          {` · ${e.device} · ${labelText(e.label)}`}
        </>
      )}
    </HistoryList>
  );
}

const EVERYONE = "all";
const YOU = "you";

const nameOf = (m: AuthorName): string => (m.removed ? SHARE_TEXT.goneName(m.name) : m.name);

const authorKey = (a: Author): string | null => (a.k === "you" ? YOU : a.k === "member" ? a.member.id : null);

function authorName(a: Author): string {
  switch (a.k) {
    case "you":
      return SHARE_TEXT.you;
    case "member":
      return nameOf(a.member);
    case "coming":
      return SHARE_TEXT.nameComing;
    case "unknown":
      return SHARE_TEXT.unknownPerson;
  }
}

const authored = (r: AuthoredEntry): HistoryEntry => r.entry;

function NamedHistory(p: HistoryProps & { own: string; book: AuthorBook; entries: readonly AuthoredEntry[]; notes: ReactNode }) {
  const [asked, setAsked] = useState(EVERYONE);
  const people = authorChoices(p.entries, p.book);
  const choices = [{ key: EVERYONE, text: SHARE_TEXT.everyone }, { key: YOU, text: SHARE_TEXT.you }, ...people.map((m) => ({ key: m.id, text: nameOf(m) }))];
  const chosen = choices.some((c) => c.key === asked) ? asked : EVERYONE;
  const rows = chosen === EVERYONE ? p.entries : p.entries.filter((r) => authorKey(r.author) === chosen);
  const colourOf = (a: Author): string => personColour(p.book, a.k === "you" ? p.own : a.k === "member" ? a.member.id : null);
  return (
    <>
      <div className="history-who" role="group" aria-label={SHARE_TEXT.changesBy}>
        {choices.map((c) => (
          <button key={c.key} type="button" aria-pressed={c.key === chosen} title={c.text} onClick={() => setAsked(c.key)}>
            {c.text}
          </button>
        ))}
      </div>
      {p.notes}
      {rows.length === 0 && <p className="history-note dim">{SHARE_TEXT.noChangesByYou}</p>}
      <HistoryList key={chosen} named session={p.session} readOnly={p.readOnly} rows={rows} entryOf={authored}>
        {({ entry, author }, time) => (
          <>
            {time}
            {" · "}
            <b className="who" style={{ "--person": colourOf(author) }}>
              {authorName(author)}
            </b>
            <span className="what">{labelText(entry.label)}</span>
          </>
        )}
      </HistoryList>
    </>
  );
}

function SharedHistory(p: HistoryProps & { named: NamedShare }) {
  const { named, notes } = useHistoryAuthors(p.session, p.named);
  const sentences = notes.map((n) => (
    <p key={n.text} className="history-note dim" role={n.failed ? "alert" : undefined}>
      {n.text}
    </p>
  ));
  if (named !== null) return <NamedHistory session={p.session} readOnly={p.readOnly} own={p.named.own} book={named.book} entries={named.entries} notes={sentences} />;
  return (
    <>
      {sentences}
      <PlainHistory session={p.session} readOnly={p.readOnly} />
    </>
  );
}

export function History(p: HistoryProps) {
  const named = useNamedShare(p.session);
  return (
    <>
      <h2>{TEXT.title}</h2>
      {named === null ? <PlainHistory session={p.session} readOnly={p.readOnly} /> : <SharedHistory key={named.share.id} session={p.session} readOnly={p.readOnly} named={named} />}
    </>
  );
}

type Outlook = { k: "preview"; preview: Preview } | { k: "offer"; choice: string; side: string };

export function RevertDialog(p: { session: PlanSession; id: ActionId; frame?: "dialog" | "sheet"; onClose(): void }) {
  const view = usePlanView(p.session);
  const exec = useExec(p.session);
  const open = useContext(OpenChoice);
  if (open === null) throw new Error("RevertDialog needs an OpenChoice provider");
  const entry = useMemo(() => entryOf(p.session, p.id), [p.session, p.id, view]);
  const outlook = useMemo((): Outlook => {
    try {
      return { k: "preview", preview: p.session.previewRevert(p.id) };
    } catch (e) {
      if (e instanceof OfferRefused) return { k: "offer", choice: e.offer.choice, side: e.offer.side };
      throw e;
    }
  }, [p.session, p.id, view]);
  useEffect(() => {
    if (outlook.k === "offer") open(outlook.choice, outlook.side);
  }, [outlook, open]);
  if (outlook.k === "offer") return null;
  const apply = (): void => {
    if (exec(() => p.session.revert(p.id)) !== null) p.onClose();
  };
  const title = entry.active ? TEXT.revert : TEXT.bringBack;
  const sheet = p.frame === "sheet";
  const body = (
    <>
      <div className="revert-text">
        {revertText(entry.label, outlook.preview).map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
      <div className="modal-actions">
        {!sheet && (
          <button type="button" onClick={p.onClose}>
            {TEXT.cancel}
          </button>
        )}
        <button type="button" className="button-primary" disabled={p.session.readOnly} onClick={apply}>
          {TEXT.apply}
        </button>
      </div>
    </>
  );
  if (sheet) {
    return (
      <Sheet open title={title} onClose={p.onClose}>
        <div className="revert-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={title} onClose={p.onClose}>
      {body}
    </Dialog>
  );
}
