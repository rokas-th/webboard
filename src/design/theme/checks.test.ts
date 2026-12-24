import { describe, expect, it, vi } from "vitest";
import { ALPHA_STEP, BACKDROP_OF, backdropsOf, BLUR_BACKDROP, canvasOver, checks, fix, GLASS_BACKDROP, glassAlphaFor, glassChecks, glassChecksAt, greyOf, greysOf, passes, sidebarOver, type CheckId } from "./checks";
import { contrast, hslToHex, isRedish, luminance, mix, rgbToHsl } from "./colour";
import { ALPHA_OF, BLUR_ALPHA, derive, GLASS_ALPHA, type Material, type Seeds } from "./derive";
import { PRESETS, tokensOf } from "./presets";

const cyberdeck: Seeds = { ground: "#0A0A14", text: "#C8D3E0", accent: "#24E0FF", highlight: "#FFB000", danger: "#FF3B6B" };

const failing = (s: Seeds): CheckId[] => checks(s, derive(s)).filter((c) => !c.pass).map((c) => c.id);
const checkOf = (id: CheckId, s: Seeds) => {
  const c = checks(s, derive(s)).find((x) => x.id === id);
  if (c === undefined) throw new Error(`no check ${id}`);
  return c;
};

const ALONE: readonly (readonly [CheckId, Seeds])[] = [
  ["dim", { ...cyberdeck, text: "#7A7A7A" }],
  ["accent", { ...cyberdeck, accent: "#333344" }],
  ["highlight", { ...cyberdeck, highlight: "#5A4A00" }],
  ["danger", { ...cyberdeck, danger: "#7A1030" }],
  ["apart-hi", { ...cyberdeck, danger: "#FF6A3D" }],
  ["apart-acc", { ...cyberdeck, accent: "#FF5CD0" }],
  ["apart-acc-hi", { ...cyberdeck, accent: "#FFE066" }],
  ["danger-red", { ...cyberdeck, danger: "#C070FF" }],
  ["only-danger-red", { ...cyberdeck, highlight: "#FF704D", danger: "#FF3399" }],
];

const WITH_OTHERS: readonly (readonly [CheckId, Seeds])[] = [
  ["text", { ...cyberdeck, text: "#0A0A14" }],
  ["only-danger-red", { ...cyberdeck, highlight: "#FF3B6B" }],
];

describe("checks", () => {
  it.each(PRESETS.map((p) => [p.id, p] as const))("%s passes every check", (_id, theme) => {
    const t = tokensOf(theme);
    const failed = checks(theme.seeds, t).filter((c) => !c.pass).map((c) => `${c.id} ${c.value.toFixed(2)} < ${c.need}`);
    expect(failed, `${theme.id} fails: ${failed.join(", ")}`).toEqual([]);
    expect(passes(theme.seeds, t)).toBe(true);
  });

  it("returns the 11 checks in order with their labels", () => {
    expect(checks(cyberdeck, derive(cyberdeck)).map((c) => [c.id, c.label, c.unit])).toEqual([
      ["text", "Text on background", "ratio"],
      ["dim", "Secondary text on panels", "ratio"],
      ["accent", "Accent on background", "ratio"],
      ["label", "Labels on accent", "ratio"],
      ["highlight", "Highlight on background", "ratio"],
      ["danger", "Danger on background", "ratio"],
      ["apart-hi", "Danger apart from highlight", "deg"],
      ["apart-acc", "Danger apart from accent", "deg"],
      ["apart-acc-hi", "Accent apart from highlight", "deg"],
      ["danger-red", "Danger is red", "bool"],
      ["only-danger-red", "Only danger is red", "bool"],
    ]);
  });

  it("measures accent, highlight and danger against the worst surface", () => {
    const s = { ...cyberdeck, accent: "#5C7080", highlight: "#806040", danger: "#A03050" };
    const t = derive(s);
    const worst = (c: string, on: readonly string[]): number => Math.min(...on.map((x) => contrast(c, x)));
    const surfaces = [t.void, t.panel, t["panel-2"]];
    expect(checkOf("accent", s).value).toBe(worst(s.accent, surfaces));
    expect(checkOf("highlight", s).value).toBe(worst(s.highlight, surfaces));
    expect(checkOf("danger", s).value).toBe(worst(s.danger, [...surfaces, t["danger-bg"]]));
    expect(checkOf("accent", s).value).toBeLessThan(contrast(s.accent, t.void));
  });

  it("uses 4.5 for contrast, 30 degrees for gaps and true for red", () => {
    const c = checks(cyberdeck, derive(cyberdeck));
    expect(c.filter((x) => x.unit === "ratio").every((x) => x.need === 4.5)).toBe(true);
    expect(c.filter((x) => x.unit === "deg").every((x) => x.need === 30)).toBe(true);
    expect(c.filter((x) => x.unit === "bool").every((x) => x.need === 1 && x.value === 1)).toBe(true);
  });

  it.each(ALONE)("fixes %s when it is the only failure", (id, s) => {
    expect(failing(s)).toEqual([id]);
    const fixed = fix(id, s);
    expect(fixed).not.toBeNull();
    if (fixed === null) return;
    expect(checkOf(id, fixed).pass).toBe(true);
  });

  it.each(WITH_OTHERS)("fixes %s alongside other failures", (id, s) => {
    expect(failing(s)).toContain(id);
    const fixed = fix(id, s);
    expect(fixed).not.toBeNull();
    if (fixed === null) return;
    expect(checkOf(id, fixed).pass).toBe(true);
  });

  it("cannot fail the label check, since black or white always reaches 4.58:1", () => {
    const greys = Array.from({ length: 256 }, (_, v) => `#${v.toString(16).padStart(2, "0").repeat(3).toUpperCase()}`);
    const hues = Array.from({ length: 72 }, (_, i) => i * 5).flatMap((h) => [0.25, 0.4, 0.5, 0.6, 0.75].map((l) => hslToHex([h, 1, l])));
    const grounds = ["#0A0A14", "#767676", "#FFFFFF"];
    const worstLabel = Math.min(...grounds.flatMap((ground) => [...greys, ...hues].map((accent) => checkOf("label", { ...cyberdeck, ground, accent }).value)));
    expect(worstLabel).toBeGreaterThanOrEqual(4.58);
    expect(fix("label", cyberdeck)).toEqual(cyberdeck);
  });

  it("keeps the rotated danger inside the red band despite hex rounding", () => {
    const fixed = fix("danger-red", { ...cyberdeck, danger: "#C070FF" });
    if (fixed === null) throw new Error("danger-red fix failed");
    expect(isRedish(fixed.danger)).toBe(true);
    expect(failing(fixed)).toEqual([]);
  });

  it("fixes text to at least 7:1", () => {
    const fixed = fix("text", { ...cyberdeck, text: "#0A0A14", ground: "#0A0A14" });
    expect(fixed).not.toBeNull();
    if (fixed === null) return;
    expect(contrast(fixed.text, fixed.ground)).toBeGreaterThanOrEqual(7);
    expect(checkOf("text", fixed).pass).toBe(true);
  });

  it("walks contrast fixes to the first 4.6 against the worst surface", () => {
    const fixed = fix("accent", { ...cyberdeck, accent: "#333344" });
    if (fixed === null) throw new Error("accent fix failed");
    expect(checkOf("accent", fixed).value).toBeGreaterThanOrEqual(4.6);
    expect(checkOf("accent", fixed).value).toBeLessThan(5);
  });

  it("returns null when no lightness reaches the target", () => {
    const s = { ...cyberdeck, ground: "#767676", accent: "#7A7A7A" };
    expect(checkOf("accent", s).pass).toBe(false);
    expect(fix("accent", s)).toBeNull();
  });

  it("never turns an accent black on a mid-grey ground", () => {
    expect(fix("accent", { ...cyberdeck, ground: "#767676", accent: hslToHex([25, 0.9, 0.5]) })).toBeNull();
  });

  it("separates danger from an accent just past hue 0", () => {
    const s = { ...cyberdeck, danger: hslToHex([345, 0.9, 0.7]), accent: hslToHex([2, 0.4, 0.72]) };
    expect(failing(s)).toEqual(["apart-acc"]);
    const fixed = fix("apart-acc", s);
    if (fixed === null) throw new Error("apart-acc fix failed");
    expect(isRedish(fixed.danger)).toBe(true);
    expect(failing(fixed)).toEqual([]);
  });

  it("keeps a danger that also needed contrast inside the red band", () => {
    const s = { ...cyberdeck, danger: hslToHex([345, 0.9, 0.3]), accent: hslToHex([2, 0.4, 0.72]) };
    expect(failing(s)).toEqual(["danger", "apart-acc"]);
    const fixed = fix("apart-acc", s);
    if (fixed === null) throw new Error("apart-acc fix failed");
    expect(isRedish(fixed.danger)).toBe(true);
    expect(failing(fixed)).toEqual([]);
  });

  it("never breaks a check that passed before the fix", () => {
    const roles = ["accent", "highlight", "danger"] as const;
    const cases = PRESETS.flatMap((p) =>
      roles.flatMap((role) =>
        Array.from({ length: 12 }, (_, i) => {
          const [, sat, l] = rgbToHsl(p.seeds[role]);
          return { ...p.seeds, [role]: hslToHex([i * 30 + 5, sat, l]) };
        }),
      ),
    );
    const broken = cases.flatMap((s) =>
      failing(s).flatMap((id) => {
        const next = fix(id, s);
        if (next === null) return [];
        const after = failing(next);
        const lost = checks(s, derive(s))
          .filter((c) => c.pass && after.includes(c.id))
          .map((c) => c.id);
        return after.includes(id) || lost.length > 0 ? [`${JSON.stringify(s)} ${id} -> ${after.join(",")}`] : [];
      }),
    );
    expect(broken).toEqual([]);
  }, 120_000);

  it("returns null when a hue rotation cannot separate greys", () => {
    const s = { ...cyberdeck, accent: "#AAAAAA", highlight: "#BBBBBB" };
    expect(checkOf("apart-acc-hi", s).pass).toBe(false);
    expect(fix("apart-acc-hi", s)).toBeNull();
  });

  it("leaves other seeds alone", () => {
    const s = { ...cyberdeck, accent: "#333344" };
    const fixed = fix("accent", s);
    expect(fixed === null ? null : { ...fixed, accent: s.accent }).toEqual(s);
  });
});

describe("glass checks", () => {
  const preset = (id: string) => {
    const t = PRESETS.find((p) => p.id === id);
    if (t === undefined) throw new Error(`no preset ${id}`);
    return tokensOf(t);
  };

  it("models the matched materials behind the sidebar with provisional greys per scheme", () => {
    expect(GLASS_BACKDROP).toEqual({ dark: { darkest: 0, brightest: 0.25 }, light: { darkest: 0.75, brightest: 1 } });
    expect(BACKDROP_OF.matched).toBe(GLASS_BACKDROP);
    const dark = backdropsOf("dark", "matched");
    expect(dark).toHaveLength(21);
    expect([dark[0], dark[20]]).toEqual([greyOf(0), greyOf(0.25)]);
    expect(luminance(dark[20])).toBeCloseTo(0.25, 2);
    const light = backdropsOf("light", "matched");
    expect([light[0], light[20]]).toEqual([greyOf(0.75), "#FFFFFF"]);
    expect(luminance(light[0])).toBeCloseTo(0.75, 2);
  });

  it("models the blur behind the sidebar with every grey from black to white in both schemes", () => {
    expect(BLUR_BACKDROP).toEqual({ dark: { darkest: 0, brightest: 1 }, light: { darkest: 0, brightest: 1 } });
    expect(BACKDROP_OF.any).toBe(BLUR_BACKDROP);
    (["dark", "light"] as const).forEach((scheme) => {
      const greys = backdropsOf(scheme, "any");
      expect(greys).toHaveLength(21);
      expect([greys[0], greys[20]]).toEqual(["#000000", "#FFFFFF"]);
      expect(luminance(greys[10])).toBeCloseTo(0.5, 2);
    });
  });

  it("turns a relative luminance into the grey that has it, and refuses anything else", () => {
    expect([greyOf(0), greyOf(1)]).toEqual(["#000000", "#FFFFFF"]);
    [0.01, 0.18, 0.5, 0.9].forEach((y) => expect(luminance(greyOf(y))).toBeCloseTo(y, 2));
    expect(() => greyOf(1.1)).toThrow("Not a relative luminance: 1.1");
    expect(() => greyOf(Number.NaN)).toThrow("Not a relative luminance: NaN");
    expect(greysOf({ darkest: 0.2, brightest: 0.2 })).toEqual(Array.from({ length: 21 }, () => greyOf(0.2)));
  });

  it("composites the canvas's void over each backdrop at the canvas alpha", () => {
    const t = preset("cyberdeck");
    expect(canvasOver(t, GLASS_BACKDROP.dark, GLASS_ALPHA.dark)).toEqual(backdropsOf("dark", "matched").map((b) => mix(b, t.void, GLASS_ALPHA.dark.canvas)));
  });

  it("composites the sidebar's panel over the canvas layer, not straight over the backdrop", () => {
    const t = preset("cyberdeck");
    const on = sidebarOver(t, GLASS_BACKDROP.dark, GLASS_ALPHA.dark);
    expect(on).toEqual(backdropsOf("dark", "matched").map((b) => mix(mix(b, t.void, GLASS_ALPHA.dark.canvas), t.panel, GLASS_ALPHA.dark.sidebar)));
    expect(on).not.toEqual(backdropsOf("dark", "matched").map((b) => mix(b, t.panel, GLASS_ALPHA.dark.sidebar)));
  });

  it("measures text and secondary text against the worst composite", () => {
    const t = preset("paper");
    const on = sidebarOver(t, GLASS_BACKDROP.light, GLASS_ALPHA.light);
    expect(glassChecks(t, "matched")).toEqual([
      { id: "glass-text", label: "Text on the glass sidebar", value: Math.min(...on.map((c) => contrast(t.text, c))), need: 4.5, unit: "ratio", pass: true },
      { id: "glass-dim", label: "Secondary text on the glass sidebar", value: Math.min(...on.map((c) => contrast(t.dim, c))), need: 4.5, unit: "ratio", pass: true },
    ]);
  });

  it("checks each material against its own backdrop and alphas", () => {
    const t = preset("paper");
    expect(glassChecks(t, "matched")).toEqual(glassChecksAt(t, GLASS_BACKDROP.light, GLASS_ALPHA.light));
    expect(glassChecks(t, "any")).toEqual(glassChecksAt(t, BLUR_BACKDROP.light, BLUR_ALPHA.light));
    expect(glassChecks(t, "any")).not.toEqual(glassChecks(t, "matched"));
  });

  it.each<Material>(["matched", "any"])("passes for all fifteen presets with the %s material", (material) => {
    expect(PRESETS).toHaveLength(15);
    const failing = PRESETS.flatMap((p) =>
      glassChecks(tokensOf(p), material)
        .filter((c) => !c.pass)
        .map((c) => `${p.id} ${c.id} ${c.value.toFixed(2)}`),
    );
    expect(failing).toEqual([]);
  });

  it("fails a dark preset at the sidebar alpha the sibling app uses, so the check can fail", () => {
    const [text, dim] = glassChecksAt(preset("phosphor"), GLASS_BACKDROP.dark, { canvas: GLASS_ALPHA.dark.canvas, sidebar: 0.34 });
    expect([text.pass, dim.pass]).toEqual([true, false]);
    expect(dim.value).toBeLessThan(4.5);
  });

  it("needs no less than the matched dark sidebar alpha it uses", () => {
    const dim = glassChecksAt(preset("phosphor"), GLASS_BACKDROP.dark, { canvas: GLASS_ALPHA.dark.canvas, sidebar: GLASS_ALPHA.dark.sidebar - 0.01 })[1];
    expect(dim).toMatchObject({ id: "glass-dim", pass: false });
  });

  it("fails the blur at the matched alphas, so the blur needs its own", () => {
    const failing = PRESETS.map(tokensOf).filter((t) => glassChecksAt(t, BLUR_BACKDROP[t.scheme], GLASS_ALPHA[t.scheme]).some((c) => !c.pass));
    expect(failing.length).toBeGreaterThan(0);
    expect(glassChecks(preset("cyberdeck"), "any").every((c) => c.pass)).toBe(true);
  });

  it.each<[string, "dark" | "light"]>([
    ["cyberdeck", "dark"],
    ["phosphor", "dark"],
    ["blueprint", "dark"],
    ["botanical-dark", "dark"],
    ["paper", "light"],
  ])("needs no less than the blur's sidebar alpha for %s, which sets the %s value", (id, scheme) => {
    const t = preset(id);
    expect(t.scheme).toBe(scheme);
    const lower = { canvas: BLUR_ALPHA[scheme].canvas, sidebar: BLUR_ALPHA[scheme].sidebar - 0.02 };
    expect(glassChecksAt(t, BLUR_BACKDROP[scheme], lower).find((c) => c.id === "glass-dim")).toMatchObject({ pass: false });
    expect(glassChecksAt(t, BLUR_BACKDROP[scheme], BLUR_ALPHA[scheme]).every((c) => c.pass)).toBe(true);
  });

  it("raises only the sidebar alpha for the blur, in steps of 0.02 from the matched one", () => {
    (["dark", "light"] as const).forEach((scheme) => {
      expect(BLUR_ALPHA[scheme].canvas).toBe(GLASS_ALPHA[scheme].canvas);
      const steps = (BLUR_ALPHA[scheme].sidebar - GLASS_ALPHA[scheme].sidebar) / 0.02;
      expect(steps).toBeCloseTo(Math.round(steps), 9);
      expect(steps).toBeGreaterThan(0);
    });
    expect(ALPHA_OF).toEqual({ matched: GLASS_ALPHA, any: BLUR_ALPHA });
  });

  const muted: Seeds = { ground: "#0D0707", text: "#9D7B7B", accent: "#24E0FF", highlight: "#FFB000", danger: "#FF3B6B" };

  it.each<Material>(["matched", "any"])("keeps every preset at the %s material's own alpha pair", (material) => {
    expect(PRESETS.map(tokensOf).filter((t) => glassAlphaFor(t, material).sidebar !== ALPHA_OF[material][t.scheme].sidebar || glassAlphaFor(t, material).canvas !== ALPHA_OF[material][t.scheme].canvas)).toEqual([]);
  });

  it.each<[Material, number]>([
    ["matched", 0.78],
    ["any", 0.9],
  ])("raises the sidebar alpha of a savable muted theme on the %s material to %d, in steps of 0.02, and no further", (material, sidebar) => {
    const t = derive(muted);
    expect(passes(muted, t)).toBe(true);
    const floor = ALPHA_OF[material][t.scheme];
    const backdrop = BACKDROP_OF[material][t.scheme];
    expect(ALPHA_STEP).toBe(0.02);
    expect(glassChecksAt(t, backdrop, floor).some((c) => !c.pass)).toBe(true);
    expect(glassAlphaFor(t, material)).toEqual({ canvas: floor.canvas, sidebar });
    expect(glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar }).every((c) => c.pass)).toBe(true);
    expect(glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar: sidebar - ALPHA_STEP }).some((c) => !c.pass)).toBe(true);
    expect(glassChecks(t, material)).toEqual(glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar }));
    expect(glassChecks(t, material).every((c) => c.pass)).toBe(true);
  });

  const pale: Seeds = { ground: "#FAFAF6", text: "#6E6666", accent: "#0057B8", highlight: "#8A5A00", danger: "#C8102E" };

  it("raises the sidebar alpha of a savable light theme on the blur from the light floor, and no further", () => {
    const t = derive(pale);
    expect(passes(pale, t)).toBe(true);
    expect(t.scheme).toBe("light");
    expect(glassAlphaFor(t, "any")).toEqual({ canvas: 0.82, sidebar: 0.77 });
    expect(glassChecksAt(t, BLUR_BACKDROP.light, { canvas: 0.82, sidebar: 0.75 }).some((c) => !c.pass)).toBe(true);
    expect(glassChecksAt(t, BLUR_BACKDROP.light, BLUR_ALPHA.light).some((c) => !c.pass)).toBe(true);
    expect(glassAlphaFor(t, "matched")).toEqual(GLASS_ALPHA.light);
  });

  it.each<[Material, string, number]>([
    ["matched", "#7A7272", 0.57],
    ["matched", "#7B7373", 0.75],
    ["matched", "#7C7474", 0.95],
    ["any", "#7A7272", 0.93],
    ["any", "#7C7474", 0.99],
  ])("raises a light theme's sidebar on the %s material against its own light backdrop for secondary text %s to %d", (material, dim, sidebar) => {
    const t = { ...derive(pale), dim };
    const floor = ALPHA_OF[material].light;
    const backdrop = BACKDROP_OF[material].light;
    expect(glassAlphaFor(t, material)).toEqual({ canvas: floor.canvas, sidebar });
    expect(glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar: Math.round((sidebar - ALPHA_STEP) * 100) / 100 }).some((c) => !c.pass)).toBe(true);
    expect(glassChecks(t, material)).toEqual(glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar }));
  });

  it("measures a light theme on the matched material against the light backdrop, which the dark one would fail", () => {
    const t = { ...derive(pale), dim: "#7B7373" };
    expect(glassChecksAt(t, GLASS_BACKDROP.dark, glassAlphaFor(t, "matched")).some((c) => !c.pass)).toBe(true);
  });

  it.each<[Material, "dark" | "light"]>([
    ["matched", "dark"],
    ["any", "dark"],
    ["matched", "light"],
    ["any", "light"],
  ])("ends at an opaque sidebar on the %s material for a %s theme when no alpha passes, and reports the failing check", (material, scheme) => {
    const base = derive(scheme === "dark" ? muted : pale);
    expect(base.scheme).toBe(scheme);
    const t = { ...base, dim: base.panel };
    expect(glassAlphaFor(t, material)).toEqual({ canvas: ALPHA_OF[material][scheme].canvas, sidebar: 1 });
    expect(glassChecks(t, material).find((c) => c.id === "glass-dim")).toMatchObject({ pass: false, value: 1 });
  });

  it.each([1.05, -0.1, Number.NaN])("throws instead of an opaque sidebar when a material's sidebar alpha is %d", async (bad) => {
    vi.resetModules();
    vi.doMock("./derive", async (importOriginal) => {
      const real = await importOriginal<typeof import("./derive")>();
      return { ...real, ALPHA_OF: { ...real.ALPHA_OF, any: { ...real.ALPHA_OF.any, dark: { canvas: 0.78, sidebar: bad } } } };
    });
    try {
      const fresh = await import("./checks");
      const real = await import("./derive");
      expect(() => fresh.glassAlphaFor(real.derive(muted), "any")).toThrow(`Not a sidebar alpha: ${bad}`);
    } finally {
      vi.doUnmock("./derive");
      vi.resetModules();
    }
  });
});
