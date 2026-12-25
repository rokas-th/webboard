import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Action } from "../log/types";
import { PlanDoc } from "../store/doc";
import { AuthorBook, parseAuthors, type AuthorName, type AuthorSpans, type ShareAuthors } from "./authors";

const ADA: AuthorName = { id: "memberAAAAA", name: "Ada", removed: false };
const NOOR: AuthorName = { id: "memberBBBBB", name: "Noor", removed: false };
const ILSE: AuthorName = { id: "memberCCCCC", name: "Ilse", removed: true };
const MEMBERS = [ADA, NOOR, ILSE];

const book = (...authors: AuthorSpans[]): AuthorBook => new AuthorBook({ members: MEMBERS, authors });
const namesAt = (b: AuthorBook, client: number, clocks: readonly number[]): (string | null)[] => clocks.map((clock) => b.memberAt({ client, clock })?.name ?? null);

describe("AuthorBook", () => {
  it("knows the first and the last position of a span and nothing beside it", () => {
    const b = book({ member: NOOR.id, spans: [[7, 12, 5]] });
    expect(namesAt(b, 7, [11, 12, 14, 16, 17])).toEqual([null, "Noor", "Noor", "Noor", null]);
  });

  it("keeps the clients apart", () => {
    const b = book({ member: ADA.id, spans: [[1, 0, 3], [4_294_967_295, 0, 2]] }, { member: NOOR.id, spans: [[2, 0, 3]] });
    expect([1, 2, 3, 4_294_967_295].map((client) => namesAt(b, client, [0, 2]))).toEqual([
      ["Ada", "Ada"],
      ["Noor", "Noor"],
      [null, null],
      ["Ada", null],
    ]);
  });

  it("finds a position among many unordered spans", () => {
    const starts = Array.from({ length: 501 }, (_, i) => ((i * 7) % 501) * 10);
    const b = book({ member: ADA.id, spans: starts.map((clock) => [9, clock, 4]) });
    expect(starts.filter((clock) => namesAt(b, 9, [clock, clock + 3, clock + 4]).join() !== "Ada,Ada,")).toEqual([]);
  });

  it("reads through spans of one person that overlap, touch or lie in each other", () => {
    const b = book({ member: ADA.id, spans: [[1, 0, 10], [1, 2, 1], [1, 10, 2], [1, 11, 4]] });
    expect(namesAt(b, 1, [0, 2, 5, 9, 10, 14, 15])).toEqual(["Ada", "Ada", "Ada", "Ada", "Ada", "Ada", null]);
  });

  it("names nobody where two people hold the same position", () => {
    const b = book({ member: ADA.id, spans: [[1, 0, 5]] }, { member: NOOR.id, spans: [[1, 3, 5]] });
    expect(namesAt(b, 1, [2, 3, 4, 5])).toEqual(["Ada", null, null, "Noor"]);
  });

  it("names a removed person and keeps the order of the people", () => {
    const b = book({ member: ILSE.id, spans: [[1, 0, 1]] });
    expect(b.memberAt({ client: 1, clock: 0 })).toEqual(ILSE);
    expect(b.members).toEqual(MEMBERS);
  });

  it("names nobody when no change is recorded", () => {
    expect(book().memberAt({ client: 1, clock: 0 })).toBeNull();
  });

  it("refuses spans of a person who is not in the list", () => {
    expect(() => book({ member: "memberZZZZZ", spans: [] })).toThrow(new Error("AuthorBook: memberZZZZZ has changes but is not in the list of people"));
  });

  it("names the writer of each change in a plan two people wrote", () => {
    const change = (id: string): Action => ({ id, dev: "dev-a", ses: "ses-a", at: 5, par: [], lbl: "Moved", w: [{ u: "pn", v: "MESA 1.0", c: "own" }] });
    const ada = new PlanDoc(new Y.Doc());
    const noor = new PlanDoc(new Y.Doc());
    const send = (from: PlanDoc, to: PlanDoc): void => Y.applyUpdate(to.ydoc, Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc)));
    ada.append(change("a1"), ["i1"]);
    send(ada, noor);
    noor.append(change("n1"), []);
    noor.append(change("n2"), []);
    ada.append(change("a2"), []);
    send(noor, ada);
    const written = (doc: PlanDoc): AuthorSpans["spans"] => [[doc.ydoc.clientID, 0, Y.getState(doc.ydoc.store, doc.ydoc.clientID)]];
    const b = book({ member: ADA.id, spans: written(ada) }, { member: NOOR.id, spans: written(noor) });
    expect(["a1", "n1", "n2", "a2"].map((id) => b.memberAt(ada.placeOf(id))?.name)).toEqual(["Ada", "Noor", "Noor", "Ada"]);
  });
});

describe("parseAuthors", () => {
  const good: ShareAuthors = { members: MEMBERS, authors: [{ member: NOOR.id, spans: [[2_063_065_126, 12, 5]] }] };
  const spans = (...s: unknown[]): unknown => ({ ...good, authors: [{ member: NOOR.id, spans: s }] });

  it("reads people and spans and leaves out what it does not know", () => {
    expect(parseAuthors({ ...good, later: 1, members: MEMBERS.map((m) => ({ ...m, later: 1 })) }, "share_authors")).toEqual(good);
    expect(parseAuthors({ members: [], authors: [] }, "share_authors")).toEqual({ members: [], authors: [] });
  });

  it.each([
    ["nothing", null],
    ["a list", []],
    ["no people", { authors: [] }],
    ["no authors", { members: [] }],
    ["a person without a name", { ...good, members: [{ id: NOOR.id, removed: false }] }],
    ["a person without the removed mark", { ...good, members: [{ id: NOOR.id, name: "Noor" }] }],
    ["the same person twice", { ...good, members: [NOOR, NOOR] }],
    ["an author who is not in the list", { ...good, members: [ADA] }],
    ["an author without spans", { ...good, authors: [{ member: NOOR.id }] }],
    ["a span of two numbers", spans([1, 2])],
    ["a span of four numbers", spans([1, 2, 3, 4])],
    ["a span that is no list", spans("1,2,3")],
    ["a text in a span", spans([1, "2", 3])],
    ["a fraction in a span", spans([1, 2.5, 3])],
    ["a negative clock", spans([1, -1, 3])],
    ["an empty span", spans([1, 2, 0])],
    ["a span past the safe numbers", spans([1, Number.MAX_SAFE_INTEGER, 1])],
  ])("refuses %s", (_name, raw) => {
    expect(() => parseAuthors(raw, "share_authors")).toThrow(expect.objectContaining({ code: "ipc.shape", message: "share_authors answered an unexpected shape" }));
  });
});
