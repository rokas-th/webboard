import { FIRST_PLAN_DATE, LAST_PLAN_DATE } from "../../domain/dates";
import { useEffect, useRef, useState } from "react";
import { letGoOfFocus } from "../common/dismiss";

const leave = (el: HTMLInputElement): void => {
  const modal = el.closest('[aria-modal="true"]');
  if (modal instanceof HTMLElement) modal.focus();
  else letGoOfFocus();
};

export function TextField(p: {
  value: string;
  label: string;
  className: string;
  readOnly: boolean;
  type?: "text" | "date" | "number";
  min?: string;
  max?: string;
  inputMode?: "numeric";
  placeholder?: string;
  field?: string;
  describedBy?: string;
  onCommit(next: string): boolean;
  onUnreadable?(): void;
}) {
  const [draft, setDraft] = useState(p.value);
  const sent = useRef<string | null>(null);
  const cancelled = useRef(false);
  const entered = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const base = useRef(p.value);
  useEffect(() => {
    const was = base.current;
    const own = sent.current;
    base.current = p.value;
    sent.current = null;
    const editing = input.current !== null && input.current === document.activeElement;
    setDraft((d) => (editing && d !== was && d.trim() !== own ? d : p.value));
  }, [p.value]);
  const name = p.type === undefined || p.type === "text";
  const { value, readOnly, onCommit } = p;
  useEffect(() => {
    if (readOnly || !name) return;
    const saveHidden = (): void => {
      const next = draft.trim();
      if (document.visibilityState !== "hidden" || document.activeElement !== input.current) return;
      if (next === "" || next === value || next === sent.current) return;
      sent.current = next;
      if (!onCommit(next)) sent.current = null;
    };
    document.addEventListener("visibilitychange", saveHidden);
    return () => document.removeEventListener("visibilitychange", saveHidden);
  }, [draft, value, readOnly, name, onCommit]);
  if (readOnly) {
    return (
      <span className={`${p.className} as-text`} aria-label={p.label}>
        {p.value === "" ? "—" : p.value}
      </span>
    );
  }
  const commit = (): void => {
    const next = draft.trim();
    const unread = p.onUnreadable;
    if (unread !== undefined && input.current !== null && input.current.validity.badInput) {
      if (entered.current) return;
      unread();
      input.current.value = p.value;
      setDraft(p.value);
      return;
    }
    if (next === p.value) {
      setDraft(p.value);
      return;
    }
    if (next === sent.current) return;
    sent.current = next;
    if (!p.onCommit(next)) setDraft(p.value);
  };
  const date = p.type === "date";
  return (
    <input
      ref={input}
      type={p.type ?? "text"}
      inputMode={p.inputMode}
      placeholder={p.placeholder}
      enterKeyHint={name ? "done" : undefined}
      autoCapitalize={name ? "sentences" : undefined}
      autoCorrect={name ? "off" : undefined}
      spellCheck={name ? false : undefined}
      min={p.min ?? (date ? FIRST_PLAN_DATE : undefined)}
      max={p.max ?? (date ? LAST_PLAN_DATE : undefined)}
      className={p.className}
      aria-label={p.label}
      aria-describedby={p.describedBy}
      data-detail-field={p.field}
      value={draft}
      onChange={(e) => {
        sent.current = null;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (!cancelled.current) {
          commit();
          return;
        }
        cancelled.current = false;
        setDraft(p.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancelled.current = e.currentTarget === document.activeElement;
          setDraft(p.value);
          leave(e.currentTarget);
          return;
        }
        if (e.key !== "Enter") return;
        e.preventDefault();
        commit();
        entered.current = true;
        try {
          leave(e.currentTarget);
        } finally {
          entered.current = false;
        }
      }}
    />
  );
}
