import { describe, expect, it } from "vitest";
import { COLUMN_TINT, HEAD_TINT } from "../design/theme/derive";
import { TOUCH_EDGE_OVERHANG } from "../ui/list/columnOps";
import { PICK_PAD } from "../ui/timeline/Grid";

const TOUCH = 'html:is([data-os="ios"], [data-os="android"])';

type Decls = Record<string, string>;

interface Rule {
  selector: string;
  decls: Decls;
  conditions: readonly string[];
}

interface Stop {
  stop: string;
  decls: Decls;
}

interface Sheet {
  rules: Rule[];
  frames: Map<string, Stop[]>;
}

function stripComments(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < css.length && css[i] !== quote) {
        if (css[i] === "\\") out += css[i++];
        out += css[i++];
      }
      out += css[i++] ?? "";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function blocks(src: string): Array<{ prelude: string; body: string }> {
  const out: Array<{ prelude: string; body: string }> = [];
  let prelude = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "{") {
      let depth = 1;
      const start = ++i;
      while (i < src.length && depth > 0) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") depth--;
        i++;
      }
      out.push({ prelude: prelude.trim(), body: src.slice(start, i - 1) });
      prelude = "";
      continue;
    }
    if (ch === ";" && prelude.trim().startsWith("@")) {
      prelude = "";
      i++;
      continue;
    }
    prelude += ch;
    i++;
  }
  return out;
}

function declarations(body: string): Decls {
  const decls: Decls = {};
  let depth = 0;
  let buf = "";
  const flush = () => {
    const at = buf.indexOf(":");
    if (at > 0) decls[buf.slice(0, at).trim()] = unscaled(buf.slice(at + 1).trim());
    buf = "";
  };
  for (const ch of body) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === ";" && depth === 0) {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return decls;
}

function selectorsOf(prelude: string): string[] {
  return [...prelude].reduce(
    (acc, ch) => {
      const depth = acc.depth + (ch === "(" ? 1 : ch === ")" ? -1 : 0);
      if (ch === "," && depth === 0) return { parts: [...acc.parts, ""], depth };
      return { parts: [...acc.parts.slice(0, -1), acc.parts.slice(-1).join("") + ch], depth };
    },
    { parts: [""], depth: 0 },
  ).parts;
}

function collect(src: string, conditions: readonly string[], sheet: Sheet): void {
  for (const { prelude, body } of blocks(src)) {
    if (prelude.startsWith("@keyframes")) {
      sheet.frames.set(
        prelude.slice("@keyframes".length).trim(),
        blocks(body).map((b) => ({ stop: b.prelude, decls: declarations(b.body) })),
      );
      continue;
    }
    if (prelude.startsWith("@")) {
      collect(body, [...conditions, prelude], sheet);
      continue;
    }
    const decls = declarations(body);
    for (const sel of selectorsOf(prelude)) {
      const selector = sel.trim().replace(/\s+/g, " ");
      if (selector !== "") sheet.rules.push({ selector, decls, conditions });
    }
  }
}

function parse(css: string): Sheet {
  const sheet: Sheet = { rules: [], frames: new Map() };
  collect(stripComments(css), [], sheet);
  return sheet;
}

const SHEETS: Record<string, string> = import.meta.glob(["../design/*.css", "./*.css"], { query: "?raw", import: "default", eager: true });

const SCALE = new Map([...SHEETS["../design/tokens.css"].matchAll(/(--(?:(?:fs|ls|r|pad|t|e|z)-[a-z0-9-]+|bar-h|tap))\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

function scaleValue(name: string): string {
  const value = SCALE.get(name);
  if (value === undefined) throw new Error(`tokens.css declares no ${name}`);
  return value;
}

function unscaled(value: string): string {
  return value
    .replace(/calc\(var\((--r-[a-z0-9-]+)\) - 1px\)/g, (_, name: string) => `${parseFloat(scaleValue(name)) - 1}px`)
    .replace(/var\((--(?:(?:fs|ls|r|pad|t|e|z)-[a-z0-9-]+|bar-h|tap))\)/g, (_, name: string) => scaleValue(name));
}

const RAW = Object.values(SHEETS).join("\n");

const sheet = parse(RAW);

const SOURCES: Record<string, string> = import.meta.glob("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });

const CODE = Object.entries(SOURCES)
  .filter(([name]) => !/\.test\.tsx?$/.test(name))
  .map(([, source]) => source)
  .join("\n");

const TOKENS = new Set(CODE.match(/[A-Za-z_][\w-]*/g) ?? []);

const PREFIXES = (CODE.match(/[A-Za-z][\w-]*\$\{/g) ?? []).map((m) => m.slice(0, -2)).filter((p) => p.length >= 3);

const ALLOWED: Record<string, string> = {};

function rendered(cls: string): boolean {
  if (TOKENS.has(cls)) return true;
  return PREFIXES.some((p) => cls !== p && cls.startsWith(p));
}

const styled = new Set(sheet.rules.flatMap((r) => (r.selector.match(/\.[A-Za-z][\w-]*/g) ?? []).map((c) => c.slice(1))));

describe("every class the stylesheets style", () => {
  it("reads the sources and sheets it is asserting against", () => {
    expect(Object.keys(SHEETS).sort()).toEqual(["../design/base.css", "../design/controls.css", "../design/ios.css", "../design/settings.css", "../design/shell.css", "../design/theme.css", "../design/tokens.css", "./base.css", "./board.css", "./calendar.css", "./choices.css", "./detail.css", "./filter.css", "./list.css", "./palette.css", "./panel.css", "./people.css", "./phone.css", "./pick.css", "./print-dialog.css", "./print.css", "./settings.css", "./share.css", "./sheet.css", "./shell.css", "./sync.css", "./table.css", "./timeline.css"]);
    expect(Object.keys(SOURCES).length).toBeGreaterThan(40);
    expect(CODE.length).toBeGreaterThan(100000);
    expect(styled.size).toBeGreaterThan(60);
    expect(rendered("entry-name")).toBe(true);
    expect(rendered("a-class-nothing-renders")).toBe(false);
  });

  it("is rendered by something, or named in the allowlist with a reason", () => {
    const dead = [...styled].filter((c) => !rendered(c) && ALLOWED[c] === undefined).sort();
    expect(dead).toEqual([]);
  });

  it("keeps the allowlist honest", () => {
    expect(Object.keys(ALLOWED).filter((c) => rendered(c))).toEqual([]);
  });
});

describe("the Windows scrollbars", () => {
  const on = ':where(html[data-os="windows"]) ';
  const parts = sheet.rules.filter((r) => r.selector.includes("::-webkit-scrollbar") && r.selector.includes("data-os"));
  const part = (name: string): Decls => {
    const found = parts.filter((r) => r.selector === `${on}::-webkit-scrollbar${name}`);
    expect(found).toHaveLength(1);
    return Object.assign({}, ...found.map((r) => r.decls)) as Decls;
  };

  it("are thin, without arrow buttons, in the theme's colours", () => {
    expect(part("")).toEqual({ width: "10px", height: "10px" });
    expect(part("-button")).toEqual({ display: "none" });
    expect([part("-track"), part("-corner")]).toEqual([{ background: "transparent" }, { background: "transparent" }]);
    expect(part("-thumb")).toEqual(expect.objectContaining({ background: "var(--dim)", "background-clip": "padding-box", border: "2px solid transparent" }));
    expect(part("-thumb:hover")).toEqual({ "background-color": "var(--text)" });
  });

  it("leave high contrast to the system, and any other scrollbar rule only hides one", () => {
    expect(parts.filter((r) => r.conditions[0] !== "@media (forced-colors: none)").map((r) => r.selector)).toEqual([]);
    const others = sheet.rules.filter((r) => r.selector.includes("::-webkit-scrollbar") && !parts.includes(r));
    expect(others.map((r) => r.decls)).toEqual(others.map(() => ({ display: "none" })));
  });

  it("are not switched off by a standard scrollbar property, except where a bar is hidden", () => {
    const standard = sheet.rules.flatMap((r) => ["scrollbar-width", "scrollbar-color"].flatMap((k) => (r.decls[k] === undefined ? [] : [`${r.selector} ${k}: ${r.decls[k]}`])));
    expect(standard.sort()).toEqual([".board-pages scrollbar-width: none", ".step-bar scrollbar-width: none"]);
  });
});

describe("the Cyberdeck look", () => {
  it("never scrolls the document", () => {
    ["html", "body", "#root"].forEach((sel) => {
      const own = sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0);
      expect(own.some((r) => r.decls["overflow"] === "hidden")).toBe(true);
    });
  });

  it("has no backdrop-filter, text-shadow or drop-shadow", () => {
    expect(sheet.rules.length).toBeGreaterThan(100);
    const found = sheet.rules.flatMap((r) =>
      Object.entries(r.decls).flatMap(([k, v]) => (k === "backdrop-filter" || k === "-webkit-backdrop-filter" || k === "text-shadow" || v.includes("drop-shadow(") ? [`${r.selector} { ${k}: ${v} }`] : [])),
    );
    expect(found).toEqual([]);
    expect(RAW).not.toMatch(/backdrop-filter|text-shadow|drop-shadow\(/);
  });

  it("breathes only breathe-cyan, for 3 s, and only when motion is welcome", () => {
    expect([...sheet.frames.keys()]).toEqual(["breathe-cyan"]);
    const animated = sheet.rules.filter((r) => r.decls["animation"] !== undefined || r.decls["animation-name"] !== undefined);
    animated.forEach((r) => {
      const value = r.decls["animation"] ?? "";
      expect(value.split(/\s+/)).toContain("breathe-cyan");
      expect(value.split(/\s+/)).toContain("3s");
      expect(r.conditions.some((c) => c.includes("prefers-reduced-motion: no-preference"))).toBe(true);
    });
    expect(sheet.rules.some((r) => r.decls["transition"] !== undefined)).toBe(true);
  });

  it("keeps magenta for danger", () => {
    const allowed = (sel: string): boolean => /bad|conflict|danger|magenta|aria-invalid|\.x:/.test(sel) || sel.includes(".legend .lc");
    const users = sheet.rules.filter((r) => Object.entries(r.decls).some(([k, v]) => k !== "--s-magenta" && /var\(--magenta(-rgb)?\)/.test(v)));
    expect(users.length).toBeGreaterThan(3);
    expect(users.filter((r) => !allowed(r.selector)).map((r) => r.selector)).toEqual([]);
  });

  it("keeps the iPad's Board hold targets free of text selection, the callout and browser pans, as the Timeline's are", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const hold = { "touch-action": "pan-x pan-y", "-webkit-touch-callout": "none", "-webkit-user-select": "none", "user-select": "none" };
    const timeline = decls(".bar");
    expect(Object.keys(hold).map((k) => timeline[k])).toEqual(Object.values(hold));
    [`${TOUCH} .card:not(.card-draft)`, `${TOUCH} .col-head`, `${TOUCH} .col-strip`].forEach((sel) => {
      expect([sel, decls(sel)]).toEqual([sel, expect.objectContaining(hold)]);
    });
    expect(decls(`${TOUCH} .col-head .col-rename`)).toEqual(expect.objectContaining({ "-webkit-user-select": "text", "user-select": "text" }));
  });

  it("keeps the rows that open a menu on a hold free of text selection, the callout and browser pans", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const hold = { "touch-action": "pan-x pan-y", "-webkit-touch-callout": "none", "-webkit-user-select": "none", "user-select": "none" };
    [`${TOUCH} table.list tbody tr[data-lrow]`, `${TOUCH} .tl-row`, `${TOUCH} .prow`, `${TOUCH} table.list tr.grp`, `${TOUCH} .psec-title`].forEach((sel) => {
      expect([sel, decls(sel)]).toEqual([sel, expect.objectContaining(hold)]);
    });
    expect(decls(`${TOUCH} table.list tbody tr[data-lrow] :is(input, textarea)`)).toEqual(expect.objectContaining({ "-webkit-user-select": "text", "user-select": "text" }));
  });

  it("gives the List's row handle no browser pan but on iOS, where a swipe from it scrolls until it is held, and 44 pt of width there", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls(".row-grip")).toEqual(expect.objectContaining({ "touch-action": "none", "-webkit-touch-callout": "none", "-webkit-user-select": "none", "user-select": "none" }));
    expect(decls(`${TOUCH} .row-grip`)).toEqual({ width: "44px", "touch-action": "pan-x pan-y" });
    expect(decls(".prows > li > .row-grip").width).toBe("44px");
    expect(decls(".phone-list.rows-move .prow:not(.ghost-row)")["padding-left"]).toBe("44px");
    [`${TOUCH} .sorted-note-x`, `${TOUCH} .toast-x`].forEach((sel) => expect([sel, decls(sel).width, decls(sel).height]).toEqual([sel, "44px", "44px"]));
    [`${TOUCH} .sorted-note-arrange`, `${TOUCH} .toast-offer .button-small`].forEach((sel) => expect([sel, decls(sel)["min-height"]]).toEqual([sel, "44px"]));
  });

  it("moves nothing on screen for a dragged row but its label and the line", () => {
    const moving = sheet.rules.filter((r) => /row-line|row-label|row-lifted|data-flash|sorted-note|data-insert|\.lit/.test(r.selector) && Object.keys(r.decls).some((k) => k === "transition" || k.startsWith("animation") || k === "transform"));
    expect(moving.map((r) => r.selector)).toEqual([]);
  });

  it("stacks a Board popover above its scrim: a positioned popover with the float's z-index", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const scrim = decls(".popover-scrim");
    const pop = decls(".board-float .popover");
    expect([pop["position"], Number(pop["z-index"]) > Number(scrim["z-index"])]).toEqual(["relative", true]);
  });

  it.each([".search-pop-host .popover", ".cols-pop-host .popover", ".filter-pop-host .popover"])("stacks %s above its scrim as the Board's popovers do", (sel) => {
    const decls = (s: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === s && r.conditions.length === 0).map((r) => r.decls));
    const pop = decls(sel);
    expect([pop["position"], Number(pop["z-index"]) > Number(decls(".popover-scrim")["z-index"])]).toEqual(["relative", true]);
  });

  it("gives every row, button and title of the filter a finger's height on touch", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    [".filter-row", ".filter-pop-title", ".filter-sheet .button-small", ".none-fits .button-small"].forEach((sel) => expect([sel, decls(`${TOUCH} ${sel}`)["min-height"]]).toEqual([sel, "44px"]));
    expect(decls(`${TOUCH} .tool-btn`)["height"]).toBe("44px");
  });

  it("pads the phone's filter sheet as the plan sheet", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls(".filter-sheet")["padding"], decls(".plan-sheet")["padding"]]).toEqual(["16px 20px 24px", "16px 20px 24px"]);
  });

  it("keeps Group at the right end of the List's status row with and without the count", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([".list-count", ".list-tools", ".list-count + .list-tools"].map((sel) => decls(sel)["margin-left"])).toEqual(["auto", "auto", "0"]);
  });

  it("keeps the focus ring of a popover's row inside the box that scrolls", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const [scroll, row] = [decls(".filter-scroll"), decls(".filter-pop .filter-when")];
    expect([scroll["overflow-y"], scroll["margin-left"], scroll["padding-left"]]).toEqual(["auto", "-8px", "8px"]);
    expect([row["margin-left"], row["padding"], row["width"], decls(".filter-pop .filter-when:focus-visible")["outline-offset"]]).toEqual(["-8px", "0 8px", "calc(100% + 8px)", "-2px"]);
  });

  it("keeps the Timeline's head off the filter above it, and its divider with it", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls(".tl-frame")["margin-top"], decls(".tl-frame")["position"], decls('.tl-frame > [data-pane-divider="outline"]')["top"]]).toEqual(["12px", "relative", "0"]);
  });

  it("starts the empty note of a Board column under the hint above it", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls(".col-note")["padding"], decls(".col-body")["padding"], decls(".col-note + .col-body .note")["padding"]]).toEqual(["8px 14px 0", "10px", "0 4px"]);
  });

  it("holds a name's refusal off the field in a dialog and in a sheet", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls(".view-form .sync-error")["margin"]).toBe("8px 0 0");
  });

  it("ends a name too long for a dialog's field in an ellipsis", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls(".sync-field input")["text-overflow"]).toBe("ellipsis");
  });

  it("holds the phone's filter button beside the name, and only the count at the right end", () => {
    expect(sheet.rules.filter((r) => /\.phone-filter|^\.filter-count/.test(r.selector) && r.decls["margin-left"] !== undefined).map((r) => [r.selector, r.decls["margin-left"]])).toEqual([[".filter-count", "auto"]]);
  });

  it("says itself that a theme card's preview fills the card, which older WebViews do not do for a button", () => {
    const card = Object.assign({}, ...sheet.rules.filter((r) => r.selector === ".theme-card" && r.conditions.length === 0).map((r) => r.decls)) as Decls;
    expect([card["display"], card["flex-direction"], card["align-items"]]).toEqual(["flex", "column", "stretch"]);
  });

  it("keeps the amber day-off edge on a bar that is also a conflict", () => {
    const both = sheet.rules.find((r) => r.selector === ".bar.dayoff.conflict" && r.conditions.length === 0);
    expect(both?.decls["border-left-color"]).toBe("var(--amber)");
  });

  it("lets a pointer reach a group's bar over the height of a task's bar, and draws it as thin as before", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const bar = decls(".gbar");
    expect([bar["pointer-events"], bar["height"], bar["border-width"], bar["margin-top"], bar["box-sizing"], bar["background-clip"]]).toEqual([undefined, decls(".bar")["height"], "6px 0", "-6px", "border-box", "padding-box"]);
  });

  it("anchors every absolute box to a positioned box in its pane", () => {
    const anchors: Record<string, string> = {
      ".choice-popover": ".plan-head",
      ".plan-menu-list": ".plan-menu",
      ".tl-month": ".tl-scale",
      ".tl-tick": ".tl-scale",
      ".tl-today-label": ".tl-scale",
      ".tl-row": ".tl-rows",
      ".tl-grid::after": ".tl-grid",
      ".tl-rowline": ".tl-chart",
      ".tl-off": ".tl-chart",
      ".tl-today": ".tl-chart",
      ".tl-links": ".tl-chart",
      ".bar": ".tl-chart",
      ".bar-label": ".tl-chart",
      ".gbar": ".tl-chart",
      ".ms": ".tl-chart",
      ".ghost": ".tl-chart",
      ".drop-ghost": ".tl-chart",
      ".bar .fill": ".bar",
      ".card[data-insert]::after": ".card[data-insert]",
      ".bar .h": ".bar",
      ".nub": ".bar",
      ".gbar::before": ".gbar",
      ".gbar::after": ".gbar",
      ".ms::before": ".ms",
      ".theme-pv-side": ".theme-preview",
      ".theme-pv-done": ".theme-preview",
      ".theme-pv-doing": ".theme-preview",
      ".theme-pv-held": ".theme-preview",
      ".theme-pv-today": ".theme-preview",
      ".theme-pv-danger": ".theme-preview",
      "[data-pane-divider]::before": "[data-pane-divider]",
      '.toolbar .sidebar-toggle[data-attention="true"]::after': ".toolbar .sidebar-toggle",
      [`${TOUCH} .toolbar button:not(.overlay *)::before`]: `${TOUCH} .toolbar button:not(.overlay *)`,
      [`${TOUCH} .phone-head button:not(.overlay *)::before`]: `${TOUCH} .phone-head button:not(.overlay *)`,
      [`${TOUCH} .phone-views button::before`]: `${TOUCH} .phone-views button`,
      [`${TOUCH} .phone-status button::before`]: `${TOUCH} .phone-status button`,
      [`${TOUCH} .sidebar button::before`]: `${TOUCH} .sidebar button`,
      [`${TOUCH} .sheet-head button::before`]: `${TOUCH} .sheet-head button`,
      [`${TOUCH} .modal-actions button::before`]: `${TOUCH} .modal-actions button`,
      [`${TOUCH} .modal-head button::before`]: `${TOUCH} .modal-head button`,
      [`${TOUCH} .drawer-head button::before`]: `${TOUCH} .drawer-head button`,
      ".why-drawing": ".why-chart",
      ".sheet-grabber": ".sheet",
      ".sheet-close::after": ".sheet-close",
      ".modal-close::after": ".modal-close",
      ".drawer-close::after": ".drawer-close",
      ".inspector-close::after": ".inspector-close",
      ".palette-close::after": ".palette-close",
      ".popover-close::before": ".popover-close",
      [`${TOUCH} .popover-close::after`]: `${TOUCH} .popover-close`,
      [`${TOUCH} .popover-close::before`]: `${TOUCH} .popover-close`,
      [`${TOUCH} .palette-close::before`]: `${TOUCH} .palette-close`,
      [`${TOUCH} .menu-close::after`]: `${TOUCH} .menu-close`,
      [`${TOUCH} .panel .actions button::before`]: `${TOUCH} .panel .actions button`,
      [`${TOUCH} .sync-tabs button::before`]: `${TOUCH} .sync-tabs button`,
      [`${TOUCH} .sync-buttons button::before`]: `${TOUCH} .sync-buttons button`,
      [`${TOUCH} .banner button::before`]: `${TOUCH} .banner button`,
      [`${TOUCH} .choice-banner button::before`]: `${TOUCH} .choice-banner button`,
      [`${TOUCH} .settings-row .settings-control button::before`]: `${TOUCH} .settings-row .settings-control button`,
      ".settings-count": ".settings-side",
      "table.list .sort-said": "table.list th",
      ".th-edge": "table.list th",
      ".th-edge::after": ".th-edge",
      ".th-drop": ".list-wrap",
      ".row-grip": "table.list td.item",
      ".pick-box": "table.list td.item",
      ".card > .pick-box::before": ".card > .pick-box",
      ".selbar": ".view",
      [`${TOUCH} .selbar-close::after`]: `${TOUCH} .selbar-close`,
      ".row-line": ".list-wrap",
      ".prows > li[data-insert]::after": ".prows > li",
      ".search-field .search-glass": ".search-field",
      ".search-field .search-count": ".search-field",
      ".list-edge": ".app-body",
      '.pane-edge-host[data-state="column"]': ".app-body",
      ".pane-edge": ".pane-edge-host",
      '.pane-edge[data-attention="true"]::after': ".pane-edge",
      ".switch-track::after": ".switch-track",
      ".plan-overlay-layer": ".app-body",
      ".plan-overlay-scrim": ".plan-overlay-layer",
      ".plan-overlay": ".plan-overlay-layer",
      ".inspector-overlay-layer": ".app-body",
      ".inspector-overlay-scrim": ".inspector-overlay-layer",
      ".inspector-overlay": ".inspector-overlay-layer",
      '.tl-frame > [data-pane-divider="outline"]': ".tl-frame",
      ".outline-strip": ".tl-frame",
      ".tl-over": ".tl-frame",
      ".outline-strip::before": ".outline-strip",
      ".print-paper": ".print-desk",
      ".print-bar": ".print-track",
      ".print-ms": ".print-track",
      ".print-today": ".print-table td.print-chart",
      ".print-tick": ".print-scale",
    };
    const positioned = ["relative", "absolute", "sticky"];
    const absolute = sheet.rules.filter((r) => r.decls["position"] === "absolute" && r.conditions.length === 0).map((r) => r.selector);
    expect(absolute.sort()).toEqual(Object.keys(anchors).sort());
    Object.values(anchors).forEach((anchor) => {
      expect([anchor, sheet.rules.some((r) => r.selector === anchor && positioned.includes(r.decls["position"] ?? ""))]).toEqual([anchor, true]);
    });
    expect(sheet.rules.some((r) => r.selector === ".tl-scroll" && r.decls["position"] === "relative" && r.decls["overflow"] === "auto")).toBe(true);
  });

  it("sizes the detail head's steps at 28 px and 44 pt on iOS, the position in mono and dim", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    [".detail-prev", ".detail-next", ".detail-expand"].forEach((sel) => {
      expect([sel, decls(sel)["width"], decls(sel)["height"]]).toEqual([sel, "28px", "28px"]);
      expect([sel, decls(`${TOUCH} ${sel}`)["width"], decls(`${TOUCH} ${sel}`)["height"]]).toEqual([sel, "44px", "44px"]);
    });
    expect([decls(".detail-head")["display"], decls(".detail-head")["align-items"]]).toEqual(["flex", "center"]);
    expect([decls(".mono")["font-family"], decls(".detail-pos")["color"]]).toEqual(["var(--mono)", "var(--dim)"]);
  });

  it("groups the detail head's steps in one bordered stepper pushed to the end, the kind label giving way", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const kind = decls(".detail-head .kind");
    expect([kind["flex"], kind["min-width"], kind["overflow"], kind["text-overflow"], kind["white-space"]]).toEqual(["0 1 auto", "0", "hidden", "ellipsis", "nowrap"]);
    const group = decls(".detail-stepper");
    expect([group["display"], group["align-items"], group["flex"], group["margin-inline-start"], group["border"], group["border-radius"], group["height"]]).toEqual([
      "flex",
      "stretch",
      "none",
      "auto",
      "1px solid var(--line)",
      "6px",
      undefined,
    ]);
    expect(
      [".detail-stepper .detail-prev", ".detail-stepper .detail-next"].map((sel) => [decls(sel)["width"], decls(sel)["height"], decls(sel)["border"], decls(sel)["border-radius"]]),
    ).toEqual([
      [undefined, "26px", "none", "5px 0 0 5px"],
      [undefined, "26px", "none", "0 5px 5px 0"],
    ]);
    const pos = decls(".detail-stepper .detail-pos");
    expect([pos["display"], pos["place-items"], pos["flex"], pos["min-width"], pos["padding"], pos["border-inline"], pos["text-align"]]).toEqual([
      "grid",
      "center",
      "none",
      "calc(11ch + 12px)",
      "0 6px",
      "1px solid var(--line)",
      "center",
    ]);
    expect([decls(".detail-pos")["flex"], decls(".detail-pos")["white-space"], decls(".detail-pos")["font-size"]]).toEqual([undefined, "nowrap", "11px"]);
  });

  it("splits the iOS detail head onto a second row, kind and stepper above expand and close, only below the width one row needs", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const head = decls(`${TOUCH} .detail-head`);
    expect([head["flex-wrap"], head["justify-content"], head["row-gap"]]).toEqual(["wrap", "flex-end", "0"]);
    expect(decls(`${TOUCH} .detail-head .kind`)).toEqual({ flex: "1 1 0", "max-width": "max-content" });
    expect(decls(`${TOUCH} .detail-head::after`)).toEqual({
      content: '""',
      order: "1",
      flex: "0 0 clamp(0px, calc((257px - 100%) * 999), 100%)",
      "margin-block-end": "6px",
      "margin-inline-start": "clamp(-6px, calc((257px - 100%) * 999), 0px)",
    });
    expect(decls(`${TOUCH} .detail-head:has(> .inspector-close, > .modal-close)::after`)).toEqual({
      "flex-basis": "clamp(0px, calc((313px - 100%) * 999), 100%)",
      "margin-inline-start": "clamp(-6px, calc((313px - 100%) * 999), 0px)",
    });
    expect(decls(`${TOUCH} .detail-head > button`)).toEqual({ order: "2" });
    expect(sheet.rules.filter((r) => r.selector.includes(".detail-head") && r.selector !== ".detail-head .kind" && !r.selector.startsWith(TOUCH) && r.selector !== ".detail-head").map((r) => r.selector)).toEqual([".modal-item-body > .detail > .detail-head"]);
  });

  it("sizes the item modal 720 px by 80 vh, inside the window, a column whose body scrolls, narrower on an iPad", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const m = decls(".modal.modal-item");
    expect([m["width"], m["height"], m["max-height"], m["display"], m["flex-direction"], m["overflow"]]).toEqual(["720px", "80vh", "calc(100% - 40px)", "flex", "column", "hidden"]);
    expect(decls(`${TOUCH} .modal.modal-item`)["width"]).toBe("min(720px, 100% - 48px)");
    const body = decls(".modal-item-body");
    expect([body["flex"], body["min-height"], body["overflow-y"]]).toEqual(["1 1 auto", "0", "auto"]);
  });

  it("pins the item modal's head, with its close control, to the top of the scrolling body", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls(".modal-item-body > .detail > .detail-head")).toEqual({
      position: "sticky",
      top: "0",
      "z-index": "1",
      "margin-block-end": "6px",
      "padding-block-end": "8px",
      background: "var(--panel)",
    });
    expect([decls(".modal-item-body")["scroll-padding-top"], decls(`${TOUCH} .modal-item-body`)["scroll-padding-top"]]).toEqual(["44px", "62px"]);
  });

  it("sizes the Settings modal 780 by 580 px inside the window, a sidebar of 212 px beside a main column, each scrolling on its own", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const m = decls(".modal.modal-settings");
    expect([m["display"], m["flex-direction"], m["width"], m["height"], m["max-width"], m["max-height"], m["padding"], m["overflow"]]).toEqual([
      "flex",
      "column",
      "780px",
      "580px",
      "calc(100% - 32px)",
      "calc(100% - 32px)",
      "0",
      "hidden",
    ]);
    const ios = decls(`${TOUCH} .modal.modal-settings`);
    expect([ios["width"], ios["height"]]).toEqual(["min(780px, 100% - 48px)", "min(580px, 100% - 48px)"]);
    const layout = decls(".settings-layout");
    expect([layout["display"], layout["grid-template-columns"], layout["min-height"]]).toEqual(["grid", "212px minmax(0, 1fr)", "0"]);
    expect([decls(".settings-side")["overflow-y"], decls(".settings-main")["overflow-y"], decls(".settings-side")["border-inline-end"]]).toEqual(["auto", "auto", "1px solid var(--line)"]);
    const title = decls(".settings-nav-title");
    expect([title["font-family"], title["font-size"], title["text-transform"], title["color"]]).toEqual(["var(--display)", "10px", "uppercase", "var(--amber)"]);
    const active = decls('.settings-nav-item[aria-current="page"]');
    expect([active["border-color"], active["box-shadow"], active["color"]]).toEqual(["var(--cyan-dim)", "inset 2px 0 0 var(--cyan)", "var(--heading)"]);
    expect([decls(".settings-nav-item")["min-height"], decls(`${TOUCH} .settings-nav-item`)["min-height"]]).toEqual(["30px", "44px"]);
  });

  it("holds a phone sheet at 52 % on the medium detent and full height on the large one", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls('html[data-form="phone"] .sheet[data-detent="medium"]')["height"], decls('html[data-form="phone"] .sheet[data-detent="large"]')["height"]]).toEqual(["52%", "100%"]);
    expect([decls(".sheet-actions")["display"], decls(".sheet-actions")["flex"]]).toEqual(["flex", "none"]);
  });

  it("in the low window Android's keyboard leaves, fills it with the sheet, the head at the side and the toasts in the corner", () => {
    const low = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === "@media (max-height: 280px)").map((r) => r.decls));
    const edges = "env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)";
    expect([low(".overlay.sheet-overlay")["padding"], low(`${TOUCH}[data-idiom="pad"][data-width="regular"] .overlay.sheet-overlay`)["padding"]]).toEqual([edges, edges]);
    expect(low(".sheet")).toEqual({ "flex-direction": "row", "min-height": "100%" });
    expect(low(".sheet-head")).toEqual({ display: "flex", "flex-direction": "column", "border-bottom": "none", "border-inline-end": "1px solid var(--line)" });
    expect([".sheet-grabber", ".sheet-title", ".sheet-head-end", ".sheet-close", ".sheet-start", ".sheet-actions"].map((sel) => low(sel)["display"])).toEqual(["none", "none", "none", undefined, undefined, undefined]);
    expect([low(".modal.modal-item"), low(".modal.modal-settings")]).toEqual([
      { "min-height": "100%", "max-height": "100%" },
      { "min-height": "100%", "max-height": "100%" },
    ]);
    expect([low(".toasts")["left"], low(".toasts")["transform"]]).toEqual(["auto", "none"]);
  });

  it("keeps every rule for a low window below an iPhone on its side while nothing is selected, and hides the phone's bars only where the keyboard is open", () => {
    const heights = [...new Set(sheet.rules.filter((r) => !r.selector.startsWith("html[data-selbar] ")).flatMap((r) => r.conditions.filter((c) => c.includes("height"))))];
    expect(heights.sort()).toEqual(["@media (max-height: 219px)", "@media (max-height: 280px)"]);
    expect(sheet.rules.filter((r) => r.conditions.includes("@media (max-height: 219px)")).map((r) => [r.selector, r.decls])).toEqual([
      [".phone-head:not(:has(.overlay))", { display: "none" }],
      [".phone-filter", { display: "none" }],
      [".phone-filter ~ .filter-notes", { display: "none" }],
      [".phone-status", { display: "none" }],
      [".phone-views", { display: "none" }],
      [".phone .selbar-host", { display: "none" }],
    ]);
  });

  it("lays a sheet bar out as start, a centred title that can shrink, and end", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([
      decls(".sheet-head-bar")["display"],
      decls(".sheet-head-bar")["grid-template-columns"],
      decls(".sheet-start")["justify-self"],
      decls(".sheet-head-bar .sheet-title")["text-align"],
      decls(".sheet-title")["text-overflow"],
      decls(".sheet-back")["width"],
      decls(".sheet-back")["height"],
      decls(".sheet-back")["color"],
    ]).toEqual(["grid", "minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)", "start", "center", "ellipsis", "44px", "44px", "var(--cyan)"]);
  });

  it("draws the Settings root as grouped cards on the void, with dim display titles", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([
      decls('.sheet[data-sheet="settings"] .sheet-body')["background"],
      decls(".settings-pushed")["padding"],
      decls(".settings-root")["gap"],
      decls(".settings-root-title")["font-family"],
      decls(".settings-root-title")["font-size"],
      decls(".settings-root-title")["color"],
      decls(".settings-root-card")["border"],
      decls(".settings-root-card")["border-radius"],
      decls(".settings-root-card")["background"],
      decls(".settings-root-row")["min-height"],
      decls(".settings-root-row")["border-bottom"],
      decls(".settings-root-name")["text-overflow"],
    ]).toEqual(["var(--void)", "8px 16px 32px", "24px", "var(--display)", "10.5px", "var(--dim)", "1px solid var(--line)", "12px", "var(--panel)", "46px", "1px solid var(--line)", "ellipsis"]);
    expect(decls('.sheet[data-sheet="settings"]')["height"]).toBe("100%");
  });

  it("keys no rule on an accessible name, and has no rule for the People table inside a pushed page, which only shows the list form", () => {
    expect(sheet.rules.map((r) => r.selector).filter((s) => s.includes("aria-label=") || s.includes(".settings-page .people-"))).toEqual([]);
  });

  it("draws the People list form as an inset card: 44 pt minus and grip, a magenta minus and a lime plus, cyan Add and Edit", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([
      decls(".ios-list")["border"],
      decls(".ios-list")["border-radius"],
      decls(".ios-list")["background"],
      decls(".ios-row")["min-height"],
      decls(".ios-row")["border-bottom"],
      decls(".ios-row-name")["text-overflow"],
      decls(".ios-minus")["width"],
      decls(".ios-grip")["height"],
      decls(".ios-minus .danger-disc")["width"],
      decls(".ios-minus .danger-disc")["background"],
      decls(".ios-grip")["touch-action"],
      decls(".ios-plus")["background"],
      decls(".ios-add")["color"],
      decls(".ios-add")["font-size"],
      decls(".sheet-edit")["color"],
      decls(".settings-detail-danger")["color"],
      decls(".settings-detail-danger")["border"],
    ]).toEqual(["1px solid var(--line)", "12px", "var(--panel)", "50px", "1px solid var(--line)", "ellipsis", "44px", "44px", "22px", "var(--magenta)", "none", "var(--s-lime)", "var(--cyan)", "16px", "var(--cyan)", "var(--magenta)", "1px solid rgba(var(--magenta-rgb), 0.4)"]);
  });

  it("draws the Workflow list form with a 12 px swatch, a dim display flag, an amber over-limit count, and 44 pt step-page controls", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([
      decls(".ios-row-main .swatch")["width"],
      decls(".ios-flag")["font-family"],
      decls(".ios-flag")["font-size"],
      decls(".ios-flag")["color"],
      decls(".ios-flag")["border"],
      decls(".ios-row-count.over")["color"],
      decls(".settings-detail-value.over")["color"],
      decls(".settings-detail-control .workflow-swatch")["width"],
      decls(".settings-detail-control .workflow-swatch")["height"],
      decls(".settings-detail-control .workflow-name")["min-height"],
      decls(".settings-detail-control .workflow-limit")["font-size"],
    ]).toEqual(["12px", "var(--display)", "10px", "var(--dim)", "1px solid var(--line)", "var(--amber)", "var(--amber)", "44px", "44px", "44px", "16px"]);
  });

  it("lines the summary rows with 1 px --line, 44 pt on iOS", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls(".summary-row")["border-bottom"], decls(".summary-rows")["border-top"], decls(`${TOUCH} .summary-row`)["min-height"]]).toEqual([
      "1px solid var(--line)",
      "1px solid var(--line)",
      "44px",
    ]);
    expect(decls(`${TOUCH} .inspector-close`)).toEqual({ width: "44px", height: "44px" });
  });

  it("writes the people above a shared plan's History as they are named, not as button capitals", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls("button")["text-transform"]).toBe("uppercase");
    expect(decls(".history-who button")).toEqual(expect.objectContaining({ "font-family": "var(--prose)", "font-weight": "400", "letter-spacing": "0", "text-transform": "none" }));
  });

  it("parts the two-line changes of a shared plan's History with a hairline, and leaves the plain list as it was", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(decls(".history-named").gap).toBe("0");
    expect(decls(".history-named li")).toEqual({ padding: "8px 0", "border-top": "1px solid var(--line)" });
    expect([decls(".history").gap, decls(".history li")["border-top"], decls(".history li").padding]).toEqual(["6px", undefined, undefined]);
  });

  it("clips every name to one line", () => {
    [".entry-name", ".plan-head h1", ".plan-head .plan-name-input", ".choice-row", ".tl-row .name", ".list-name", ".palette-label", ".plan-summary .summary-name"].forEach((sel) => {
      const decls = Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
      expect([sel, decls["overflow"], decls["text-overflow"], decls["white-space"]]).toEqual([sel, "hidden", "ellipsis", "nowrap"]);
    });
  });

  it("keeps a template's name and its menu in one row, 44 px wide on touch", () => {
    const decls = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([decls(".entry.entry-template")["flex-direction"], decls(".entry-template .entry-open")["min-width"], decls(".template-more")["flex"], decls(`${TOUCH} .template-more`)["min-width"]]).toEqual(["row", "0", "none", "44px"]);
    expect([decls(".templates-trouble p")["overflow-wrap"], decls(`${TOUCH} .templates-trouble .button-small`)["min-height"]]).toEqual(["anywhere", "44px"]);
  });

  it("clamps a board card title to two lines", () => {
    const decls = Object.assign({}, ...sheet.rules.filter((r) => r.selector === ".card-name" && r.conditions.length === 0).map((r) => r.decls));
    expect([decls["display"], decls["-webkit-line-clamp"], decls["-webkit-box-orient"], decls["overflow"], decls["white-space"]]).toEqual(["-webkit-box", "2", "vertical", "hidden", "normal"]);
  });

  it("sizes every control of the phone's top bar at 36 px, the held chip aside, with even 8 px gaps on iOS", () => {
    const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    [".phone-head > button:not(.chip)", ".phone-head > .plan-menu > button"].forEach((sel) => {
      const decls = of(sel);
      expect([sel, decls["height"], decls["min-width"], decls["padding-top"], decls["padding-bottom"], decls["align-items"], decls["justify-content"]]).toEqual([sel, "36px", "36px", "0", "0", "center", "center"]);
    });
    const chip = of(".phone-head > button.sync-chip.chip-compact");
    expect([chip["min-width"], chip["padding"]]).toEqual(["36px", "0"]);
    expect(of(".phone-head")["gap"]).toBe("6px");
    expect(of(`${TOUCH} .phone-head .phone-glyph`)["margin-left"]).toBe("2px");
    expect(of(`${TOUCH} .phone-head .sync-chip`)["margin"]).toBe("0 2px");
    const pushed = `${TOUCH} .phone-head > button:first-child + .sync-chip`;
    expect(of(pushed)).toEqual({ "margin-left": "auto" });
    const order = sheet.rules.map((r) => r.selector);
    expect(order.lastIndexOf(pushed)).toBeGreaterThan(order.lastIndexOf(`${TOUCH} .phone-head .sync-chip`));
  });

  it("stacks the phone's no-plan actions in one 280 px column of 44 px rows", () => {
    const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(of(".phone .empty-actions")).toEqual({ "flex-direction": "column", "align-items": "stretch", width: "min(100%, 280px)" });
    expect(of(".phone .empty-actions button")).toEqual({ "min-height": "44px" });
    expect(of(".empty-actions")["flex-direction"]).toBeUndefined();
  });

  it("sizes the shared modal at 520 px and the wide calendar modal at 600 px", () => {
    const widths = (sel: string): string[] => sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0 && r.decls["width"] !== undefined).map((r) => r.decls["width"] ?? "");
    expect(widths(".modal")).toEqual(["520px"]);
    expect(widths(".modal.modal-wide")).toEqual(["600px"]);
  });

  it("pulls the dialog head's ✕ to the leading corner with logical margins, so it follows right-to-left", () => {
    const heads = sheet.rules.filter((r) => r.selector === ".modal-head" || r.selector === `${TOUCH} .modal-head`);
    expect(heads.map((r) => [r.selector, r.decls["margin-block"], r.decls["margin-inline"], ["margin", "margin-left", "margin-right"].filter((m) => r.decls[m] !== undefined)])).toEqual([
      [".modal-head", "-6px 10px", "-10px 0", []],
      [`${TOUCH} .modal-head`, "-12px 0", "-16px 0", []],
    ]);
  });

  it("clips the panel's name inputs with an ellipsis", () => {
    [".panel .title-input", ".panel .baseline-name"].forEach((sel) => {
      const decls = Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
      expect([sel, decls["overflow"], decls["text-overflow"]]).toEqual([sel, "hidden", "ellipsis"]);
    });
  });

  it("keeps a card's group path and a month label on one line with an ellipsis, the month clipped so its label can stick", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([".card-meta .card-group", ".tl-month"].map((sel) => [sel, plain(sel)["overflow"], plain(sel)["text-overflow"], plain(sel)["white-space"]])).toEqual([
      [".card-meta .card-group", "hidden", "ellipsis", "nowrap"],
      [".tl-month", "clip", "ellipsis", "nowrap"],
    ]);
    expect([plain(".tl-month-text")["display"], plain(".tl-month-text")["position"], plain(".tl-month-text")["left"]]).toEqual(["inline-block", "sticky", "calc(var(--grid-w) + 8px)"]);
  });

  it("keeps the TODAY pill under the pinned corner and fades the chart in from the task column", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(Number(plain(".tl-today-label")["z-index"])).toBeLessThan(Number(plain(".tl-corner")["z-index"]));
    const fade = plain(".tl-grid::after");
    expect([fade["left"], fade["width"], fade["background"], fade["pointer-events"]]).toEqual(["calc(100% + 1px)", "28px", "linear-gradient(to right, var(--void), transparent)", "none"]);
  });

  it("insets the toolbar for the traffic lights only on macOS", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect(plain(".toolbar")["padding"]).toBe("0 24px");
    expect(plain(".toolbar.toolbar-mac")["padding-left"]).toBe("96px");
    expect(sheet.rules.filter((r) => r.decls["padding"]?.includes("96px") === true || r.decls["padding-left"] === "96px").map((r) => r.selector)).toEqual([".toolbar.toolbar-mac"]);
  });

  it("drops the traffic-light inset to Linux's 24 px in macOS full screen, easing over 240 ms only when motion is welcome", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const wide = (sel: string): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 1 && r.conditions[0] === "@media not all and (max-width: 1240px)").map((r) => r.decls));
    expect(plain(".toolbar.toolbar-mac.toolbar-fullscreen")["padding-left"]).toBe("24px");
    expect(wide(".toolbar.toolbar-mac")["padding-left"]).toBe("24px");
    expect(wide(".toolbar-mac.toolbar-fullscreen .toolbar-start")["padding-left"]).toBe("0");
    const eased = sheet.rules.filter((r) => r.selector.includes("toolbar-mac") && r.decls["transition"] !== undefined).map((r) => [r.selector, r.decls["transition"], r.conditions]);
    const ease = "padding-left 240ms cubic-bezier(0.2, 0.8, 0.2, 1)";
    expect(eased).toEqual([
      [".toolbar.toolbar-mac", ease, ["@media (prefers-reduced-motion: no-preference)"]],
      [".toolbar-mac .toolbar-start", ease, ["@media (prefers-reduced-motion: no-preference)"]],
    ]);
  });

  it("puts the brand first: a 22 px mark and a two-tone wordmark, hidden as a whole only in the iOS compact form", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const brand = plain(".brand");
    expect([brand["display"], brand["align-items"], brand["gap"], brand["flex-shrink"], brand["pointer-events"]]).toEqual(["flex", "center", "8px", "0", "none"]);
    const mark = plain(".brand-mark");
    expect([mark["display"], mark["width"], mark["height"]]).toEqual(["block", "22px", "22px"]);
    expect(plain(".wordmark")["color"]).toBe("var(--text)");
    const board = plain(".wordmark b");
    expect([board["color"], board["font-weight"]]).toEqual(["var(--cyan)", "600"]);
    expect(sheet.rules.filter((r) => /\.brand(?![\w-])/.test(r.selector) && r.decls["display"] === "none").map((r) => [r.selector, r.conditions])).toEqual([
      [`${TOUCH}[data-form="compact"] .brand`, []],
    ]);
    expect(sheet.rules.filter((r) => r.selector.includes(".brand-mark") && r.decls["display"] === "none")).toEqual([]);
  });

  it("draws the pane edge buttons and rails from the panes' variables and the tokens", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const hovering = (sel: string): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 1 && r.conditions[0] === "@media (hover: hover)").map((r) => r.decls));
    const fill = "color-mix(in srgb, var(--panel-2) 50%, var(--line))";
    const column = plain('.pane-edge-host[data-state="column"]');
    expect([column["position"], column["top"], column["bottom"], column["width"], column["z-index"]]).toEqual(["absolute", "0", "0", "0", "11"]);
    expect(plain('.pane-edge-host[data-pane-edge-host="list"][data-state="column"]')["left"]).toBe("var(--sidebar-w)");
    expect(plain('.pane-edge-host[data-pane-edge-host="inspector"][data-state="column"]')["right"]).toBe("var(--panel-w)");
    const rail = plain('.pane-edge-host[data-state="rail"]');
    expect([rail["flex"], rail["width"], rail["box-sizing"], rail["background"], rail["cursor"]]).toEqual(["0 0 9px", "9px", "border-box", "transparent", "pointer"]);
    const railHost = (r: Rule): boolean => {
      const last = r.selector.slice(r.selector.lastIndexOf(" ") + 1);
      return last.includes(".pane-edge-host") && last.includes('[data-state="rail"]');
    };
    expect(sheet.rules.filter((r) => railHost(r) && Object.keys(r.decls).some((k) => k.startsWith("border") || (k.startsWith("background") && r.decls[k] !== "transparent") || k === "box-shadow" || k === "outline")).map((r) => [r.selector, r.conditions])).toEqual([]);
    const button = plain(".pane-edge");
    expect([button["position"], button["top"], button["display"], button["place-items"], button["padding"], button["border"], button["color"], button["background"], button["transition"]]).toEqual([
      "absolute",
      "50%",
      "grid",
      "center",
      "0",
      "1px solid var(--line)",
      "var(--dim)",
      fill,
      "none",
    ]);
    const big = plain('.pane-edge-host[data-state="column"] .pane-edge');
    expect([big["width"], big["height"], big["margin-top"], big["border-radius"], big["box-shadow"]]).toEqual(["22px", "44px", "-22px", "6px", "0 4px 14px rgba(var(--shadow-rgb), 0.6)"]);
    expect(plain('.pane-edge-host[data-pane-edge-host="list"][data-state="column"] .pane-edge')["left"]).toBe("-11px");
    expect(plain('.pane-edge-host[data-pane-edge-host="inspector"][data-state="column"] .pane-edge')["right"]).toBe("-11px");
    expect(plain('.pane-edge-host[data-state="column"] .pane-edge svg')["width"]).toBe("10px");
    const tab = plain('.pane-edge-host[data-state="rail"] .pane-edge');
    expect([tab["width"], tab["height"], tab["margin-top"], tab["box-shadow"]]).toEqual(["15px", "36px", "-18px", "none"]);
    expect(plain('.pane-edge-host[data-state="rail"] .pane-edge svg')["width"]).toBe("9px");
    const listTab = plain('.pane-edge-host[data-pane-edge-host="list"][data-state="rail"] .pane-edge');
    expect([listTab["left"], listTab["border-left"], listTab["border-radius"]]).toEqual(["0", "0", "0 5px 5px 0"]);
    const inspectorTab = plain('.pane-edge-host[data-pane-edge-host="inspector"][data-state="rail"] .pane-edge');
    expect([inspectorTab["right"], inspectorTab["border-right"], inspectorTab["border-radius"]]).toEqual(["0", "0", "5px 0 0 5px"]);
    [".pane-edge:hover:not(:disabled)", '.pane-edge-host[data-state="rail"]:hover .pane-edge'].forEach((sel) => {
      const lit = hovering(sel);
      expect([sel, lit["color"], lit["border-color"], lit["background"]]).toEqual([sel, "var(--cyan)", "var(--cyan)", fill]);
    });
    const focus = plain(".pane-edge:focus-visible");
    expect([focus["outline"], focus["color"], focus["border-color"]]).toEqual(["none", "var(--cyan)", "var(--cyan)"]);
    const dot = plain('.pane-edge[data-attention="true"]::after');
    expect([dot["position"], dot["top"], dot["right"], dot["width"], dot["height"], dot["background"]]).toEqual(["absolute", "3px", "3px", "6px", "6px", "var(--amber)"]);
  });

  it("hides the column edge buttons at rest, shows them near the line, on focus and without hover, hides them while a divider drags, keeps a rail's tab faint at rest and whole when near, hovered, focused, drawn out, signalling, without hover or in more contrast, and fades only when motion is welcome", () => {
    const under = (sel: string, conditions: readonly string[]): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === conditions.join(" | ")).map((r) => r.decls));
    const shownOf = (d: Decls): readonly (string | undefined)[] => [d["opacity"], d["pointer-events"]];
    const COLUMN = '.pane-edge-host[data-state="column"] .pane-edge';
    expect(shownOf(under(COLUMN, []))).toEqual(["0", "none"]);
    [
      '.pane-edge-host[data-state="column"][data-near="true"] .pane-edge',
      '.pane-edge-host[data-state="column"] .pane-edge:focus-visible',
      '.pane-edge-host[data-state="column"] .pane-edge[data-focus-return="true"]',
    ].forEach((sel) => {
      expect([sel, ...shownOf(under(sel, []))]).toEqual([sel, "1", "auto"]);
    });
    const returned = under('.pane-edge[data-focus-return="true"]', []);
    expect([returned["outline"], returned["color"], returned["border-color"]]).toEqual(["none", "var(--cyan)", "var(--cyan)"]);
    expect(shownOf(under(COLUMN, ["@media not all and (hover: hover)"]))).toEqual(["1", "auto"]);
    [
      'html.sidebar-dragging .pane-edge-host[data-state="column"] .pane-edge',
      'html.inspector-dragging .pane-edge-host[data-state="column"] .pane-edge',
      'html.outline-dragging .pane-edge-host[data-state="column"] .pane-edge',
    ].forEach((sel) => {
      expect([sel, ...shownOf(under(sel, []))]).toEqual([sel, "0", "none"]);
    });
    const RAIL = '.pane-edge-host[data-state="rail"] .pane-edge';
    expect(sheet.rules.filter((r) => r.selector.includes(".pane-edge") && r.decls["opacity"] !== undefined && r.selector.includes('[data-state="rail"]')).map((r) => [r.selector, r.decls["opacity"], r.conditions])).toEqual([
      [RAIL, "0.38", []],
      ['.pane-edge-host[data-state="rail"][data-near="true"] .pane-edge', "1", []],
      ['.pane-edge-host[data-state="rail"] .pane-edge:focus-visible', "1", []],
      ['.pane-edge-host[data-state="rail"] .pane-edge[data-focus-return="true"]', "1", []],
      ['.pane-edge-host[data-state="rail"][data-drawer="open"] .pane-edge', "1", []],
      ['.pane-edge-host[data-state="rail"] .pane-edge[data-attention="true"]', "1", []],
      ['.pane-edge-host[data-state="rail"]:hover .pane-edge', "1", ["@media (hover: hover)"]],
      [RAIL, "1", ["@media not all and (hover: hover)"]],
      [RAIL, "1", ["@media (prefers-contrast: more)"]],
    ]);
    const faded = sheet.rules.filter((r) => r.selector.includes(".pane-edge") && r.decls["transition"] !== undefined).map((r) => [r.selector, r.decls["transition"], r.conditions]);
    expect(faded).toEqual([
      [".pane-edge", "none", []],
      [".pane-edge", "opacity 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out", ["@media (prefers-reduced-motion: no-preference)"]],
    ]);
  });

  it("lifts a rail above its open drawer, sets the drawers past a rail, and keeps the timeline's layers below the desk's pane edges", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const layer = plain(".plan-overlay-layer")["z-index"];
    expect([layer, plain('.pane-edge-host[data-drawer="open"]')["z-index"]]).toEqual(["30", "31"]);
    expect([plain(".plan-overlay")["left"], plain(".inspector-overlay")["right"]]).toEqual(["var(--drawer-inset)", "var(--drawer-inset)"]);
    expect(sheet.rules.filter((r) => r.decls["isolation"] !== undefined && r.selector.includes(".tl-frame")).map((r) => [r.selector, r.decls["isolation"], r.conditions])).toEqual([
      [".tl-frame", "isolate", []],
      [`${TOUCH} .tl-frame`, "auto", []],
      [".tl-frame:has(> .context-menu)", "auto", []],
    ]);
    expect([plain(".outline-strip")["z-index"], plain('.pane-edge-host[data-state="column"]')["z-index"], plain('.pane-edge-host[data-state="rail"]')["z-index"]]).toEqual(["21", "11", "11"]);
  });

  it("tightens the toolbar below 1240 px and hides the wordmark only in the compact form", () => {
    const narrow = (sel: string): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 1 && r.conditions[0] === "@media (max-width: 1240px)").map((r) => r.decls));
    expect(narrow(".toolbar")["gap"]).toBe("6px");
    expect(narrow(".toolbar > button")["padding"]).toBe("7px 10px");
    expect(narrow(".seg-modes button")["padding"]).toBe("4px 8px");
    expect(sheet.rules.filter((r) => r.selector.includes(".wordmark") && r.decls["display"] === "none").map((r) => [r.selector, r.conditions])).toEqual([
      ['html[data-form="compact"] .wordmark', []],
    ]);
  });

  it("draws every pane divider from one rule set: a 1 px line, cyan on hover, focus and drag, 8 px hit and 44 px on touch", () => {
    const under = (sel: string, conditions: readonly string[]): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === conditions.join(" | ")).map((r) => r.decls));
    const line = under("[data-pane-divider]::before", []);
    expect([line["width"], line["left"], line["background"], line["cursor"]]).toEqual(["8px", "-4px", "linear-gradient(var(--line), var(--line)) 4px 0 / 1px 100% no-repeat", "col-resize"]);
    expect(under("[data-pane-divider]", [])["flex"]).toBe("0 0 1px");
    const trailing = under('[data-pane-divider="inspector"]::before', []);
    expect([trailing["left"], trailing["background-position"]]).toEqual(["0", "0 0"]);
    ["[data-pane-divider]::before", '[data-pane-divider="inspector"]::before'].forEach((sel) => {
      const coarse = under(sel, ["@media (pointer: coarse)"]);
      expect([sel, coarse["width"], coarse["left"], coarse["background-position"]]).toEqual([sel, "44px", "-22px", "22px 0"]);
    });
    const cyan = "linear-gradient(var(--cyan), var(--cyan))";
    expect(under("[data-pane-divider]:hover::before", ["@media (hover: hover)"])["background-image"]).toBe(cyan);
    [
      "[data-pane-divider]:focus-visible::before",
      'html.sidebar-dragging [data-pane-divider="list"]::before',
      'html.inspector-dragging [data-pane-divider="inspector"]::before',
      'html.outline-dragging [data-pane-divider="outline"]::before',
    ].forEach((sel) => {
      expect([sel, under(sel, [])["background-image"]]).toEqual([sel, cyan]);
    });
    expect(sheet.rules.filter((r) => r.selector.includes("resizer")).map((r) => r.selector)).toEqual([]);
  });

  it("hides the zoom level on every iOS form and nowhere else", () => {
    const hiding = sheet.rules.filter((r) => r.selector.includes(".zoom-level") && r.decls["display"] === "none").map((r) => [r.selector, r.conditions.length]);
    expect(hiding).toEqual([[`${TOUCH} .seg-zoom .zoom-level`, 0]]);
  });

  it("gives the list drawer a 20 pt leading edge strip that leaves vertical panning to the page", () => {
    const edge = Object.assign({}, ...sheet.rules.filter((r) => r.selector === ".list-edge" && r.conditions.length === 0).map((r) => r.decls));
    expect([edge["left"], edge["top"], edge["bottom"], edge["width"], edge["touch-action"], edge["z-index"]]).toEqual(["0", "0", "0", "calc(20px + env(safe-area-inset-left))", "pan-y", "20"]);
  });

  it("tiers the outline by its own width off the phone, and collapses it to an 8 px strip with a wider hit", () => {
    const under = (sel: string, conditions: readonly string[]): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === conditions.join(" | ")).map((r) => r.decls));
    expect([under(".tl-grid", [])["container-type"], under(".tl-corner", [])["container-type"]]).toEqual(["inline-size", "inline-size"]);
    const hidden = (sel: string, query: string): string | undefined => under(sel, [query])["display"];
    expect([
      hidden('html:not([data-form="phone"]) .tl-corner .days', "@container (width < 219px)"),
      hidden('html:not([data-form="phone"]) .tl-row .days', "@container (width < 219px)"),
      hidden('html:not([data-form="phone"]) .tl-row .dot', "@container (width < 179px)"),
    ]).toEqual(["none", "none", "none"]);
    expect(sheet.rules.filter((r) => r.conditions.some((c) => c.startsWith("@container")) && !r.selector.startsWith('html:not([data-form="phone"]) '))).toEqual([]);
    const divider = under('.tl-frame > [data-pane-divider="outline"]', []);
    expect([divider["position"], divider["left"]]).toEqual(["absolute", "calc(var(--grid-w) - 1px)"]);
    expect(under('.tl-frame[data-pane-snap="outline"] > [data-pane-divider="outline"]', [])["visibility"]).toBe("hidden");
    expect(sheet.rules.filter((r) => r.selector.includes(".tl-scroll") && r.decls["margin-left"] !== undefined)).toEqual([]);
    expect([under(".tl-grid", [])["width"], under(".tl-corner", [])["width"]]).toEqual(["var(--grid-w)", "var(--grid-w)"]);
    expect(['.tl-frame[data-outline="collapsed"] .tl-month-text', '.tl-frame[data-pane-snap="outline"] .tl-month-text'].map((sel) => under(sel, [])["left"])).toEqual(["8px", "8px"]);
    const openGap = /^calc\(var\(--grid-w\) \+ (\d+(?:\.\d+)?px)\)$/.exec(under(".tl-month-text", [])["left"] ?? "");
    expect([openGap?.[1], ...['.tl-frame[data-outline="collapsed"] .tl-month-text', '.tl-frame[data-pane-snap="outline"] .tl-month-text'].map((sel) => under(sel, [])["left"])]).toEqual(Array.from({ length: 3 }, () => openGap?.[1] ?? "no gap in the open rule"));
    expect(
      ['.tl-frame[data-outline="collapsed"] .tl-grid', '.tl-frame[data-outline="collapsed"] .tl-corner', '.tl-frame[data-pane-snap="outline"] .tl-grid', '.tl-frame[data-pane-snap="outline"] .tl-corner'].map((sel) => under(sel, [])["display"]),
    ).toEqual(["none", "none", "none", "none"]);
    expect(sheet.rules.filter((r) => /\.tl-(grid|corner)\b/.test(r.selector) && r.decls["visibility"] !== undefined)).toEqual([]);
    expect(sheet.rules.filter((r) => Object.values(r.decls).some((v) => v.includes("!important")) && r.selector.includes(".tl-frame")).map((r) => r.selector)).toEqual([]);
    const strip = under(".outline-strip", []);
    expect([strip["position"], strip["left"], strip["width"]]).toEqual(["absolute", "0", "var(--grid-w)"]);
    expect(strip["z-index"]).toBe("21");
    expect([under(".outline-strip::before", [])["width"], under(".outline-strip::before", ["@media (pointer: coarse)"])["width"]]).toEqual(["28px", "44px"]);
    expect(under(".outline-collapse", [])["width"]).toBe("44px");
  });

  it("draws the collapsed outline strip with no fill and no line, its glyph faint at rest and whole on hover, focus, without hover and in more contrast", () => {
    const under = (sel: string, conditions: readonly string[]): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === conditions.join(" | ")).map((r) => r.decls));
    const strip = under(".outline-strip", []);
    expect([strip["border"], strip["border-right"], strip["background"], strip["color"], strip["opacity"]]).toEqual(["none", "1px solid transparent", "transparent", "var(--dim)", "0.38"]);
    const own = sheet.rules.filter((r) => r.selector.includes(".outline-strip") && !r.selector.includes("::before"));
    expect(
      own
        .filter((r) => Object.entries(r.decls).some(([k, v]) => (k.startsWith("background") || k.startsWith("border") || k === "box-shadow") && v !== "transparent" && v !== "none" && v !== "1px solid transparent" && v !== "0"))
        .map((r) => [r.selector, r.conditions]),
    ).toEqual([]);
    expect(sheet.rules.filter((r) => r.selector.includes(".outline-strip") && Object.keys(r.decls).some((k) => k.startsWith("outline"))).map((r) => [r.selector, r.conditions])).toEqual([]);
    expect(own.filter((r) => r.decls["opacity"] !== undefined).map((r) => [r.selector, r.decls["opacity"], r.conditions])).toEqual([
      [".outline-strip", "0.38", []],
      [".outline-strip:focus-visible", "1", []],
      [".outline-strip:hover:not(:disabled)", "1", ["@media (hover: hover)"]],
      [".outline-strip", "1", ["@media not all and (hover: hover)"]],
      [".outline-strip", "1", ["@media (prefers-contrast: more)"]],
    ]);
    expect(under(".outline-strip:hover:not(:disabled)", ["@media (hover: hover)"])["color"]).toBe("var(--cyan)");
    expect(own.filter((r) => r.decls["transition"] !== undefined).map((r) => [r.selector, r.decls["transition"], r.conditions])).toEqual([
      [".outline-strip", "opacity 150ms ease-out", ["@media (prefers-reduced-motion: no-preference)"]],
    ]);
  });

  it("fills each link arrowhead from the token its path is stroked with", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([".tl-links path", ".tl-links path.hot", ".tl-links path.bad"].map((sel) => plain(sel)["stroke"])).toEqual(["var(--cyan-dim)", "var(--cyan)", "var(--magenta)"]);
    expect([".tl-links marker path", ".tl-links marker.hot path", ".tl-links marker.bad path"].map((sel) => plain(sel)["fill"])).toEqual(["var(--cyan-dim)", "var(--cyan)", "var(--magenta)"]);
    expect(plain(".tl-links marker path")["stroke"]).toBe("none");
  });

  it("styles the converted report's list like the calendar dialog's list", () => {
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    const day = plain(".day-list");
    expect(plain(".converted-dropped")).toEqual(day);
    expect([day["list-style"], day["font-variant-numeric"]]).toEqual(["none", "tabular-nums"]);
  });

  it("tints timeline greys with --dim's channels", () => {
    const timeline = SHEETS["./timeline.css"];
    if (timeline === undefined) throw new Error("timeline.css not read");
    expect(timeline).not.toMatch(/90,\s*107,\s*133/);
    const plain = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
    expect([plain(".tl-tick.off")["color"], plain(".tl-off")["background"], plain(".ghost")["background"]]).toEqual([
      "rgba(var(--dim-rgb), 0.55)",
      "rgba(var(--dim-rgb), 0.055)",
      "rgba(var(--dim-rgb), 0.75)",
    ]);
  });

  it("lets a swipe that starts on a tray chip scroll the tray", () => {
    const chip = sheet.rules.filter((r) => r.selector === ".tray-chip" && r.decls["touch-action"] !== undefined).map((r) => [r.conditions.length, r.decls["touch-action"]]);
    expect(chip).toEqual([[0, "pan-x pan-y"]]);
  });

  const onPaper = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));

  it("hides the print sheet on screen and only the app when printing, on a landscape page (product-8)", () => {
    const under = (sel: string, media: string): Decls =>
      Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 1 && r.conditions[0] === media).map((r) => r.decls));
    expect(under(".print-sheet", "@media screen")["display"]).toBe("none");
    expect(under("#root", "@media print")["display"]).toBe("none");
    expect(under(".print-sheet", "@media print")["display"]).toBe("block");
    expect(under("body > :not(.print-sheet)", "@media print")["display"]).toBe("none");
    expect(onPaper(".print-body")["print-color-adjust"]).toBe("exact");
    const page = under("html", "@media print");
    expect([page["height"], page["overflow"], page["background"]]).toEqual(["auto", "visible", "#FFFFFF"]);
    expect(under("body", "@media print")).toEqual(page);
    expect(onPaper(".print-table thead")["display"]).toBe("table-header-group");
    expect(onPaper(".print-table tr")["break-inside"]).toBe("avoid");
    expect(onPaper(".print-table tr.print-group")["break-after"]).toBe("avoid");
    expect(SHEETS["./print.css"].replace(/\s+/g, " ")).toContain("@page { size: landscape; margin: 12mm; }");
    expect(sheet.rules.filter((r) => r.selector.startsWith(".print-sheet") && !r.conditions.some((c) => c === "@media print" || c === "@media screen"))).toEqual([]);
  });

  it("wraps names on paper, and cuts them only when asked to, but never a date (round 4)", () => {
    expect([onPaper(".print-table td.print-text")["white-space"], onPaper(".print-table td.print-text")["overflow-wrap"]]).toEqual(["normal", "anywhere"]);
    expect([onPaper(".print-one-line td.print-text")["white-space"], onPaper(".print-one-line td.print-text")["text-overflow"]]).toEqual(["nowrap", "ellipsis"]);
    expect([onPaper(".print-table td")["white-space"], onPaper(".print-table td")["overflow"]]).toEqual(["nowrap", undefined]);
  });

  it("draws print bars and the today line as borders, so they print with backgrounds off (product-8)", () => {
    const under = onPaper;
    expect([under(".print-bar")["height"], under(".print-bar")["border-top"]]).toEqual(["0", "2.6mm solid #2B6E80"]);
    expect(under(".print-bar.done")["border-top-color"]).toBe("#9DBFC7");
    expect(under(".print-today")["width"]).toBe("0");
    expect(under(".print-today")["border-left"]).toMatch(/^0\.3mm solid #/);
    expect(sheet.rules.filter((r) => [".print-table", ".print-bar", ".print-ms", ".print-today", ".print-tick", ".print-track"].some((c) => r.selector.startsWith(c)) && r.decls["background"] !== undefined)).toEqual([]);
  });
});

const PRESS = `:where(${TOUCH})`;

const IN_FLIGHT = '[aria-disabled="true"]';

const STEP_BUTTONS = ["button", ".button-primary", ".button-danger"];

const BUTTON_HOVERS = [
  ...STEP_BUTTONS.map((b) => `${b}:hover:not(:disabled, ${IN_FLIGHT})`),
  ".seg button:hover:not(:disabled)",
  ".entry:hover",
  ".entry-open:hover:not(:disabled)",
  "button.chip:hover:not(:disabled)",
  ".chip-button:hover:not(:disabled)",
  ".line-button:hover:not(:disabled)",
  ".x:hover:not(:disabled)",
  ".sync-remove.danger:hover:not(:disabled)",
  ".theme-card:hover:not(:disabled)",
  '.theme-card[aria-pressed="true"]:hover:not(:disabled)',
  ".tl-row .caret:hover",
  ".sheet-close:hover:not(:disabled)",
  ".modal-close:hover:not(:disabled)",
  ".drawer-close:hover:not(:disabled)",
  ".inspector-close:hover:not(:disabled)",
  ".popover-close:hover:not(:disabled)",
  ".palette-close:hover:not(:disabled)",
  ".menu-close:hover:not(:disabled)",
  ".pick-box:hover:not(:disabled)",
  ".selbar-close:hover:not(:disabled)",
  ".view-btn:hover:not(:disabled)",
  '.view-btn[aria-pressed="true"]:hover:not(:disabled)',
  ".cell-open:hover:not(:disabled)",
];

describe("iOS presses", () => {
  const hoverOf = (sel: string): Decls => {
    const found = sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 1 && r.conditions[0] === "@media (hover: hover)");
    expect([sel, found.length]).toEqual([sel, 1]);
    return found[0].decls;
  };

  it("never flashes the tap highlight", () => {
    expect(sheet.rules.filter((r) => r.selector === TOUCH && r.conditions.length === 0).map((r) => r.decls["-webkit-tap-highlight-color"])).toEqual(["transparent"]);
  });

  it("shows each button's hover treatment while it is pressed on iOS, at the hover rule's own specificity", () => {
    const pressed = BUTTON_HOVERS.map((sel) => {
      const active = `${PRESS} ${sel.replace(":hover", ":active")}`;
      const rules = sheet.rules.filter((r) => r.selector === active && r.conditions.length === 0);
      return [active, rules.map((r) => r.decls)];
    });
    expect(pressed).toEqual(BUTTON_HOVERS.map((sel) => [`${PRESS} ${sel.replace(":hover", ":active")}`, [hoverOf(sel)]]));
  });

  it("has a press twin for every button hover, and no other press rule", () => {
    const twins = sheet.rules.filter((r) => r.selector.includes(":active")).map((r) => r.selector);
    expect(twins.sort()).toEqual(BUTTON_HOVERS.map((sel) => `${PRESS} ${sel.replace(":hover", ":active")}`).sort());
  });

  it("presses nothing off iOS", () => {
    expect(sheet.rules.filter((r) => r.selector.includes(":active") && !r.selector.startsWith(`${PRESS} `)).map((r) => r.selector)).toEqual([]);
  });

  it("draws no focus ring on a sheet or dialog that took focus on opening, on iOS only", () => {
    const off = sheet.rules.filter((r) => r.decls["outline"] === "none" && /\.(sheet|modal)\b/.test(r.selector)).map((r) => [r.selector, r.conditions]);
    expect(off).toEqual([
      [`${TOUCH} .sheet:focus-visible`, []],
      [`${TOUCH} .modal:focus-visible`, []],
    ]);
  });

  it("renders every field on iOS at 16 px or more, so focusing one does not zoom", () => {
    const fields = sheet.rules.filter((r) => r.selector.startsWith(`${TOUCH} `) && r.decls["font-size"] !== undefined && /^(input|select|textarea)$/.test(r.selector.slice(TOUCH.length + 1)));
    expect(fields.map((r) => [r.selector, r.decls["font-size"], r.conditions])).toEqual(["input", "select", "textarea"].map((f) => [`${TOUCH} ${f}`, "max(16px, 1em) !important", []]));
  });
});

describe("a menu with a heading", () => {
  const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));

  it("stays inside the window and scrolls its rows under the title and the close button", () => {
    expect([of(".context-menu.headed")["display"], of(".context-menu.headed")["flex-direction"], of(".context-menu.headed")["max-height"]]).toEqual([
      "flex",
      "column",
      "calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
    ]);
    expect([of(".context-menu-head")["flex"], of(".context-menu-list")["min-height"], of(".context-menu-list")["overflow-y"], of(".context-menu-heading")["overflow-wrap"]]).toEqual(["none", "0", "auto", "anywhere"]);
  });

  it("has a close button of 28 px, 44 px on touch", () => {
    expect([".menu-close", `${TOUCH} .menu-close`].map((sel) => [of(sel)["width"], of(sel)["height"]])).toEqual([
      ["28px", "28px"],
      ["44px", "44px"],
    ]);
  });
});

describe("selecting several tasks", () => {
  const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
  const first = (table: string): (string | undefined)[] => [`${table} th:first-child`, `${table} tr[data-lrow] td.item`].map((sel) => of(sel)["padding-left"]);

  it("draws a faint tick box of 18 px, full once anything is selected", () => {
    expect([of(".pick-mark")["width"], of(".pick-mark")["height"], of(".pick-mark")["opacity"]]).toEqual(["18px", "18px", "0.55"]);
    expect([of(".picking .pick-mark")["opacity"], of('.pick-box[aria-checked="true"] .pick-mark')["opacity"]]).toEqual(["1", "1"]);
  });

  it("keeps the box, the grip and the name side by side, the header with them", () => {
    expect(first("table.list.rows-pick")).toEqual(["32px", "32px"]);
    expect(first("table.list.rows-move.rows-pick")).toEqual(["48px", "48px"]);
    expect([of(".pick-box")["width"], of("table.list.rows-pick .row-grip")["left"], of(".row-grip")["width"]]).toEqual(["26px", "26px", "22px"]);
    expect(first(`${TOUCH} table.list.rows-pick`)).toEqual(["44px", "44px"]);
    expect(first(`${TOUCH} table.list.rows-move.rows-pick`)).toEqual(["calc(2 * 44px)", "calc(2 * 44px)"]);
    expect([of(`${TOUCH} .pick-box`)["width"], of(`${TOUCH} table.list.rows-pick .row-grip`)["left"]]).toEqual(["44px", "44px"]);
  });

  it("puts the box of a card in a column of its own, on the line of the name, with a larger area to hit", () => {
    const board = ".cards-pick .card:not(.card-draft)";
    expect([of(board)["display"], of(board)["grid-template-columns"], of(board)["column-gap"]]).toEqual(["grid", "18px minmax(0, 1fr)", "8px"]);
    expect([".cards-pick .card-top", ".cards-pick .card-meta"].map((sel) => of(sel)["grid-column"])).toEqual(["2", "2"]);
    const box = of(".card > .pick-box");
    expect([box["position"], box["inset"], box["width"], box["height"]]).toEqual(["relative", "auto", "18px", "calc(1.55 * 12.5px)"]);
    expect([of(`${TOUCH} .card > .pick-box`)["width"], of(".card > .pick-box::before")["inset"], of(`${TOUCH} .card > .pick-box::before`)["inset"]]).toEqual(["18px", "-6px", "-13px"]);
  });

  it("puts the boxes of the outline in a column left of its rows and its heading", () => {
    const corner = ".tl-frame.rows-pick .tl-corner > span:first-child";
    expect([PICK_PAD, of(corner)["padding-left"], of(`${TOUCH} ${corner}`)["padding-left"]]).toEqual([{ desk: 32, touch: 44 }, "34px", "46px"]);
    expect([of(".pick-box")["left"], of(".pick-box")["width"], of(`${TOUCH} .pick-box`)["width"], of(".pick-box.on .pick-mark")["opacity"]]).toEqual(["0", "26px", "44px", "1"]);
  });

  it("shows the link handle of a bar picked with others on hover alone", () => {
    const shows = sheet.rules.filter((r) => r.selector.includes(".selected") && r.selector.endsWith(".nub")).map((r) => [r.selector, r.decls["opacity"] ?? r.decls["pointer-events"]]);
    expect(shows).toEqual([
      [".bar.selected:not(.picked) .nub", "1"],
      [".ms.selected:not(.picked) .nub", "1"],
      [".bar.selected:not(.picked) .nub", "auto"],
      [".ms.selected:not(.picked) .nub", "auto"],
    ]);
  });

  it("wraps the bar inside the view, and lifts the toasts and the last row clear of it", () => {
    expect([of(".view")["position"], of(".selbar")["flex-wrap"], of(".selbar")["max-width"], of(".selbar")["z-index"]]).toEqual(["relative", "wrap", "calc(100% - 20px)", "20"]);
    expect([of(".app")["padding"], of(".selbar")["bottom"]]).toEqual(["env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)", "calc(18px + var(--tray-h, 0px))"]);
    expect(of("html[data-selbar] .toasts")["bottom"]).toBe("calc(30px + env(safe-area-inset-bottom) + var(--tray-h, 0px) + var(--selbar-h))");
    const clear = "calc(30px + var(--selbar-h))";
    expect([".list-wrap", ".col-body", ".view .tl-scroll"].map((sel) => of(`html[data-selbar] ${sel}`)).map((d) => [d["padding-bottom"], d["scroll-padding-bottom"]])).toEqual([
      [clear, clear],
      [clear, clear],
      [clear, clear],
    ]);
    const low = (sel: string): (string | undefined)[] => sheet.rules.filter((r) => r.selector === sel && r.conditions.includes("@media (max-height: 280px)")).map((r) => r.decls["bottom"]);
    expect(['html[data-selbar] .toasts', 'html[data-form="phone"][data-selbar] .toasts', "html[data-tabbar][data-selbar] .toasts"].map(low)).toEqual(Array(3).fill(["calc(12px + env(safe-area-inset-bottom))"]));
  });

  it("puts the phone's bar into the page, the count and the close control on one line and five buttons of 44 px below", () => {
    const bar = of(".phone .selbar");
    expect([bar["position"], bar["max-width"], bar["border-width"], bar["border-radius"], bar["box-shadow"], of(".phone .selbar-host")["flex"]]).toEqual(["static", "none", "1px 0 0", "0", "none", "none"]);
    expect(of(".phone .selbar-count")["flex"]).toBe("1 0 calc(100% - 44px - 20px)");
    expect([of(".phone .selbar-close")["width"], of(".phone .selbar-close")["height"]]).toEqual(["44px", "44px"]);
    const buttons = of(".phone .selbar .tool-btn");
    expect([buttons["order"], buttons["flex"], buttons["height"], buttons["justify-content"]]).toEqual(["1", "1 0 auto", "44px", "center"]);
  });

  it("puts all of the phone's bar on one line where the window is wide enough for it", () => {
    const wide = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.join(" | ") === "@media (min-width: 560px)").map((r) => r.decls));
    expect([wide(".phone .selbar-count")["flex"], wide(".phone .selbar .tool-btn")["flex"], wide(".phone .selbar .tool-btn")["order"]]).toEqual(["1 1 auto", "none", "0"]);
  });

  it("gives the bar the place of the phone's filter line and tabs in a low window, and of its head in the lowest", () => {
    const low = (px: number): [string, Decls][] => sheet.rules.filter((r) => r.conditions.join(" | ") === `@media (max-height: ${px}px)` && r.selector.startsWith("html[data-selbar] .phone-")).map((r) => [r.selector, r.decls]);
    expect(low(480)).toEqual([
      ["html[data-selbar] .phone-filter", { display: "none" }],
      ["html[data-selbar] .phone-views", { display: "none" }],
    ]);
    expect(low(280)).toEqual([["html[data-selbar] .phone-head:not(:has(.overlay))", { display: "none" }]]);
  });

  it("lifts the phone's toasts over the bar and what stands below it", () => {
    expect(of('html[data-form="phone"][data-selbar] .toasts')["bottom"]).toBe("calc(26px + env(safe-area-inset-bottom) + var(--views-h, 0px) + var(--selbar-h))");
    expect(of("html[data-tabbar][data-selbar] .toasts")["bottom"]).toBe("calc(10px + var(--tabbar-h) + var(--views-h, 0px) + var(--selbar-h))");
  });

  it("keeps a toast clear of the phone's view tabs, with no more weight than the rules for the tab bar", () => {
    const at = (sel: string): number => sheet.rules.findIndex((r) => r.selector === sel && r.decls["bottom"] !== undefined);
    const phone = ':where(html[data-form="phone"]) .toasts';
    expect(of(phone)["bottom"]).toBe("calc(26px + env(safe-area-inset-bottom) + var(--views-h, 0px))");
    expect([at(".toasts") >= 0, at(".toasts") < at(phone), at(phone) < at('html[data-tabbar="bar"] .toasts')]).toEqual([true, true, true]);
  });

  it("puts an open menu of the bar over the toasts", () => {
    expect([of("html[data-selbar]:has(.selbar-host > .context-menu) .toasts")["z-index"], of(".toasts")["z-index"]]).toEqual(["20", "300"]);
  });

  it("puts the mark of a phone row left of its grip and its name", () => {
    expect([".phone-list.rows-pick .prow:not(.ghost-row)", ".phone-list.rows-move.rows-pick .prow:not(.ghost-row)"].map((sel) => of(sel)["padding-left"])).toEqual(["44px", "calc(2 * 44px)"]);
    expect([of(".prow > .pick-box")["width"], of(".phone-list.rows-pick .prows > li > .row-grip")["left"], of(".board-page .card > .pick-box")["height"]]).toEqual(["44px", "44px", "calc(1.55 * 16px)"]);
  });

  it("keeps the phone's marks narrow in its narrow outline, and gives the names the place of the days", () => {
    const corner = `${TOUCH} .phone .tl-frame.rows-pick .tl-corner > span:first-child`;
    expect([of(corner)["padding-left"], of(`${TOUCH} .phone .tl-row > .pick-box`)["width"]]).toEqual(["34px", "26px"]);
    expect([".phone .tl-frame.rows-pick .tl-corner .days", ".phone .tl-frame.rows-pick .tl-row .days"].map((sel) => of(sel)["display"])).toEqual(["none", "none"]);
  });

  it("puts the name and the count of the phone's filter line above its buttons, with no more weight than the rules that hide the line", () => {
    const narrow = sheet.rules.filter((r) => r.conditions.includes("@media (max-width: 600px)") && r.selector.includes(".phone-filter"));
    expect(narrow.map((r) => [r.selector, r.decls["display"] ?? r.decls["grid-area"]])).toEqual([
      [".phone-filter:where(:has(> .filter-count))", "grid"],
      [".phone-filter:has(> .filter-count) > .phone-filter-name", "1 / 1 / 2 / 4"],
      [".phone-filter:has(> .filter-count) > .filter-count", "1 / 4"],
    ]);
    const at = (display: string): number => sheet.rules.findIndex((r) => r.selector.endsWith(".phone-filter:where(:has(> .filter-count))") === (display === "grid") && r.selector.includes(".phone-filter") && r.decls["display"] === display);
    expect([at("flex") < at("grid"), at("grid") < at("none")]).toEqual([true, true]);
  });

  it("cuts the name of the phone's filter line first, then its changed mark, and never its buttons or its count", () => {
    const count = of(".phone-filter .filter-count");
    expect([of(".phone-filter .tool-btn")["flex"], of(".phone-filter-name")["min-width"]]).toEqual(["none", "0"]);
    expect([of(".filter-count")["flex"], count]).toEqual(["none", { "white-space": "nowrap" }]);
    expect(of(".phone-filter-name .view-name")["flex-shrink"]).toBe("1000");
    const mark = of(".phone-filter-name .view-changed");
    expect([mark["flex"], mark["min-width"], mark["overflow"], mark["text-overflow"]]).toEqual(["0 1 auto", "0", "hidden", "ellipsis"]);
  });

  it("has a close button of 28 px, 44 px on touch", () => {
    expect([".selbar-close", `${TOUCH} .selbar-close`].map((sel) => [of(sel)["width"], of(sel)["height"]])).toEqual([
      ["28px", "28px"],
      ["44px", "44px"],
    ]);
  });
});

describe("the List's open cell and notice", () => {
  const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));

  it("opens a name where its text stood, and ends a long one in an ellipsis", () => {
    expect([of("table.list td.item > .cell-edit input")["padding-left"], of("td.item > .cell-open")["padding-left"]]).toEqual(["4px", "4px"]);
    expect(of("table.list .cell-edit input")["text-overflow"]).toBe("ellipsis");
  });

  it("keeps a notice's text and buttons on one line on a phone, and gives its empty region no gap", () => {
    expect(of(".list-notice-text")["flex"]).toBe("1 1 140px");
    expect([of(".list-notice")["gap"], of(".list-notice > :empty")["margin-right"]]).toEqual(["8px 12px", "-12px"]);
  });
});

describe("the saved views", () => {
  const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));

  it("scroll sideways in one row, a long name cut and its changed mark never", () => {
    expect([of(".views-row")["overflow-x"], of(".views-row")["min-width"], of(".view-btn")["flex"], of(".view-btn")["max-width"]]).toEqual(["auto", "0", "none", "260px"]);
    [".view-btn .view-name", ".phone-filter-name .view-name"].forEach((sel) => expect([sel, of(sel)["overflow"], of(sel)["text-overflow"]]).toEqual([sel, "hidden", "ellipsis"]));
    expect([of(".view-changed")["flex"], of(".view-changed")["white-space"]]).toEqual(["none", "pre"]);
  });

  it("underline only the view that is shown, under the pointer too", () => {
    const over = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel).map((r) => r.decls));
    const [other, active] = [over(".view-btn:hover:not(:disabled)"), over('.view-btn[aria-pressed="true"]:hover:not(:disabled)')];
    expect([other["border-color"], active["border-color"], active["color"]]).toEqual(["transparent", of('.view-btn[aria-pressed="true"]')["border-bottom-color"], of('.view-btn[aria-pressed="true"]')["color"]]);
  });

  it("underline the view that is shown, and take 44 px on touch", () => {
    expect(of('.view-btn[aria-pressed="true"]')["border-bottom-color"]).toBe(of(".save-view")["color"]);
    expect([".view-btn", ".views-bar .view-more"].map((sel) => of(`${TOUCH} ${sel}`)["height"])).toEqual(["44px", "44px"]);
    expect([of(`${TOUCH} .views-trouble .button-small`)["min-height"], of(`${TOUCH} .filter-sheet .view-more`)["min-width"]]).toEqual(["44px", "44px"]);
  });
});

describe("the sentence over an empty chart", () => {
  const of = (sel: string): Decls => Object.assign({}, ...sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));

  it("lets a drop through to the chart, and stands beside the outline under the scale", () => {
    expect([of(".tl-over")["position"], of(".tl-over")["pointer-events"], of(".tl-over")["top"], of(".tl-over")["left"]]).toEqual(["absolute", "none", of(".tl-head")["height"], "var(--grid-w)"]);
    expect(Number(of(".tl-over")["z-index"])).toBeLessThan(Number(of(".tl-head")["z-index"]));
  });
});

describe("menus on Android", () => {
  const ANDROID = 'html[data-os="android"]';
  const of = (sel: string): Decls => {
    const found = sheet.rules.filter((r) => r.selector === `${ANDROID} ${sel}` && r.conditions.length === 0);
    expect([sel, found.length]).toEqual([sel, 1]);
    return found[0].decls;
  };

  it("gives every menu row 44 px and 14 px text, on Android only", () => {
    [".context-menu-row", ".plan-menu-list .choice-row"].forEach((sel) => {
      expect([sel, of(sel)["min-height"], of(sel)["font-size"]]).toEqual([sel, "44px", "14px"]);
    });
    expect(sheet.rules.filter((r) => /\.context-menu-row$|\.plan-menu-list \.choice-row$/.test(r.selector)).map((r) => r.selector)).toEqual([
      ".context-menu-row",
      `${ANDROID} .context-menu-row`,
      `${ANDROID} .plan-menu-list .choice-row`,
    ]);
  });

  it("keeps a long menu inside the window, clear of the system bars, and lets it scroll", () => {
    const menu = of(".context-menu");
    expect(menu["max-height"]).toBe("calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))");
    expect(menu["max-width"]).toBe("min(320px, 100vw - 16px - env(safe-area-inset-left) - env(safe-area-inset-right))");
    [menu, of(".plan-menu-list")].forEach((d) => expect([d["overflow-y"], d["overscroll-behavior"]]).toEqual(["auto", "contain"]));
  });

  it("wraps a row's text, since an Android row can carry a whole group name", () => {
    expect([of(".context-menu-row")["white-space"], of(".context-menu-row")["overflow-wrap"]]).toEqual(["normal", "anywhere"]);
  });
});

describe("a button whose own step is running", () => {
  it("splits a rule's selectors only at commas outside parentheses", () => {
    expect(parse("a:not(:disabled, [x]), b { color: red; }").rules.map((r) => r.selector)).toEqual(["a:not(:disabled, [x])", "b"]);
  });

  it("looks exactly like a disabled button", () => {
    const of = (sel: string): Decls[] => sheet.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls);
    expect(of(`button${IN_FLIGHT}`)).toEqual(of("button:disabled"));
    expect(of("button:disabled")).toEqual([{ opacity: "0.4", cursor: "default" }]);
  });

  it("gets no hover or press change on any button a running step can mark", () => {
    const changing = sheet.rules
      .filter((r) => /:(hover|active)/.test(r.selector) && STEP_BUTTONS.some((b) => r.selector.replace(`${PRESS} `, "").startsWith(`${b}:`)))
      .map((r) => r.selector);
    expect(changing.length).toBe(STEP_BUTTONS.length * 2);
    expect(changing.filter((sel) => !sel.endsWith(`:not(:disabled, ${IN_FLIGHT})`))).toEqual([]);
  });
});

describe("step tints on the desktop board", () => {
  const board = parse(SHEETS["./board.css"]);
  const decls = (sel: string): Decls => Object.assign({}, ...board.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
  const percent = (share: number): string => `${Math.round(share * 100)}%`;

  it("tints a step column's ground and head by exactly the theme's guarded shares", () => {
    expect(decls(".col:not(.col-nostep)")).toEqual({ background: `color-mix(in srgb, var(--step) ${percent(COLUMN_TINT)}, var(--panel))` });
    expect(decls(".col:not(.col-nostep) > .col-head")).toEqual({
      "border-radius": "7px 7px 0 0 / 6px 6px 0 0",
      background: `color-mix(in srgb, var(--step) ${percent(HEAD_TINT)}, var(--panel))`,
    });
    const shares = [...SHEETS["./board.css"].matchAll(/color-mix\(in srgb, var\(--step\) (\d+)%/g)].map((m) => `${m[1]}%`);
    expect(shares).toEqual([percent(COLUMN_TINT), percent(HEAD_TINT)]);
  });

  it("colours the count with the step, and an over-limit count keeps its colour on the plain panel", () => {
    expect(decls(".col-head > .col-count:not(.over)")).toEqual({ color: "var(--step)" });
    expect(decls(".col-head > .col-count.over")).toEqual({ background: "var(--panel)" });
    expect(decls(".col-count.over").color).toBe("var(--amber)");
  });

  it("reaches the desktop step column only: not the no-step column, a strip or a phone page", () => {
    const host = document.createElement("div");
    host.innerHTML = [
      '<div class="nnl">',
      '<section class="col"><div class="col-head"><span class="col-count">1</span><span class="col-count over">3 / 2</span></div></section>',
      '<section class="col col-nostep"><div class="col-head"><span class="col-badge">1</span></div></section>',
      '<button class="col-strip strip-done"><span class="strip-count">1</span></button>',
      "</div>",
      '<div class="page"><div class="page-head"><span class="col-count">1</span><span class="col-count over">3 / 2</span></div><div class="page-body"></div></div>',
    ].join("");
    const tints = [".col:not(.col-nostep)", ".col:not(.col-nostep) > .col-head", ".col-head > .col-count:not(.over)", ".col-head > .col-count.over"];
    const reached = (sel: string): string[] => [...host.querySelectorAll(sel)].map((el) => `${el.parentElement?.className ?? ""} > ${el.className}`);
    expect(tints.map((sel) => [sel, reached(sel)])).toEqual([
      [".col:not(.col-nostep)", ["nnl > col"]],
      [".col:not(.col-nostep) > .col-head", ["col > col-head"]],
      [".col-head > .col-count:not(.over)", ["col-head > col-count"]],
      [".col-head > .col-count.over", ["col-head > col-count over"]],
    ]);
  });
});

describe("head buttons on the desktop board", () => {
  const board = parse(SHEETS["./board.css"]);

  const PULL = ".col-head > .col-btn + .col-btn";
  const TOUCH_PULL = `${TOUCH} ${PULL}`;

  it("sets neighbouring head buttons 2 px apart by pulling each later one 6 px into the head's 8 px gap, and 8 px apart on iOS and Android", () => {
    const pulls = board.rules.filter((r) => r.selector.includes(".col-btn + .col-btn"));
    expect(pulls.map((r) => [r.selector, r.conditions, r.decls])).toEqual([
      [PULL, [], { "margin-left": "-6px" }],
      [TOUCH_PULL, [], { "margin-left": "0" }],
    ]);
    expect(board.rules.filter((r) => r.selector === ".col-head" && r.conditions.length === 0).map((r) => r.decls.gap)).toEqual(["8px"]);
    expect(board.rules.filter((r) => /col-btn$/.test(r.selector) && /margin|width|height|padding/.test(Object.keys(r.decls).join(" ")) && r.selector !== PULL && r.selector !== TOUCH_PULL).map((r) => [r.selector, r.decls.width, r.decls.height])).toEqual([
      [".col-btn", "28px", "28px"],
      [`${TOUCH} .col-btn`, "44px", "44px"],
    ]);
  });

  it("takes the pull back on iOS and Android only, and never reaches the phone page head", () => {
    const host = document.createElement("div");
    host.innerHTML = '<div class="page-head"><button class="col-btn col-add"></button><button class="col-btn col-collapse"></button></div><div class="col-head"><button class="col-btn col-add"></button><button class="col-btn col-more"></button></div>';
    document.body.append(host);
    const root = document.documentElement;
    const before = root.getAttribute("data-os");
    try {
      const reached = (os: string, sel: string): string[] => {
        root.setAttribute("data-os", os);
        return [...host.querySelectorAll(sel)].map((e) => `${e.parentElement?.className ?? ""} > ${e.className}`);
      };
      expect([reached("macos", PULL), reached("ios", PULL), reached("android", PULL)]).toEqual([["col-head > col-btn col-more"], ["col-head > col-btn col-more"], ["col-head > col-btn col-more"]]);
      expect([reached("macos", TOUCH_PULL), reached("linux", TOUCH_PULL), reached("windows", TOUCH_PULL), reached("ios", TOUCH_PULL), reached("android", TOUCH_PULL)]).toEqual([[], [], [], ["col-head > col-btn col-more"], ["col-head > col-btn col-more"]]);
    } finally {
      host.remove();
      if (before === null) root.removeAttribute("data-os");
      else root.setAttribute("data-os", before);
    }
  });
});

describe("board columns fill the lane", () => {
  const board = parse(SHEETS["./board.css"]);

  it("grows every column from a 280 px basis with a 280 px minimum, with no width and no cap", () => {
    const cols = board.rules.filter((r) => r.selector === ".col");
    expect(cols.map((r) => [r.conditions, r.decls.flex, r.decls["min-width"]])).toEqual([[[], "1 1 280px", "280px"]]);
    expect(board.rules.filter((r) => r.selector.split(",").some((s) => /(^|\s)\.col(\.|:|$)/.test(s.trim()) && !s.includes(" .col-")) && ("width" in r.decls || "max-width" in r.decls || "flex-basis" in r.decls)).map((r) => r.selector)).toEqual([]);
  });
});

describe("list column edges on iOS", () => {
  const list = parse(SHEETS["./list.css"]);
  const decls = (sel: string): Decls => Object.assign({}, ...list.rules.filter((r) => r.selector === sel && r.conditions.length === 0).map((r) => r.decls));
  const px = (v: string | undefined): number => {
    const m = /^(-?\d+)px$/.exec(v ?? "");
    if (m === null) throw new Error(`not a px length: ${String(v)}`);
    return Number(m[1]);
  };

  it("hangs an inner edge half its 44 pt past its column, and keeps the last column's edge inside it behind a head padding grown by the same overhang", () => {
    const head = decls(`${TOUCH} table.list th`);
    const edge = decls(`${TOUCH} .th-edge`);
    expect([px(edge.width), px(edge.right)]).toEqual([2 * TOUCH_EDGE_OVERHANG, -TOUCH_EDGE_OVERHANG]);
    expect(decls(`${TOUCH} table.list th:last-child .th-edge`).right).toBe("0");
    expect(decls(`${TOUCH} table.list th:last-child .th-edge::after`).right).toBe("0");
    expect(px(decls(`${TOUCH} table.list th:last-child`)["padding-right"])).toBe(px(head["padding-right"]) + TOUCH_EDGE_OVERHANG);
  });
});
