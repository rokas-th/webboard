import { describe, expect, it } from "vitest";
import type { PlacedEntry } from "../../store/session";
import { AuthorBook, type AuthorName } from "../../sync/authors";
import { authorChoices, authorOf, personColour, type Author, type Known } from "./historyAuthor";

const ADA: AuthorName = { id: "memberAAAAA", name: "Ada", removed: false };
const NOOR: AuthorName = { id: "memberBBBBB", name: "Noor", removed: false };
const ILSE: AuthorName = { id: "memberCCCCC", name: "Ilse", removed: true };
const EVA: AuthorName = { id: "memberDDDDD", name: "Eva", removed: false };
const TOM: AuthorName = { id: "memberEEEEE", name: "Tom", removed: false };

const BOOK = new AuthorBook({
  members: [ADA, ILSE, NOOR, EVA, TOM],
  authors: [
    { member: ADA.id, spans: [[1, 0, 5]] },
    { member: NOOR.id, spans: [[2, 0, 5]] },
    { member: ILSE.id, spans: [[3, 0, 5]] },
    { member: TOM.id, spans: [[4, 0, 5]] },
  ],
});

const entry = (client: number, o: Partial<PlacedEntry> = {}): PlacedEntry => ({ id: "x", label: "Moved “A”", device: "Mac", at: 0, active: true, root: false, dev: "dev-other", place: { client, clock: 0 }, ...o });

const known = (o: Partial<Known> = {}): Known => ({ book: BOOK, own: NOOR.id, guest: true, live: true, device: "dev-own", asked: new Set(["x"]), fresh: new Set(), unsent: () => false, ...o });

const UNRECORDED = 99;
const mine = entry(UNRECORDED, { dev: "dev-own" });

describe("authorOf", () => {
  it.each<[string, PlacedEntry, Partial<Known>, Author]>([
    ["a recorded change of another person", entry(1), {}, { k: "member", member: ADA }],
    ["a recorded change of a removed person", entry(3), {}, { k: "member", member: ILSE }],
    ["a recorded change of the reader, made on another computer", entry(2), {}, { k: "you" }],
    ["a recorded change of the reader before a read has worked", entry(2), { asked: null }, { k: "you" }],
    ["the record wins over the device", entry(1, { dev: "dev-own" }), {}, { k: "member", member: ADA }],
    ["a guest's own change without a record", mine, {}, { k: "you" }],
    ["a guest's own change that was never sent, in an ended copy", mine, { live: false }, { k: "you" }],
    ["an owner's change from before sharing on this computer", mine, { guest: false }, { k: "unknown" }],
    ["an owner's change that waits to be sent", mine, { guest: false, unsent: (id) => id === "x" }, { k: "you" }],
    ["an owner's change made while the history is open", mine, { guest: false, asked: null, fresh: new Set(["x"]) }, { k: "you" }],
    ["another device's change is never the reader's for being new", entry(UNRECORDED), { fresh: new Set(["x"]), unsent: () => true }, { k: "unknown" }],
    ["a change the server was not asked about yet", entry(UNRECORDED), { asked: new Set(["y"]) }, { k: "coming" }],
    ["a change with kept names and no read yet", entry(UNRECORDED), { asked: null }, { k: "coming" }],
    ["a change without a record after a read", entry(UNRECORDED), {}, { k: "unknown" }],
    ["an ended copy gets no more names", entry(UNRECORDED), { live: false, asked: null }, { k: "unknown" }],
  ])("%s", (_name, e, o, author) => {
    expect(authorOf(e, known(o))).toEqual(author);
  });
});

describe("authorChoices", () => {
  const by = (...members: AuthorName[]): { author: Author }[] => members.map((member) => ({ author: { k: "member", member } }));

  it("offers everyone with a change in the order of the people, removed people last", () => {
    expect(authorChoices(by(TOM, ILSE, ADA, TOM), BOOK)).toEqual([ADA, TOM, ILSE]);
  });

  it("offers nobody for the reader's own, unknown and coming changes", () => {
    expect(authorChoices([{ author: { k: "you" } }, { author: { k: "unknown" } }, { author: { k: "coming" } }], BOOK)).toEqual([]);
  });
});

describe("personColour", () => {
  it("counts like the People dialog, which leaves removed people out", () => {
    expect([ADA, NOOR, EVA, TOM].map((m) => personColour(BOOK, m.id))).toEqual(["var(--s-cyan)", "var(--s-violet)", "var(--s-magenta)", "var(--s-lime)"]);
  });

  it("is dim for a removed person", () => {
    expect(personColour(BOOK, ILSE.id)).toBe("var(--dim)");
  });
});
