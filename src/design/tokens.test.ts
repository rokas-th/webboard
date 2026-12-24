import { it, expect } from "vitest";
import tokens from "./tokens.css?raw";

const EXPECTED: readonly (readonly [string, string])[] = [
  ["--void", "#0A0A14"],
  ["--panel", "#10101E"],
  ["--panel-2", "#16162A"],
  ["--line", "#23233D"],
  ["--cyan", "#24E0FF"],
  ["--cyan-dim", "#158CA6"],
  ["--amber", "#FFB000"],
  ["--magenta", "#FF3B6B"],
  ["--text", "#C8D3E0"],
  ["--dim", "#7485A0"],
  ["--heading", "#EAF3FF"],
];

const SCALE: readonly (readonly [string, string])[] = [
  ["--fs-micro", "9px"],
  ["--fs-caption", "10px"],
  ["--fs-caption-l", "10.5px"],
  ["--fs-label", "11px"],
  ["--fs-small", "11.5px"],
  ["--fs-body", "12px"],
  ["--fs-body-l", "12.5px"],
  ["--fs-base", "13px"],
  ["--fs-title", "14px"],
  ["--fs-touch", "16px"],
  ["--fs-head", "19px"],
  ["--fs-figure", "22px"],
  ["--ls-name", "0.03em"],
  ["--ls-tag", "0.1em"],
  ["--ls-label", "0.14em"],
  ["--ls-eyebrow", "0.18em"],
  ["--r-mark", "2px"],
  ["--r-tag", "4px"],
  ["--r-control", "6px"],
  ["--r-group", "8px"],
  ["--r-dialog", "10px"],
  ["--r-sheet", "12px"],
  ["--r-round", "50%"],
  ["--r-capsule", "999px"],
  ["--sp-2", "2px"],
  ["--sp-4", "4px"],
  ["--sp-6", "6px"],
  ["--sp-8", "8px"],
  ["--sp-10", "10px"],
  ["--sp-12", "12px"],
  ["--sp-14", "14px"],
  ["--sp-16", "16px"],
  ["--sp-20", "20px"],
  ["--sp-24", "24px"],
  ["--sp-28", "28px"],
  ["--pad-button", "7px 16px"],
  ["--pad-button-s", "4px 10px"],
  ["--pad-input", "6px 9px"],
  ["--pad-chip", "2px 9px"],
  ["--pad-menu-row", "6px 12px"],
  ["--pad-toast", "9px 16px"],
  ["--pad-modal", "20px 22px 22px"],
  ["--pad-panel", "18px 20px 28px"],
  ["--bar-h", "52px"],
  ["--tap", "44px"],
  ["--t-fast", "0.12s ease-out"],
  ["--t-reveal", "150ms ease-out"],
  ["--t-sheet", "240ms cubic-bezier(0.2, 0.8, 0.2, 1)"],
  ["--t-breathe", "3s ease-in-out infinite"],
  ["--e-pop", "0 16px 40px rgba(var(--shadow-rgb), 0.5)"],
  ["--e-drag", "0 10px 28px rgba(var(--shadow-rgb), 0.5)"],
  ["--e-modal", "0 24px 64px rgba(var(--shadow-rgb), 0.55)"],
  ["--e-sheet", "0 -16px 48px rgba(var(--shadow-rgb), 0.55)"],
  ["--z-edge", "10"],
  ["--z-float", "20"],
  ["--z-drawer", "30"],
  ["--z-menu", "40"],
  ["--z-overlay", "100"],
  ["--z-over-banner", "101"],
  ["--z-drag", "200"],
  ["--z-toast", "300"],
];

const declared = new Map(
  [...tokens.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{6})\s*;/g)].map((m) => [m[1], m[2].toUpperCase()]),
);

function token(name: string): string {
  const value = declared.get(name);
  if (value === undefined) throw new Error(`tokens.css declares no ${name}`);
  return value;
}

function luminance(hex: string): number {
  const channel = (at: number): number => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

it("declares the eleven Cyberdeck tokens with their values", () => {
  expect(EXPECTED.map(([name]) => [name, declared.get(name)])).toEqual(EXPECTED);
});

it("declares the two shifted colours with Cyberdeck's values", () => {
  expect([token("--phosphor-bg"), token("--amber-lift")]).toEqual(["#0C0A04", "#FFC94D"]);
});

it("keeps --dim at 4.5:1 or more on void, panel and panel-2", () => {
  expect(contrast("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
  expect(contrast("#5A6B85", "#0A0A14")).toBeLessThan(4.5);
  expect(["--void", "--panel", "--panel-2"].map((bg) => [bg, contrast(token("--dim"), token(bg)) >= 4.5])).toEqual([
    ["--void", true],
    ["--panel", true],
    ["--panel-2", true],
  ]);
});

it("gives each of the eleven tokens a channel token with the same colour", () => {
  const channelsDeclared = new Map([...tokens.matchAll(/(--[a-z0-9-]+)-rgb\s*:\s*(\d+), (\d+), (\d+)\s*;/g)].map((m) => [m[1], [m[2], m[3], m[4]].map(Number)]));
  const fromHex = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  expect(EXPECTED.map(([name]) => [name, channelsDeclared.get(name)])).toEqual(EXPECTED.map(([name, hex]) => [name, fromHex(hex)]));
});

it("declares the type, tracking, radius, spacing, padding, layout, motion, elevation and layer tokens, and no other of their families", () => {
  const found = [...tokens.matchAll(/(--(?:(?:fs|ls|r|sp|pad|t|e|z)-[a-z0-9-]+|bar-h|tap))\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]);
  expect(found).toEqual(SCALE);
});
