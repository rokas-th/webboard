import { contrast, hslToHex, hueGap, isRedish, mix, rgbToHex, rgbToHsl, type Hex } from "./colour";
import { ALPHA_OF, derive, onAccentOf, schemeOf, type GlassAlpha, type Material, type Scheme, type Seeds, type Tokens } from "./derive";

export type CheckId =
  | "text"
  | "dim"
  | "accent"
  | "label"
  | "highlight"
  | "danger"
  | "apart-hi"
  | "apart-acc"
  | "apart-acc-hi"
  | "danger-red"
  | "only-danger-red";

export interface Check {
  id: CheckId;
  label: string;
  value: number;
  need: number;
  unit: "ratio" | "deg" | "bool";
  pass: boolean;
}

type Coloured = "accent" | "highlight" | "danger";

const NEED_RATIO = 4.5;
const NEED_GAP = 30;
const FIX_RATIO = 4.6;
const FIX_TEXT = 7;
const FIX_DIM = 9;
const WALK_SAMPLES = 201;
const DANGER_HUES: readonly number[] = Array.from({ length: 91 }, (_, i) => (330 + i / 2) % 360);
const ROTATIONS: readonly number[] = Array.from({ length: 11 }, (_, i) => (i + 1) * 30);
const NOT_RED: readonly ("accent" | "highlight")[] = ["accent", "highlight"];

const surfaces = (role: Coloured, t: Tokens): readonly Hex[] =>
  role === "danger" ? [t.void, t.panel, t["panel-2"], t["danger-bg"]] : [t.void, t.panel, t["panel-2"]];

const worst = (c: Hex, on: readonly Hex[]): number => Math.min(...on.map((x) => contrast(c, x)));

const ratio = (id: CheckId, label: string, value: number): Check => ({ id, label, value, need: NEED_RATIO, unit: "ratio", pass: value >= NEED_RATIO });

const gap = (id: CheckId, label: string, value: number): Check => ({ id, label, value, need: NEED_GAP, unit: "deg", pass: value >= NEED_GAP });

const bool = (id: CheckId, label: string, ok: boolean): Check => ({ id, label, value: ok ? 1 : 0, need: 1, unit: "bool", pass: ok });

export const checks = (s: Seeds, t: Tokens): readonly Check[] => [
  ratio("text", "Text on background", contrast(s.text, s.ground)),
  ratio("dim", "Secondary text on panels", contrast(t.dim, t["panel-2"])),
  ratio("accent", "Accent on background", worst(s.accent, surfaces("accent", t))),
  ratio("label", "Labels on accent", contrast(t["on-accent"], s.accent)),
  ratio("highlight", "Highlight on background", worst(s.highlight, surfaces("highlight", t))),
  ratio("danger", "Danger on background", worst(s.danger, surfaces("danger", t))),
  gap("apart-hi", "Danger apart from highlight", hueGap(s.danger, s.highlight)),
  gap("apart-acc", "Danger apart from accent", hueGap(s.danger, s.accent)),
  gap("apart-acc-hi", "Accent apart from highlight", hueGap(s.accent, s.highlight)),
  bool("danger-red", "Danger is red", isRedish(s.danger)),
  bool("only-danger-red", "Only danger is red", !isRedish(s.accent) && !isRedish(s.highlight)),
];

export const passes = (s: Seeds, t: Tokens): boolean => checks(s, t).every((c) => c.pass);

export type GlassCheckId = "glass-text" | "glass-dim";

export interface GlassCheck extends Omit<Check, "id"> {
  id: GlassCheckId;
}

export interface Backdrop {
  darkest: number;
  brightest: number;
}

export const GLASS_BACKDROP: Readonly<Record<Scheme, Backdrop>> = {
  dark: { darkest: 0, brightest: 0.25 },
  light: { darkest: 0.75, brightest: 1 },
};

export const BLUR_BACKDROP: Readonly<Record<Scheme, Backdrop>> = {
  dark: { darkest: 0, brightest: 1 },
  light: { darkest: 0, brightest: 1 },
};

export const BACKDROP_OF: Readonly<Record<Material, Readonly<Record<Scheme, Backdrop>>>> = { matched: GLASS_BACKDROP, any: BLUR_BACKDROP };

const BACKDROP_SAMPLES = 21;

const encoded = (y: number): number => (y <= 0.03928 / 12.92 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055);

export const greyOf = (y: number): Hex => {
  if (!(y >= 0 && y <= 1)) throw new Error(`Not a relative luminance: ${y}`);
  const v = encoded(y) * 255;
  return rgbToHex([v, v, v]);
};

export const greysOf = ({ darkest, brightest }: Backdrop): readonly Hex[] =>
  Array.from({ length: BACKDROP_SAMPLES }, (_, i) => greyOf(darkest + ((brightest - darkest) * i) / (BACKDROP_SAMPLES - 1)));

export const backdropsOf = (scheme: Scheme, material: Material): readonly Hex[] => greysOf(BACKDROP_OF[material][scheme]);

export const canvasOver = (t: Tokens, backdrop: Backdrop, alpha: GlassAlpha): readonly Hex[] => greysOf(backdrop).map((b) => mix(b, t.void, alpha.canvas));

export const sidebarOver = (t: Tokens, backdrop: Backdrop, alpha: GlassAlpha): readonly Hex[] => canvasOver(t, backdrop, alpha).map((c) => mix(c, t.panel, alpha.sidebar));

const glassRatio = (id: GlassCheckId, label: string, value: number): GlassCheck => ({ ...ratio("text", label, value), id });

export const glassChecksAt = (t: Tokens, backdrop: Backdrop, alpha: GlassAlpha): readonly GlassCheck[] => {
  const on = sidebarOver(t, backdrop, alpha);
  return [glassRatio("glass-text", "Text on the glass sidebar", worst(t.text, on)), glassRatio("glass-dim", "Secondary text on the glass sidebar", worst(t.dim, on))];
};

export const ALPHA_STEP = 0.02;

const sidebarsFrom = (floor: number): readonly number[] => {
  if (!(floor >= 0 && floor <= 1)) throw new Error(`Not a sidebar alpha: ${floor}`);
  return Array.from({ length: Math.ceil((1 - floor) / ALPHA_STEP) + 1 }, (_, i) => Math.min(1, Math.round((floor + i * ALPHA_STEP) * 100) / 100));
};

export const glassAlphaFor = (t: Tokens, material: Material): GlassAlpha => {
  const floor = ALPHA_OF[material][t.scheme];
  const backdrop = BACKDROP_OF[material][t.scheme];
  const sidebar = sidebarsFrom(floor.sidebar).find((a) => glassChecksAt(t, backdrop, { canvas: floor.canvas, sidebar: a }).every((c) => c.pass)) ?? 1;
  return { canvas: floor.canvas, sidebar };
};

export const glassChecks = (t: Tokens, material: Material): readonly GlassCheck[] => glassChecksAt(t, BACKDROP_OF[material][t.scheme], glassAlphaFor(t, material));

const withSeed = (s: Seeds, role: keyof Seeds, c: Hex): Seeds => ({ ...s, [role]: c });

const walk = (colour: Hex, away: Hex, target: number, measure: (c: Hex) => number): Hex | null => {
  const [h, sat, l] = rgbToHsl(colour);
  const lighter = schemeOf(away) === "dark";
  const path = Array.from({ length: WALK_SAMPLES }, (_, i) => i / (WALK_SAMPLES - 1)).map((t) =>
    hslToHex([h, sat, lighter ? l + (1 - l) * t : l * (1 - t)]),
  );
  return path.find((c) => measure(c) >= target) ?? null;
};

const readable = (role: Coloured, s: Seeds): Seeds | null => {
  const c = walk(s[role], s.ground, FIX_RATIO, (x) => {
    const next = withSeed(s, role, x);
    return worst(x, surfaces(role, derive(next)));
  });
  return c === null ? null : withSeed(s, role, c);
};

const textTo = (target: number, s: Seeds): Seeds | null => {
  const c = walk(s.text, s.ground, target, (x) => contrast(x, s.ground));
  return c === null ? null : withSeed(s, "text", c);
};

const minGap = (c: Hex, s: Seeds): number => Math.min(hueGap(c, s.highlight), hueGap(c, s.accent));

const separateDanger = (s: Seeds): Seeds | null => {
  const [, sat, l] = rgbToHsl(s.danger);
  const red = DANGER_HUES.map((h) => readable("danger", withSeed(s, "danger", hslToHex([h, Math.max(sat, 0.6), l])))).filter(
    (x): x is Seeds => x !== null && isRedish(x.danger),
  );
  if (red.length === 0) return null;
  return red.reduce((a, b) => (minGap(b.danger, s) > minGap(a.danger, s) ? b : a));
};

const unRed = (s: Seeds): Seeds | null =>
  NOT_RED.filter((role) => isRedish(s[role])).reduce<Seeds | null>((acc, role) => {
    if (acc === null) return null;
    const [h, sat, l] = rgbToHsl(acc[role]);
    return readable(role, withSeed(acc, role, hslToHex([h <= 15 ? 30 : 315, sat, l])));
  }, s);

const apartHighlight = (s: Seeds): Seeds | null => {
  const [h, sat, l] = rgbToHsl(s.highlight);
  const c = ROTATIONS.map((r) => hslToHex([h + r, sat, l])).find((x) => hueGap(s.accent, x) >= NEED_GAP);
  return c === undefined ? null : withSeed(s, "highlight", c);
};

const label = (s: Seeds): Seeds | null => {
  const c = walk(s.accent, onAccentOf(s.accent, s.ground), FIX_RATIO, (x) => contrast(x, onAccentOf(x, s.ground)));
  return c === null ? null : withSeed(s, "accent", c);
};

const FIXES: Record<CheckId, (s: Seeds) => Seeds | null> = {
  text: (s) => textTo(FIX_TEXT, s),
  dim: (s) => textTo(FIX_DIM, s),
  accent: (s) => readable("accent", s),
  label,
  highlight: (s) => readable("highlight", s),
  danger: (s) => readable("danger", s),
  "apart-hi": separateDanger,
  "apart-acc": separateDanger,
  "apart-acc-hi": apartHighlight,
  "danger-red": separateDanger,
  "only-danger-red": unRed,
};

const passing = (s: Seeds): ReadonlySet<CheckId> => new Set(checks(s, derive(s)).filter((c) => c.pass).map((c) => c.id));

export const fix = (id: CheckId, s: Seeds): Seeds | null => {
  const next = FIXES[id](s);
  if (next === null) return null;
  const after = passing(next);
  return after.has(id) && [...passing(s)].every((c) => after.has(c)) ? next : null;
};
