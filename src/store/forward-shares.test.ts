import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import { IndexDoc as OldIndex } from "../test/fixtures/index-doc-e863f4e";
import { memoryDoc } from "../test/session";
import { IndexDoc } from "./index-doc";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const SHARE = "s-shareAAAAAA";
const NEWER = "s-shareBBBBBB";
const PLAN = "planAAAAAAA";
const OTHER = "planBBBBBBB";

const openNew = (ydoc: Y.Doc): Promise<IndexDoc> => IndexDoc.open("ix-S1", "dev-A", async (id) => memoryDoc(id, ydoc));
const openOld = (ydoc: Y.Doc): Promise<OldIndex> => OldIndex.open("ix-S1", "dev-B", async (id) => memoryDoc(id, ydoc));

const link = (a: Y.Doc, b: Y.Doc): void => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  a.on("update", (u: Uint8Array, origin: unknown) => {
    if (origin !== b) Y.applyUpdate(b, u, a);
  });
  b.on("update", (u: Uint8Array, origin: unknown) => {
    if (origin !== a) Y.applyUpdate(a, u, b);
  });
};

it("the previous version reads a plan list with a share mark, keeps working in it, and leaves the mark alone", async () => {
  const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
  link(mine, theirs);
  const now = await openNew(mine);
  const old = await openOld(theirs);
  now.addPlan(PLAN);
  now.markShared(PLAN, SHARE);
  expect([old.plans(), old.unreadable()]).toEqual([[{ id: PLAN, trashed: false }], []]);
  now.addPlan(OTHER);
  old.trashPlan(PLAN);
  old.nameDevice("dev-B", "Laptop");
  expect(now.plans()).toEqual([
    { id: PLAN, trashed: true },
    { id: OTHER, trashed: false },
  ]);
  expect(now.shareMarks()).toEqual(new Map([[PLAN, SHARE]]));
  now.unmarkShared(PLAN, SHARE);
  old.restorePlan(PLAN);
  expect([now.plans(), old.unreadable(), now.unreadable()]).toEqual([old.plans(), [], []]);
  const reopened = await openOld(theirs);
  expect([reopened.plans(), reopened.unreadable()]).toEqual([old.plans(), []]);
});

it("a mark is written once, tells its subscribers, and goes only under its own share id", async () => {
  const ydoc = new Y.Doc();
  const ix = await openNew(ydoc);
  ix.addPlan(PLAN);
  const seen = vi.fn();
  ix.subscribe(seen);
  ix.markShared(PLAN, SHARE);
  ix.markShared(PLAN, SHARE);
  expect(seen).toHaveBeenCalledTimes(1);
  ix.unmarkShared(PLAN, NEWER);
  expect(ix.shareMarks().get(PLAN)).toBe(SHARE);
  ix.unmarkShared(PLAN, SHARE);
  expect([ix.shareMarks().size, seen.mock.calls.length]).toEqual([0, 2]);
  expect(() => ix.markShared(OTHER, SHARE)).toThrow(`Plan ${OTHER} is not listed in ix-S1`);
  expect(() => ix.markShared(PLAN, "s-short")).toThrow("s-short is not a share id");
  await ix.close();
  ydoc.getMap("shares").set(PLAN, { id: SHARE });
  expect(seen).toHaveBeenCalledTimes(2);
  expect(() => ix.markShared(PLAN, SHARE)).toThrow("Index ix-S1 is closed");
});

it("reads a mark with keys of a later version and names one it cannot read", async () => {
  const ydoc = new Y.Doc();
  const ix = await openNew(ydoc);
  ix.addPlan(PLAN);
  ydoc.getMap("shares").set(PLAN, { id: SHARE, later: true });
  expect([ix.shareMarks().get(PLAN), ix.unreadable()]).toEqual([SHARE, []]);
  ydoc.getMap("shares").set(PLAN, { id: 7 });
  expect(ix.shareMarks().size).toBe(0);
  expect(ix.unreadable().map((u) => u.message)).toEqual([`The plan list holds a sharing entry for plan ${PLAN} that could not be read. Update WebBoard on this device.`]);
});
