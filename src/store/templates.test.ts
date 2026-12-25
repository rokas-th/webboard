import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Calendar } from "../domain/calendar";
import type { ItemId, PlanState } from "../domain/model";
import { stepModeOf } from "../domain/steps";
import { LogState } from "../log/state";
import type { Write } from "../log/types";
import { projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import { AppError } from "../services/ipc";
import { act } from "../test/act";
import { hold, resetTauri, tauri, type Answer } from "../test/tauriMock";
import { buildPlanCopy, copyState, type CopySource } from "./copyPlan";
import { templateFrom, templatePlan, TemplateStore, type Template, type TemplatesState } from "./templates";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const item = (id: ItemId, name: string, order: string, kind: "task" | "milestone" | "group", sched: unknown, parent: ItemId | null = null, trashed = false): Write[] => [
  own(`e:${id}`, { k: kind, t: trashed }),
  own(`n:${id}`, name),
  own(`p:${id}`, [parent, order]),
  ...(sched === null ? [] : [own(`s:${id}`, sched)]),
];

const MESA: PlanState = projectPlan(
  "source",
  (() => {
    const log = new LogState(planRules);
    const delta = log.add([
      act("a0", [], [
        own("pn", "MESA 1.0"),
        own("cw", [1, 2, 3, 4]),
        own("cr", { src: "openholidays", country: "CH", subdivision: "CH-ZH" }),
        own("cc:C1", ["2026-12-24", "2026-12-31", "Winter break"]),
        own("ct:2026-11-11", { kind: "off" }),
        own("ch:2026", { region: "oh:CH:CH-ZH", year: 2026, days: [{ date: "2026-12-08", name: "Quiet day", kind: "public", sourceId: "q1", scope: null }], fetchedAt: "2026-11-09T08:00:00Z" }),
        ...item("G1", "Mirror", "a0", "group", null),
        ...item("T1", "Grind the blank", "a0", "task", ["2026-11-09", 3, "done", 100, "now"], "G1"),
        ...item("T2", "Polish", "a1", "task", ["2026-11-17", 2, "doing", 40, "next"], "G1"),
        ...item("M1", "First light", "a1", "milestone", ["2026-11-19", 0, "todo", 0, "later"]),
        ...item("U1", "Write the manual", "a2", "task", [null, 4, "todo", 0, "later"]),
        ...item("X1", "Old mount", "a3", "task", ["2026-10-05", 5, "todo", 0, "now"], null, true),
        own("l:T1>T2", ["FS", 1]),
        own("ws:next", { n: "Building", c: "amber", o: "a1", l: 3 }),
        own("wi:T1", "done"),
        own("b:B1", { name: "Kickoff", at: "2026-11-09", dates: { T1: { start: "2026-11-09", dur: 3 } } }),
        own("pp:ada", { n: "Ada", i: "A", c: "cyan", o: "a0" }),
        own("pa:T1", ["ada"]),
        own("pd", { dur: 5, dated: false, who: "ada", group: "G1", step: "next" }),
      ]),
    ]);
    if (delta.refused.length > 0) throw new Error(delta.refused[0].message);
    return log;
  })(),
);

const NOTES: ReadonlyMap<ItemId, string> = new Map([
  ["G1", ""],
  ["T1", "check the grit"],
  ["T2", ""],
  ["M1", "wait for a clear night"],
  ["U1", ""],
  ["X1", "sold"],
]);

const SOURCE: CopySource = { plan: MESA, notes: NOTES };
const LIVE = ["G1", "M1", "T1", "T2", "U1"];
const BASE: Calendar = { region: MESA.calendar.region, workdays: MESA.calendar.workdays, closures: new Map(), tuning: new Map(), holidays: new Map() };

const template = (id: string, name: string): Template => ({ ...templateFrom(SOURCE, name, 1000), id });
const A = template("t-a", "Mirror run");
const B = template("t-b", "Dome run");
const C = template("t-c", "Night run");

const stored = (raw: unknown): unknown => JSON.parse(JSON.stringify(raw));

const disk: { file: unknown; aside: unknown[] } = { file: null, aside: [] };

const templatesArg = (args: Parameters<Answer>[0]): unknown => {
  if (args === undefined || args instanceof Uint8Array || args instanceof ArrayBuffer || Array.isArray(args) || !("templates" in args)) throw new Error("templates_write without templates");
  return args.templates;
};

const fails = (code: string, message: string): Answer => () => {
  throw { code, message };
};

const answers: Record<string, Answer> = {
  templates_read: () => stored(disk.file),
  templates_write: (args) => {
    disk.file = stored(templatesArg(args));
    return null;
  },
  templates_reset: () => {
    disk.aside.push(disk.file);
    disk.file = null;
    return null;
  },
};

beforeEach(() => {
  disk.file = null;
  disk.aside = [];
  resetTauri(answers);
});

const namesIn = (s: TemplatesState): string[] => {
  if (s.k !== "ready") throw new Error(`the templates are ${s.k}`);
  return s.list.map((t) => t.name);
};

const onDisk = (...list: readonly unknown[]): void => {
  disk.file = stored({ v: 1, templates: list });
};

const loaded = async (...list: readonly unknown[]): Promise<TemplateStore> => {
  onDisk(...list);
  const store = new TemplateStore();
  await store.load();
  return store;
};

const writes = (): number => tauri.calls.filter((c) => c.cmd === "templates_write").length;

const errorOf = async (p: Promise<unknown>): Promise<AppError> => {
  const e = await p.then(
    () => new Error("nothing was thrown"),
    (x: unknown) => x,
  );
  if (e instanceof AppError) return e;
  throw e;
};

const unreadable = (t: Template): string => {
  try {
    templatePlan(t);
  } catch (e) {
    if (e instanceof AppError && e.code === "templates.unreadable") return e.message;
    throw e;
  }
  throw new Error("the template was read");
};

describe("templateFrom and templatePlan", () => {
  it("keep groups, names, lengths, order, links, steps and notes", () => {
    const t = templateFrom(SOURCE, "  Mirror run ", 1000);
    expect(t).toMatchObject({ name: "Mirror run", savedAt: 1000 });
    const { plan, notes } = templatePlan(stored(t) as Template);
    expect(plan).toEqual({ ...copyState(MESA, { name: "Mirror run", start: "2001-01-01", people: false, notes: true, progress: false }, BASE), id: t.id });
    expect([...plan.items.keys()].sort()).toEqual(LIVE);
    expect(stepModeOf(plan)).toBe("steps");
    expect(notes.get("T1")).toBe("check the grit");
  });

  it("hold a note text for every live item, the empty ones too, and none of the Trash", () => {
    const { notes } = templatePlan(templateFrom(SOURCE, "Mirror run", 1000));
    expect([...notes.keys()].sort()).toEqual(LIVE);
    expect(notes.get("U1")).toBe("");
    expect(() => templateFrom({ plan: MESA, notes: new Map([["T1", "alone"]]) }, "Mirror run", 1000)).toThrow("no note for item");
  });

  it("save no people, progress, closures, holidays, baselines or real dates", () => {
    const text = JSON.stringify({ ...templateFrom(SOURCE, "Mirror run", 1000), id: "t" });
    ["Ada", "ada", "doing", "Winter break", "Quiet day", "Kickoff", "Old mount", "sold", "2026"].forEach((word) => expect(text).not.toContain(word));
    ["Grind the blank", "Building", "check the grit", "2001-01-01"].forEach((word) => expect(text).toContain(word));
    expect(JSON.stringify([...MESA.items.values()])).toContain("2026");
  });

  it("make a plan with the distances of the source", () => {
    const t = templateFrom(SOURCE, "Mirror run", 1000);
    const o = { name: "MESA 2.0", start: "2027-03-01", people: false, notes: true, progress: false } as const;
    const direct = copyState(MESA, o, BASE);
    expect(copyState(templatePlan(t).plan, o, BASE)).toEqual({ ...direct, id: t.id });
    const made = buildPlanCopy(templatePlan(t), o, BASE, { dev: "dev-A", ses: "ses-A", now: 1000, lbl: "Created from the template “Mirror run”" });
    expect([...made.notes.values()].sort()).toEqual(["", "", "", "check the grit", "wait for a clear night"]);
  });

  it("give a plan without dates back without dates", () => {
    const items = new Map([...MESA.items].map(([id, i]) => [id, i.schedule === null ? i : { ...i, schedule: { ...i.schedule, start: null } }]));
    const { plan } = templatePlan(templateFrom({ plan: { ...MESA, items }, notes: NOTES }, "Mirror run", 1000));
    expect([...plan.items.values()].flatMap((i) => (i.schedule === null ? [] : [i.schedule.start]))).toEqual([null, null, null, null]);
  });

  it("two templates of one plan have their own ids", () => {
    expect(templateFrom(SOURCE, "Mirror run", 1000).id).not.toBe(templateFrom(SOURCE, "Mirror run", 1000).id);
  });

  it.each<[string, Partial<Template>, string]>([
    ["content that is not a list", { writes: "x" }, "its content is not a list"],
    ["an entry that is not a pair", { writes: [["pn"]] }, "its content holds an entry that is not a key and a value"],
    ["a unit this version does not know", { writes: [...(A.writes as unknown[]), ["zz:1", 1]] }, "zz:1"],
    ["a value that is not valid", { writes: [...(A.writes as unknown[]), ["cw", "x"]] }, "cw"],
    ["one unit written twice", { writes: [...(A.writes as unknown[]), ["pn", "Again"]] }, "writes pn twice"],
    ["a plan with parts missing", { writes: [["n:T1", "Polish"]] }, ""],
    ["notes that are not an object", { notes: ["x"] }, "its notes are not an object"],
    ["a note that is not text", { notes: { ...(A.notes as object), T1: 4 } }, "the note of T1 is not text"],
    ["an item without a note", { notes: { T1: "x" } }, "has no note"],
    ["a note of no item", { notes: { ...(A.notes as object), ZZ: "" } }, "a note belongs to no item (ZZ)"],
  ])("name the template and the reason for %s", (_, broken, reason) => {
    const message = unreadable({ ...A, ...broken });
    expect(message.startsWith("“Mirror run” cannot be read: ")).toBe(true);
    expect(message.length).toBeGreaterThan("“Mirror run” cannot be read: ".length);
    expect(message).toContain(reason);
  });
});

describe("TemplateStore", () => {
  it("is loading, then ready, and tells its subscribers", async () => {
    const store = new TemplateStore();
    const seen: string[] = [];
    const off = store.subscribe(() => seen.push(store.state().k));
    expect(store.state()).toEqual({ k: "loading" });
    await store.load();
    expect(store.state()).toEqual({ k: "ready", list: [] });
    expect(store.state()).toBe(store.state());
    off();
    await store.add(A);
    expect(seen).toEqual(["ready"]);
  });

  it("keeps what it saved for the next start", async () => {
    const store = await loaded();
    await store.add(A);
    await store.add(B);
    expect(disk.file).toEqual(stored({ v: 1, templates: [A, B] }));
    const next = new TemplateStore();
    await next.load();
    expect(next.state()).toEqual({ k: "ready", list: stored([A, B]) });
  });

  it("takes an addition that comes before the file is read", async () => {
    onDisk(A);
    const read = hold("templates_read");
    const store = new TemplateStore();
    const loading = store.load();
    const adding = store.add(B);
    read.resolve(stored(disk.file));
    await Promise.all([loading, adding]);
    expect(namesIn(store.state())).toEqual(["Mirror run", "Dome run"]);
  });

  it("renames, and the plan of the template takes the new name", async () => {
    const store = await loaded(A, B);
    await store.rename("t-a", "  Big   mirror\n");
    expect(namesIn(store.state())).toEqual(["Big   mirror", "Dome run"]);
    const s = store.state();
    if (s.k !== "ready") throw new Error("not ready");
    expect(templatePlan(s.list[0]).plan.name).toBe("Big   mirror");
    const before = writes();
    await expect(store.rename("t-a", "  ")).rejects.toThrow("The name is empty.");
    expect(writes()).toBe(before);
  });

  it("removes and puts back at the same place", async () => {
    const store = await loaded(A, B, C);
    const gone = await store.remove("t-b");
    expect(gone).toEqual({ template: stored(B), at: 1 });
    expect(namesIn(store.state())).toEqual(["Mirror run", "Night run"]);
    await store.putBack(gone.template, gone.at);
    expect(namesIn(store.state())).toEqual(["Mirror run", "Dome run", "Night run"]);
    expect(disk.file).toEqual(stored({ v: 1, templates: [A, B, C] }));
  });

  it("puts back at the end when the list has become shorter", async () => {
    const store = await loaded(A, B, C);
    const gone = await store.remove("t-c");
    await store.remove("t-a");
    await store.putBack(gone.template, gone.at);
    expect(namesIn(store.state())).toEqual(["Dome run", "Night run"]);
  });

  it("refuses a template that is gone and one that is listed already", async () => {
    const store = await loaded(A);
    const before = writes();
    expect((await errorOf(store.remove("t-z"))).message).toBe("This template was already deleted.");
    expect((await errorOf(store.rename("t-z", "Dome run"))).message).toBe("This template was already deleted.");
    expect((await errorOf(store.putBack(A, 0))).message).toBe("“Mirror run” is already in the list of templates.");
    expect((await errorOf(store.add(A))).message).toBe("“Mirror run” is already in the list of templates.");
    expect(writes()).toBe(before);
  });

  it("shows a change only once it is written, and leaves the list after a failed write", async () => {
    const store = await loaded(A);
    const shown = store.state();
    const held = hold("templates_write");
    const adding = store.add(B);
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(store.state()).toBe(shown);
    held.reject({ code: "templates.io", message: "Could not save templates.json: disk full" });
    expect((await errorOf(adding)).message).toBe("Could not save templates.json: disk full");
    expect(store.state()).toBe(shown);
    await store.add(C);
    expect(namesIn(store.state())).toEqual(["Mirror run", "Night run"]);
  });

  it("writes one change after the other", async () => {
    const store = await loaded();
    await Promise.all([store.add(A), store.add(B), store.rename("t-a", "Big mirror"), store.remove("t-b")]);
    expect(namesIn(store.state())).toEqual(["Big mirror"]);
    expect(writes()).toBe(4);
  });

  it("settled waits for a write, also for one that fails", async () => {
    const store = await loaded(A);
    const held = hold("templates_write");
    const failing = errorOf(store.add(B));
    const done = vi.fn();
    const settled = store.settled().then(done);
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(done).not.toHaveBeenCalled();
    held.reject({ code: "templates.io", message: "Disk full." });
    await settled;
    expect(done).toHaveBeenCalledTimes(1);
    expect((await failing).code).toBe("templates.io");
  });

  it("does not touch a file of a newer version", async () => {
    disk.file = { v: 2, templates: "elsewhere" };
    const store = new TemplateStore();
    await store.load();
    const message = "These templates were saved by a newer WebBoard. Update to use them.";
    expect(store.state()).toEqual({ k: "failed", message, canReset: false });
    expect((await errorOf(store.add(A))).message).toBe(message);
    expect((await errorOf(store.setAside())).message).toBe(message);
    expect(disk).toEqual({ file: { v: 2, templates: "elsewhere" }, aside: [] });
  });

  it.each<[string, unknown, string]>([
    ["a list instead of an object", [], "it is not an object"],
    ["no version", { templates: [] }, "its version is not 1"],
    ["version 0", { v: 0, templates: [] }, "its version is not 1"],
    ["no list", { v: 1 }, "templates is not a list"],
    ["an entry that is not an object", { v: 1, templates: [A, 4] }, "entry 2 is not an object"],
    ["an entry without an id", { v: 1, templates: [{ ...A, id: "" }] }, "entry 1 has no id"],
    ["an entry without a name", { v: 1, templates: [A, { ...B, name: 7 }] }, "entry 2 has no name"],
    ["two entries with one id", { v: 1, templates: [A, { ...B, id: "t-a" }] }, "two entries have the id t-a"],
  ])("fails on %s and can set the file aside", async (_, file, reason) => {
    disk.file = stored(file);
    const kept = disk.file;
    const store = new TemplateStore();
    await store.load();
    const message = `Templates could not be read: templates.json does not hold WebBoard templates: ${reason}.`;
    expect(store.state()).toEqual({ k: "failed", message, canReset: true });
    expect((await errorOf(store.add(C))).message).toBe(message);
    expect(disk.file).toBe(kept);
    await store.setAside();
    expect(store.state()).toEqual({ k: "ready", list: [] });
    expect(disk.aside).toEqual([kept]);
    await store.add(C);
    expect(namesIn(store.state())).toEqual(["Night run"]);
  });

  it("offers a new list for broken JSON, and only another try when the file could not be opened", async () => {
    const store = new TemplateStore();
    tauri.answers.templates_read = fails("templates.corrupt", "templates.json is not valid JSON: EOF");
    await store.load();
    expect(store.state()).toEqual({ k: "failed", message: "Templates could not be read: templates.json is not valid JSON: EOF", canReset: true });
    tauri.answers.templates_read = fails("templates.io", "Could not read templates.json: denied");
    await store.load();
    expect(store.state()).toEqual({ k: "failed", message: "Templates could not be read: Could not read templates.json: denied", canReset: false });
    onDisk(A);
    Object.assign(tauri.answers, answers);
    await store.load();
    expect(namesIn(store.state())).toEqual(["Mirror run"]);
  });

  it("stays failed when the file cannot be set aside", async () => {
    disk.file = [];
    const store = new TemplateStore();
    await store.load();
    const shown = store.state();
    tauri.answers.templates_reset = fails("templates.io", "Could not set templates.json aside: denied");
    expect((await errorOf(store.setAside())).message).toBe("Could not set templates.json aside: denied");
    expect(store.state()).toBe(shown);
  });

  it("does not set a readable list aside", async () => {
    const store = await loaded(A);
    await expect(store.setAside()).rejects.toThrow("The templates can be read");
    expect(disk.aside).toEqual([]);
    expect(namesIn(store.state())).toEqual(["Mirror run"]);
  });

  it("keeps an entry with broken content listed, and writes it back as it was", async () => {
    const broken = { id: "t-x", name: "Old run", writes: 4, later: { x: 1 } };
    const store = await loaded(A, broken);
    const s = store.state();
    if (s.k !== "ready") throw new Error("not ready");
    expect(unreadable(s.list[1])).toBe("“Old run” cannot be read: its content is not a list");
    expect(templatePlan(s.list[0]).plan.name).toBe("Mirror run");
    await store.add(C);
    expect(disk.file).toEqual(stored({ v: 1, templates: [A, broken, C] }));
  });
});
