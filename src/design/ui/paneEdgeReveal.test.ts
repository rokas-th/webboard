import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EDGE_REACH, nearEdge, usePaneEdgeReveal } from "./paneEdgeReveal";

const rect = (left: number, top: number, width: number, height: number): DOMRectReadOnly => new DOMRect(left, top, width, height);

const LINE = rect(300, 0, 1, 800);
const BUTTON = rect(290, 378, 22, 44);

describe("nearEdge", () => {
  it("reaches 9 px on either side of the line", () => {
    expect(EDGE_REACH).toBe(9);
    expect(nearEdge(291, 10, LINE, BUTTON)).toBe(true);
    expect(nearEdge(290, 10, LINE, BUTTON)).toBe(false);
    expect(nearEdge(310, 10, LINE, BUTTON)).toBe(true);
    expect(nearEdge(311, 10, LINE, BUTTON)).toBe(false);
  });

  it("counts the button's own box", () => {
    const wide = rect(280, 378, 42, 44);
    expect(nearEdge(282, 400, LINE, wide)).toBe(true);
    expect(nearEdge(282, 377, LINE, wide)).toBe(false);
    expect(nearEdge(320, 421, LINE, wide)).toBe(true);
    expect(nearEdge(323, 400, LINE, wide)).toBe(false);
  });
});

interface Built {
  body: HTMLDivElement;
  list: HTMLDivElement;
  inspector: HTMLDivElement;
}

const placed = (el: Element, r: DOMRectReadOnly): void => {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(r);
};

const build = (o: { listState?: "column" | "rail"; inspectorState?: "column" | "rail"; divider?: boolean } = {}): Built => {
  const body = document.createElement("div");
  body.className = "app-body";
  const hostOf = (side: "list" | "inspector", state: "column" | "rail"): HTMLDivElement => {
    const h = document.createElement("div");
    h.className = "pane-edge-host";
    h.dataset["paneEdgeHost"] = side;
    h.dataset["state"] = state;
    const b = document.createElement("button");
    b.className = "pane-edge";
    b.dataset["paneEdge"] = side;
    h.append(b);
    placed(b, side === "list" ? BUTTON : rect(1069, 378, 22, 44));
    return h;
  };
  const list = hostOf("list", o.listState ?? "column");
  const inspector = hostOf("inspector", o.inspectorState ?? "column");
  const dividerOf = (side: "list" | "inspector", r: DOMRectReadOnly): HTMLDivElement => {
    const d = document.createElement("div");
    d.dataset["paneDivider"] = side;
    placed(d, r);
    return d;
  };
  body.append(list);
  if (o.divider !== false && (o.listState ?? "column") === "column") body.append(dividerOf("list", LINE));
  if ((o.inspectorState ?? "column") === "column") body.append(dividerOf("inspector", rect(1080, 0, 1, 800)));
  body.append(inspector);
  document.body.append(body);
  return { body, list, inspector };
};

const move = (target: Element, x: number, y: number, pointerType = "mouse"): void => {
  target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType }));
};

afterEach(() => {
  document.body.replaceChildren();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("usePaneEdgeReveal", () => {
  it("marks the column host whose line the pointer is near, and clears it when the pointer moves away or leaves", () => {
    const b = build();
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    move(b.body, 305, 100);
    expect([b.list.dataset["near"], b.inspector.dataset["near"]]).toEqual(["true", undefined]);
    move(b.body, 1075, 100);
    expect([b.list.dataset["near"], b.inspector.dataset["near"]]).toEqual([undefined, "true"]);
    move(b.body, 700, 100);
    expect([b.list.hasAttribute("data-near"), b.inspector.hasAttribute("data-near")]).toEqual([false, false]);
    move(b.body, 305, 100);
    b.body.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    expect(b.list.hasAttribute("data-near")).toBe(false);
  });

  it("marks a rail host within the reach of its own box and clears it outside, with no divider to read", () => {
    const b = build({ inspectorState: "rail" });
    placed(b.inspector, rect(1091, 0, 9, 800));
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    move(b.body, 1082, 100);
    expect([b.list.hasAttribute("data-near"), b.inspector.dataset["near"]]).toEqual([false, "true"]);
    move(b.body, 1081, 100);
    expect(b.inspector.hasAttribute("data-near")).toBe(false);
    move(b.body, 1095, 100);
    expect(b.inspector.dataset["near"]).toBe("true");
    b.body.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    expect(b.inspector.hasAttribute("data-near")).toBe(false);
  });

  it("reaches 9 px past a leading rail's inner side, and leaves the column on the other side as it was", () => {
    const b = build({ listState: "rail" });
    placed(b.list, rect(0, 0, 9, 800));
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    move(b.body, 18, 100);
    expect([b.list.dataset["near"], b.inspector.hasAttribute("data-near")]).toEqual(["true", false]);
    move(b.body, 19, 100);
    expect(b.list.hasAttribute("data-near")).toBe(false);
    move(b.body, 1075, 100);
    expect([b.list.hasAttribute("data-near"), b.inspector.dataset["near"]]).toEqual([false, "true"]);
  });

  it("ignores touch", () => {
    const b = build();
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    move(b.body, 305, 100, "touch");
    expect(b.list.hasAttribute("data-near")).toBe(false);
  });

  it("neither prevents the default nor captures the pointer", () => {
    const b = build();
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    const capture = vi.spyOn(Element.prototype, "setPointerCapture");
    const e = new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: 305, clientY: 100, pointerType: "mouse" });
    b.body.dispatchEvent(e);
    expect([e.defaultPrevented, capture.mock.calls.length, b.list.dataset["near"]]).toEqual([false, 0, "true"]);
  });

  it("listens only while on, and clears its marks when turned off", () => {
    const b = build();
    const { rerender, unmount } = renderHook(({ on }) => usePaneEdgeReveal({ current: b.body }, on), { initialProps: { on: false } });
    move(b.body, 305, 100);
    expect(b.list.hasAttribute("data-near")).toBe(false);
    rerender({ on: true });
    move(b.body, 305, 100);
    expect(b.list.dataset["near"]).toBe("true");
    rerender({ on: false });
    expect(b.list.hasAttribute("data-near")).toBe(false);
    move(b.body, 305, 100);
    expect(b.list.hasAttribute("data-near")).toBe(false);
    unmount();
  });

  it("throws when a column host has no divider", () => {
    const b = build({ divider: false });
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    const thrown: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      thrown.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      move(b.body, 305, 100);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(thrown.map((e) => (e instanceof Error ? e.message : String(e)))).toEqual(['pane edge: no [data-pane-divider="list"] beside the list edge button']);
  });

  it("reports a broken host once and stops following the pointer, instead of throwing on every move", () => {
    const b = build({ divider: false });
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    const thrown: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      thrown.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      move(b.body, 305, 100);
      move(b.body, 306, 100);
      move(b.body, 1075, 100);
      b.body.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(thrown).toHaveLength(1);
  });

  it("throws on a host that is neither a column nor a rail", () => {
    const b = build();
    b.inspector.dataset["state"] = "sheet";
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    const thrown: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      thrown.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      move(b.body, 305, 100);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(thrown.map((e) => (e instanceof Error ? e.message : String(e)))).toEqual(["pane edge: the inspector host is neither a column nor a rail"]);
  });

  it("finds hosts only among HTML elements, and throws on one that is not", () => {
    const b = build();
    const odd = document.createElementNS("http://www.w3.org/2000/svg", "g");
    odd.setAttribute("data-pane-edge-host", "list");
    b.body.append(odd);
    renderHook(() => usePaneEdgeReveal({ current: b.body }, true));
    const thrown: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      thrown.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      move(b.body, 305, 100);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(thrown.map((e) => (e instanceof Error ? e.message : String(e)))).toEqual(["pane edge: a [data-pane-edge-host] is not an HTML element"]);
  });

  it("throws when on without a host element", () => {
    expect(() => renderHook(() => usePaneEdgeReveal({ current: null }, true))).toThrow("pane edge: the reveal has no .app-body to follow");
  });
});
