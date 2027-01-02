import { num } from "../plural";
import type { Widen } from "../widen";
import { count, quoted as q } from "./words";

const REST = "stored on this device but cannot be opened in this version. Nothing was deleted.";

const subject = (name: string | null): string => (name === null ? "The plan" : q(name));

const object = (name: string | null): string => (name === null ? "the plan" : q(name));

export const shell = {
  toolbar: {
    settings: "Settings",
    display: "Display",
    displayOptions: "Display options",
    expandDone: "Expand the Done column",
    steps: "Steps",
    planList: "Plan list",
    planListTitle: (open: boolean, keys: string, attention: boolean): string => `${open ? "Hide" : "Show"} the plan list (${keys})${attention ? " · needs attention" : ""}`,
    inspector: "Inspector",
    inspectorTitle: (open: boolean, keys: string): string => `${open ? "Hide" : "Show"} the inspector (${keys})`,
    jumpToday: "Jump to today",
    today: "Today",
    new: "+ New",
    more: "More",
    goToday: "Go to today",
  },
  zoom: {
    title: "Zoom",
    level: { Y: "Year", Q: "Quarter", "2M": "2 months", M: "Month", "2W": "2 weeks", W: "Week", D: "Days", F: "Fit" },
    out: "Zoom out",
    outKeys: (keys: string): string => `Zoom out (${keys})`,
    in: "Zoom in",
    inKeys: (keys: string): string => `Zoom in (${keys})`,
    fitKeys: (keys: string): string => `Fit the whole plan (${keys})`,
  },
  menu: { label: "Plan menu", update: "Update from file…" },
  tray: {
    title: (shown: number | null, total: number): string => `Unscheduled · ${shown === null ? total : `${num("en", shown)} of ${num("en", total)}`}`,
    drag: "Drag one onto the timeline to give it dates.",
    tap: "Tap one to open it and give it dates.",
    allDated: "Everything has dates.",
    noneFits: "No unscheduled task fits.",
    legend: { task: "task", milestone: "milestone", late: "late", conflict: "conflict", held: "held" },
  },
  head: {
    choices: (n: number): string => `${count(n, "open choice", "open choices")} · `,
  },
  notice: { load: "Load", review: "Review" },
  resizeList: "Resize the plan list",
  resizeInspector: "Resize the inspector",
  sharedPlan: "Shared plan",
  example: "Show an example plan",
  trashed: (name: string | null): string => `Moved ${object(name)} to the Trash. Restore it from the Trash.`,
  trashedElsewhere: (name: string | null): string => `${subject(name)} was moved to the Trash on another device. Restore it from the Trash.`,
  restored: (name: string | null): string => `Restored ${object(name)} from the Trash.`,
  purge: {
    ask: (name: string | null): string => `Delete ${object(name)} forever?`,
    here: (name: string | null): string => `${subject(name)} is erased from this device. This cannot be undone.`,
    everywhere: (name: string | null): string => `${subject(name)} and its whole history are erased from the server and from every device in the space. This cannot be undone.`,
    refused: "OK",
    done: (name: string | null): string => `Deleted ${object(name)} forever.`,
  },
  reload: {
    title: "Load again from the server",
    text: "Changes this device had not sent to the server are not loaded again; the damaged files stay on this device.",
    confirm: "Load again",
    filesStay: "The plan’s files stay on this device.",
    needsConnection: "Needs a connection to the server.",
  },
  crash: { reload: "Reload", withoutPlan: "Open without the last plan" },
  fullscreen: {
    unread: (why: string): string => `Could not read the window's full-screen state: ${why}`,
    lost: (why: string): string => `WebBoard cannot follow full screen until it restarts: ${why}`,
    stop: (why: string): string => `Could not stop following the window's full-screen state: ${why}`,
  },
  earlier: (n: number | null): string => {
    if (n === null) return `Plans from an earlier version are ${REST}`;
    return n === 1 ? `1 plan from an earlier version is ${REST}` : `${n} plans from an earlier version are ${REST}`;
  },
  local: {
    tag: "this device only",
    example: "example",
    line: (n: number): string =>
      n === 1 ? "1 plan is on this device only. Move it to the space to see it on other devices." : `${n} plans are on this device only. Move them to the space to see them on other devices.`,
    moveAll: (n: number): string => (n === 1 ? "Move it" : n === 2 ? "Move both" : `Move all ${n}`),
  },
  converted: {
    title: "From a .gantt file",
    open: "Open plan",
    from: (plan: string, file: string): string => `Plan ${q(plan)} from ${file}`,
    trimmed: (where: string): string => `Spaces removed at the start or end of ${where}`,
    dropped: "Not carried over:",
  },
  update: {
    title: "Update from file",
    apply: "Apply",
    matches: "This plan already matches the file.",
    noMatch: "No item in this file matches an item of this plan, so there is nothing to update: the plan was not imported from this file, or was imported before updates were possible.",
    notesKept: "Undo brings back everything except replaced notes.",
    stale: "The plan changed since the last preview; check the changes again.",
    from: (file: string): string => `From ${file}`,
    counts: (added: number, changed: number, notInFile: number): string =>
      [`${added} added`, `${changed} changed`, ...(notInFile === 0 ? [] : [`${notInFile} not in the file (left alone)`])].join(", "),
    people: (names: readonly string[]): string => `People added: ${names.join(", ")}`,
    added: (name: string): string => `Added: ${name}`,
    back: (name: string): string => `Brought back from the Trash: ${name}`,
    field: (item: string, field: string, plan: string, file: string): string => `${item} — ${field}: ${plan} → ${file}`,
    notInFile: (names: readonly string[]): string => `Not in the file, left alone: ${names.join(", ")}`,
    notUpdated: (names: readonly string[]): string => `Not updated: ${names.join(", ")}`,
  },
  version: {
    checking: "Checking for updates…",
    current: (time: string): string => `Up to date · checked ${time}`,
    unpublished: "No update is published for this platform yet",
    available: (version: string): string => `WebBoard ${version} is available`,
    install: "Install and restart",
    downloading: (version: string, percent: number | null): string => `Downloading ${version}…${percent === null ? "" : ` ${percent}%`}`,
    installing: (version: string): string => `Installing ${version}…`,
    checkFailed: (why: string): string => `Could not check for updates: ${why}`,
    installFailed: (version: string, why: string): string => `Could not install ${version}: ${why}`,
  },
  app: (version: string): string => `WebBoard ${version}`,
  firstPlan: {
    title: "No plan yet",
    what: "A plan holds your tasks, groups and milestones. You see it as a Timeline, a Board or a List.",
  },
} as const;

export type ShellText = Widen<typeof shell>;
