import { useLayoutEffect, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { FIRST_PLAN_DATE, LAST_PLAN_DATE } from "../../domain/dates";
import { useBackFromEdit } from "../common/dismiss";
import { isComposingKey } from "../common/keyboard";
import type { CellMove, EditCol } from "./cells";

export interface CellEditorProps {
  col: EditCol;
  label: string;
  text: string;
  refusal: string | null;
  field: RefObject<HTMLInputElement | null>;
  onText(text: string): void;
  onMove(move: CellMove): void;
  onLeave(): void;
  onCancel(): void;
}

const stop = (e: SyntheticEvent): void => e.stopPropagation();

const NAME_FIELD = { type: "text", autoCapitalize: "sentences" } as const;
const DATE_FIELD = { type: "date", min: FIRST_PLAN_DATE, max: LAST_PLAN_DATE } as const;
const WHOLE_FIELD = { type: "text", inputMode: "numeric" } as const;

const FIELDS = { name: NAME_FIELD, start: DATE_FIELD, end: DATE_FIELD, days: WHOLE_FIELD, progress: WHOLE_FIELD } as const;

const moveOf = (e: KeyboardEvent): CellMove | null => {
  if (e.key === "Enter") return e.shiftKey ? "up" : "down";
  if (e.key === "Tab") return e.shiftKey ? "prev" : "next";
  return null;
};

export function CellEditor(p: CellEditorProps) {
  const { field } = p;

  useBackFromEdit(field, p.onCancel);

  useLayoutEffect(() => {
    if (field.current === null) throw new Error("CellEditor: no field to focus");
    field.current.focus({ preventScroll: true });
    field.current.select();
  }, [field]);

  const onKey = (e: KeyboardEvent): void => {
    if (isComposingKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const move = moveOf(e);
    if (move === null && e.key !== "Escape") return;
    e.preventDefault();
    if (move === null) p.onCancel();
    else p.onMove(move);
  };

  return (
    <span className="cell-edit" onPointerDown={stop} onPointerUp={stop} onMouseDown={stop} onKeyDown={onKey}>
      <input
        ref={field}
        {...FIELDS[p.col]}
        value={p.text}
        aria-label={p.label}
        aria-invalid={p.refusal === null ? undefined : true}
        aria-describedby={p.refusal ?? undefined}
        enterKeyHint="next"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => p.onText(e.target.value)}
        onBlur={(e) => {
          if (document.activeElement !== e.currentTarget) p.onLeave();
        }}
      />
    </span>
  );
}
