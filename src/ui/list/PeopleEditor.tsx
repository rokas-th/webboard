import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { PersonId } from "../../domain/model";
import type { Person } from "../../domain/people";
import { PopUnder } from "../common/PopUnder";
import { assignSection, personOfRow } from "../people/assign";
import { ADD_PEOPLE_IN_SETTINGS, ASSIGNEES } from "../people/text";
import { moveOf, stopped } from "./CellEditor";
import type { CellMove } from "./cells";

interface PeopleEditorProps {
  label: string;
  people: readonly Person[];
  held: readonly PersonId[];
  refusal: string | null;
  shown: ReactNode;
  onTick(person: PersonId): void;
  onMove(move: CellMove): void;
  onClose(): void;
  onCancel(): void;
  onSettings(): void;
}

const personIn = (row: string): PersonId => {
  const person = personOfRow(row);
  if (person === null) throw new Error(`List: ${JSON.stringify(row)} is no person to tick`);
  return person;
};

const targetOf = (key: string, at: number, last: number): number | null => {
  switch (key) {
    case "ArrowDown":
      return Math.min(at + 1, last);
    case "ArrowUp":
      return Math.max(at - 1, 0);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
};

export function PeopleEditor(p: PeopleEditorProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const section = assignSection(p.people, p.held);

  useLayoutEffect(() => {
    if (anchor === null) return;
    const root = body.current;
    if (root === null) throw new Error("List: the people of a cell are not rendered");
    const first = root.querySelector<HTMLElement>("input:checked") ?? root.querySelector<HTMLElement>("input, button");
    if (first === null) throw new Error("List: the people of a cell have nothing to focus");
    first.focus();
  }, [anchor]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    if (e.altKey || (e.key === "Enter" && e.target instanceof HTMLButtonElement)) return;
    const move = moveOf(e);
    if (move !== null || e.key === "Escape") {
      e.preventDefault();
      if (move === null) p.onCancel();
      else p.onMove(move);
      return;
    }
    const ticks = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input")];
    const to = targetOf(
      e.key,
      ticks.findIndex((t) => t === document.activeElement),
      ticks.length - 1,
    );
    if (to === null || ticks.length === 0) return;
    e.preventDefault();
    ticks[to].focus();
  };

  return (
    <span ref={setAnchor} className="cell-edit cell-people" {...stopped}>
      {p.shown}
      {anchor !== null && (
        <PopUnder title={ASSIGNEES} anchor={anchor} body={body} onKeyDown={onKey} onClose={p.onClose}>
          {section === null ? (
            <button type="button" className="filter-row filter-when" onClick={p.onSettings}>
              <span className="filter-row-text">{ADD_PEOPLE_IN_SETTINGS}</span>
            </button>
          ) : (
            <ul className="filter-list" aria-label={p.label} aria-describedby={p.refusal ?? undefined}>
              {section.rows.map((row) => (
                <li key={row.id}>
                  <label className="filter-row">
                    <input type="checkbox" checked={row.checked} onChange={() => p.onTick(personIn(row.id))} />
                    <span className="filter-row-text">{row.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </PopUnder>
      )}
    </span>
  );
}
