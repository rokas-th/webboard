import { describe, expect, it } from "vitest";
import type { ItemId } from "../../domain/model";
import { barShown, clearPicks, extendPick, howOf, livePicks, NO_KEYS, NO_PICKS, pickAll, pickPress, prunePicks, settled, startSelecting, type PickHow, type PickState } from "./picks";

const ORDER: readonly ItemId[] = ["g", "a", "b", "h", "c", "d"];

const leaf = (id: ItemId): boolean => id !== "g" && id !== "h";

const state = (o: Partial<PickState> = {}): PickState => ({ picked: NO_PICKS, pickAnchor: null, selecting: false, selected: null, ...o });

const of = (...ids: ItemId[]): ReadonlySet<ItemId> => new Set(ids);

const shown = (s: PickState): unknown => ({ picked: [...s.picked].sort(), anchor: s.pickAnchor, selecting: s.selecting, selected: s.selected });

const press = (s: PickState, id: ItemId, how: PickHow): PickState => pickPress(s, id, how, ORDER, leaf);

describe("howOf", () => {
  const meta = { ...NO_KEYS, meta: true };
  const ctrl = { ...NO_KEYS, ctrl: true };
  const shift = { ...NO_KEYS, shift: true };

  it("takes a plain press as the only one, and as a toggle on a tick box or in select mode", () => {
    expect([howOf(NO_KEYS, false, true), howOf(NO_KEYS, true, true)]).toEqual(["only", "toggle"]);
  });

  it("toggles with Cmd or Ctrl, and tests Shift first", () => {
    expect([howOf(meta, false, false), howOf(ctrl, false, false), howOf({ ...meta, shift: true }, false, true)]).toEqual(["toggle", "toggle", "range"]);
  });

  it("takes Shift without an anchor as a plain press, and as a toggle on a tick box", () => {
    expect([howOf(shift, false, true), howOf(shift, true, true), howOf(shift, false, false), howOf(shift, true, false)]).toEqual(["range", "range", "only", "toggle"]);
  });
});

describe("pickPress", () => {
  it("keeps the selected item when a second one is toggled", () => {
    expect(shown(press(state({ selected: "a", pickAnchor: "a" }), "c", "toggle"))).toEqual({ picked: ["a", "c"], anchor: "c", selecting: false, selected: null });
  });

  it("does not take in a selected item that cannot be picked", () => {
    expect(shown(press(state({ selected: "ghost" }), "c", "toggle"))).toEqual({ picked: [], anchor: "c", selecting: false, selected: "c" });
  });

  it("makes the last one left the selected item, and leaves nothing after that", () => {
    const one = press(state({ picked: of("a", "c"), pickAnchor: "c" }), "c", "toggle");
    expect(shown(one)).toEqual({ picked: [], anchor: "c", selecting: false, selected: "a" });
    expect(shown(press(one, "a", "toggle"))).toEqual({ picked: [], anchor: "a", selecting: false, selected: null });
  });

  it("keeps a set of one in select mode, so no item opens", () => {
    expect(shown(press(state({ selecting: true }), "a", "toggle"))).toEqual({ picked: ["a"], anchor: "a", selecting: true, selected: null });
  });

  it("adds a range down and up without its groups, twice from one anchor", () => {
    const down = press(state({ selected: "b", pickAnchor: "b" }), "c", "range");
    expect(shown(down)).toEqual({ picked: ["b", "c"], anchor: "b", selecting: false, selected: null });
    expect(shown(press(down, "a", "range"))).toEqual({ picked: ["a", "b", "c"], anchor: "b", selecting: false, selected: null });
  });

  it("refuses a range without its anchor or its end", () => {
    expect(() => press(state({ pickAnchor: "gone" }), "a", "range")).toThrow("no range from gone to a");
    expect(() => press(state({ pickAnchor: "a" }), "gone", "range")).toThrow("no range from a to gone");
  });

  it("takes a group in only when it is toggled", () => {
    expect(shown(press(state({ selected: "a" }), "g", "toggle"))).toMatchObject({ picked: ["a", "g"] });
  });

  it("leaves out a group that was only clicked, for a range", () => {
    expect(shown(press(state({ selected: "g", pickAnchor: "g" }), "b", "range"))).toEqual({ picked: ["a", "b"], anchor: "g", selecting: false, selected: null });
    expect(shown(press(state({ picked: of("g", "a"), pickAnchor: "a" }), "b", "range"))).toMatchObject({ picked: ["a", "b", "g"] });
  });

  it("changes nothing for a range without a task", () => {
    const s = state({ selected: "h", pickAnchor: "h" });
    expect(press(s, "h", "range")).toBe(s);
  });

  it("selects the one pressed plainly and drops the set", () => {
    expect(shown(press(state({ picked: of("a", "c") }), "d", "only"))).toEqual({ picked: [], anchor: "d", selecting: false, selected: "d" });
  });
});

describe("pickAll", () => {
  it("adds every shown task and no group, and keeps what was picked", () => {
    expect(shown(pickAll(state({ picked: of("g", "a"), pickAnchor: "a" }), ORDER, leaf))).toEqual({ picked: ["a", "b", "c", "d", "g"], anchor: "a", selecting: false, selected: null });
  });

  it("leaves out a group that was only clicked", () => {
    expect(shown(pickAll(state({ selected: "g", pickAnchor: "g" }), ORDER, leaf))).toMatchObject({ picked: ["a", "b", "c", "d"], selected: null });
  });

  it("selects the only shown task, and nothing where nothing is shown", () => {
    expect(shown(pickAll(state(), ["g", "a"], leaf))).toMatchObject({ picked: [], selected: "a" });
    expect(shown(pickAll(state(), [], leaf))).toMatchObject({ picked: [], selected: null });
  });
});

describe("extendPick", () => {
  it("reaches two rows when it runs twice, past a group", () => {
    const once = extendPick(state({ selected: "a", pickAnchor: "a" }), 1, ORDER, leaf);
    expect(shown(once)).toMatchObject({ picked: ["a", "b"], anchor: "b" });
    expect(shown(extendPick(once, 1, ORDER, leaf))).toMatchObject({ picked: ["a", "b", "c"], anchor: "c" });
  });

  it("leaves out a group that was only clicked", () => {
    expect(shown(extendPick(state({ selected: "g", pickAnchor: "g" }), 1, ORDER, leaf))).toMatchObject({ picked: [], anchor: "a", selected: "a" });
  });

  it("goes past the rows of a range, down and up, and keeps the anchor of the added row", () => {
    const down = press(state({ selected: "a", pickAnchor: "a" }), "c", "range");
    expect(shown(extendPick(down, 1, ORDER, leaf))).toEqual({ picked: ["a", "b", "c", "d"], anchor: "d", selecting: false, selected: null });
    const up = press(state({ selected: "d", pickAnchor: "d" }), "b", "range");
    expect(shown(extendPick(up, -1, ORDER, leaf))).toEqual({ picked: ["a", "b", "c", "d"], anchor: "a", selecting: false, selected: null });
  });

  it("changes nothing when every row that way is picked", () => {
    const all = pickAll(state({ selected: "a", pickAnchor: "a" }), ORDER, leaf);
    expect([extendPick(all, 1, ORDER, leaf), extendPick(all, -1, ORDER, leaf)]).toEqual([all, all]);
    expect(extendPick(all, 1, ORDER, leaf)).toBe(all);
    const one = state({ selected: "a", pickAnchor: "b" });
    expect(extendPick(one, -1, ORDER, leaf)).toBe(one);
  });

  it("stops at the end, and starts at an end without an anchor", () => {
    const last = state({ picked: of("c", "d"), pickAnchor: "d" });
    expect(extendPick(last, 1, ORDER, leaf)).toBe(last);
    expect([extendPick(state(), 1, ORDER, leaf).selected, extendPick(state(), -1, ORDER, leaf).selected]).toEqual(["a", "d"]);
  });
});

describe("prunePicks", () => {
  it("drops what cannot be picked any more, and makes one left the selected item outside select mode", () => {
    const s = state({ picked: of("a", "b", "c"), pickAnchor: "a" });
    expect(shown(prunePicks(s, of("a", "c")))).toMatchObject({ picked: ["a", "c"], selected: null });
    expect(shown(prunePicks(s, of("c")))).toMatchObject({ picked: [], selected: "c" });
    expect(shown(prunePicks({ ...s, selecting: true }, of("c")))).toMatchObject({ picked: ["c"], selected: null, selecting: true });
    expect(shown(prunePicks(s, of()))).toMatchObject({ picked: [], selected: null });
  });

  it("returns the same state when nothing left, and lets a single selected item be", () => {
    const s = state({ picked: of("a", "b") });
    expect(prunePicks(s, of("a", "b", "c"))).toBe(s);
    const one = state({ selected: "a" });
    expect(prunePicks(one, of())).toBe(one);
  });
});

describe("livePicks", () => {
  it("ends the set and select mode where nothing can be picked, and leaves a single selected item", () => {
    expect(shown(livePicks(state({ picked: of("a", "b"), selecting: true, pickAnchor: "b" }), null))).toEqual({ picked: [], anchor: "b", selecting: false, selected: null });
    const one = state({ selected: "a" });
    expect(livePicks(one, null)).toBe(one);
    expect(shown(livePicks(state({ picked: of("a", "b") }), of("b")))).toMatchObject({ picked: [], selected: "b" });
  });
});

describe("select mode", () => {
  it("starts with the selected item in the set, unless that cannot be picked", () => {
    expect(shown(startSelecting(state({ selected: "a", pickAnchor: "a" }), ORDER))).toEqual({ picked: ["a"], anchor: "a", selecting: true, selected: null });
    expect(shown(startSelecting(state({ selected: "ghost" }), ORDER))).toEqual({ picked: [], anchor: null, selecting: true, selected: "ghost" });
    expect(shown(startSelecting(state(), ORDER))).toEqual({ picked: [], anchor: null, selecting: true, selected: null });
  });

  it("ends with nothing selected", () => {
    expect(shown(clearPicks(state({ picked: of("a", "b"), pickAnchor: "b", selecting: true })))).toEqual({ picked: [], anchor: null, selecting: false, selected: null });
  });

  it("shows the bar for more than one, or for one in select mode", () => {
    expect([barShown(state()), barShown(state({ picked: of("a", "b") })), barShown(state({ selecting: true })), barShown(state({ selecting: true, picked: of("a") }))]).toEqual([false, true, false, true]);
  });

  it("never holds a set beside a selected item", () => {
    expect(shown(settled(state({ picked: of("a", "b"), selected: "c" })))).toMatchObject({ picked: ["a", "b"], selected: null });
  });
});
