import type { DragEvent as ReactDragEvent } from "react";

export function dragPicture(e: ReactDragEvent<HTMLElement>, count: number): void {
  const card = e.currentTarget;
  const at = card.getBoundingClientRect();
  const copy = card.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error("Board: a card without a copy to drag");
  copy.removeAttribute("data-card");
  copy.removeAttribute("tabindex");
  copy.querySelectorAll(".pick-box").forEach((box) => box.remove());
  const badge = document.createElement("span");
  badge.className = "drag-count";
  badge.textContent = String(count);
  const picture = document.createElement("div");
  picture.className = "drag-picture";
  picture.setAttribute("aria-hidden", "true");
  picture.style.width = `${at.width}px`;
  picture.append(copy, badge);
  document.body.append(picture);
  e.dataTransfer.setDragImage(picture, e.clientX - at.left, e.clientY - at.top);
  window.setTimeout(() => picture.remove(), 0);
}
