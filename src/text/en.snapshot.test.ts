import { describe, expect, it } from "vitest";
import actions from "../test/frozen/actions.json";
import board from "../test/frozen/board.json";
import calendar from "../test/frozen/calendar.json";
import choices from "../test/frozen/choices.json";
import common from "../test/frozen/common.json";
import dates from "../test/frozen/dates.json";
import errors from "../test/frozen/errors.json";
import files from "../test/frozen/files.json";
import filter from "../test/frozen/filter.json";
import importing from "../test/frozen/import.json";
import list from "../test/frozen/list.json";
import menu from "../test/frozen/menu.json";
import names from "../test/frozen/names.json";
import palette from "../test/frozen/palette.json";
import panel from "../test/frozen/panel.json";
import people from "../test/frozen/people.json";
import phone from "../test/frozen/phone.json";
import pick from "../test/frozen/pick.json";
import plans from "../test/frozen/plans.json";
import print from "../test/frozen/print.json";
import settings from "../test/frozen/settings.json";
import share from "../test/frozen/share.json";
import shell from "../test/frozen/shell.json";
import sync from "../test/frozen/sync.json";
import timeline from "../test/frozen/timeline.json";
import { spoken } from "../test/textSamples";
import { en } from "./en";

const FROZEN: Readonly<Partial<Record<keyof typeof en, Readonly<Record<string, string>>>>> = { actions, board, calendar, choices, common, dates, errors, files, filter, import: importing, list, menu, names, palette, panel, people, phone, pick, plans, print, settings, share, shell, sync, timeline };

const HERE: readonly (keyof typeof en)[] = ["language", "search"];

const HISTORY = "actions.label.";

describe("the English texts", () => {
  it.each(Object.entries(FROZEN))("of %s keep every word", (area, frozen) => {
    const said = Object.entries(spoken(Object.fromEntries(Object.entries(en).filter(([k]) => k === area))));
    expect(Object.fromEntries(said.filter(([path]) => !path.startsWith(HISTORY)))).toEqual(frozen);
  });

  it("are frozen in every area", () => {
    expect([...Object.keys(FROZEN), ...HERE].sort()).toEqual(Object.keys(en).sort());
  });

  it("are the words WebBoard has always shown", () => {
    expect(spoken({ search: en.search })).toEqual({
      "search.search": "Search",
      "search.thisPlan": "Search this plan",
      "search.row": "Search…",
      "search.hiddenMatches": "The matches are in steps hidden on this device.",
      "search.count(0, 1)": "0 of 1",
      "search.count(1, 2)": "1 of 2",
      "search.count(2, 1234)": "2 of 1,234",
      "search.count(1234, 12345)": "1,234 of 12,345",
    });
  });

  it("say what went wrong with the saved language", () => {
    expect(spoken({ language: en.language })).toEqual({
      "language.unreadable": "The saved language could not be read; WebBoard starts in English.",
      'language.failed("storage is closed")': "WebBoard could not start: its language setting could not be loaded (storage is closed).",
      'language.kept("Disk full.")': "The language was not changed, because WebBoard could not save everything: Disk full.",
      'language.nativeKept("Disk full.")': "The menu bar and the file dialogs kept their language: Disk full.",
    });
  });
});
