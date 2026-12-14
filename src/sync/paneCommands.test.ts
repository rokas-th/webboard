import { describe, expect, it } from "vitest";
import { PaneCommands } from "./paneCommands";

const watched = (c: PaneCommands): { count(): number } => {
  let n = 0;
  c.subscribe(() => {
    n += 1;
  });
  return { count: () => n };
};

describe("PaneCommands", () => {
  it("starts nothing while the lock is held, and keeps the errors already shown", () => {
    const c = new PaneCommands();
    const off = c.mount("setup");
    expect(c.start("setup", "enrol")).toBe(true);
    expect(c.keep("setup", ["first failed"])).toBe(true);
    expect(c.start("join", "enrol")).toBe(false);
    expect(c.start("setup", "enrol")).toBe(false);
    expect(c.errors("setup")).toEqual(["first failed"]);
    c.settle("enrol");
    expect(c.busy("enrol")).toBe(false);
    expect(c.start("setup", "enrol")).toBe(true);
    expect(c.errors("setup")).toEqual([]);
    off();
  });

  it("drops a pane's kept errors when its last mounted instance leaves, and tells subscribers", () => {
    const c = new PaneCommands();
    const a = c.mount("devices");
    const b = c.mount("devices");
    c.start("devices", "devices");
    c.keep("devices", ["removal failed"]);
    c.settle("devices");
    const seen = watched(c);
    a();
    expect(c.errors("devices")).toEqual(["removal failed"]);
    expect(seen.count()).toBe(0);
    b();
    expect(c.errors("devices")).toEqual([]);
    expect(seen.count()).toBe(1);
    expect(c.keep("devices", ["late"])).toBe(false);
  });

  it("adds the failures of two runs on one pane instead of replacing the first", () => {
    const c = new PaneCommands();
    const off = c.mount("devices");
    c.start("devices", "devices");
    c.start("devices", "load");
    c.keep("devices", ["removal failed"]);
    c.settle("devices");
    c.keep("devices", ["load failed"]);
    c.settle("load");
    expect(c.errors("devices")).toEqual(["removal failed", "load failed"]);
    off();
  });

  it("releases the lock when a subscriber throws as a run starts", () => {
    const c = new PaneCommands();
    const boom = new Error("subscriber broke");
    let armed = true;
    c.subscribe(() => {
      if (!armed) return;
      armed = false;
      throw boom;
    });
    expect(() => c.start("setup", "enrol")).toThrow(boom);
    expect(c.busy("enrol")).toBe(false);
    expect(c.start("setup", "enrol")).toBe(true);
  });
});
