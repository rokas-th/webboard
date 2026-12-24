import { describe, expect, it } from "vitest";
import tokensCss from "./tokens.css?raw";

const SHEETS: Record<string, string> = import.meta.glob("./*.css", { query: "?raw", import: "default", eager: true });

interface Declaration {
  file: string;
  property: string;
  value: string;
}

interface Exception extends Declaration {
  count: number;
  reason: string;
}

type Verdict = "ok" | "off" | "literal";

const PINNED: readonly Exception[] = [
  { file: "base.css", property: "font-size", value: "max(16px, 1em) !important", count: 1, reason: "zoom-guard" },
  { file: "print.css", property: "font-size", value: "8pt", count: 1, reason: "print" },
  { file: "print.css", property: "font-size", value: "15pt", count: 1, reason: "print" },
  { file: "print.css", property: "font-size", value: "10pt", count: 1, reason: "print" },
  { file: "print.css", property: "font-size", value: "7pt", count: 1, reason: "print" },
  { file: "settings.css", property: "font-size", value: "28px", count: 1, reason: "back-chevron" },
  { file: "shell.css", property: "font-size", value: "0", count: 1, reason: "icon-only" },
  { file: "board.css", property: "border-radius", value: "7px 7px 0 0 / 6px 6px 0 0", count: 1, reason: "inner-corner" },
  { file: "shell.css", property: "border-radius", value: "0 5px 5px 0", count: 1, reason: "edge-tab" },
  { file: "shell.css", property: "border-radius", value: "5px 0 0 5px", count: 1, reason: "edge-tab" },
  { file: "detail.css", property: "margin-inline-start", value: "clamp(-6px, calc((257px - 100%) * 999), 0px)", count: 1, reason: "wrap-switch" },
  { file: "detail.css", property: "margin-inline-start", value: "clamp(-6px, calc((313px - 100%) * 999), 0px)", count: 1, reason: "wrap-switch" },
  { file: "detail.css", property: "margin-inline", value: "-22px", count: 1, reason: "cancels-modal-padding" },
  { file: "list.css", property: "margin-right", value: "22px", count: 1, reason: "half-tap" },
  { file: "list.css", property: "padding-right", value: "22px", count: 1, reason: "half-tap" },
  { file: "list.css", property: "padding-left", value: "22px", count: 1, reason: "half-tap" },
  { file: "list.css", property: "padding-right", value: "44px", count: 1, reason: "two-half-taps" },
  { file: "print.css", property: "margin", value: "12mm", count: 1, reason: "print" },
  { file: "print.css", property: "margin", value: "0 0 1mm", count: 1, reason: "print" },
  { file: "print.css", property: "margin", value: "0 0 4mm", count: 1, reason: "print" },
  { file: "print.css", property: "padding", value: "1mm 1.5mm", count: 1, reason: "print" },
  { file: "print.css", property: "padding-left", value: "0.8mm", count: 1, reason: "print" },
  { file: "sheet.css", property: "margin-left", value: "-18px", count: 1, reason: "half-width" },
  { file: "shell.css", property: "padding-left", value: "96px", count: 1, reason: "window-buttons" },
  { file: "shell.css", property: "padding-left", value: "72px", count: 1, reason: "window-buttons" },
  { file: "shell.css", property: "padding", value: "6px var(--rail) 6px calc(var(--rail) - 2px)", count: 1, reason: "rail-less-border" },
  { file: "shell.css", property: "padding", value: "7px 10px", count: 3, reason: "button-height" },
  { file: "shell.css", property: "padding-right", value: "72px", count: 1, reason: "counter-width" },
  { file: "shell.css", property: "margin-left", value: "7px", count: 1, reason: "hit-gap" },
  { file: "shell.css", property: "margin-top", value: "-22px", count: 1, reason: "half-height" },
  { file: "shell.css", property: "margin-top", value: "-18px", count: 1, reason: "half-height" },
  { file: "timeline.css", property: "margin-top", value: "-4.5px", count: 1, reason: "half-height" },
  { file: "timeline.css", property: "margin-left", value: "-7px", count: 1, reason: "half-width" },
];

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

function declarationsOf(file: string, css: string): Declaration[] {
  const out: Declaration[] = [];
  let buf = "";
  let depth = 0;
  const flush = (): void => {
    const text = buf.trim().replace(/\s+/g, " ");
    const at = text.indexOf(":");
    if (at > 0 && !text.startsWith("@")) out.push({ file, property: text.slice(0, at).trim(), value: text.slice(at + 1).trim() });
    buf = "";
  };
  for (const ch of stripComments(css)) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && ch === "{") buf = "";
    else if (depth === 0 && (ch === ";" || ch === "}")) flush();
    else buf += ch;
  }
  return out;
}

function splitTop(value: string, separator: RegExp): string[] {
  const parts = [""];
  let depth = 0;
  for (const ch of value) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && separator.test(ch)) parts.push("");
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

const normal = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/(?<![\w.#-])(-?)(\d*\.?\d+)(ms|s|px|em|%)?(?![\w.])/g, (_, sign: string, n: string, unit: string | undefined) =>
      unit === "s" ? `${sign}${Number((Number(n) * 1000).toFixed(4))}ms` : `${sign}${Number(n)}${unit ?? ""}`,
    );

const rootBlock = /:root\s*\{([^}]*)\}/.exec(stripComments(tokensCss));
if (rootBlock === null) throw new Error("tokens.css has no :root block");
const ROOT = declarationsOf("./tokens.css", rootBlock[0]);

function family(prefix: string): { names: Set<string>; values: Set<string> } {
  const own = ROOT.filter((d) => d.property.startsWith(`--${prefix}-`));
  if (own.length === 0) throw new Error(`tokens.css declares no --${prefix}- token`);
  return { names: new Set(own.map((d) => `var(${d.property})`)), values: new Set(own.map((d) => normal(d.value))) };
}

const SIZES = family("fs");
const TRACKING = family("ls");
const RADII = family("r");
const SPACES = family("sp");
const PADS = family("pad");
const TIMES = family("t");
const SHADOWS = family("e");
const LAYERS = family("z");

const LAYOUT_STEPS = new Set(["32px", "40px", "48px"]);

const LOCAL_LAYERS = new Set(["auto", "-1", "0", "1", "2"]);

const LOCAL_STACKING: Readonly<Record<string, readonly string[]>> = {
  "list.css": ["3"],
  "phone.css": ["3"],
  "shell.css": ["11", "19", "31"],
  "timeline.css": ["3", "4", "6", "7", "21"],
};

const worst = (verdicts: readonly Verdict[]): Verdict => (verdicts.includes("off") ? "off" : verdicts.includes("literal") ? "literal" : "ok");

const against = (scale: { names: Set<string>; values: Set<string> }, value: string): Verdict =>
  scale.names.has(value) ? "ok" : scale.values.has(normal(value)) ? "literal" : "off";

const size = (value: string): Verdict => (value === "inherit" ? "ok" : against(SIZES, value));

function font(value: string): Verdict {
  if (value === "inherit") return "ok";
  const found = splitTop(value, /[\s/]/).find((p) => /^[\d.]+[a-z%]+$/.test(p) || p.startsWith("var(--fs-"));
  return found === undefined ? "off" : size(found);
}

const tracking = (value: string): Verdict => (value === "0" || value === "inherit" || value === "normal" ? "ok" : against(TRACKING, value));

const radius = (value: string): Verdict =>
  worst(
    splitTop(value, /[\s/]/).map((corner) => {
      const inner = /^calc\((var\(--r-[a-z0-9-]+\)) - 1px\)$/.exec(corner);
      return corner === "0" || (inner !== null && RADII.names.has(inner[1])) ? "ok" : against(RADII, corner);
    }),
  );

const timing = (value: string): Verdict =>
  value === "none"
    ? "ok"
    : worst(
        splitTop(value, /,/).map((layer) => {
          const [name, ...rest] = splitTop(layer, /\s/);
          return /^[a-z-]+$/.test(name) ? against(TIMES, rest.join(" ")) : "off";
        }),
      );

const shadow = (value: string): Verdict => (splitTop(value, /,/).some((layer) => SHADOWS.values.has(normal(layer))) ? "literal" : "ok");

const layer = (value: string, file: string): Verdict => (LOCAL_LAYERS.has(value) || LOCAL_STACKING[file]?.includes(value) === true ? "ok" : against(LAYERS, value));

const onScale = (length: string): boolean => {
  const positive = normal(length).replace(/^-/, "");
  return positive === "0" || positive === "0px" || positive === "1px" || SPACES.values.has(positive) || LAYOUT_STEPS.has(positive);
};

const space = (part: string): boolean => {
  if (part === "auto" || /^-?[\d.]+%$/.test(part) || /^var\(--[a-z0-9-]+\)$/.test(part) || /^env\(safe-area-inset-[a-z]+\)$/.test(part)) return true;
  if (part.startsWith("calc(") && part.includes("env(safe-area-inset-")) return (part.match(/-?[\d.]+px/g) ?? []).every(onScale);
  return onScale(part);
};

const spacing = (value: string): Verdict => (PADS.values.has(normal(value)) || splitTop(value, /\s/).every(space) ? "ok" : "off");

const RULES: readonly (readonly [RegExp, (value: string, file: string) => Verdict])[] = [
  [/^font-size$/, size],
  [/^font$/, font],
  [/^letter-spacing$/, tracking],
  [/^border(-[a-z]+)*-radius$/, radius],
  [/^(transition|animation)$/, timing],
  [/^(transition|animation)-(duration|delay|timing-function|iteration-count)$/, () => "off"],
  [/^box-shadow$/, shadow],
  [/^z-index$/, layer],
  [/^((row|column)-)?gap$|^(margin|padding)(-[a-z]+)*$/, spacing],
];

const judge = (d: Declaration): Verdict => RULES.find(([property]) => property.test(d.property))?.[1](d.value, d.file) ?? "ok";

const judgeOne = (css: string, file = "x.css"): Verdict[] => declarationsOf(file, `a { ${css} }`).map(judge);

const ALL = Object.entries(SHEETS).flatMap(([file, css]) => declarationsOf(file.replace("./", ""), css));

const line = (d: Declaration): string => `${d.file} | ${d.property} | ${d.value}`;

describe("the design scale", () => {
  it("reads every stylesheet and every checked property", () => {
    expect(Object.keys(SHEETS).length).toBeGreaterThan(15);
    expect(ALL.length).toBeGreaterThan(4000);
    ["font-size", "font", "letter-spacing", "border-radius", "transition", "animation", "box-shadow", "z-index", "gap", "margin", "padding"].forEach((property) => {
      expect([property, ALL.some((d) => d.property === property)]).toEqual([property, true]);
    });
    expect(declarationsOf("x.css", "@media (hover: hover) { a:hover { color: red; gap: 3px } } /* gap: 5px; */")).toEqual([
      { file: "x.css", property: "color", value: "red" },
      { file: "x.css", property: "gap", value: "3px" },
    ]);
  });

  it.each([
    ["font-size: 12.2px", "off"],
    ["font-size: 12px", "literal"],
    ["font-size: var(--fs-body)", "ok"],
    ["font: 600 15px/1 var(--mono)", "off"],
    ["font: 600 12px/1 var(--mono)", "literal"],
    ["font: 600 var(--fs-body)/1 var(--mono)", "ok"],
    ["letter-spacing: 0.12em", "off"],
    ["letter-spacing: .1em", "literal"],
    ["letter-spacing: 0", "ok"],
    ["letter-spacing: normal", "ok"],
    ["border-radius: 5px", "off"],
    ["border-radius: 999px", "literal"],
    ["border-radius: var(--r-capsule)", "ok"],
    ["border-top-left-radius: 50%", "literal"],
    ["border-radius: 0 6px 6px 0", "literal"],
    ["border-radius: calc(var(--r-control) - 1px) 0 0 var(--r-control)", "ok"],
    ["border-radius: calc(var(--r-control) - 2px)", "off"],
    ["transition: color 0.2s ease-out", "off"],
    ["transition: color 0.12s ease", "off"],
    ["transition: color 120ms ease-out", "literal"],
    ["transition: color var(--t-fast), opacity 0.15s ease-out", "literal"],
    ["transition: color var(--t-fast), opacity var(--t-reveal)", "ok"],
    ["transition-duration: 0.12s", "off"],
    ["animation: breathe-cyan 2s ease-in-out infinite", "off"],
    ["animation: breathe-cyan 3s ease-in-out infinite", "literal"],
    ["box-shadow: 0 0 2px red, 0 16px 40px rgba(var(--shadow-rgb), .5)", "literal"],
    ["box-shadow: var(--e-pop)", "ok"],
    ["z-index: 41", "off"],
    ["z-index: 40", "literal"],
    ["z-index: 2", "ok"],
    ["z-index: 3", "off"],
    ["gap: 5px", "off"],
    ["margin: 0 -7px", "off"],
    ["margin: -6px auto 0 1px", "ok"],
    ["padding: 7px 16px", "ok"],
    ["padding: 8px 16px 32px", "ok"],
    ["margin-top: 36px", "off"],
    ["padding: 7px 14px", "off"],
    ["padding-top: calc(20px + env(safe-area-inset-top))", "ok"],
    ["padding-top: calc(21px + env(safe-area-inset-top))", "off"],
    ["padding-inline: var(--sp-12) 10%", "ok"],
  ] as const)("judges %s as %s", (css, verdict) => {
    expect(judgeOne(css)).toEqual([verdict]);
  });

  it("allows the local stacking values only in the sheets that name them, and names no value a sheet does not write", () => {
    expect([judgeOne("z-index: 7", "timeline.css"), judgeOne("z-index: 7", "shell.css"), judgeOne("z-index: 5", "timeline.css")]).toEqual([["ok"], ["off"], ["off"]]);
    const written = new Set(ALL.filter((d) => d.property === "z-index").map((d) => `${d.file} ${d.value}`));
    expect(Object.entries(LOCAL_STACKING).flatMap(([file, values]) => values.map((v) => `${file} ${v}`)).filter((key) => !written.has(key))).toEqual([]);
  });

  it("writes no literal where a token holds the value", () => {
    expect(ALL.filter((d) => judge(d) === "literal").map(line)).toEqual([]);
  });

  it("holds exactly the pinned values that are off the scale", () => {
    const counts = new Map<string, number>();
    ALL.filter((d) => judge(d) === "off").forEach((d) => counts.set(line(d), (counts.get(line(d)) ?? 0) + 1));
    expect([...counts].map(([key, count]) => `${key} | ${count}`).sort()).toEqual(PINNED.map((p) => `${line(p)} | ${p.count}`).sort());
  });
});
