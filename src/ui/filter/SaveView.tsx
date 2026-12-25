import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Refused } from "../../actions/intents";
import { CANCEL_LABEL } from "../../services/alert";
import { Dialog } from "../common/Dialog";
import { AskIfTyped } from "../common/dismiss";
import { useKept } from "../common/kept";
import { Sheet } from "../common/Sheet";
import { SAVE, SAVE_VIEW_TITLE, VIEW_KEEPS, VIEW_NAME } from "./text";
import type { Filtered } from "./useFiltered";
import { useViewSaver } from "./views";

const NAMES = new WeakMap<object, { value: string }>();

export function SaveView(p: { ask: object; filtered: Filtered; frame: "dialog" | "sheet"; onClose(): void }) {
  const { free, save } = useViewSaver(p.filtered);
  const field = useRef<HTMLInputElement>(null);
  const [opened] = useState(free);
  const [name, setName] = useKept(NAMES, p.ask, () => opened);
  const [refusal, setRefusal] = useState<string | null>(null);
  const errorId = useId();

  const focusField = (): void => {
    if (field.current === null) throw new Error("SaveView: no name field");
    field.current.focus();
    field.current.select();
  };
  useEffect(() => {
    focusField();
    if (name !== opened) field.current?.setSelectionRange(name.length, name.length);
  }, []);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    try {
      save(name);
    } catch (thrown) {
      if (!(thrown instanceof Refused)) throw thrown;
      setRefusal(thrown.message);
      focusField();
      return;
    }
    p.onClose();
  };

  const body = (
    <form className="view-form" noValidate onSubmit={submit}>
      <AskIfTyped when={name !== opened} />
      <label className="sync-field view-field">
        {VIEW_NAME}
        <input
          ref={field}
          type="text"
          value={name}
          autoComplete="off"
          aria-invalid={refusal !== null}
          aria-describedby={refusal === null ? undefined : errorId}
          onChange={(e) => {
            setName(e.target.value);
            setRefusal(null);
          }}
        />
      </label>
      {refusal !== null && (
        <p id={errorId} className="sync-error bad" role="alert">
          {refusal}
        </p>
      )}
      <p className="view-note">{VIEW_KEEPS}</p>
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="submit" className="button-primary">
          {SAVE}
        </button>
      </div>
    </form>
  );
  if (p.frame === "sheet") {
    return (
      <Sheet open title={SAVE_VIEW_TITLE} onClose={p.onClose}>
        <div className="reload-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={SAVE_VIEW_TITLE} onClose={p.onClose}>
      {body}
    </Dialog>
  );
}
