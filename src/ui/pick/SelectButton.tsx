import { PICK_TEXT } from "./text";

export interface SelectMode {
  on: boolean;
  onToggle(): void;
}

export function SelectButton({ on, onToggle }: SelectMode) {
  return (
    <button type="button" className={on ? "tool-btn on" : "tool-btn"} data-select-mode="" aria-pressed={on} onClick={onToggle}>
      {on ? PICK_TEXT.doneSelecting : PICK_TEXT.select}
    </button>
  );
}
