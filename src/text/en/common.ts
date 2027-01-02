import type { Widen } from "../widen";
import { quoted as q } from "./words";

export const common = {
  cancel: "Cancel",
  undo: "Undo",
  redo: "Redo",
  close: "Close",
  tryAgain: "Try again",
  newItem: "New item",
  views: "Views",
  key: { ctrl: "Ctrl", shift: "Shift", alt: "Alt", space: "Space", enter: "Return", delete: "Delete", deleteMac: "Delete", escape: "Esc", backspace: "Backspace", menu: "Menu key" },
  view: { timeline: "Timeline", board: "Board", list: "List" },
  discard: { ask: "Discard unsaved changes?", unsaved: "Nothing has been saved yet.", keep: "Keep editing", discard: "Discard" },
  staleConfirm: "Nothing was changed: that confirmation was no longer current.",
  hapticsOff: (why: string): string => `${why} Haptics are off until WebBoard restarts.`,
  back: {
    saving: "WebBoard is still saving. Press Back again to leave.",
    saveFailed: (why: string): string => `WebBoard could not save everything: ${why} Press Back again to leave.`,
  },
  legal: { privacy: "Privacy policy", terms: "Terms of use" },
  holidays: {
    openholidays: "Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.",
    govuk: "UK bank holidays: GOV.UK, Open Government Licence v3.0.",
    opm: "US federal holidays: opm.gov.",
  },
  trashedElsewhere: (name: string, device: string): string => `${q(name)} was moved to the Trash on ${device}. Restore it from the Trash.`,
  unreadable: {
    view: "Saved view settings could not be read; they were reset.",
    device: "Saved device settings could not be read; they were reset.",
  },
  entry: {
    emptyPlan: "No items yet. Add one with + New.",
    durationNotWhole: "A duration is a whole number of working days.",
    lagNotWhole: "Lag must be a whole number of working days.",
    dateIncomplete: "The date is not complete. Enter a day, month and year.",
    endBeforeStart: (start: string): string => `The end cannot come before the start, ${start}.`,
    endOnDayOff: (day: string): string => `${day} is not a working day. Pick a working day for the end.`,
  },
  start: {
    resetSettings: "Reset settings",
    resetSettingsNote: "Plan names and the last region are rebuilt; the old file is kept.",
    rebuildList: "Rebuild the plan list",
    rebuildListNote: "Plans on this device are listed again; trashed plans come back; the old list is kept.",
    newIdentity: "Give this device a new identity",
    newIdentityNote:
      "This device gets a new identity: its earlier changes count as those of another device, and a space it joins later lists it as a new device. Plans, the device's name and running sync stay; the damaged file is kept.",
    newShareList: "Start a new list of shared plans",
    newShareListNote:
      "Access to plans that others share with you is lost: their copies stay here, read-only, until you enter a new invitation. Plans you share stay shared. The damaged file is kept.",
    foreignFolder: (path: string): string => `A folder in WebBoard's data that WebBoard did not make: ${path}. Move it away and start again.`,
    closeFailed: (why: string): string => `WebBoard could not save everything before closing: ${why} Close the window again to quit.`,
    platform: (why: string): string => `WebBoard could not start: it could not tell which platform it runs on (${why}).`,
    theme: (why: string): string => `WebBoard could not start: its theme settings could not be loaded (${why}).`,
    glass: (why: string): string => `WebBoard could not start: it could not confirm which window glass attached (${why}).`,
    device: (why: string): string => `WebBoard could not start: its device settings could not be loaded (${why}).`,
  },
} as const;

export type CommonText = Widen<typeof common>;
