import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_KEY } from "../text/lang";

const load = async (lang: "en" | "de") => {
  window.localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ v: 1, at: lang }));
  vi.resetModules();
  const [faults, errors, said, text] = await Promise.all([import("./faultSaid"), import("../services/appError"), import("../services/errorSaid"), import("../text")]);
  return { ...faults, ...errors, ...said, ...text };
};

afterEach(() => {
  window.localStorage.removeItem(LANGUAGE_KEY);
  vi.resetModules();
});

const IO = { message: "sync.json could not be read.", cause: "sync.io" };

describe("what a sync fault says", () => {
  it("is its message in English, with the way out behind it when it needs one", async () => {
    const m = await load("en");
    expect([m.faultSaid(IO), m.faultSaid({ ...IO, reset: true }), m.faultSaid({ message: null, cause: null })]).toEqual([
      { text: "sync.json could not be read.", detail: null },
      { text: "sync.json could not be read. Reset sync, then join with a code again.", detail: null },
      null,
    ]);
  });

  it("is the sentence of its code in German, with the original beside it", async () => {
    const m = await load("de");
    const text = "Der Stand der Synchronisierung konnte auf diesem Gerät nicht gelesen oder gespeichert werden.";
    expect([m.faultSaid(IO), m.faultSaid({ ...IO, reset: true })]).toEqual([
      { text, detail: IO.message },
      { text: m.T.sync.fault.resetThenJoin(text), detail: IO.message },
    ]);
    expect(m.faultWhole(IO)).toBe(`${text} (${IO.message})`);
  });

  it("names what is gone or missing, not another thing with the same code", async () => {
    const m = await load("de");
    const account = "This account is being deleted.";
    const key = "This computer has no key for the shared plan. Ask its owner for a new invitation.";
    expect([m.faultWhole({ message: account, cause: "sync.gone" }), m.faultWhole({ message: key, cause: "keychain.missing" })]).toEqual([
      `Dieses Sync-Konto wird gelöscht. (${account})`,
      `Auf diesem Gerät fehlt der Schlüssel für den geteilten Plan. Bitten Sie die Besitzerin oder den Besitzer um eine neue Einladung. (${key})`,
    ]);
  });

  it("stays as WebBoard wrote it", async () => {
    const m = await load("de");
    expect(m.faultSaid({ message: "Der Plan ist zu gross.", cause: null })).toEqual({ text: "Der Plan ist zu gross.", detail: null });
    expect(m.faultSaid(m.raisedBy(m.worded("store.io", "Plan «A» bleibt.")))).toEqual({ text: "Plan «A» bleibt.", detail: null });
  });
});

describe("a sync fault that is thrown again", () => {
  it("stays the raw error under its own code, so its wait can be read", async () => {
    const m = await load("de");
    const e = m.faultError("share.rate_limited", { message: "Too many requests. Try again in 3 minutes.", cause: "share.rate_limited" });
    expect([e?.code, e?.message]).toEqual(["share.rate_limited", "Too many requests. Try again in 3 minutes."]);
  });

  it("keeps its words under another code", async () => {
    const m = await load("de");
    const e = m.faultError("share.http", IO);
    expect([e?.code, m.errorSaid(e)]).toEqual(["share.http", m.faultSaid(IO)]);
    expect(m.errorSaid(m.faultError("too-large", { message: "Der Plan ist zu gross.", cause: null })).text).toBe("Der Plan ist zu gross.");
    expect(m.faultError("share.http", { message: null, cause: null })).toBeNull();
  });
});
