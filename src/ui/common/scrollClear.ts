export function clearBelow(scroller: HTMLElement): number {
  const px = Number.parseFloat(window.getComputedStyle(scroller).getPropertyValue("scroll-padding-bottom"));
  return Number.isNaN(px) ? 0 : px;
}
