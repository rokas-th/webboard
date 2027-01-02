const REST = ["mousedown", "pointerup", "mouseup", "click", "dblclick"] as const;

export function swallowPress(down: PointerEvent): void {
  down.stopPropagation();
  const stop = (e: Event): void => {
    if (e instanceof MouseEvent && e.type === "click" && e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  };
  REST.forEach((type) => window.addEventListener(type, stop, true));
  const next = (): void => REST.forEach((type) => window.removeEventListener(type, stop, true));
  window.addEventListener("pointerdown", next, { capture: true, once: true });
}
