import type { PointerEvent as ReactPointerEvent } from "react";
import { readPlatform, shortcutsUseCommand } from "../../platform";
import { handleTitle, moveLabel } from "./text";

export function GripDots() {
  return (
    <svg viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">
      <circle cx="3" cy="4" r="1.2" />
      <circle cx="7" cy="4" r="1.2" />
      <circle cx="3" cy="8" r="1.2" />
      <circle cx="7" cy="8" r="1.2" />
      <circle cx="3" cy="12" r="1.2" />
      <circle cx="7" cy="12" r="1.2" />
    </svg>
  );
}

export function RowGrip(p: { name: string; onDown(e: ReactPointerEvent<HTMLButtonElement>): void }) {
  return (
    <button
      type="button"
      className="row-grip"
      tabIndex={-1}
      aria-label={moveLabel(p.name)}
      title={handleTitle(shortcutsUseCommand(readPlatform(window).os))}
      onPointerDown={p.onDown}
      onMouseDown={(e) => e.preventDefault()}
    >
      <GripDots />
    </button>
  );
}
