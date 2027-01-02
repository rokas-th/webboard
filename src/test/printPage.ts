import { vi } from "vitest";

export const PAGE_PX = 703;

export const givePageHeight = (): void => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("print-page") ? PAGE_PX : 0;
  });
};
