import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { readPlatform } from "../../platform";
import { letGoOfFocus, useBackLayer } from "../common/dismiss";
import { isComposingKey } from "../common/keyboard";
import { pasted } from "./paste";
import { ADD_TASK, addTaskLabel } from "./text";

export interface AddFieldProps {
  section: string;
  text: string;
  focused: boolean;
  refusal: string | null;
  onText(text: string): void;
  onAdd(names: readonly string[]): void;
  onTooMany(count: number): void;
  onFocus(): void;
  onBlur(): void;
}

const enterHint = (): "done" | "enter" => (readPlatform(window).os === "android" ? "done" : "enter");

export function AddField(p: AddFieldProps) {
  const field = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  useBackLayer(field, p.focused, letGoOfFocus);

  useLayoutEffect(() => {
    const at = caret.current;
    if (at === null) return;
    caret.current = null;
    if (field.current === null) throw new Error("AddField: no field to put the caret in");
    field.current.setSelectionRange(at, at);
  });

  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (isComposingKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (p.text.trim() !== "") p.onAdd([p.text]);
      return;
    }
    if (e.key !== "Escape") return;
    e.preventDefault();
    p.onText("");
    letGoOfFocus();
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>): void => {
    const { selectionStart, selectionEnd, value } = e.currentTarget;
    if (selectionStart === null || selectionEnd === null) throw new Error("AddField: a text field without a caret");
    const got = pasted(e.clipboardData.getData("text/plain"), value, selectionStart, selectionEnd);
    if (got.k === "plain") return;
    e.preventDefault();
    if (got.k === "one") {
      caret.current = got.caret;
      p.onText(got.text);
      return;
    }
    if (got.k === "many") p.onAdd(got.names);
    else p.onTooMany(got.count);
  };

  return (
    <label className="add-in">
      <span className="add-plus" aria-hidden="true">
        +
      </span>
      <input
        ref={field}
        type="text"
        value={p.text}
        placeholder={ADD_TASK}
        aria-label={addTaskLabel(p.section)}
        aria-invalid={p.refusal === null ? undefined : true}
        aria-describedby={p.refusal ?? undefined}
        enterKeyHint={enterHint()}
        autoCapitalize="sentences"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => p.onText(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
        onFocus={() => p.onFocus()}
        onBlur={(e) => {
          if (document.activeElement !== e.currentTarget) p.onBlur();
        }}
      />
    </label>
  );
}
