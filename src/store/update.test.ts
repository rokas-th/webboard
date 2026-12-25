import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeCount, type ChangeSet, type UpdateFile } from "../actions/update";
import type { Item, PlanState } from "../domain/model";
import { derivedId } from "../log/derived";
import { fixedClock } from "../services/clock";
import { AppError } from "../services/ipc";
import { framed } from "../test/fixtures/framed";
import { ganttBytes, ganttSource } from "../test/fixtures/gantt";
import { memoryStore } from "../test/fixtures/store";
import { VALID_WEBBOARD } from "../test/fixtures/webboard";
import { offeredSettings, resetTauri } from "../test/tauriMock";
import { importPlan, readUpdateFile } from "./file";
import { Registry } from "./registry";
import type { PlanSession } from "./session";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

type Task = Record<string, unknown>;

const TODAY = "2026-09-01";
const FILE = "Survey plan 20260901.gantt";

const leaf = (id: number, name: string, start: string, end: string, dur: number, extra: Task = {}): Task => ({
  TaskID: id,
  TaskName: name,
  StartDate: `${start}T06:00:00.000Z`,
  EndDate: `${end}T15:00:00.000Z`,
  Duration: dur,
  DurationUnit: "day",
  Progress: 0,
  Predecessor: "",
  resources: [],
  color: "#3366ff",
  info: "",
  subtasks: [],
  ...extra,
});

const phase = (subtasks: Task[]): Task => ({
  TaskID: 1,
  TaskName: "Phase",
  StartDate: "2026-09-07T06:00:00.000Z",
  EndDate: "2026-09-25T15:00:00.000Z",
  Duration: 15,
  DurationUnit: "day",
  Progress: 0,
  Predecessor: null,
  resources: [],
  color: "#999999",
  info: "",
  subtasks,
});

const SURVEY = leaf(2, "Survey", "2026-09-07", "2026-09-11", 5, { info: "<p>Site access</p>", resources: [{ resourceId: "r1", resourceName: "Mira Okafor" }] });
const BUILD = leaf(3, "Build", "2026-09-14", "2026-09-18", 5, { Predecessor: "2FS" });
const PAINT = leaf(4, "Paint", "2026-09-14", "2026-09-15", 2);
const HANDOVER = leaf(5, "Handover", "2026-09-18", "2026-09-18", 0, { Predecessor: "3FF" });

const source = (subtasks: Task[]): Uint8Array => ganttBytes(ganttSource([phase(subtasks)]));

const ORIGINAL = (): Uint8Array => source([SURVEY, BUILD, PAINT, HANDOVER]);

let picked: { name: string; bytes: Uint8Array } | null = null;

function env(): void {
  const mem = memoryStore();
  let settings: unknown = offeredSettings();
  resetTauri({
    ...mem.answers,
    settings_read: () => settings,
    settings_write: (args) => {
      settings = args !== undefined && !(args instanceof Uint8Array) && !(args instanceof ArrayBuffer) && !Array.isArray(args) ? args.settings : null;
      return null;
    },
    device_info: () => ({ deviceId: "dev-A", platform: "macos" }),
    holidays_year: () => {
      throw { code: "holidays.offline", message: "No connection to the holiday source." };
    },
    plan_import: () => {
      if (picked === null) throw new Error("this test picked no file");
      return framed(picked.name, picked.bytes);
    },
  });
}

const opened: Registry[] = [];

beforeEach(() => {
  picked = null;
  env();
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((r) => r.close()));
});

async function imported(name: string, bytes: Uint8Array): Promise<{ reg: Registry; session: PlanSession }> {
  const reg = await Registry.open({ clock: fixedClock(TODAY) });
  opened.push(reg);
  picked = { name, bytes };
  const done = await importPlan(reg, () => Promise.resolve());
  if (done === null) throw new Error("importPlan resolved null");
  return { reg, session: await reg.session(done.planId) };
}

const liveOf = (plan: PlanState): PlanState => ({ ...plan, items: new Map([...plan.items].filter(([, i]) => !i.trashed)) });

const named = (plan: PlanState, name: string): Item => {
  const hits = [...plan.items.values()].filter((i) => i.name === name && !i.trashed);
  if (hits.length !== 1) throw new Error(`${hits.length} live items are named ${name}`);
  return hits[0];
};

const summary = (set: ChangeSet) => ({
  noMatch: set.noMatch,
  added: set.added.map((r) => r.name),
  changed: set.changed.map((r) => ({ name: r.name, fields: r.fields.map((f) => `${f.field}: ${f.plan} → ${f.file}`) })),
  notInFile: set.notInFile.map((r) => r.name).sort(),
  people: set.people,
  notUpdated: set.notUpdated,
});

const EMPTY = { noMatch: false, added: [], changed: [], notInFile: [], people: [], notUpdated: [] };

describe("update from a file", () => {
  it("an unchanged plan updated from its own .gantt file has an empty change set", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(ORIGINAL(), FILE, "dev-A");
    expect(summary(session.previewUpdate(file).set)).toEqual(EMPTY);
  });

  it("an unchanged plan updated from its own .webboard file has an empty change set", async () => {
    const { session } = await imported("Bridge.webboard", VALID_WEBBOARD.bytes);
    const file = await readUpdateFile(VALID_WEBBOARD.bytes, "Bridge.webboard", "dev-A");
    expect(summary(session.previewUpdate(file).set)).toEqual(EMPTY);
  });

  it("finds one rename, one moved date, one new task and two items not in the file, and leaves those two alone", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    session.apply({ t: "create", kind: "task", name: "App task", parent: null, after: null, start: "2026-09-21", dur: 1 });
    const before = session.view().plan;
    const changedFile = source([{ ...SURVEY, TaskName: "Site survey" }, BUILD, leaf(4, "Paint", "2026-09-16", "2026-09-17", 2), leaf(6, "Inspect", "2026-09-21", "2026-09-22", 2)]);
    const file = await readUpdateFile(changedFile, FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set)).toEqual({
      ...EMPTY,
      added: ["Inspect"],
      changed: [
        { name: "Survey", fields: ["name: Survey → Site survey"] },
        { name: "Paint", fields: ["start: 2026-09-14 → 2026-09-16"] },
      ],
      notInFile: ["App task", "Handover"],
      notUpdated: ["baselines"],
    });
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(result.built.action.lbl).toBe(`Updated from ${FILE}`);
    expect(result.built.action.meta).toBeUndefined();
    const after = session.view().plan;
    expect(named(after, "Site survey").id).toBe(named(before, "Survey").id);
    expect(named(after, "Paint").schedule?.start).toBe("2026-09-16");
    expect(named(after, "Inspect").id).toBe(derivedId(after.id, "t6"));
    expect(named(after, "Handover")).toEqual(named(before, "Handover"));
    expect(named(after, "App task")).toEqual(named(before, "App task"));
    expect(session.history()[0].label).toBe(`Updated from ${FILE}`);
  });

  it("Undo after Apply restores the plan's projected state", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const before = liveOf(session.view().plan);
    const changedFile = source([
      { ...SURVEY, TaskName: "Site survey", resources: [{ resourceId: "r2", resourceName: "Ole Berg" }] },
      { ...BUILD, Predecessor: "2FS+1 days", StartDate: "2026-09-15T06:00:00.000Z", EndDate: "2026-09-21T15:00:00.000Z" },
      leaf(6, "Inspect", "2026-09-21", "2026-09-22", 2),
    ]);
    const file = await readUpdateFile(changedFile, FILE, "dev-A");
    const result = session.applyUpdate(file, session.previewUpdate(file));
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(liveOf(session.view().plan)).not.toEqual(before);
    session.undo();
    expect(liveOf(session.view().plan)).toEqual(before);
  });

  it("a .gantt file re-converted after a task was inserted in the middle matches every other item", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(source([SURVEY, leaf(7, "Prime", "2026-09-14", "2026-09-14", 1), BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set)).toEqual({ ...EMPTY, added: ["Prime"], notUpdated: ["baselines"] });
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    const plan = session.view().plan;
    const phaseId = named(plan, "Phase").id;
    const order = [...plan.items.values()].filter((i) => i.place.parent === phaseId).sort((a, b) => (a.place.order < b.place.order ? -1 : 1));
    expect(order.map((i) => i.name)).toEqual(["Survey", "Prime", "Build", "Paint", "Handover"]);
  });

  it("a plan whose ids were not derived from the file matches nothing and offers nothing", async () => {
    const old = await imported("Bridge.webboard", VALID_WEBBOARD.bytes);
    const file = await readUpdateFile(ORIGINAL(), FILE, "dev-A");
    const none = old.session.previewUpdate(file).set;
    expect(none.noMatch).toBe(true);
    expect(summary(none)).toEqual({ ...EMPTY, noMatch: true, notInFile: none.notInFile.map((r) => r.name).sort() });
    expect(none.notInFile.length).toBe([...old.session.view().plan.items.values()].filter((i) => !i.trashed).length);
    expect(none.writes).toEqual([]);
  });

  it("a change made between preview and Apply forces a new preview and applies nothing", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(source([{ ...SURVEY, TaskName: "Site survey" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    session.apply({ t: "rename", item: named(session.view().plan, "Survey").id, name: "Survey of the site" });
    const historyBefore = session.history().length;
    const stale = session.applyUpdate(file, preview);
    if (stale.kind !== "stale") throw new Error("the update was applied from a stale preview");
    expect(session.history()).toHaveLength(historyBefore);
    expect(summary(stale.preview.set).changed).toEqual([{ name: "Survey of the site", fields: ["name: Survey of the site → Site survey"] }]);
    const applied = session.applyUpdate(file, stale.preview);
    expect(applied.kind).toBe("applied");
    expect(named(session.view().plan, "Site survey").id).toBe(derivedId(session.view().plan.id, "t2"));
  });

  it("adds people the plan lacks and compares assignees by name", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(source([{ ...SURVEY, resources: [{ resourceName: "Mira Okafor" }, { resourceName: "Ole Berg" }] }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set)).toEqual({ ...EMPTY, changed: [{ name: "Survey", fields: ["assignees: Mira Okafor → Mira Okafor, Ole Berg"] }], people: ["Ole Berg"] });
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    const plan = session.view().plan;
    const names = [...plan.people.persons.values()].flatMap((p) => (p === null ? [] : [p.n])).sort();
    expect(names).toEqual(["Mira Okafor", "Ole Berg"]);
    expect(plan.people.assignees.get(named(plan, "Survey").id)).toHaveLength(2);
  });

  it("refuses, before any preview, a link that would close a loop through links made in the app", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const created = session.apply({ t: "create", kind: "task", name: "App task", parent: null, after: null, start: "2026-09-21", dur: 1 });
    const app = created.newNotes[0];
    const plan = session.view().plan;
    session.apply({ t: "link", from: named(plan, "Paint").id, to: app, type: "FS", lag: 0 });
    session.apply({ t: "link", from: app, to: named(plan, "Survey").id, type: "FS", lag: 0 });
    const file = await readUpdateFile(source([SURVEY, BUILD, { ...PAINT, Predecessor: "3SS" }, HANDOVER]), FILE, "dev-A");
    expect(() => session.previewUpdate(file)).toThrow(AppError);
    expect(() => session.previewUpdate(file)).toThrow(/loop of links: .*“Build” → “Paint”/);
  });

  it("removes a link between two items of the file that the file no longer has", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(source([SURVEY, { ...BUILD, Predecessor: "" }, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set).changed).toEqual([{ name: "Build", fields: ["link from Survey: FS → none"] }]);
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(session.view().plan.links.size).toBe(1);
  });

  it("replaces the note of an item whose only difference is its note, as one changed item with one note row", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const survey = named(session.view().plan, "Survey").id;
    const file = await readUpdateFile(source([{ ...SURVEY, info: "<p>Site access by the north gate</p>" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set)).toEqual({ ...EMPTY, changed: [{ name: "Survey", fields: ["note: Site access → Site access by the north gate"] }] });
    expect(changeCount(preview.set)).toBe(1);
    expect(preview.set.replaced).toEqual([{ item: survey, plan: "Site access", file: "Site access by the north gate" }]);
    const historyBefore = session.history().length;
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(result.built.action.w).toEqual([]);
    expect(result.built.toast).toBe(`Updated from ${FILE}. Replaced 1 note; Undo does not bring it back.`);
    expect(session.history()).toHaveLength(historyBefore + 1);
    expect(session.history()[0].label).toBe(`Updated from ${FILE}`);
    expect(session.note(survey).toString()).toBe("Site access by the north gate");
  });

  it("replaces a note together with a rename of the same item", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const survey = named(session.view().plan, "Survey").id;
    const file = await readUpdateFile(source([{ ...SURVEY, TaskName: "Site survey", info: "<p>Gate code at the office</p>" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(summary(preview.set).changed).toEqual([{ name: "Survey", fields: ["name: Survey → Site survey", "note: Site access → Gate code at the office"] }]);
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(result.built.toast).toBe(`Updated from ${FILE}. Replaced 1 note; Undo does not bring it back.`);
    expect(named(session.view().plan, "Site survey").id).toBe(survey);
    expect(session.note(survey).toString()).toBe("Gate code at the office");
  });

  it("shows notes as one-line excerpts: long ones cut at 60 characters, line breaks as spaces, an empty note as empty", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(ORIGINAL(), FILE, "dev-A");
    const long = "The north gate is locked after six, so ask the office for the code before the survey starts";
    const withNotes = (notes: [string, string][]): UpdateFile => ({ ...file, notes: new Map([...file.notes, ...notes]) });
    const rows = (f: UpdateFile): string[] => summary(session.previewUpdate(f).set).changed.flatMap((c) => c.fields.map((x) => `${c.name} — ${x}`));
    expect(rows(withNotes([["t2", long]]))).toEqual([`Survey — note: Site access → ${long.slice(0, 59)}…`]);
    expect(`${long.slice(0, 59)}…`).toHaveLength(60);
    expect(rows(withNotes([["t2", "Gate code\nat the office\r\nafter six"]]))).toEqual(["Survey — note: Site access → Gate code at the office after six"]);
    expect(rows(withNotes([["t2", ""]]))).toEqual(["Survey — note: Site access → empty"]);
    expect(rows(withNotes([["t3", "Frame first"]]))).toEqual(["Build — note: empty → Frame first"]);
  });

  it("a note edited between preview and Apply forces a new preview and replaces nothing", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const survey = named(session.view().plan, "Survey").id;
    const file = await readUpdateFile(source([{ ...SURVEY, info: "<p>Site access by the north gate</p>" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    session.note(survey).insert(0, "Call ahead. ");
    const historyBefore = session.history().length;
    const stale = session.applyUpdate(file, preview);
    if (stale.kind !== "stale") throw new Error("the update was applied from a stale preview");
    expect(session.history()).toHaveLength(historyBefore);
    expect(session.note(survey).toString()).toBe("Call ahead. Site access");
    expect(summary(stale.preview.set).changed).toEqual([{ name: "Survey", fields: ["note: Call ahead. Site access → Site access by the north gate"] }]);
    const applied = session.applyUpdate(file, stale.preview);
    expect(applied.kind).toBe("applied");
    expect(session.note(survey).toString()).toBe("Site access by the north gate");
  });

  it("Undo after Apply restores the plan but keeps the replaced notes", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const survey = named(session.view().plan, "Survey").id;
    const before = liveOf(session.view().plan);
    const file = await readUpdateFile(source([{ ...SURVEY, TaskName: "Site survey", info: "<p>Gate code at the office</p>" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const result = session.applyUpdate(file, session.previewUpdate(file));
    if (result.kind !== "applied") throw new Error("the update was stale");
    session.undo();
    expect(liveOf(session.view().plan)).toEqual(before);
    expect(session.note(survey).toString()).toBe("Gate code at the office");
  });

  const trashedSurvey = async (planNote: string): Promise<{ session: PlanSession; survey: string }> => {
    const { session } = await imported(FILE, ORIGINAL());
    const survey = named(session.view().plan, "Survey").id;
    const note = session.note(survey);
    note.delete(0, note.length);
    note.insert(0, planNote);
    session.apply({ t: "trash", items: [survey] });
    return { session, survey };
  };

  const backRows = (set: ChangeSet) => set.added.map((a) => ({ name: a.name, back: a.back, note: a.note === null ? null : `${a.note.plan} → ${a.note.file}` }));

  it("warns before it replaces the note of an item it brings back from the Trash", async () => {
    const { session, survey } = await trashedSurvey("Gate code at the office");
    const file = await readUpdateFile(ORIGINAL(), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(backRows(preview.set)).toEqual([{ name: "Survey", back: true, note: "Gate code at the office → Site access" }]);
    expect(preview.set.replaced).toEqual([{ item: survey, plan: "Gate code at the office", file: "Site access" }]);
    expect(preview.set.notes).toEqual([]);
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(result.built.toast).toBe(`Updated from ${FILE}. Replaced 1 note; Undo does not bring it back.`);
    expect(named(session.view().plan, "Survey").id).toBe(survey);
    expect(session.note(survey).toString()).toBe("Site access");
  });

  it("warns about nothing when the trashed item's note equals the file's, or when the item is new", async () => {
    const { session, survey } = await trashedSurvey("Site access");
    const file = await readUpdateFile(source([SURVEY, BUILD, PAINT, HANDOVER, leaf(6, "Inspect", "2026-09-21", "2026-09-22", 2, { info: "<p>Bring the lamp</p>" })]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(backRows(preview.set)).toEqual([
      { name: "Survey", back: true, note: null },
      { name: "Inspect", back: false, note: null },
    ]);
    expect(preview.set.replaced).toEqual([]);
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(result.built.toast).toBe(`Updated from ${FILE}.`);
    expect(session.note(survey).toString()).toBe("Site access");
    expect(session.note(named(session.view().plan, "Inspect").id).toString()).toBe("Bring the lamp");
  });

  it("shows a trashed item's note as replaced by empty when the file has none", async () => {
    const { session, survey } = await trashedSurvey("Site access");
    const file = await readUpdateFile(source([{ ...SURVEY, info: "" }, BUILD, PAINT, HANDOVER]), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(backRows(preview.set)).toEqual([{ name: "Survey", back: true, note: "Site access → empty" }]);
    expect(preview.set.replaced).toEqual([{ item: survey, plan: "Site access", file: "" }]);
    const result = session.applyUpdate(file, preview);
    if (result.kind !== "applied") throw new Error("the update was stale");
    expect(session.note(survey).toString()).toBe("");
  });

  it("a trashed item's note that was empty at the preview and typed before Apply forces a new preview", async () => {
    const { session, survey } = await trashedSurvey("");
    const file = await readUpdateFile(ORIGINAL(), FILE, "dev-A");
    const preview = session.previewUpdate(file);
    expect(preview.set.replaced).toEqual([]);
    session.note(survey).insert(0, "Gate code at the office");
    const historyBefore = session.history().length;
    const stale = session.applyUpdate(file, preview);
    if (stale.kind !== "stale") throw new Error("the update was applied from a stale preview");
    expect(session.history()).toHaveLength(historyBefore);
    expect(session.note(survey).toString()).toBe("Gate code at the office");
    expect(stale.preview.set.replaced).toEqual([{ item: survey, plan: "Gate code at the office", file: "Site access" }]);
  });

  it("refuses a file that turns a group into a task, naming the item", async () => {
    const { session } = await imported(FILE, ORIGINAL());
    const file = await readUpdateFile(source([{ ...SURVEY, subtasks: [leaf(8, "Walk", "2026-09-07", "2026-09-11", 5)] }, { ...BUILD, Predecessor: "" }, PAINT, HANDOVER]), FILE, "dev-A");
    expect(() => session.previewUpdate(file)).toThrow(AppError);
    expect(() => session.previewUpdate(file)).toThrow(/“Survey” is a task in this plan and a group/);
  });
});
