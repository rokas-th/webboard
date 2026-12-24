import { afterEach, describe, expect, it } from "vitest";
import { attachedGlass, parsePlatform, readGlass, readPlatform, shortcutsUseCommand, stampGlass, stampPlatform, type Platform } from "./platform";
import { setPlatform } from "./test/platform";

const STAMP_SELECTOR = /\[\s*data-(?:os|idiom)\b[^\]]*\]/g;
const ON_IOS = /^\[\s*data-(?:os\s*=\s*(["']?)ios\1|idiom\s*=\s*(["']?)(?:phone|pad)\2)\s*\]$/;
const WINDOWS_SCROLLBAR = /:where\(html\[data-os="windows"\]\) (?=::-webkit-scrollbar)/g;
const NOT_OPEN = /:not\(/g;
const depth = (text: string): number => [...text].reduce((d, c) => d + (c === "(" ? 1 : c === ")" ? -1 : 0), 0);
const negated = (css: string, at: number): boolean => {
  const selector = css.slice(Math.max(css.lastIndexOf("{", at), css.lastIndexOf("}", at)) + 1, at);
  return [...selector.matchAll(NOT_OPEN)].some((m) => depth(selector.slice(m.index + ":not".length)) > 0);
};
const stampSelectors = (css: string): string[] => [...css.matchAll(STAMP_SELECTOR)].map((m) => (negated(css, m.index) ? `:not(${m[0]})` : m[0]));
const offIos = (css: string): string[] => stampSelectors(css).filter((sel) => !ON_IOS.test(sel));
const STYLES = import.meta.glob<string>(["/src/design/*.css", "/src/styles/*.css"], { query: "?raw", import: "default", eager: true });

describe("parsePlatform", () => {
  it.each<Platform>([
    { os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "macos", idiom: null, updates: "store", glass: "none", sync: "offered" },
    { os: "linux", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "offered" },
    { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" },
    { os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" },
    { os: "macos", idiom: null, updates: "store", glass: "vibrancy", sync: "offered" },
    { os: "linux", idiom: null, updates: "self", glass: "blur", sync: "offered" },
    { os: "windows", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "linux", idiom: null, updates: "snap-store", glass: "blur", sync: "offered" },
    { os: "windows", idiom: null, updates: "microsoft-store", glass: "none", sync: "offered" },
    { os: "macos", idiom: null, updates: "store", glass: "none", sync: "absent" },
    { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "absent" },
    { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "absent" },
  ])("accepts %o", (value) => {
    expect(parsePlatform(Object.freeze({ ...value }))).toEqual(value);
  });

  it.each<[string, unknown, string]>([
    ["missing", undefined, "window.__WEBBOARD_PLATFORM__ is missing"],
    ["null", null, "window.__WEBBOARD_PLATFORM__ is null, not an object"],
    ["a string", "macos", 'window.__WEBBOARD_PLATFORM__ is a string ("macos"), not an object'],
    ["an array", Object.freeze(["macos", null]), "window.__WEBBOARD_PLATFORM__ is an array, not an object"],
    ["not frozen", { os: "macos", idiom: null }, "window.__WEBBOARD_PLATFORM__ is not frozen"],
    ["without os", Object.freeze({ idiom: null }), "window.__WEBBOARD_PLATFORM__ has no os"],
    ["without idiom", Object.freeze({ os: "macos" }), "window.__WEBBOARD_PLATFORM__ has no idiom"],
    ["with an extra key", Object.freeze({ os: "macos", idiom: null, ua: "x" }), "window.__WEBBOARD_PLATFORM__ carries an unknown key: ua"],
    ["an unknown os", Object.freeze({ os: "freebsd", idiom: null }), 'window.__WEBBOARD_PLATFORM__.os is "freebsd", not one of macos, linux, windows, ios'],
    ["an os of the wrong type", Object.freeze({ os: 1, idiom: null }), "window.__WEBBOARD_PLATFORM__.os is 1, not one of macos, linux, windows, ios"],
    ["a bigint", 1n, "window.__WEBBOARD_PLATFORM__ is a bigint (1n), not an object"],
    ["a symbol", Symbol("macos"), "window.__WEBBOARD_PLATFORM__ is a symbol (Symbol(macos)), not an object"],
    ["an os that is a bigint", Object.freeze({ os: 1n, idiom: null }), "window.__WEBBOARD_PLATFORM__.os is 1n, not one of macos, linux, windows, ios"],
    ["ios with a symbol idiom", Object.freeze({ os: "ios", idiom: Symbol("pad") }), "window.__WEBBOARD_PLATFORM__.idiom is Symbol(pad) on ios, not phone or pad"],
    ["ios without an idiom", Object.freeze({ os: "ios", idiom: null }), "window.__WEBBOARD_PLATFORM__.idiom is null on ios, not phone or pad"],
    ["ios with an unknown idiom", Object.freeze({ os: "ios", idiom: "tv" }), 'window.__WEBBOARD_PLATFORM__.idiom is "tv" on ios, not phone or pad'],
    ["an idiom off ios", Object.freeze({ os: "macos", idiom: "pad" }), 'window.__WEBBOARD_PLATFORM__.idiom is "pad" on macos, where it must be null'],
    ["without updates", Object.freeze({ os: "macos", idiom: null }), "window.__WEBBOARD_PLATFORM__ has no updates"],
    ["an iPad without updates", Object.freeze({ os: "ios", idiom: "pad" }), "window.__WEBBOARD_PLATFORM__ has no updates"],
    ["a Mac without glass", Object.freeze({ os: "macos", idiom: null, updates: "self" }), "window.__WEBBOARD_PLATFORM__ has no glass"],
    ["linux without glass", Object.freeze({ os: "linux", idiom: null, updates: "self" }), "window.__WEBBOARD_PLATFORM__ has no glass"],
    ["an iPhone without glass", Object.freeze({ os: "ios", idiom: "phone", updates: "store" }), "window.__WEBBOARD_PLATFORM__ has no glass"],
    ["an unknown updates", Object.freeze({ os: "macos", idiom: null, updates: "never" }), 'window.__WEBBOARD_PLATFORM__.updates is "never", not one of self, store, snap-store, microsoft-store'],
    ["an updates of the wrong type", Object.freeze({ os: "linux", idiom: null, updates: null }), "window.__WEBBOARD_PLATFORM__.updates is null, not one of self, store, snap-store, microsoft-store"],
    ["ios that updates itself", Object.freeze({ os: "ios", idiom: "phone", updates: "self", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "self" on ios, where it must be store'],
    ["linux updated by a store", Object.freeze({ os: "linux", idiom: null, updates: "store", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "store" on linux, where it must be self or snap-store'],
    ["linux updated by the Microsoft Store", Object.freeze({ os: "linux", idiom: null, updates: "microsoft-store", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "microsoft-store" on linux, where it must be self or snap-store'],
    ["windows updated by the Snap Store", Object.freeze({ os: "windows", idiom: null, updates: "snap-store", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "snap-store" on windows, where it must be self or microsoft-store'],
    ["a Mac updated by the Snap Store", Object.freeze({ os: "macos", idiom: null, updates: "snap-store", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "snap-store" on macos, where it must be self or store'],
    ["a snap without the sync it always has", Object.freeze({ os: "linux", idiom: null, updates: "snap-store", glass: "none", sync: "absent" }), 'window.__WEBBOARD_PLATFORM__.sync is "absent" on linux outside a store, where it must be offered'],
    ["windows with an idiom", Object.freeze({ os: "windows", idiom: "pad", updates: "self", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.idiom is "pad" on windows, where it must be null'],
    ["windows without updates", Object.freeze({ os: "windows", idiom: null, glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no updates"],
    ["windows without glass", Object.freeze({ os: "windows", idiom: null, updates: "self" }), "window.__WEBBOARD_PLATFORM__ has no glass"],
    ["windows without updates of any kind", Object.freeze({ os: "windows", idiom: null, updates: "none", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "none", not one of self, store, snap-store, microsoft-store'],
    ["windows updated by a store", Object.freeze({ os: "windows", idiom: null, updates: "store", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "store" on windows, where it must be self or microsoft-store'],
    ["windows with the Linux blur", Object.freeze({ os: "windows", idiom: null, updates: "self", glass: "blur", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "blur" on windows, where it must be none'],
    ["windows with a Mac material", Object.freeze({ os: "windows", idiom: null, updates: "self", glass: "liquid", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "liquid" on windows, where it must be none'],
    ["a Mac without updates of any kind", Object.freeze({ os: "macos", idiom: null, updates: "none", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "none", not one of self, store, snap-store, microsoft-store'],
    ["linux without updates of any kind", Object.freeze({ os: "linux", idiom: null, updates: "none", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "none", not one of self, store, snap-store, microsoft-store'],
    ["ios without updates of any kind", Object.freeze({ os: "ios", idiom: "pad", updates: "none", glass: "none", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.updates is "none", not one of self, store, snap-store, microsoft-store'],
    ["complete but with an extra key", Object.freeze({ os: "macos", idiom: null, updates: "store", store: "mac" }), "window.__WEBBOARD_PLATFORM__ carries an unknown key: store"],
    ["an unknown glass", Object.freeze({ os: "macos", idiom: null, updates: "self", glass: "frost", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "frost", not one of liquid, vibrancy, blur, none'],
    ["a glass of the wrong type", Object.freeze({ os: "macos", idiom: null, updates: "self", glass: null }), "window.__WEBBOARD_PLATFORM__.glass is null, not one of liquid, vibrancy, blur, none"],
    ["a Mac with the Linux blur", Object.freeze({ os: "macos", idiom: null, updates: "self", glass: "blur", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "blur" on macos, where it must be liquid or vibrancy or none'],
    ["linux with a Mac material", Object.freeze({ os: "linux", idiom: null, updates: "self", glass: "liquid", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "liquid" on linux, where it must be blur or none'],
    ["linux with an unknown glass", Object.freeze({ os: "linux", idiom: null, updates: "self", glass: "frost", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "frost", not one of liquid, vibrancy, blur, none'],
    ["ios with the blur", Object.freeze({ os: "ios", idiom: "phone", updates: "store", glass: "blur", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "blur" on ios, where it must be none'],
    ["ios with glass", Object.freeze({ os: "ios", idiom: "pad", updates: "store", glass: "vibrancy", sync: "offered" }), 'window.__WEBBOARD_PLATFORM__.glass is "vibrancy" on ios, where it must be none'],
    ["a Mac without sync", Object.freeze({ os: "macos", idiom: null, updates: "self", glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no sync"],
    ["a store Mac without sync", Object.freeze({ os: "macos", idiom: null, updates: "store", glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no sync"],
    ["linux without sync", Object.freeze({ os: "linux", idiom: null, updates: "self", glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no sync"],
    ["windows without sync", Object.freeze({ os: "windows", idiom: null, updates: "self", glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no sync"],
    ["an iPhone without sync", Object.freeze({ os: "ios", idiom: "phone", updates: "store", glass: "none" }), "window.__WEBBOARD_PLATFORM__ has no sync"],
    ["an unknown sync", Object.freeze({ os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "later" }), 'window.__WEBBOARD_PLATFORM__.sync is "later", not one of offered, absent'],
    ["a sync of the wrong type", Object.freeze({ os: "macos", idiom: null, updates: "store", glass: "none", sync: false }), "window.__WEBBOARD_PLATFORM__.sync is false, not one of offered, absent"],
    ["a direct Mac without the sync it always has", Object.freeze({ os: "macos", idiom: null, updates: "self", glass: "none", sync: "absent" }), 'window.__WEBBOARD_PLATFORM__.sync is "absent" on macos outside a store, where it must be offered'],
    ["linux with sync absent", Object.freeze({ os: "linux", idiom: null, updates: "self", glass: "none", sync: "absent" }), 'window.__WEBBOARD_PLATFORM__.sync is "absent" on linux outside a store, where it must be offered'],
    ["windows with sync absent", Object.freeze({ os: "windows", idiom: null, updates: "self", glass: "none", sync: "absent" }), 'window.__WEBBOARD_PLATFORM__.sync is "absent" on windows outside a store, where it must be offered'],
  ])("refuses a global that is %s and names the fault", (_, raw, message) => {
    expect(() => parsePlatform(raw)).toThrow(message);
  });
});

describe("shortcutsUseCommand", () => {
  it.each([
    ["macos", true],
    ["ios", true],
    ["linux", false],
    ["windows", false],
  ] as const)("on %s is %s", (os, want) => {
    expect(shortcutsUseCommand(os)).toBe(want);
  });
});

describe("readPlatform", () => {
  afterEach(() => setPlatform({ os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" }));

  it("reads the global the test setup provides", () => {
    expect(readPlatform(window)).toEqual({ os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" });
  });

  it("reads an iPad's global", () => {
    setPlatform({ os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" });
    expect(readPlatform(window)).toEqual({ os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" });
  });

  it("reads a Mac build a store updates", () => {
    setPlatform({ os: "macos", idiom: null, updates: "store", glass: "none", sync: "offered" });
    expect(readPlatform(window)).toEqual({ os: "macos", idiom: null, updates: "store", glass: "none", sync: "offered" });
  });

  it("throws when the global is absent instead of guessing", () => {
    Reflect.deleteProperty(window, "__WEBBOARD_PLATFORM__");
    expect(() => readPlatform(window)).toThrow("window.__WEBBOARD_PLATFORM__ is missing");
  });
});

describe("readGlass", () => {
  const html = document.documentElement;
  afterEach(() => setPlatform({ os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" }));

  it("reads the glass stamped after the shell confirmed it", () => {
    setPlatform({ os: "macos", idiom: null, updates: "store", glass: "vibrancy", sync: "offered" });
    expect(readGlass(window)).toBe("vibrancy");
  });

  it("reads the blur a Wayland session confirmed", () => {
    setPlatform({ os: "linux", idiom: null, updates: "self", glass: "blur", sync: "offered" });
    expect(readGlass(window)).toBe("blur");
  });

  it("reads none when the shell confirmed that the promised glass did not attach", () => {
    setPlatform({ os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" });
    stampGlass(html, "none");
    expect(readGlass(window)).toBe("none");
  });

  it("refuses a page without the platform global instead of reading none", () => {
    Reflect.deleteProperty(window, "__WEBBOARD_PLATFORM__");
    html.dataset.glass = "blur";
    expect(() => readGlass(window)).toThrow("window.__WEBBOARD_PLATFORM__ is missing");
  });

  it("refuses to answer before the glass is stamped instead of guessing", () => {
    delete html.dataset.glass;
    expect(() => readGlass(window)).toThrow("data-glass is not stamped: the window glass was read before WebBoard confirmed which one attached");
  });

  it("refuses a stamp that names no glass", () => {
    html.dataset.glass = "frost";
    expect(() => readGlass(window)).toThrow('data-glass is "frost", not one of liquid, vibrancy, blur, none');
  });

  it("still refuses a malformed global", () => {
    Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { configurable: true, writable: true, value: Object.freeze({ os: "linux", idiom: null, updates: "self", glass: "liquid", sync: "offered" }) });
    expect(() => readGlass(window)).toThrow('window.__WEBBOARD_PLATFORM__.glass is "liquid" on linux, where it must be blur or none');
  });

  it("refuses a global without the glass key instead of reading none", () => {
    Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { configurable: true, writable: true, value: Object.freeze({ os: "macos", idiom: null, updates: "self" }) });
    expect(() => readGlass(window)).toThrow("window.__WEBBOARD_PLATFORM__ has no glass");
  });
});

describe("attachedGlass", () => {
  const asked = (answer: unknown): { ask: () => Promise<unknown>; calls: () => number } => {
    let n = 0;
    return {
      ask: async () => {
        n += 1;
        return answer;
      },
      calls: () => n,
    };
  };

  it("asks the shell which glass attached when the global promised one", async () => {
    const shell = asked("liquid");
    await expect(attachedGlass({ os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" }, shell.ask)).resolves.toBe("liquid");
    expect(shell.calls()).toBe(1);
  });

  it("answers none when the promised glass did not attach", async () => {
    await expect(attachedGlass({ os: "macos", idiom: null, updates: "store", glass: "vibrancy", sync: "offered" }, asked("none").ask)).resolves.toBe("none");
  });

  it("asks the shell on a Wayland session that promised the blur, and takes the blur or none", async () => {
    const linux: Platform = { os: "linux", idiom: null, updates: "self", glass: "blur", sync: "offered" };
    const blurred = asked("blur");
    await expect(attachedGlass(linux, blurred.ask)).resolves.toBe("blur");
    expect(blurred.calls()).toBe(1);
    await expect(attachedGlass(linux, asked("none").ask)).resolves.toBe("none");
    await expect(attachedGlass(linux, asked("liquid").ask)).rejects.toThrow('the shell attached "liquid" as the window glass, but window.__WEBBOARD_PLATFORM__.glass promised blur or none');
  });

  it.each<Platform>([
    { os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "linux", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "windows", idiom: null, updates: "self", glass: "none", sync: "offered" },
    { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" },
  ])("does not ask the shell on $os without glass", async (p) => {
    const shell = asked("liquid");
    await expect(attachedGlass(p, shell.ask)).resolves.toBe("none");
    expect(shell.calls()).toBe(0);
  });

  it.each<[unknown, string]>([
    ["vibrancy", 'the shell attached "vibrancy" as the window glass, but window.__WEBBOARD_PLATFORM__.glass promised liquid or none'],
    ["blur", 'the shell attached "blur" as the window glass, but window.__WEBBOARD_PLATFORM__.glass promised liquid or none'],
    [null, "the shell attached null as the window glass, but window.__WEBBOARD_PLATFORM__.glass promised liquid or none"],
  ])("refuses an answer of %o that breaks the promise", async (answer, message) => {
    await expect(attachedGlass({ os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" }, asked(answer).ask)).rejects.toThrow(message);
  });

  it("lets a failed question through", async () => {
    const ask = async (): Promise<unknown> => {
      throw new Error("glass_attached: not allowed");
    };
    await expect(attachedGlass({ os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" }, ask)).rejects.toThrow("glass_attached: not allowed");
  });
});

describe("stampGlass", () => {
  const html = document.documentElement;
  afterEach(() => setPlatform({ os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" }));

  it.each(["liquid", "vibrancy", "blur", "none"] as const)("stamps %s", (glass) => {
    delete html.dataset.glass;
    stampGlass(html, glass);
    expect(html.getAttribute("data-glass")).toBe(glass);
  });

  it("leaves data-glass absent until the glass is confirmed, so the page starts opaque", () => {
    delete html.dataset.glass;
    stampPlatform(html, { os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" });
    expect(html.hasAttribute("data-glass")).toBe(false);
  });
});

describe("stampPlatform", () => {
  const html = document.documentElement;
  afterEach(() => {
    delete html.dataset.os;
    delete html.dataset.idiom;
  });

  it("stamps the os and leaves the idiom off a desktop", () => {
    html.dataset.idiom = "stale";
    stampPlatform(html, { os: "linux", idiom: null, updates: "self", glass: "none", sync: "offered" });
    expect(html.getAttribute("data-os")).toBe("linux");
    expect(html.hasAttribute("data-idiom")).toBe(false);
  });

  it("stamps windows without an idiom", () => {
    stampPlatform(html, { os: "windows", idiom: null, updates: "self", glass: "none", sync: "offered" });
    expect([html.getAttribute("data-os"), html.hasAttribute("data-idiom")]).toEqual(["windows", false]);
  });

  it("stamps the os and the idiom on an iPhone", () => {
    stampPlatform(html, { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "offered" });
    expect(html.getAttribute("data-os")).toBe("ios");
    expect(html.getAttribute("data-idiom")).toBe("phone");
  });

  it("stamps the idiom on an iPad", () => {
    stampPlatform(html, { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" });
    expect(html.getAttribute("data-idiom")).toBe("pad");
  });
});

describe("the stamp styles iOS and the Windows scrollbars only", () => {
  it("finds the stylesheets it pins, and they select on the stamp", () => {
    expect(Object.keys(STYLES).length).toBeGreaterThan(10);
    expect(Object.values(STYLES).flatMap(stampSelectors).length).toBeGreaterThan(0);
  });

  it("the pin reads every form of the selector and names the ones off iOS", () => {
    expect(offIos('html[data-os="ios"] .toolbar, html[data-idiom=pad] .a, html[data-idiom=\'phone\'] .b { gap: 0; }')).toEqual([]);
    expect(offIos('html[data-os="macos"] .toolbar { gap: 0; }')).toEqual(['[data-os="macos"]']);
    expect(offIos("html[data-os=linux] .toolbar { gap: 0; }")).toEqual(["[data-os=linux]"]);
    expect(offIos("html[data-os] .toolbar { gap: 0; }")).toEqual(["[data-os]"]);
    expect(offIos('html[data-os^="i"] .toolbar { gap: 0; }')).toEqual(['[data-os^="i"]']);
    expect(offIos('html[data-idiom="ios"] .toolbar { gap: 0; }')).toEqual(['[data-idiom="ios"]']);
    expect(offIos('html[data-os="ios" i] .toolbar { gap: 0; }')).toEqual(['[data-os="ios" i]']);
    expect(offIos("html[data-form='phone'] .toolbar { gap: 0; }")).toEqual([]);
    expect(offIos('html:not([data-os="ios"]) .toolbar { gap: 0; }')).toEqual([':not([data-os="ios"])']);
    expect(offIos('html:not(.x, [data-idiom=pad]) .toolbar { gap: 0; }')).toEqual([":not([data-idiom=pad])"]);
    expect(offIos('html:not(.x) .a, html[data-os="ios"] .toolbar:not(:hover) { gap: 0; }')).toEqual([]);
  });

  it("every data-os or data-idiom selector names ios, phone or pad, or styles a Windows scrollbar", () => {
    const off = Object.entries(STYLES).flatMap(([file, css]) => offIos(css.replace(WINDOWS_SCROLLBAR, "")).map((sel) => `${file}: ${sel}`));
    expect(off).toEqual([]);
  });

  it("lets a Windows selector through for a scrollbar part only", () => {
    const offWindows = (css: string): string[] => offIos(css.replace(WINDOWS_SCROLLBAR, ""));
    expect(offWindows(':where(html[data-os="windows"]) ::-webkit-scrollbar-thumb { width: 0; }')).toEqual([]);
    expect(offWindows(':where(html[data-os="windows"]) .toolbar { gap: 0; }')).toEqual(['[data-os="windows"]']);
    expect(offWindows(':where(html[data-os="linux"]) ::-webkit-scrollbar { width: 0; }')).toEqual(['[data-os="linux"]']);
  });
});
