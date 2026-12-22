import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { Action, Write } from "../log/types";
import { act } from "../test/act";
import { MESA_SEED, SEED_ROOT, testSession } from "../test/session";
import type { PlanSession } from "./session";
import { NEWER_PLAN } from "./session";
import { encodeAction, PlanDoc } from "./doc";
import { buildImport, encodeWbx } from "./file";
import { AppError } from "../services/ipc";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

vi.mock("../plan/units", async (importOriginal) => {
  const current = await importOriginal<typeof import("../plan/units")>();
  const previous = await import("../test/fixtures/units-19f3726");
  return { ...current, validateWrite: previous.validateWrite, parseKey: previous.parseKey, key: previous.key };
});

const STEP_WRITES: readonly Write[] = [
  { u: "ws:review", v: { n: "Review", c: "orchid", o: "a1V" }, c: "own" },
  { u: "wi:t3", v: "review", c: "own" },
];

const PERSON_WRITES: readonly Write[] = [
  { u: "pp:mira", v: { n: "Mira Okafor", i: "MO", c: "orchid", o: "a0" }, c: "own" },
  { u: "pa:t3", v: ["mira"], c: "own" },
];

const COLOUR_REFUSAL = "c is not one of cyan, violet, magenta, lime, amber, coral, sky, slate: \"orchid\"";

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const thrown = (f: () => unknown): unknown => {
  try {
    f();
  } catch (e) {
    return e;
  }
  throw new Error("expected a throw");
};

const rootAction = (): Action =>
  act(
    "a0",
    [],
    [
      { u: "pn", v: "MESA 1.0", c: "own" },
      { u: "cw", v: [1, 2, 3, 4, 5], c: "own" },
      { u: "cr", v: null, c: "own" },
      { u: "e:t3", v: { k: "task", t: false }, c: "own" },
      { u: "n:t3", v: "Tracking: review results", c: "own" },
      { u: "s:t3", v: ["2026-11-09", 4, "todo", 0, "later"], c: "own" },
      { u: "p:t3", v: [null, "a0"], c: "own" },
    ],
    { dev: "mac" },
  );

describe("the previous reader and orchid", () => {
  it("the current reader accepts orchid on a step and a person, so the guard below measures the previous one", async () => {
    const current = await vi.importActual<typeof import("../plan/units")>("../plan/units");
    [STEP_WRITES[0], PERSON_WRITES[0]].forEach((w) => expect(() => current.validateWrite(w)).not.toThrow());
    const previous = await import("../test/fixtures/units-19f3726");
    [STEP_WRITES[0], PERSON_WRITES[0]].forEach((w) => expect(() => previous.validateWrite(w)).toThrow(COLOUR_REFUSAL));
    const violet: readonly Write[] = [
      { u: "ws:review", v: { n: "Review", c: "violet", o: "a1V" }, c: "own" },
      { u: "pp:mira", v: { n: "Mira Okafor", i: "MO", c: "violet", o: "a0" }, c: "own" },
    ];
    violet.forEach((w) => expect(() => previous.validateWrite(w)).not.toThrow());
  });

  it.each([
    ["step", STEP_WRITES, "ws:review"],
    ["person", PERSON_WRITES, "pp:mira"],
  ] as const)("a plan with an orchid %s opens read-only for the previous reader, the action kept as written", async (_kind, writes, unit) => {
    const coloured = act("orchid00001", [SEED_ROOT], writes, { dev: "iphone", lbl: "Coloured orchid" });
    const raw = encodeAction(coloured);
    const t = await testSession(MESA_SEED, { raw: { [coloured.id]: raw } });
    sessions.push(t.session);
    const view = t.session.view();
    expect(view.newer).toBe(true);
    expect(t.session.readOnly).toBe(true);
    expect(t.session.readOnlyReason).toBe(NEWER_PLAN);
    expect(view.unreadable.map((u) => u.id)).toEqual([coloured.id]);
    expect(view.unreadable[0]?.message).toContain(unit);
    expect(view.unreadable[0]?.message).toContain(COLOUR_REFUSAL);
    expect(view.plan.items.size).toBe(MESA_SEED.length);
    expect(view.plan.items.get("t3")?.name).toBe("Tracking: review results");
    expect(view.plan.workflow).toEqual({ steps: new Map(), items: new Map(), ranks: new Map() });
    expect(view.plan.people).toEqual({ persons: new Map(), assignees: new Map() });
    expect(t.doc.ydoc.getMap("actions").get(coloured.id)).toEqual(raw);
  });

  it.each([
    ["step", STEP_WRITES, "ws:review"],
    ["person", PERSON_WRITES, "pp:mira"],
  ] as const)("the previous reader refuses a .webboard with an orchid %s as damaged, not as unknown data", (_kind, writes, unit) => {
    const doc = new Y.Doc();
    const pd = new PlanDoc(doc);
    pd.append(rootAction(), ["t3"]);
    pd.append(act("a1", ["a0"], writes, { dev: "mac" }), []);
    const update = Y.encodeStateAsUpdate(doc);
    const bytes = encodeWbx({ planId: "P0000000000", name: "MESA 1.0", exportedAt: "2026-11-22T09:00:00Z", updateLength: update.length }, update);
    const err = thrown(() => buildImport(bytes, "MESA 1.0.webboard", "mac", "ses-mac", 1000));
    expect(err).toBeInstanceOf(AppError);
    expect(err instanceof AppError && err.code).toBe("import.corrupt");
    expect(err instanceof Error && err.message).toContain(unit);
    expect(err instanceof Error && err.message).toContain(COLOUR_REFUSAL);
  });
});
