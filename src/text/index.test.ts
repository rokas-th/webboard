import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_KEY } from "./lang";

const loaded = async (raw: string | null): Promise<{ texts: typeof import("./index"); search: typeof import("../ui/search/text") }> => {
  if (raw !== null) window.localStorage.setItem(LANGUAGE_KEY, raw);
  vi.resetModules();
  return { texts: await import("./index"), search: await import("../ui/search/text") };
};

const styleIn = async (raw: string | null, locale: string): Promise<{ order: string; region: string; baseline: string; day: string }> => {
  if (raw !== null) window.localStorage.setItem(LANGUAGE_KEY, raw);
  vi.resetModules();
  const [{ renderHook }, { createElement }, device, provider, baselines, day] = await Promise.all([
    import("@testing-library/react"),
    import("react"),
    import("../ui/device"),
    import("../ui/DeviceProvider"),
    import("../ui/panel/Baselines"),
    import("../ui/timeline/dayText"),
  ]);
  const { result, unmount } = renderHook(() => ({ style: provider.useDateStyle(), region: provider.useDevice().region }), {
    wrapper: ({ children }) => createElement(provider.DeviceProvider, { storage: window.localStorage, locale, initial: device.loadDevice(window.localStorage), children }),
  });
  const { style, region } = result.current;
  const said = { order: style.order, region, baseline: baselines.baselineDefault("2026-12-24"), day: day.dayLabel(20811, style) };
  unmount();
  return said;
};

afterEach(() => {
  window.localStorage.removeItem(LANGUAGE_KEY);
  vi.resetModules();
});

describe("the texts of a page", () => {
  it("are English without a saved choice", async () => {
    const { texts, search } = await loaded(null);
    expect([texts.BOOT.lang, texts.T.search.search, search.SEARCH, search.countText(2, 1234)]).toEqual(["en", "Search", "Search", "2 of 1,234"]);
  });

  it("are German when German is saved", async () => {
    const { texts, search } = await loaded('{"v":1,"at":"de"}');
    expect([texts.BOOT.lang, texts.T.search.search, search.SEARCH, search.countText(2, 1234)]).toEqual(["de", "Suchen", "Suchen", `2 von ${new Intl.NumberFormat("de-CH").format(1234)}`]);
  });

  it("write dates the German way in German and keep the order of the region for files", async () => {
    expect(await styleIn('{"v":1,"at":"de"}', "en-US")).toEqual({ order: "dm-de", region: "md", baseline: "Basisplan 24. Dez. 2026", day: "Do 24. Dez." });
  });

  it("write dates in the order of the region in English", async () => {
    expect(await styleIn(null, "en-US")).toEqual({ order: "md", region: "md", baseline: "Baseline 24 Dec 2026", day: "Thu Dec 24" });
    expect(await styleIn(null, "de-CH")).toEqual({ order: "dm", region: "dm", baseline: "Baseline 24 Dec 2026", day: "Thu 24 Dec" });
  });

  it("are German in what the alert, the toasts and the discard question say", async () => {
    window.localStorage.setItem(LANGUAGE_KEY, '{"v":1,"at":"de"}');
    vi.resetModules();
    const [alert, run, dismiss, confirm, legal, holidays, back, state, device, copy] = await Promise.all([
      import("../services/alert"),
      import("../ui/run"),
      import("../ui/common/dismiss"),
      import("../ui/common/NativeConfirm"),
      import("../ui/common/legal"),
      import("../ui/common/holidaySources"),
      import("../ui/common/systemBack"),
      import("../ui/state"),
      import("../ui/device"),
      import("../ui/copy"),
    ]);
    expect([alert.CANCEL_LABEL, run.UNDO, dismiss.KEEP_EDITING, dismiss.DISCARD, dismiss.UNSAVED_TITLE]).toEqual(["Abbrechen", "Rückgängig", "Weiter bearbeiten", "Verwerfen", "Nicht gespeicherte Änderungen verwerfen?"]);
    expect([confirm.STALE_CONFIRM, legal.LEGAL_TEXT.privacy, holidays.HOLIDAY_LINES.opm, back.STILL_SAVING, state.PLACE_UNREADABLE, device.DEVICE_UNREADABLE, copy.LAG_NOT_WHOLE]).toEqual([
      "Nichts wurde geändert: Diese Bestätigung war nicht mehr aktuell.",
      "Datenschutzerklärung",
      "Feiertage in den USA: opm.gov.",
      "WebBoard speichert noch. Drücken Sie noch einmal «Zurück», um WebBoard zu verlassen.",
      "Die gespeicherten Einstellungen der Ansicht konnten nicht gelesen werden; sie wurden zurückgesetzt.",
      "Die gespeicherten Geräteeinstellungen konnten nicht gelesen werden; sie wurden zurückgesetzt.",
      "Der Abstand muss eine ganze Zahl von Arbeitstagen sein.",
    ]);
  });

  it("stay English with a choice that cannot be read", async () => {
    const { texts } = await loaded("{");
    expect([texts.BOOT.unreadable, texts.T.search.search]).toEqual([true, "Search"]);
  });
});
