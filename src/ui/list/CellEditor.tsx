import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { FIRST_PLAN_DATE, LAST_PLAN_DATE } from "../../domain/dates";
import { useBackFromEdit } from "../common/dismiss";
import { isComposingKey } from "../common/keyboard";
import type { CellMove, ChoiceOption, FieldCol } from "./cells";

interface EditorProps {
  label: string;
  refusal: string | null;
  onMove(move: CellMove): void;
  onLeave(): void;
  onCancel(): void;
}

export interface CellEditorProps extends EditorProps {
  col: FieldCol;
  text: string;
  field: RefObject<HTMLInputElement | null>;
  onText(text: string): void;
}

export interface ChoiceEditorProps extends EditorProps {
  value: string;
  options: readonly ChoiceOption[];
  onPick(value: string): void;
}

const stop = (e: SyntheticEvent): void => e.stopPropagation();

export const stopped = { onPointerDown: stop, onPointerUp: stop, onMouseDown: stop } as const;

const NAME_FIELD = { type: "text", autoCapitalize: "sentences" } as const;
const DATE_FIELD = { type: "date", min: FIRST_PLAN_DATE, max: LAST_PLAN_DATE } as const;
const WHOLE_FIELD = { type: "text", inputMode: "numeric" } as const;

const FIELDS = { name: NAME_FIELD, start: DATE_FIELD, end: DATE_FIELD, days: WHOLE_FIELD, progress: WHOLE_FIELD } as const;

export const moveOf = (e: KeyboardEvent): CellMove | null => {
  if (e.key === "Enter") return e.shiftKey ? "up" : "down";
  if (e.key === "Tab") return e.shiftKey ? "prev" : "next";
  return null;
};

const keysOfCell =
  (p: EditorProps) =>
  (e: KeyboardEvent): void => {
    if (isComposingKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const move = moveOf(e);
    if (move === null && e.key !== "Escape") return;
    e.preventDefault();
    if (move === null) p.onCancel();
    else p.onMove(move);
  };

const fieldProps = (p: EditorProps) => ({
  "aria-label": p.label,
  "aria-invalid": p.refusal === null ? undefined : true,
  "aria-describedby": p.refusal ?? undefined,
  onBlur: (e: FocusEvent<HTMLElement>): void => {
    if (document.activeElement !== e.currentTarget) p.onLeave();
  },
});

export function CellEditor(p: CellEditorProps) {
  const { field } = p;

  useBackFromEdit(field, p.onCancel);

  useLayoutEffect(() => {
    if (field.current === null) throw new Error("CellEditor: no field to focus");
    field.current.focus({ preventScroll: true });
    field.current.select();
  }, [field]);

  return (
    <span className="cell-edit" {...stopped} onKeyDown={keysOfCell(p)}>
      <input ref={field} {...FIELDS[p.col]} value={p.text} {...fieldProps(p)} enterKeyHint="next" autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(e) => p.onText(e.target.value)} />
    </span>
  );
}

export function ChoiceEditor(p: ChoiceEditorProps) {
  const field = useRef<HTMLSelectElement>(null);

  useBackFromEdit(field, p.onCancel);

  useLayoutEffect(() => {
    if (field.current === null) throw new Error("ChoiceEditor: no field to focus");
    field.current.focus({ preventScroll: true });
  }, []);

  return (
    <span className="cell-edit" {...stopped} onKeyDown={keysOfCell(p)}>
      <select ref={field} value={p.value} {...fieldProps(p)} onChange={(e) => p.onPick(e.target.value)}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}
