import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { STEP_COLOURS, type StepColour } from "../../domain/model";
import type { Step } from "../../domain/steps";
import { clampedAt, type Point } from "../common/ContextMenu";
import { useKeyboardHeight } from "../common/keyboard";
import { Popover } from "../common/Popover";
import { APPLY, CLEAR, colourName, colourTitle, LIMIT_INPUT, LIMIT_NONE, LIMIT_NOTE, limitTitle } from "./text";
import { stepLabel } from "../../text/step";

const swatchStyle = (c: StepColour): CSSProperties => ({ "--step": `var(--s-${c})` });

const LIMIT_TEXT = /^\d{1,2}$/;

export const limitOfText = (text: string): number | null => {
  const typed = text.trim();
  if (typed === "") return null;
  return LIMIT_TEXT.test(typed) ? Number(typed) : Number.NaN;
};

const GRID_COLUMNS = 4;

const swatchMove = (at: number, key: string, count: number): number | null => {
  if (key === "ArrowLeft") return (at - 1 + count) % count;
  if (key === "ArrowRight") return (at + 1) % count;
  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const column = Array.from({ length: count }, (_, i) => i).filter((i) => i % GRID_COLUMNS === at % GRID_COLUMNS);
  const by = key === "ArrowUp" ? -1 : 1;
  return column[(column.indexOf(at) + by + column.length) % column.length];
};

function Floating(p: { at: Point; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<Point>(p.at);
  const above = useKeyboardHeight();
  useLayoutEffect(() => {
    const pop = box.current?.querySelector(".popover") ?? null;
    if (pop === null) throw new Error("Board: a step popover rendered without its element");
    const r = pop.getBoundingClientRect();
    setPlaced(clampedAt(p.at, { width: r.width, height: r.height }, { width: window.innerWidth, height: above ?? window.innerHeight }));
  }, [p.at, above]);
  return (
    <div ref={box} className="board-float" style={{ left: `${placed.x}px`, top: `${placed.y}px` }}>
      {p.children}
    </div>
  );
}

export function ColourPop(p: { name: string; colour: StepColour; at: Point; back: HTMLElement; onPick(c: StepColour): void; onClose(): void }) {
  const [focused, setFocused] = useState<StepColour>(p.colour);
  const grid = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const at = STEP_COLOURS.indexOf(focused);
    if (at === -1) throw new Error(`Board: the focused colour ${focused} is not in the colour grid`);
    const to = swatchMove(at, e.key, STEP_COLOURS.length);
    if (to === null) return;
    e.preventDefault();
    const next = STEP_COLOURS[to];
    const root = grid.current;
    if (root === null) throw new Error("Board: the colour grid is not rendered");
    const el = root.querySelector<HTMLElement>(`[data-colour="${next}"]`);
    if (el === null) throw new Error(`Board: the colour grid has no ${next} swatch`);
    setFocused(next);
    el.focus();
  };
  return (
    <Floating at={p.at}>
      <Popover label={colourTitle(p.name)} className="colour-pop" returnFocus={p.back} onClose={p.onClose}>
        <div className="step-pop-body">
          <h3 className="step-pop-title">{colourTitle(p.name)}</h3>
          <div ref={grid} className="colour-grid" role="radiogroup" aria-label={colourTitle(p.name)} onKeyDown={onKeyDown}>
            {STEP_COLOURS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === p.colour}
                aria-label={colourName(c)}
                title={colourName(c)}
                className={c === p.colour ? "colour-swatch on" : "colour-swatch"}
                style={swatchStyle(c)}
                data-colour={c}
                tabIndex={c === focused ? 0 : -1}
                autoFocus={c === p.colour}
                onFocus={() => setFocused(c)}
                onClick={() => p.onPick(c)}
              />
            ))}
          </div>
        </div>
      </Popover>
    </Floating>
  );
}

export function LimitPop(p: { step: Step; at: Point; back: HTMLElement; onApply(text: string): void; onClear(): void; onClose(): void }) {
  const [text, setText] = useState(p.step.limit === null ? "" : String(p.step.limit));
  return (
    <Floating at={p.at}>
      <Popover label={limitTitle(stepLabel(p.step))} className="limit-pop" returnFocus={p.back} onClose={p.onClose}>
        <div className="step-pop-body">
          <h3 className="step-pop-title">{limitTitle(stepLabel(p.step))}</h3>
          <p className="pop-note">{LIMIT_NOTE}</p>
          <div className="limit-row">
            <input
              type="text"
              inputMode="numeric"
              className="limit-input"
              aria-label={LIMIT_INPUT}
              placeholder={LIMIT_NONE}
              maxLength={2}
              value={text}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                p.onApply(text);
              }}
            />
            <button type="button" className="button-small" onClick={p.onClear}>
              {CLEAR}
            </button>
            <button type="button" className="button-small button-primary" onClick={() => p.onApply(text)}>
              {APPLY}
            </button>
          </div>
        </div>
      </Popover>
    </Floating>
  );
}
