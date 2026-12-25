import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { ItemId, PlanState } from "../../domain/model";
import { Dialog } from "../common/Dialog";
import { isComposingKey } from "../common/keyboard";
import { Sheet } from "../common/Sheet";
import { isControl } from "../palette/keymap";
import { Highlight } from "../search/Highlight";
import { linkFinder, type Candidate } from "./linkCandidates";
import { moreText, PICKER_FIELD, PICKER_NONE, PICKER_PLACEHOLDER, PICKER_TITLE, type Side } from "./linkText";

const MOVES: ReadonlyMap<string, -1 | 1> = new Map([
  ["ArrowUp", -1],
  ["ArrowDown", 1],
]);

const firstFree = (shown: readonly Candidate[]): number =>
  Math.max(
    0,
    shown.findIndex((c) => c.refusal === null),
  );

export function LinkPicker(p: { plan: PlanState; side: Side; item: ItemId; frame: "dialog" | "sheet"; onPick(id: ItemId): void; onClose(): void }) {
  const title = PICKER_TITLE[p.side];
  const ids = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [moved, setMoved] = useState<number | null>(null);
  const find = useMemo(() => linkFinder(p.plan, p.side, p.item), [p.plan, p.side, p.item]);
  const { shown, more } = useMemo(() => find(query), [find, query]);
  const at = moved === null ? firstFree(shown) : Math.min(moved, Math.max(0, shown.length - 1));
  const rowId = (i: number): string => `${ids}-${i}`;

  useEffect(() => {
    const root = list.current;
    if (root === null) throw new Error("LinkPicker rendered without its list");
    if (moved === null) root.scrollTop = 0;
    else root.querySelector(".link-option.on")?.scrollIntoView({ block: "nearest" });
  }, [moved, query]);

  const choose = (c: Candidate | undefined): void => {
    if (c !== undefined && c.refusal === null) p.onPick(c.id);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isComposingKey(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.target !== input.current && isControl(e.target)) return;
    const by = MOVES.get(e.key);
    if (by !== undefined) {
      e.preventDefault();
      if (shown.length > 0) setMoved(Math.min(Math.max(at + by, 0), shown.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(shown[at]);
    }
  };

  const body = (
    <div className="link-picker" data-link-picker={p.side}>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={PICKER_FIELD}
        aria-expanded={shown.length > 0}
        aria-controls={`${ids}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown.length === 0 ? undefined : rowId(at)}
        placeholder={PICKER_PLACEHOLDER}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setMoved(null);
        }}
      />
      <div ref={list} id={`${ids}-list`} className="link-options" role="listbox" aria-label={title}>
        {shown.map((c, i) => (
          <div
            key={c.id}
            id={rowId(i)}
            className={i === at ? "link-option on" : "link-option"}
            role="option"
            aria-selected={i === at}
            aria-disabled={c.refusal !== null}
            data-candidate={c.id}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(c)}
          >
            <span className="link-option-name">
              <Highlight text={c.name} q={query} />
            </span>
            {c.path !== "" && <span className="link-path">{c.path}</span>}
            {c.refusal !== null && <span className="link-refusal">{c.refusal}</span>}
          </div>
        ))}
      </div>
      <p className="link-picker-foot" role="status">
        {shown.length === 0 ? PICKER_NONE : more > 0 ? moreText(more) : ""}
      </p>
    </div>
  );
  return createPortal(
    p.frame === "sheet" ? (
      <Sheet open title={title} kind="link-picker" onClose={p.onClose} onKeyDown={onKeyDown}>
        {body}
      </Sheet>
    ) : (
      <Dialog label={title} onClose={p.onClose} onKeyDown={onKeyDown}>
        {body}
      </Dialog>
    ),
    document.body,
  );
}
