import { useEffect, type RefObject } from "react";

export const EDGE_REACH = 9;

export function nearEdge(x: number, y: number, line: DOMRectReadOnly, button: DOMRectReadOnly): boolean {
  const byLine = line.left - EDGE_REACH <= x && x <= line.right + EDGE_REACH;
  const onButton = button.left <= x && x <= button.right && button.top <= y && y <= button.bottom;
  return byLine || onButton;
}

const hostsIn = (body: HTMLElement): HTMLElement[] =>
  Array.from(body.querySelectorAll("[data-pane-edge-host]")).map((el) => {
    if (!(el instanceof HTMLElement)) throw new Error("pane edge: a [data-pane-edge-host] is not an HTML element");
    return el;
  });

const clear = (body: HTMLElement): void => {
  hostsIn(body).forEach((h) => h.removeAttribute("data-near"));
};

const lineOf = (body: HTMLElement, side: string): Element => {
  const line = body.querySelector(`[data-pane-divider="${side}"]`);
  if (line === null) throw new Error(`pane edge: no [data-pane-divider="${side}"] beside the ${side} edge button`);
  return line;
};

const buttonOf = (host: HTMLElement, side: string): Element => {
  const button = host.querySelector(".pane-edge");
  if (button === null) throw new Error(`pane edge: the ${side} edge host has no button`);
  return button;
};

const sideOf = (host: HTMLElement): string => {
  const side = host.dataset["paneEdgeHost"];
  if (side === undefined || side === "") throw new Error("pane edge: a host names no side");
  return side;
};

const edgeOf = (body: HTMLElement, host: HTMLElement, side: string): Element => {
  const state = host.dataset["state"];
  if (state === "column") return lineOf(body, side);
  if (state === "rail") return host;
  throw new Error(`pane edge: the ${side} host is neither a column nor a rail`);
};

const mark = (body: HTMLElement, x: number, y: number): void => {
  hostsIn(body).forEach((host) => {
    const side = sideOf(host);
    const near = nearEdge(x, y, edgeOf(body, host, side).getBoundingClientRect(), buttonOf(host, side).getBoundingClientRect());
    if (near) host.setAttribute("data-near", "true");
    else host.removeAttribute("data-near");
  });
};

export function usePaneEdgeReveal(host: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const body = host.current;
    if (body === null) throw new Error("pane edge: the reveal has no .app-body to follow");
    const stop = (): void => {
      body.removeEventListener("pointermove", onMove);
      body.removeEventListener("pointerleave", onLeave);
    };
    const guarded = (run: () => void): void => {
      try {
        run();
      } catch (e) {
        stop();
        throw e;
      }
    };
    const onMove = (e: PointerEvent): void => {
      if (e.pointerType === "touch") return;
      guarded(() => mark(body, e.clientX, e.clientY));
    };
    const onLeave = (e: PointerEvent): void => {
      if (e.pointerType === "touch") return;
      guarded(() => clear(body));
    };
    body.addEventListener("pointermove", onMove, { passive: true });
    body.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      stop();
      clear(body);
    };
  }, [host, on]);
}
