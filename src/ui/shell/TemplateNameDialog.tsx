import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Refused } from "../../actions/intents";
import { CANCEL_LABEL } from "../../services/alert";
import type { Clock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { copyRefusal } from "../../store/copyPlan";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { templateFrom, type Template } from "../../store/templates";
import { toast } from "../../design/ui/Toast";
import { Dialog } from "../common/Dialog";
import { AskIfTyped } from "../common/dismiss";
import { Sheet } from "../common/Sheet";
import { TEMPLATE_TEXT } from "./copyText";
import { announceSaved, sourceOf, type SaveAsk } from "./templateFlows";
import { toastError } from "../common/toastError";
import { errorSaid } from "../../services/errorSaid";
import { SaidText } from "../common/SaidText";
import type { Said } from "../../services/appError";

type Frame = "dialog" | "sheet";

function NameDialog(p: { title: string; name: string; note: string | null; confirm: string; frame: Frame; save(name: string): Promise<void>; onClose(): void }) {
  const field = useRef<HTMLInputElement>(null);
  const shown = useRef(false);
  const saving = useRef(false);
  const [name, setName] = useState(p.name);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<Said | null>(null);
  const errorId = useId();

  const focusField = (): void => {
    if (field.current === null) throw new Error("The template dialog rendered without its name field");
    field.current.focus();
    field.current.select();
  };
  useLayoutEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    focusField();
    if (name !== p.name) field.current?.setSelectionRange(name.length, name.length);
  }, [p.frame]);

  const refuse = (e: unknown): void => {
    if (!(e instanceof Refused || e instanceof AppError)) throw e;
    if (!shown.current) {
      toastError(e);
      return;
    }
    setRefusal(errorSaid(e));
    focusField();
  };
  const submit = async (): Promise<void> => {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setRefusal(null);
    try {
      await p.save(name);
      if (shown.current) p.onClose();
    } catch (e) {
      refuse(e);
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  const body = (
    <form
      className="view-form"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
    >
      <AskIfTyped when={!pending && name !== p.name} />
      <label className="sync-field view-field">
        {TEMPLATE_TEXT.name}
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
          <SaidText of={refusal} />
        </p>
      )}
      {p.note !== null && <p className="view-note">{p.note}</p>}
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="submit" className="button-primary" aria-disabled={pending || undefined}>
          {p.confirm}
        </button>
      </div>
    </form>
  );
  if (p.frame === "sheet") {
    return (
      <Sheet open title={p.title} onClose={p.onClose}>
        <div className="reload-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={p.title} onClose={p.onClose}>
      {body}
    </Dialog>
  );
}

export function SaveTemplateDialog(p: { ask: SaveAsk; session: PlanSession | null; registry: Registry; clock: Clock; frame: Frame; onClose(): void }) {
  const { ask, registry, clock, onClose } = p;
  const session = p.session !== null && p.session.view().plan.id === ask.id ? p.session : null;
  const gone = session === null;
  const adding = useRef(false);
  useEffect(() => {
    if (!gone) return;
    if (!adding.current) toast(TEMPLATE_TEXT.planClosed(ask.name), "bad");
    onClose();
  }, [gone]);
  if (session === null) return null;
  const save = async (name: string): Promise<void> => {
    const refused = copyRefusal(session.view());
    if (refused !== null) throw new Refused(refused);
    const template = templateFrom(sourceOf(session), name, clock.now());
    adding.current = true;
    try {
      await registry.templates.add(template);
    } finally {
      adding.current = false;
    }
    announceSaved(registry, template);
  };
  return (
    <NameDialog
      title={TEMPLATE_TEXT.saveTitle}
      name={TEMPLATE_TEXT.nameOf(ask.name)}
      note={TEMPLATE_TEXT.keeps}
      confirm={TEMPLATE_TEXT.saveConfirm}
      frame={p.frame}
      save={save}
      onClose={onClose}
    />
  );
}

export function RenameTemplateDialog(p: { template: Template; registry: Registry; frame: Frame; onClose(): void }) {
  return (
    <NameDialog
      title={TEMPLATE_TEXT.renameTitle}
      name={p.template.name}
      note={null}
      confirm={TEMPLATE_TEXT.renameConfirm}
      frame={p.frame}
      save={(name) => p.registry.templates.rename(p.template.id, name)}
      onClose={p.onClose}
    />
  );
}
