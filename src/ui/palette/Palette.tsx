import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useModalFocus } from "../common/Dialog";
import { CloseButton, useOverlayEntry, useScrimPress } from "../common/dismiss";
import type { Command } from "./commands";
import { GROUP_TEXT, OTHER_GROUP_TEXT, PALETTE_TEXT } from "./text";

const ITEMS = "goTo";
const ITEM_LIMIT = 46;

export function shownCommands(all: readonly Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  const said = (c: Command): boolean => [c.label, GROUP_TEXT[c.group]].some((text) => text.toLowerCase().includes(q));
  const saidInOther = (c: Command): boolean => [c.also ?? "", OTHER_GROUP_TEXT[c.group]].some((text) => text.toLowerCase().includes(q));
  const foreign = q !== "" && !all.some(said);
  const hits = q === "" ? all.filter((c) => c.group !== ITEMS) : all.filter((c) => said(c) || (foreign && saidInOther(c)));
  const items = new Set(hits.filter((c) => c.group === ITEMS).slice(0, ITEM_LIMIT));
  return hits.filter((c) => c.group !== ITEMS || items.has(c));
}

export function Palette(p: { commands: readonly Command[]; onClose(): void }) {
  const [query, setQuery] = useState("");
  const [on, setOn] = useState(0);
  const ids = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = shownCommands(p.commands, query);
  const at = Math.min(on, Math.max(0, shown.length - 1));

  const rowId = (i: number): string => `${ids}-${i}`;

  useModalFocus(box, "Palette");
  useOverlayEntry(box, () => {
    p.onClose();
    return true;
  });
  const scrim = useScrimPress(() => p.onClose());

  useEffect(() => {
    const box = list.current;
    if (box === null) throw new Error("Palette rendered without its list");
    const el = box.querySelector(".palette-item.on");
    if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest" });
  }, [at, query]);

  const runAt = (i: number): void => {
    const c = shown[i];
    if (c === undefined) return;
    p.onClose();
    c.run();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOn(Math.min(at + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOn(Math.max(at - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAt(at);
    } else if (e.key === "Escape") {
      e.preventDefault();
      p.onClose();
    }
  };

  return (
    <div className="overlay" {...scrim}>
      <div ref={box} className="palette" role="dialog" aria-modal="true" aria-label={PALETTE_TEXT.title}>
        <div className="palette-field">
          <input
            type="text"
            role="combobox"
            aria-expanded={shown.length > 0}
            aria-controls={`${ids}-list`}
            aria-autocomplete="list"
            aria-activedescendant={shown.length === 0 ? undefined : rowId(at)}
            placeholder={PALETTE_TEXT.placeholder}
            autoComplete="off"
            aria-label={PALETTE_TEXT.field}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOn(0);
            }}
            onKeyDown={onKeyDown}
          />
          <CloseButton className="palette-close" onPress={() => p.onClose()} />
        </div>
        <div id={`${ids}-list`} className="palette-list" role="listbox" aria-label={PALETTE_TEXT.list} ref={list}>
          {shown.length === 0 ? (
            <div className="palette-empty">{PALETTE_TEXT.empty}</div>
          ) : (
            shown.map((c, i) => (
              <div
                key={c.id}
                id={rowId(i)}
                className={i === at ? "palette-item on" : "palette-item"}
                role="option"
                aria-selected={i === at}
                data-command={c.id}
                onMouseDown={(e) => {
                  e.preventDefault();
                  runAt(i);
                }}
              >
                <span className="grp">{GROUP_TEXT[c.group]}</span>
                <span className="palette-label">{c.label}</span>
                {c.keys !== undefined && <span className="kb kbd">{c.keys}</span>}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
