import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_PHONE, IPHONE, LINUX, MAC, MAC_DEV_COPY, MAC_STORE, MICROSOFT_STORE, setPlatform, SNAP } from "../test/platform";
import { LANGUAGE_KEY } from "../text/lang";

const load = async (lang: "en" | "de") => {
  window.localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ v: 1, at: lang }));
  vi.resetModules();
  const [said, errors, intents, wait] = await Promise.all([import("./errorSaid"), import("./appError"), import("../actions/intents"), import("../sync/rateWait")]);
  return { ...said, ...errors, ...intents, ...wait };
};

afterEach(() => {
  window.localStorage.removeItem(LANGUAGE_KEY);
  vi.resetModules();
});

const RAW = "Too many requests. Try again in 3 minutes.";

describe("an error in English", () => {
  it("is its own message, without a second line", async () => {
    const m = await load("en");
    expect([new m.AppError("store.io", "Disk full."), new m.Refused("No."), m.worded("move.partial", "Moved 1 of 2."), new Error("Bug"), "text"].map(m.errorSaid)).toEqual(
      ["Disk full.", "No.", "Moved 1 of 2.", "Bug", "text"].map((text) => ({ text, detail: null })),
    );
  });

  it("stays whole inside another sentence", async () => {
    const m = await load("en");
    const inner = new m.AppError("store.io", "Disk full.");
    const outer = m.wordedAround("move.partial", (why) => `Not moved: ${why}`, inner);
    expect([outer.message, outer.code, outer.cause, m.errorSaid(outer), m.errorWhole(outer)]).toEqual(["Not moved: Disk full.", "move.partial", inner, { text: "Not moved: Disk full.", detail: null }, "Not moved: Disk full."]);
  });
});

describe("a version the server no longer takes", () => {
  afterEach(() => setPlatform(MAC));

  it.each([
    [MAC, "check for updates", "suchen Sie dort nach Aktualisierungen"],
    [LINUX, "check for updates", "suchen Sie dort nach Aktualisierungen"],
    [MAC_STORE, "in the App Store", "im App Store"],
    [IPHONE, "in the App Store", "im App Store"],
    [SNAP, "in the Snap Store", "im Snap Store"],
    [MICROSOFT_STORE, "in the Microsoft Store", "im Microsoft Store"],
    [ANDROID_PHONE, "from rokass.org", "von rokass.org"],
    [MAC_DEV_COPY, "build a newer one", "Erstellen Sie eine neuere"],
  ])("is told what to do on %o", async (platform, en, de) => {
    setPlatform(platform);
    for (const [lang, says] of [["en", en], ["de", de]] as const) {
      const m = await load(lang);
      const said = ["sync.update_required", "share.update_required"].map((code) => m.errorSaid(new m.AppError(code, "Too old.")));
      expect(said.map((s) => [s.text.includes(says), s.detail])).toEqual([[true, null], [true, null]]);
    }
  });
});

describe("an error in German", () => {
  it("is the sentence of its code with the original beside it", async () => {
    const m = await load("de");
    expect(m.errorSaid(new m.AppError("store.io", "Disk full."))).toEqual({ text: "WebBoard konnte auf diesem Gerät nicht lesen oder speichern.", detail: "Disk full." });
    expect(m.errorWhole(new m.AppError("store.io", "Disk full."))).toBe("WebBoard konnte auf diesem Gerät nicht lesen oder speichern. (Disk full.)");
  });

  it("keeps its own sentence when WebBoard wrote it", async () => {
    const m = await load("de");
    expect([m.errorSaid(m.worded("store.io", "Plan «A» bleibt.")), m.errorSaid(new m.Refused("Nein."))]).toEqual([
      { text: "Plan «A» bleibt.", detail: null },
      { text: "Nein.", detail: null },
    ]);
  });

  it("passes the original on through a sentence around it", async () => {
    const m = await load("de");
    const outer = m.wordedAround("move.partial", (why) => `Nicht verschoben: ${why}`, new m.AppError("store.io", "Disk full."));
    expect(m.errorSaid(outer)).toEqual({ text: "Nicht verschoben: WebBoard konnte auf diesem Gerät nicht lesen oder speichern.", detail: "Disk full." });
    expect(m.errorSaid(m.wordedAround("x.y", (why) => `Also: ${why}`, outer)).detail).toBe("Disk full.");
  });

  it("shows an unknown code with its message once", async () => {
    const m = await load("de");
    expect(m.errorSaid(new m.AppError("some.thing", "Disk full."))).toEqual({ text: "Unerwarteter Fehler (some.thing): Disk full.", detail: null });
  });

  it("leaves the message raw, so a wait is still read from it", async () => {
    const m = await load("de");
    const e = new m.AppError("sync.rate_limited", RAW);
    expect([m.rateWait(e.message), m.errorSaid(e).text]).toEqual([180_000, "Der Sync-Server bittet um eine Pause. Versuchen Sie es in 3 Minuten erneut."]);
  });
});
