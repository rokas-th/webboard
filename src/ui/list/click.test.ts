import { describe, expect, it } from "vitest";
import { howOf, NO_KEYS, type PressKeys } from "../pick/picks";
import { rowClick } from "./click";

const yes = (): boolean => true;
const no = (): boolean => false;

const CMD: PressKeys = { ...NO_KEYS, meta: true };
const CTRL: PressKeys = { ...NO_KEYS, ctrl: true };
const SHIFT: PressKeys = { ...NO_KEYS, shift: true };

describe("rowClick", () => {
  it("edits an editable cell only for a plain press outside select mode", () => {
    expect(rowClick(howOf(NO_KEYS, false, true), "name", yes)).toEqual({ k: "edit", col: "name" });
    expect(rowClick(howOf(NO_KEYS, false, false), "start", yes)).toEqual({ k: "edit", col: "start" });
  });

  it("picks with Cmd, Ctrl or Shift, and with every press in select mode, also on an editable cell", () => {
    const hows = [howOf(CMD, false, true), howOf(CTRL, false, true), howOf(SHIFT, false, true), howOf(NO_KEYS, true, true), howOf(NO_KEYS, true, false)];
    expect(hows.map((how) => rowClick(how, "name", yes))).toEqual(hows.map(() => ({ k: "pick" })));
  });

  it("only presses a row beside its editable cells", () => {
    expect(rowClick("only", null, yes)).toEqual({ k: "press" });
    expect(rowClick("only", "status", yes)).toEqual({ k: "press" });
    expect(rowClick("only", "name", no)).toEqual({ k: "press" });
  });
});
