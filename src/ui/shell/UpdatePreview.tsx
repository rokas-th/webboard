import { useLayoutEffect, useSyncExternalStore } from "react";
import { changeCount, type ChangeSet } from "../../actions/update";
import type { PlanSession } from "../../store/session";
import { T } from "../../text";
import { Dialog } from "../common/Dialog";
import { Sheet } from "../common/Sheet";
import { addedText, fieldText } from "./updateText";

const TEXT = T.shell.update;

export const { title: UPDATE_TITLE, matches: MATCHES, noMatch: NO_MATCH, notesKept: NOTES_KEPT, stale: STALE } = TEXT;

export type UpdateAnswer = "apply" | "close";

export interface UpdateShown {
  set: ChangeSet;
  stale: boolean;
}

interface Shown {
  session: PlanSession;
  preview: UpdateShown;
  settle: (answer: UpdateAnswer) => void;
}

const listeners = new Set<() => void>();
let shown: Shown | null = null;

const publish = (next: Shown | null): void => {
  shown = next;
  [...listeners].forEach((cb) => cb());
};

export function showUpdate(session: PlanSession, preview: UpdateShown): Promise<UpdateAnswer> {
  if (shown !== null) throw new Error("An update preview is already open");
  const settlers: ((answer: UpdateAnswer) => void)[] = [];
  const done = new Promise<UpdateAnswer>((resolve) => settlers.push(resolve));
  publish({ session, preview, settle: (answer) => settlers.forEach((s) => s(answer)) });
  return done;
}

export function closeUpdate(answer: UpdateAnswer): void {
  const open = shown;
  if (open === null) throw new Error("No update preview is open");
  publish(null);
  open.settle(answer);
}

export const shownUpdate = (): UpdateShown | null => (shown === null ? null : shown.preview);

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

const snapshot = (): Shown | null => shown;

function Changes(p: { set: ChangeSet }) {
  const s = p.set;
  return (
    <>
      <p className="update-counts">{TEXT.counts(s.added.length, s.changed.length, s.notInFile.length)}</p>
      {s.people.length === 0 ? null : <p>{TEXT.people(s.people)}</p>}
      <ul className="update-rows">
        {s.added.flatMap((a) => [
          <li key={`a:${a.id}`}>{addedText(a)}</li>,
          ...(a.note === null ? [] : [<li key={`a:${a.id}:note`}>{fieldText(a.name, a.note)}</li>]),
        ])}
        {s.changed.flatMap((c) =>
          c.fields.map((f) => (
            <li key={`c:${c.id}:${f.field}`}>{fieldText(c.name, f)}</li>
          )),
        )}
      </ul>
    </>
  );
}

function Leftovers(p: { set: ChangeSet }) {
  const s = p.set;
  return (
    <>
      {s.notInFile.length === 0 ? null : <p className="update-left">{TEXT.notInFile(s.notInFile.map((i) => i.name))}</p>}
      {s.notUpdated.length === 0 ? null : <p className="update-left">{TEXT.notUpdated(s.notUpdated)}</p>}
    </>
  );
}

function PreviewText(p: { preview: UpdateShown; offers: boolean }) {
  const { set, stale } = p.preview;
  return (
    <>
      <p>{TEXT.from(set.fileName)}</p>
      {stale ? <p className="update-stale">{STALE}</p> : null}
      {set.noMatch ? (
        <p>{NO_MATCH}</p>
      ) : p.offers ? (
        <>
          <Changes set={set} />
          <Leftovers set={set} />
        </>
      ) : (
        <p>{MATCHES}</p>
      )}
      {p.offers && set.replaced.length > 0 ? <p className="update-warn">{NOTES_KEPT}</p> : null}
    </>
  );
}

export function UpdatePreview(p: { session: PlanSession | null; frame?: "dialog" | "sheet" }) {
  const session = p.session;
  const current = useSyncExternalStore(subscribe, snapshot);
  useLayoutEffect(() => {
    if (shown !== null && shown.session !== session) closeUpdate("close");
  }, [current, session]);
  if (current === null || current.session !== session) return null;
  const { set } = current.preview;
  const offers = !set.noMatch && changeCount(set) > 0;
  const sheet = p.frame === "sheet";
  const close = (): void => closeUpdate("close");
  const body = (
    <>
      <PreviewText preview={current.preview} offers={offers} />
      <div className="modal-actions">
        {offers ? (
          <>
            {!sheet && (
              <button type="button" onClick={close}>
                {T.common.cancel}
              </button>
            )}
            <button type="button" className="button-primary" onClick={() => closeUpdate("apply")}>
              {TEXT.apply}
            </button>
          </>
        ) : (
          <button type="button" className="button-primary" onClick={close}>
            {T.common.close}
          </button>
        )}
      </div>
    </>
  );
  if (sheet) {
    return (
      <Sheet open title={UPDATE_TITLE} onClose={close}>
        <div className="update-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={UPDATE_TITLE} wide onClose={close}>
      {body}
    </Dialog>
  );
}
