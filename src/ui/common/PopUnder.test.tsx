import { cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PopUnder } from "./PopUnder";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const shownAt = (top: number): HTMLElement => {
  const anchor = document.createElement("span");
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(100, top, 80, 34));
  render(
    <PopUnder title="Assignees" anchor={anchor} body={createRef<HTMLDivElement>()} onClose={() => undefined}>
      <p>Ada</p>
    </PopUnder>,
  );
  const host = screen.getByRole("dialog", { name: "Assignees" }).closest<HTMLElement>(".filter-pop-host");
  if (host === null) throw new Error("no host");
  return host;
};

const maxOf = (host: HTMLElement): string | undefined => host.querySelector<HTMLElement>(".filter-body")?.style.maxHeight;

describe("PopUnder", () => {
  it("stands under its anchor", () => {
    const host = shownAt(100);
    expect([host.style.top, host.style.bottom, maxOf(host)]).toEqual(["140px", "", `${window.innerHeight - 148}px`]);
  });

  it("stands above an anchor near the lower edge of the window", () => {
    const host = shownAt(window.innerHeight - 40);
    expect([host.style.top, host.style.bottom, maxOf(host)]).toEqual(["", "46px", `${window.innerHeight - 54}px`]);
  });
});
