import type { RegionRef } from "../domain/calendar";
import type { LinkType } from "../domain/model";
import type { SideState } from "../plan/choices";
import type { SideSay } from "../plan/side";
import type { en } from "../text/en";
import type { Text } from "../text/en";
import type { UnitSay } from "../text/en/choices";
import type { SortWay } from "../text/en/list";
import type { LeftOut, Picked, SkippedBy } from "../text/en/pick";
import type { HeldSay, LinkSide } from "../text/en/panel";
import type { Invitee } from "../text/en/share";

type Say = (...a: never[]) => string;

type Takes<V> = V extends string | readonly string[] ? never : V extends Say ? V : Record<never, never> extends Samples<V> ? never : V;

export type Samples<T> = {
  readonly [K in keyof T as [Takes<T[K]>] extends [never] ? never : K]: T[K] extends (...a: infer A) => string ? readonly A[] : Samples<T[K]>;
};

const SURVEY = { k: "item", name: "Survey" } as const;
const TWO = { k: "items", n: 2 } as const;
const MAC = { id: "d1", name: "Mac", earlier: false } as const;
const NOV = { y: null, m: 11, d: 3 } as const;
const NAMES: readonly [string][] = [["Survey"]];
const COUNTS: readonly [number][] = [[0], [1], [2], [1234]];
const UPDATE_WHY: readonly [string, string][] = [["0.2.0", "Disk full."]];
const YEARS: readonly [number][] = [[2027]];
const AT_ROW: readonly [number, string][] = [[3, "Survey"]];
const CELL: readonly [number, string, string][] = [[3, "Survey", "soon"]];
const SHOWN: readonly [string][] = [["\"x\""]];
const FIELD_SHOWN: readonly [string, string][] = [["resources", "5"]];
const NAME_LISTS: readonly [readonly string[]][] = [[["Mira"]], [["Mira", "Noor"]]];
const PERSON: readonly [string][] = [["Mira"]];
const INVITEES: readonly [Invitee][] = [[{ k: "person", name: "Mira" }], [{ k: "person", name: null }], [{ k: "device", of: "Mira" }], [{ k: "device", of: null }]];
const SIDE_MAC = { k: "devices", of: [MAC] } as const;
const SIDES: readonly [SideSay][] = [
  [SIDE_MAC],
  [{ k: "devices", of: [{ ...MAC, earlier: true }, { id: "ab12cd34ef5", name: null, earlier: false }] }],
  [{ k: "action", lbl: "Renamed “Survey” to “Site survey”" }],
  [{ k: "start", item: "Survey", start: "2026-11-03", moves: 2 }],
  [{ k: "start", item: "Survey", start: null, moves: 0 }],
];
const UNITS: readonly [UnitSay][] = [
  [{ k: "item", name: "Survey" }],
  [{ k: "link", from: "Survey", to: "Dome" }],
  [{ k: "calendar" }],
  [{ k: "planName" }],
  [{ k: "change" }],
  [{ k: "defaults" }],
  [{ k: "baseline", name: "Agreed" }],
  [{ k: "baseline", name: null }],
  [{ k: "step", name: "Review" }],
  [{ k: "step", name: null }],
  [{ k: "person", name: "Mira" }],
  [{ k: "person", name: null }],
];
const KINDS: readonly LinkType[] = ["FS", "SS", "FF", "SF"];
const LINK_SIDES: readonly LinkSide[] = ["waits", "blocks"];
const LAGS: readonly number[] = [0, 1, 2, -1];
const HELD = { start: "Mon 9 Nov", from: "Survey", counted: "Fri 6 Nov", others: [] } as const;
const REGIONS: readonly [RegionRef][] = [
  [{ src: "openholidays", country: "CH", subdivision: "CH-ZH" }],
  [{ src: "openholidays", country: "CH", subdivision: null }],
  [{ src: "govuk", division: "england-and-wales" }],
  [{ src: "govuk", division: "scotland" }],
  [{ src: "govuk", division: "northern-ireland" }],
  [{ src: "opm" }],
  [{ src: "ics", url: "https://example.org/h.ics", name: "Team" }],
];
const ON_OFF: readonly [boolean][] = [[true], [false]];
const WAYS: readonly [SortWay][] = [["asc"], ["desc"]];
const MAYBE_PLAN: readonly [string | null][] = [[null], ["MESA 1.0"]];
const HOLIDAY_YEARS: readonly [readonly number[]][] = [[[2028]], [[2028, 2030]], [[2028, 2030, 2031, 2032]]];
const PICKED: readonly [Picked][] = [[{ n: 1, groups: false }], [{ n: 3, groups: false }], [{ n: 1, groups: true }], [{ n: 3, groups: true }]];
const TO_REVIEW: readonly [Picked, string][] = [
  [{ n: 1, groups: false }, "Review"],
  [{ n: 3, groups: true }, "Review"],
];
const TO_MIRA: readonly [Picked, string][] = [
  [{ n: 1, groups: false }, "Mira"],
  [{ n: 3, groups: false }, "Mira"],
];
const SHIFTS: readonly [number][] = [[1], [-1], [5], [-5]];
const DATELESS = { name: "Survey", reason: "noDates" } as const;
const DONE_LATER = { name: "Dome", reason: "milestoneStatus" } as const;
const FULL = { name: "Mast", reason: "assigneesFull" } as const;
const INSIDE = { name: "Pier", reason: "selfParent" } as const;
const GROUP = { name: "Site", reason: "group" } as const;
const LEFT_OUT: readonly [readonly LeftOut[], SkippedBy][] = [
  [[DATELESS], "step"],
  [[DONE_LATER], "step"],
  [[FULL], "assignees"],
  [[INSIDE], "step"],
  [[GROUP], "step"],
  [[GROUP], "assignees"],
  [[DATELESS, GROUP, DONE_LATER, FULL, INSIDE], "step"],
  [[DATELESS, DATELESS, GROUP, GROUP, DONE_LATER, DONE_LATER, FULL, FULL, INSIDE, INSIDE], "assignees"],
];
const STEP: readonly [string][] = [["Review"]];
const STEP_COUNTS: readonly [string, number][] = [
  ["Review", 1],
  ["Review", 3],
];
const PLAN: readonly [string][] = [["MESA 1.0"]];
const MAYBE: readonly [string | null][] = [[null], ["Survey"]];
const WHY: readonly [string][] = [["Disk full."]];
const TIME: readonly [string][] = [["09:05"]];
const DAY: readonly [string][] = [["3 Nov 2026"]];
const ERASED = { name: "MESA 1.0", elsewhere: { device: "Mac" }, unsynced: false, unread: null } as const;
const ALL_LOST = { name: null, elsewhere: { device: null }, unsynced: true, unread: "Disk full." } as const;
const OWN = { name: "MESA 1.0", elsewhere: null, unsynced: false, unread: null } as const;

export const SAMPLES: Samples<typeof en> = {
  actions: {
    label: {
      moved: [
        [SURVEY, 3],
        [{ k: "items", n: 4 }, -1],
      ],
      resized: [
        ["Survey", 1],
        ["Survey", 12],
      ],
      added: [
        ["task", "Survey"],
        ["group", "Dome"],
        ["milestone", "First light"],
      ],
      addedMany: [
        [3, "Dome"],
        [1, null],
      ],
      renamed: [["Survey", "Site survey"]],
      scheduled: [
        ["Survey", NOV],
        ["Survey", { ...NOV, y: 2027 }],
      ],
      unscheduled: [["Survey"]],
      marked: [
        ["Survey", "done"],
        ["Survey", "doing"],
        ["Survey", "todo"],
      ],
      progress: [["Survey", 40]],
      horizon: [
        ["Survey", "now"],
        ["Survey", "next"],
        ["Survey", "later"],
      ],
      changed: [["Survey"]],
      into: [
        [SURVEY, "Dome"],
        [TWO, "Dome"],
      ],
      top: [[SURVEY], [TWO]],
      reordered: [["Survey"]],
      trashed: [[SURVEY], [TWO]],
      restored: [[SURVEY], [TWO]],
      linked: [["Survey", "Dome", "FS"]],
      linkChanged: [["Survey", "Dome"]],
      unlinked: [["Survey", "Dome"]],
      calendar: [[]],
      snapped: [["Survey", { y: null, m: 3, d: 1 }]],
      earliest: [["Survey", { y: 2028, m: 3, d: 1 }]],
      shortened: [
        ["Survey", "Dome", 2],
        ["Survey", "Dome", -1],
      ],
      baselineSaved: [["Agreed"]],
      baselineRenamed: [["Agreed", "Signed"]],
      baselineRemoved: [["Agreed"]],
      planRenamed: [["MESA 1.0"]],
      created: [["MESA 1.0"]],
      example: [[]],
      copied: [["MESA 1.0"]],
      fromTemplate: [["Night run"]],
      importedTable: [[1], [5]],
      imported: [["mesa.wbx"]],
      converted: [["mesa.gantt"]],
      updated: [["mesa.gantt"]],
      duplicated: [
        ["task", "Survey", "Survey copy", 0, 0],
        ["group", "Dome", "Dome copy", 1, 0],
        ["task", "Survey", "Survey copy", 0, 1],
        ["group", "Dome", "Dome copy", 3, 2],
      ],
      stepAdded: [["Review"]],
      stepRenamed: [["Review", "Check"]],
      stepColoured: [["Review", "amber"]],
      stepReordered: [["Review"]],
      stepLimit: [
        ["Review", 3],
        ["Review", null],
      ],
      stepCompletes: [
        ["Review", true],
        ["Review", false],
      ],
      noneCompletes: [[["Done"]], [["Done", "Shipped"]]],
      stepDeleted: [
        ["Review", 0, null],
        ["Review", 0, "Now"],
        ["Review", 1, "Now"],
      ],
      toStep: [
        [SURVEY, "Review"],
        [TWO, "Review"],
      ],
      personAdded: [["Mira"]],
      personRenamed: [["Mira", "Noor"]],
      personInitials: [["Mira", "MO"]],
      personColoured: [["Mira", "violet"]],
      personReordered: [["Mira"]],
      personRemoved: [
        ["Mira", 0, null],
        ["Mira", 1, null],
        ["Mira", 2, "Noor"],
      ],
      assigned: [
        ["Mira", SURVEY],
        ["Mira", TWO],
      ],
      unassigned: [
        ["Mira", SURVEY],
        ["Mira", TWO],
      ],
      assigneesSet: [[SURVEY], [TWO]],
      defaultDur: [[1], [5]],
      defaultDated: [[true], [false]],
      defaultWho: [[null], ["Mira"]],
      defaultGroup: [[null], ["Dome"]],
      defaultStep: [[null], ["Review"]],
      pushed: [
        [0, []],
        [1, []],
        [4, []],
        [2, [{ reason: "held", name: "Dome" }]],
        [
          0,
          [
            { reason: "done", name: "Dome" },
            { reason: "doing", name: "Survey" },
            { reason: "held", name: "Paint" },
          ],
        ],
        [1, [{ reason: "doing", name: "Dome" }]],
      ],
      calendarEffect: [
        [0, 0],
        [1, 0],
        [0, 1],
        [3, 2],
      ],
      undid: [[]],
      redid: [[]],
      reverted: [[]],
      broughtBack: [[]],
      recorded: [["Renamed “A” to “B”"]],
      keptOf: [
        [[MAC], SURVEY],
        [[MAC], { k: "items", n: 3 }],
        [[MAC], { k: "calendar" }],
        [[MAC], { k: "planName" }],
        [[MAC], { k: "defaults" }],
        [[MAC], { k: "change" }],
        [[MAC], { k: "baseline", name: "Agreed" }],
        [[MAC], { k: "step", name: "Review", removed: false }],
        [[MAC], { k: "step", name: "Review", removed: true }],
        [[MAC], { k: "step", name: null, removed: true }],
        [[MAC], { k: "person", name: "Mira", removed: false }],
        [[MAC], { k: "person", name: "Mira", removed: true }],
        [[MAC], { k: "person", name: null, removed: true }],
        [[MAC], { k: "several", of: [{ k: "calendar" }, { k: "planName" }] }],
        [[{ id: "ab12cd34ef5", name: null, earlier: false }], SURVEY],
        [[MAC, { id: "d2", name: "iPhone", earlier: true }], SURVEY],
      ],
      keptChanges: [[[MAC], 2]],
      keptSo: [[[MAC]]],
      stays: [[true], [false]],
      keptWhere: [[]],
      sideStarts: [
        ["Survey", NOV, 0],
        ["Survey", NOV, 1],
        ["Survey", null, 2],
      ],
    },
    quoted: NAMES,
    items: [...COUNTS, [-1], [-2]],
    workingDays: [...COUNTS, [-1], [-2]],
    former: [["Mira"], [null]],
    unnamedDevice: [["ab12"]],
    copyName: NAMES,
    imported: [
      [1, 0],
      [5, 1],
      [5, 2],
    ],
    importedPlan: [
      ["Dome", 1, 0],
      ["Dome", 5, 1],
      ["Dome", 5, 2],
    ],
    sentence: {
      moved: COUNTS,
      settled: [
        [{ k: "calendar" }],
        [{ k: "planName" }],
        [{ k: "defaults" }],
        [{ k: "baseline", name: "Agreed" }],
        [{ k: "step", name: null, removed: true }],
        [{ k: "person", name: "Mira", removed: false }],
        [{ k: "several", of: [{ k: "calendar" }, { k: "planName" }] }],
        [{ k: "several", of: [{ k: "calendar" }, { k: "defaults" }] }],
      ],
      settledItems: [
        [SURVEY, 0],
        [SURVEY, 1],
        [TWO, 3],
      ],
    },
    kept: {
      changed: [
        [SURVEY, "Mac"],
        [{ k: "calendar" }, "Mac"],
        [{ k: "planName" }, "Mac"],
        [{ k: "defaults" }, "Mac"],
        [{ k: "link", from: "Survey", to: "Dome" }, "Mac"],
        [{ k: "baseline", name: "Agreed" }, "Mac"],
        [{ k: "step", name: "Review", removed: false }, "Mac"],
        [{ k: "step", name: "Review", removed: true }, "Mac"],
        [{ k: "step", name: null, removed: true }, "Mac"],
        [{ k: "person", name: "Mira", removed: false }, "Mac"],
        [{ k: "person", name: "Mira", removed: true }, "Mac"],
        [{ k: "person", name: null, removed: true }, "Mac"],
      ],
      trashed: [[SURVEY, "Mac"]],
      leftGroup: [
        ["Survey", "Mac"],
        ["Survey", null],
      ],
    },
    refusal: {
      loop: [[["Survey", "Dome"]]],
      closureLength: [[366]],
      movedPast: NAMES,
      stretched: NAMES,
      noDates: NAMES,
      trashed: NAMES,
      inside: [["Survey", "Dome"]],
      keptLoop: [["Dome"]],
      milestoneStatus: NAMES,
      lockedFix: [
        ["Survey", "done"],
        ["Survey", "doing"],
      ],
      heldFix: NAMES,
      doneSetProgress: NAMES,
      stepNameTaken: [["Review"]],
      defaultStepByDates: [["Later"]],
      stepNotEmpty: [
        ["Review", 1, 0],
        ["Review", 1, 1],
        ["Review", 3, 0],
        ["Review", 3, 1],
        ["Review", 3, 3],
      ],
      stepHoldsOpen: [
        ["Review", 1],
        ["Review", 3],
      ],
      personNameTaken: [["Mira"]],
      assigneesFull: NAMES,
      table: [[["first", "second"]]],
    },
    update: {
      field: { linkFrom: NAMES },
      days: COUNTS,
      percent: [[40]],
      notesReplaced: [[1], [3]],
      kindClash: [
        ["Survey", "task", "group", "mesa.gantt"],
        ["Dome", "group", "milestone", "mesa.gantt"],
      ],
      personGone: [["Survey", "mesa.gantt"]],
      refused: [["mesa.gantt", ["first", "second"]]],
      loop: [
        [
          "mesa.gantt",
          [
            { from: "Survey", to: "Dome" },
            { from: "Dome", to: "Paint" },
          ],
        ],
      ],
    },
  },
  board: {
    folded: COUNTS,
    hiddenPage: COUNTS,
    leftHere: [
      [0, true, ""],
      [1, true, "dome"],
      [2, true, ""],
      [2, false, "dome"],
      [3, true, "dome"],
    ],
    stepTab: [
      ["Review", 1, null, "step", null],
      ["Review", 3, null, "step", 2],
      ["Review", 3, 2, "step", 3],
      ["Review", 3, null, "hidden", 2],
      ["Review", 3, 1, "folded", 2],
      ["No step", 2, null, "noStep", null],
    ],
    nothingMatches: [["dome"]],
    filtered: [["dome"]],
    prefsRecord: [
      ["{}", 200],
      ["[1, 2, 3]", 4],
    ],
    hiddenDone: COUNTS,
    soon: [[1], [7]],
    overLimit: [[3]],
    overLimitInAll: [
      [1, 0],
      [5, 3],
    ],
    doneStrip: STEP_COUNTS,
    hiddenStrip: STEP_COUNTS,
    add: STEP,
    more: STEP,
    collapse: STEP,
    nameOf: STEP,
    colourTitle: STEP,
    limitTitle: STEP,
    noStepNumber: [[9]],
    draft: STEP,
    deleteEmpty: STEP,
    moveItems: [
      [1, "Review"],
      [3, "Review"],
    ],
    hiddenOfThem: COUNTS,
    completesTwice: [[["Done", "Shipped"], "Done"]],
    sameName: STEP,
    openInCompleting: [
      ["Done", 1],
      ["Done", 3],
    ],
    workflow: { deleteStep: STEP, reorder: STEP, limitOf: STEP, completes: STEP, newItems: STEP, newItemsByDates: STEP, newItemsDefault: STEP },
  },
  choices: {
    changedOn: [[[SIDE_MAC]], [[SIDE_MAC, { k: "devices", of: [{ id: "d2", name: "iPhone", earlier: false }] }]]],
    sideName: SIDES,
    side: [
      ...SIDES.map(([side]): [SideState] => [{ k: "side", side }]),
      [{ k: "stays", item: "Survey" }],
      [{ k: "movedOut", item: "Survey" }],
      [{ k: "restored", item: "Survey", side: SIDE_MAC }],
    ],
    either: [
      [
        [
          { k: "stays", item: "Survey" },
          { k: "side", side: SIDE_MAC },
        ],
      ],
    ],
    keep: SIDES,
    pickDropped: UNITS,
    conflicts: COUNTS,
    held: COUNTS,
    subject: UNITS,
    line: [[{ k: "calendar" }, "not tuned"]],
    stopped: [
      ["held", "Survey"],
      ["done", "Survey"],
      ["doing", "Survey"],
    ],
    summary: [
      [0, 0],
      [2, 0],
      [1, 1],
      [2, 3],
    ],
    outcome: [
      ["Survey", "Mon 9 Nov", "Tue 10 Nov", 1],
      ["Survey", "Mon 9 Nov", "Thu 5 Nov", -2],
      ["Survey", "Mon 9 Nov", "Mon 9 Nov", 0],
      ["Survey", null, "Mon 9 Nov", 0],
      ["Survey", "Mon 9 Nov", null, 0],
    ],
    value: {
      schedule: [
        ["3 Nov", 4, "doing"],
        ["3 Nov", 1, "done"],
        ["3 Nov", 0, "todo"],
        [null, 4, "todo"],
      ],
      place: [[null], ["Dome"]],
      references: [[[]], [["PROJ-1"]], [["PROJ-1", "PROJ-2"]]],
      link: [
        ["FS", 0],
        ["SS", 2],
        ["FF", -1],
      ],
      region: [[null], ["CH-ZH"]],
      closure: [["24–28 Dec", "Year end"]],
      dayOff: [["Away"]],
      noHolidays: [["2027"]],
      holidays: [
        ["2027", 1, "GOV.UK"],
        ["2027", 9, "OpenHolidays"],
      ],
      baseline: [[null], ["Agreed"]],
      undone: [["Renamed “Survey” to “Site survey”"]],
      step: [
        [null],
        [{ name: "Review", colour: "amber", completes: false, limit: null }],
        [{ name: "Done", colour: "lime", completes: true, limit: 3 }],
      ],
      inStep: [[null], ["Review"]],
      person: [[null], [{ name: "Mira", initials: "MO", colour: "cyan" }]],
      assigned: [
        [[], 0],
        [["Mira"], 0],
        [["Mira", "Noor"], 0],
        [["Mira", "Noor"], 1],
        [[], 2],
      ],
      defaults: [
        [{ days: 1, dated: true, who: { k: "nobody" }, group: { k: "root" }, step: { k: "firstOpen" } }],
        [{ days: 3, dated: false, who: { k: "removed" }, group: { k: "missing" }, step: { k: "removed" } }],
        [{ days: 3, dated: false, who: { k: "person", name: "Mira" }, group: { k: "in", name: "Dome" }, step: { k: "open", name: "Review" } }],
        [{ days: 3, dated: false, who: { k: "nobody" }, group: { k: "trashed", name: "Dome" }, step: { k: "completing", name: "Done" } }],
        [{ days: 3, dated: false, who: { k: "nobody" }, group: { k: "notGroup", name: "Dome" }, step: { k: "firstOpen" } }],
      ],
    },
    fix: { dayOff: [["Mon 9 Nov"]], loop: NAMES, shorten: [[2], [0], [-1]], early: NAMES, push: [["Survey", "Mon 9 Nov"]] },
  },
  calendar: {
    title: PLAN,
    impact: [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 1],
      [3, 2],
    ],
    summary: [
      [null, "Mon–Fri", 0],
      [{ src: "opm" }, "Mon–Fri", 1],
      [{ src: "opm" }, "Mon–Fri", 2],
    ],
    closure: { remove: NAMES },
    notice: {
      loading: YEARS,
      notLoaded: YEARS,
      ready: YEARS,
      changed: [
        [1, 2027],
        [3, 2027],
      ],
      retry: YEARS,
      notAvailable: YEARS,
      failed: YEARS,
      notChecked: YEARS,
      tried: [["Offline.", "2026-11-03 09:05"]],
      lastFetched: [["Offline.", "2026-11-03"]],
    },
    days: { span: [["9 Nov 2026", "4 Jan 2027"]], loading: [[2027]], notLoaded: [[2027]], tried: TIME },
    origin: { public: REGIONS.flatMap(([r]): [RegionRef, boolean][] => [[r, false], [r, true]]), optional: ON_OFF, half: ON_OFF },
    region: { name: REGIONS, now: [[null], ...REGIONS] },
  },
  dates: { day: [["Thu", "24 Dec"]] },
  print: {
    quarter: [[1], [4]],
    withYear: [["Jan", 2027]],
    dialog: { firstPage: [[1234]] },
    notKept: WHY,
    foldedLeftOut: [[1], [3]],
    printed: [
      [{ range: null, on: "23 Nov", conflicts: 0 }],
      [{ range: { from: "9 Nov", to: "4 Jan 2027" }, on: "23 Nov", conflicts: 1 }],
      [{ range: { from: "9 Nov", to: "4 Jan 2027" }, on: "23 Nov", conflicts: 2 }],
    ],
  },
  timeline: {
    noHolidays: [[2027]],
    week: [[45, 9]],
    collapse: NAMES,
    expand: NAMES,
    days: COUNTS,
    early: KINDS.map((type): [LinkType, string] => [type, "Survey"]),
    milestone: [["First light", "Mon 9 Nov"]],
    bar: [
      ["Survey", "9 Nov", "9 Nov", 1],
      ["Survey", "9 Nov", "13 Nov", 5],
    ],
    slip: [[3], [-2]],
    progress: [[40]],
    moves: COUNTS,
  },
  errors: {
    byCode: [
      ["store.io", "Disk full."],
      ["sync.rate_limited", "Too many requests. Try again in 1 minute."],
      ["share.pending", "Still cleaning up. Try again in 12 minutes."],
      ["share.rate_limited", "Too many requests."],
      ["some.thing", "Disk full."],
    ],
    store: [
      ...["first_space", "held_elsewhere", "server_unreachable", "server_error", "stale_proof", "device_removed", "link_needed", "link_choice", "unavailable", "system", "not_allowed", "network", "unverified", "platform"].map((code): [string, string] => [`licence.${code}`, "Disk full."]),
      ["sync.http", "Disk full."],
    ],
    damagedList: [["local: a record is damaged"]],
    whole: [["The plan could not be saved.", "Disk full."]],
  },
  filter: {
    valueLimit: [[30]],
    printed: [
      [[], 3, 5],
      [[["Person", ["Mira", "Noor"]], ["Dates", ["Late"]]], 1, 1234],
    ],
    button: [[0], [2]],
    personIs: PERSON,
    stepIs: [["Review"]],
    moreIs: [["Open"]],
    chosen: [[2]],
    tasks: [
      [0, 1],
      [3, 5],
      [1234, 2000],
    ],
    noMatch: NAMES,
    noMatchInFilter: NAMES,
    kept: NAMES,
    view: { saved: NAMES, deleted: NAMES, gone: NAMES, nameTooLong: [[64]], nameReserved: [["All tasks"]], nameTaken: NAMES, limit: [[20]] },
    views: { copyFailed: [["Denied"]] },
  },
  files: {
    exported: [["Survey.webboard"]],
    exportedUnread: [[1], [3]],
    imported: [
      ["MESA 1.0", 0],
      ["MESA 1.0", 1],
      ["MESA 1.0", 3],
    ],
    csv: {
      exported: [
        [1, "List.csv"],
        [3, "List.csv"],
      ],
    },
    ics: {
      exported: [
        [1, "Milestones.ics", 0],
        [3, "Milestones.ics", 1],
        [3, "Milestones.ics", 2],
      ],
    },
    truncated: [[10, 40]],
    newer: [[2]],
    damaged: WHY,
    unknownUnits: [
      [["zz:1"], null],
      [["zz:1", "zy:2"], "bad date"],
    ],
    damage: {
      headerUnreadable: WHY,
      headerLacks: [["name"]],
      version: [[0]],
      extraBytes: [[3]],
      dataUnreadable: WHY,
      parentsMissing: [[2]],
      noteNoText: [["t1"]],
      noteNoItem: [["t1"]],
    },
    listName: PLAN,
    milestonesName: PLAN,
    backupName: [["2026-11-03"]],
    backup: {
      empty: [[null], ["1 plan from an earlier version is stored on this device."]],
      made: [
        [1, "Backup.zip", 0, null, []],
        [3, "Backup.zip", 1, null, []],
        [3, "Backup.zip", 0, "1 plan from an earlier version is stored on this device.", []],
        [3, "Backup.zip", 2, "1 plan from an earlier version is stored on this device.", []],
        [1, "Backup.zip", 0, null, [{ name: "MESA 1.0", why: "Disk full." }]],
        [3, "Backup.zip", 1, "1 plan from an earlier version is stored on this device.", [{ name: "MESA 1.0", why: "Disk full." }, { name: null, why: "Disk full." }]],
      ],
      unopened: [[{ name: "MESA 1.0", why: "Disk full." }], [{ name: null, why: "Disk full." }]],
      severalUnopened: [[["MESA 1.0", "Dome"]], [["MESA 1.0", null, null]], [[null, null]]],
      unopenedLine: [[{ name: "MESA 1.0", why: "Disk full." }], [{ name: null, why: "Disk full." }]], unwritable: PLAN, nameless: PLAN, date: [[1980, 2107, "1979-12-31"]], plans: [[65535, 65536]], size: [[4294967296]] },
  },
  import: {
    dialog: {
      thisPlan: PLAN,
      guessedEncoding: [["table.csv"]],
      missing: HOLIDAY_YEARS,
      lacking: HOLIDAY_YEARS,
      closed: PLAN,
      others: [[3]],
      ready: [[4, 5]],
      confirm: [[1], [3]],
    },
    column: [[3]],
    file: { notText: [["plan.xlsx"]], tooManyRows: [[2500, 2000]], openQuote: [[7]] },
    row: {
      noName: [[3]],
      start: CELL,
      end: CELL,
      milestoneEnd: CELL,
      endWithDays: [
        [3, "Survey", "soon", 1],
        [3, "Survey", "soon", 4],
      ],
      endFirst: AT_ROW,
      endAlone: AT_ROW,
      dayOff: [[3, "Survey", "2026-11-07", "2026-11-09"]],
      outOfRange: CELL,
      days: CELL,
      tooLong: AT_ROW,
      progress: CELL,
      kind: CELL,
      extraCells: AT_ROW,
      groupDeep: [[3, "Survey", 1200, 100]],
      linkUnknown: CELL,
      linkSeveral: [[3, "Survey", "Dome", 2]],
      linkLoop: CELL,
      linkUnusable: CELL,
      tooManyPeople: AT_ROW,
      onePerson: CELL,
      personLong: CELL,
      personRemoved: CELL,
      milestoneWaits: CELL,
    },
    table: {
      headings: [[1]],
      bothOrders: [["dmy"], ["mdy"]],
      unread: NAME_LISTS,
      missingSteps: [
        [["QA"], "Review"],
        [["QA", "Ops"], "Review"],
      ],
      missingStepsOpen: NAME_LISTS,
      missingStepsRead: NAME_LISTS,
      unknownStatus: NAME_LISTS,
      sameGroups: [["Site › Pier", 2]],
      newPeopleHere: NAME_LISTS,
      newPeople: NAME_LISTS,
    },
    gantt: {
      at: [["Task 3", "is a group"]],
      task: [[3]],
      namedTask: [[3, "Survey"]],
      subtask: [[0, 3]],
      entry: [["3"]],
      info: [["Task 3"]],
      inZone: [["Task 3: StartDate", "Europe/Zurich"]],
      timeIn: [["Europe/Zurich"]],
      notUtf8: WHY,
      notJson: WHY,
      topField: [["extra"]],
      advancedField: [["extra"]],
      refused: [[["one", "two"]]],
      idTwice: [[3]],
      lacks: [["The time in Europe/Zurich", "year"]],
      notInstant: [["Task 3: StartDate", "5"]],
      notTime: [["Task 3: StartDate", "5"]],
      offset: [["60", "Europe/Zurich", -60]],
      idRenamed: [["7", ["Mira", "Noor"]]],
      nameShared: [
        ["Mira", ["7", "8"], false],
        ["Mira", ["7", "8"], true],
      ],
      peopleClash: [
        ["Mira", "MIRA", null],
        ["Mira", "MIRA", ["Mira ", "MIRA"]],
      ],
      why: {
        notObject: SHOWN,
        notList: FIELD_SHOWN,
        notText: FIELD_SHOWN,
        notWhole: [
          ["TaskID", 0, null, "-1"],
          ["Progress", 0, 100, "101"],
        ],
        notName: FIELD_SHOWN,
        notPersonName: FIELD_SHOWN,
        notId: FIELD_SHOWN,
        blank: SHOWN,
        unknownField: SHOWN,
        notZone: SHOWN,
        noCharacter: [["&#0;"]],
        unknownEntity: [["&foo;"]],
        strayBracket: SHOWN,
        unknownTag: [["<table>", ["p", "br"]]],
        unknownAttribute: [["onclick", "<p onclick>", ["style", "class"]]],
        stampNoDate: [["20261340"]],
        stampOutside: [["18000101", "1900-01-01", "2199-12-31"]],
        startOutside: [["1800-01-01", "1900-01-01", "2199-12-31"]],
        durationUnit: SHOWN,
        predecessor: SHOWN,
        predecessorType: [["3XX", "XX", ["FS", "SS"]]],
        predecessorUnit: FIELD_SHOWN,
        predecessorLag: FIELD_SHOWN,
        predecessorFar: [["3FS+2000 days", 1000]],
        predecessorUnknown: [[9]],
        predecessorGroup: [[9]],
        predecessorTwice: [[9]],
        personTwice: [
          ["Mira", null],
          ["Mira", ["Mira ", "Mira"]],
        ],
        peopleMost: [[9, 8]],
        noDays: SHOWN,
        unknownDay: SHOWN,
        dayTwice: SHOWN,
        projectBound: SHOWN,
        holidays: SHOWN,
      },
      differs: {
        unscheduled: [["Task 3 Survey", "2026-11-03", "2026-11-04"]],
        moved: [["Task 3 Survey", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]],
        status: [
          ["Task 3 Survey", "done", "todo"],
          ["Task 3 Survey", "done", null],
        ],
        held: [["Task 3 Survey"]],
        choices: [
          [1, ["edit"]],
          [2, ["edit", "loop"]],
        ],
        dayOff: [["Task 3 Survey", "2026-11-09"]],
        loop: [
          ["Task 3 Survey", "Task 4 Dome", null],
          ["Task 3 Survey", "Task 4 Dome", "FS+2"],
        ],
        early: [
          ["Task 3 Survey", "Task 4 Dome", null, "2026-11-09"],
          ["Task 3 Survey", "Task 4 Dome", "FS+2", "2026-11-09"],
        ],
      },
      dropped: {
        colour: [[1], [2]],
        groupDates: [[1], [2]],
        groupPeople: [
          [[{ name: "Site", people: ["Mira"] }]],
          [
            [
              { name: "Site", people: ["Mira"] },
              { name: "Dome", people: ["Mira", "Noor"] },
            ],
          ],
        ],
        ids: [[1], [2]],
        units: [[1], [2]],
        list: [
          [1, []],
          [2, ["Mira", "Noor"]],
        ],
        display: [[["columns", "zoomLevel"]]],
        conflictOption: SHOWN,
      },
      counts: [
        [{ groups: 1, tasks: 2, milestones: 1, links: 0, notes: 1, people: 0, assignments: 0 }],
        [{ groups: 0, tasks: 1, milestones: 2, links: 1, notes: 2, people: 1, assignments: 3 }],
      ],
      trimmed: [[{ items: 1, people: 0 }], [{ items: 0, people: 2 }], [{ items: 2, people: 1 }]],
    },
  },
  names: { copyOf: PLAN, templateOf: PLAN, newStepNumber: [[2]], baseline: DAY },
  list: {
    sortWay: WAYS,
    sortRank: [
      [1, 2, "asc"],
      [2, 3, "desc"],
    ],
    sorted: [
      [[{ title: "Status", dir: "asc" }]],
      [
        [
          { title: "Status", dir: "desc" },
          { title: "Start", dir: "asc" },
        ],
      ],
    ],
    sortedKey: [
      ["Start", "asc"],
      ["Start", "desc"],
    ],
    sortedRefusal: [[["Status"]], [["Status", "Start"]]],
    moved: NAMES,
    inGroup: [
      ["Survey", "Dome"],
      ["Survey", null],
    ],
    inStep: [["Survey", "Review"]],
    assigned: [
      ["Survey", "Mira", null],
      ["Survey", "Mira", "Noor"],
    ],
    unassigned: NAMES,
    into: [["Survey", "Dome"]],
    notShown: NAMES,
    addTaskTo: [[""], ["Dome"]],
    tooManyLines: [[201], [1234]],
    groupLost: NAMES,
    stepLost: NAMES,
    personLost: NAMES,
    savedHidden: NAMES,
    savedHiddenMany: [[2], [1234]],
    cell: [
      ["Start", "Survey", "3 Nov"],
      ["Start", "Survey", ""],
    ],
    editor: [["Start", "Survey"]],
    oldStays: WHY,
    goneUnsaved: NAMES,
    changedUnsaved: NAMES,
    items: COUNTS,
    lateBy: [[1], [12]],
    progress: [[0], [40]],
    resize: [["Start"]],
    move: [["Start"]],
    handle: ON_OFF,
    span: [["3 Nov", "5 Nov"]],
    record: [
      ["it is not JSON", "{", 200],
      ["it is not JSON", "abcdef", 3],
    ],
  },
  palette: { trash: NAMES, duplicate: NAMES, move: SHIFTS, resize: SHIFTS, hideBaseline: [["Agreed"]], compareBaseline: [["Agreed"]], openPlan: PLAN },
  panel: {
    item: { days: [[1], [2]], dayUnit: [[1], [2]] },
    detail: { openAsModalTitle: ON_OFF, position: [[2, 3]], noPosition: COUNTS },
    links: {
      pickerMore: [[1], [1234]],
      empty: [
        ["waits", "task"],
        ["waits", "milestone"],
        ["blocks", "task"],
        ["blocks", "milestone"],
      ],
      sentence: LINK_SIDES.flatMap((side) => KINDS.flatMap((type) => LAGS.map((lag): [LinkSide, LinkType, number] => [side, type, lag]))),
      waitUnit: [[0], [1], [-1], [2]],
      edit: NAMES,
      remove: NAMES,
      room: COUNTS,
      needs: [["Mon 9 Nov"]],
      why: {
        free: [["task"], ["milestone"]],
        nothingCounts: [
          ["loop", "Survey"],
          ["undated", "Survey"],
        ],
        held: [...KINDS.flatMap((type) => LAGS.map((lag): [HeldSay] => [{ ...HELD, type, lag }])), [{ ...HELD, type: "FS", lag: 0, others: ["Dome"] }], [{ ...HELD, type: "FS", lag: 0, others: ["Dome", "Paint", "Roof"] }]],
        early: [["Mon 9 Nov", "Tue 10 Nov"]],
        later: [
          ["Mon 9 Nov", "Fri 6 Nov", 1],
          ["Mon 9 Nov", "Thu 5 Nov", 2],
        ],
      },
    },
    history: {
      impact: [
        [0, 0],
        [1, 0],
        [3, 0],
        [1, 1],
        [3, 2],
      ],
    },
    plan: { progress: [[40]] },
  },
  people: {
    assigneesAre: [[["Mira"]], [["Mira", "Noor"]]],
    assignTo: PERSON,
    unassign: PERSON,
    sameName: PERSON,
    reorder: PERSON,
    colourOf: PERSON,
    nameOf: PERSON,
    initialsOf: PERSON,
    removeOf: PERSON,
    removeEmpty: PERSON,
    removeHeld: [
      ["Mira", 1],
      ["Mira", 3],
    ],
    trashedOfThem: COUNTS,
    meGone: [[null], ["Mira"]],
    mine: PERSON,
  },
  phone: {
    tabBar: { installFailed: WHY, setFailed: WHY },
    status: { receiving: COUNTS, choices: [[1], [3]], more: [[1], [3]] },
  },
  pick: {
    trashedElsewhere: [[2]],
    box: NAMES,
    count: [[1], [3]],
    what: PICKED,
    stepDone: TO_REVIEW,
    assigned: TO_MIRA,
    noLongerAssigned: TO_MIRA,
    unassigned: PICKED,
    moved: [
      [{ n: 1, groups: false }, 1, 5],
      [{ n: 3, groups: false }, -5, 5],
      [{ n: 3, groups: false }, 10, 5],
      [{ n: 3, groups: true }, 3, 5],
    ],
    grouped: [[{ n: 3, groups: false }, "Dome"]],
    ungrouped: PICKED,
    trashed: PICKED,
    leftOut: [[[], "step"], ...LEFT_OUT],
    gone: [[1], [2]],
    nothingChanged: LEFT_OUT,
    moveCommand: [
      [{ n: 1, groups: false }, 1],
      [{ n: 3, groups: true }, -5],
    ],
    trashCommand: PICKED,
    stepCommand: TO_REVIEW,
    assignCommand: TO_MIRA,
    unassignCommand: TO_MIRA,
  },
  plans: {
    create: { fromTemplate: PLAN, fromPlan: PLAN },
    copy: {
      range: [["3 Nov 2026", "5 Nov 2026"]],
      loading: [[[2028]], [[2028, 2029]]],
      yearsFailed: [
        [[2028], "No connection."],
        [[2028, 2029, 2030], "No connection."],
      ],
      made: PLAN,
      closed: PLAN,
    },
    templates: { useTitle: PLAN, useCommand: PLAN, menuOf: PLAN, made: PLAN, saved: PLAN, deleted: PLAN, planClosed: PLAN },
    several: {
      loading: [[2, "p1", "Disk full."]],
      purging: [[2, "p1", "Disk full."]],
      retrying: [[2, "Disk full."]],
      saving: [[2, "Disk full."]],
      closing: [[2, "Disk full."]],
    },
    list: { movedToSpace: [[1], [3]] },
    unreadChange: [
      ["Mac", "Value is broken"],
      [null, "Value is broken"],
    ],
    unreadListChange: [
      ["Mac", "Value is broken"],
      [null, "Value is broken"],
    ],
    unreadSharing: [["P1"]],
    erased: [
      [ERASED, null],
      [ALL_LOST, null],
      [ERASED, "The folder is still there."],
      [{ ...ERASED, unread: "Disk full" }, null],
    ],
    notClosed: [
      [OWN, "Disk full."],
      [ALL_LOST, "Disk full"],
    ],
    filesKept: [
      [OWN, "Disk full."],
      [ALL_LOST, "Disk full"],
    ],
    moveUnfinished: [["MESA 1.0", "Disk full."]],
    movedPart: [[1, 3, "MESA 1.0", "Disk full."]],
    template: {
      unread: [["Disk full."]],
      foreign: [["its version is not 1"]],
      unreadable: [["Night run", "its notes are not an object"]],
      listed: [["Night run"]],
    },
  },
  language: { failed: [["storage is closed"]], kept: [["Disk full."]], nativeKept: [["Disk full."]] },
  search: {
    count: [
      [0, 1],
      [1, 2],
      [2, 1234],
      [1234, 12345],
    ],
  },
  common: {
    hapticsOff: WHY,
    back: { saveFailed: WHY },
    trashedElsewhere: [["Survey", "Mac"]],
    entry: { endBeforeStart: DAY, endOnDayOff: DAY },
    start: { foreignFolder: [["/data/plans/Old backup"]], closeFailed: WHY, platform: WHY, theme: WHY, glass: WHY, device: WHY },
  },
  settings: {
    none: [["glow"]],
    updateFailed: { installedNotSaved: UPDATE_WHY, restart: UPDATE_WHY, downloadedNotSaved: UPDATE_WHY, installer: UPDATE_WHY },
    found: [[1], [2]],
    general: { todayReads: DAY, meHint: PLAN },
    look: {
      textSizeFailed: [
        ["the web view is gone", "default"],
        ["the web view is gone", "small"],
      ],
    },
    files: { icsHint: PLAN },
    danger: { trashLine: PLAN },
    defaults: {
      gone: { who: MAYBE, groupTrashed: MAYBE, groupKind: MAYBE, groupDeleted: MAYBE, stepCompletes: MAYBE, stepDeleted: MAYBE },
      instead: { step: [["Now"]] },
    },
  },
  sync: {
    chip: {
      waiting: COUNTS,
      failed: WHY,
      unreachable: TIME,
      storeFailed: [
        [null, "09:05"],
        ["MESA 1.0", "09:05"],
      ],
      tooLarge: MAYBE,
    },
    fault: { rejected: MAYBE, store: MAYBE, resetThenJoin: WHY, manySpaces: [[["s1", "s2"]]] },
    form: { nameNotSaved: [["Joined the space", "Disk full."]] },
    code: { expires: TIME },
    device: { seen: [["3 Nov 2026 09:05"]], joinedAs: [["Mac"]], removeAsk: [["Mac"]], removed: [["Mac"]] },
    period: { day: [[1], [3]], week: [[1], [2]], month: [[1], [3]], year: [[1], [2]] },
    store: { erased: DAY },
    access: { renews: DAY, ends: DAY, grace: [[null], ["3 Nov 2026"]] },
  },
  share: {
    unsent: [[1], [3]],
    keyKept: WHY,
    checking: [[null], ["Disk full."]],
    joinedUnread: WHY,
    ownPlanLeft: WHY,
    ownErased: DAY,
    peopleOf: PLAN,
    leaveUnsent: [[1], [3]],
    left: PLAN,
    stopUnchecked: [[null], ["Disk full."]],
    manageOf: [[null], ["MESA 1.0"]],
    ownFault: [
      [null, "Disk full."],
      ["MESA 1.0", "Disk full."],
    ],
    inviteFor: PERSON,
    inviteUntil: [["3 Nov 2026 09:05"]],
    inviteCancelOf: INVITEES,
    inviteCanceled: INVITEES,
    roleOf: PERSON,
    renameOf: PERSON,
    removeAsk: PERSON,
    removeYes: PERSON,
    personRemoved: PERSON,
    roleChanged: PERSON,
    renamed: PERSON,
    shareTitle: PLAN,
    invitee: INVITEES,
    goneName: PERSON,
    namesFailed: WHY,
    countUnknown: WHY,
    readBack: { closed: [[1006]] },
    unconfirmed: [[null], ["Disk full."]],
    tag: { people: [[1], [3]], from: PERSON, sharedWith: [[3]] },
    chip: { waiting: [[null], [1], [3]], unreachable: TIME, storeFailed: TIME, stopped: [[null], ["Disk full."]] },
  },
  shell: {
    toolbar: {
      planListTitle: [
        [true, "⌘B", false],
        [false, "⌘B", true],
      ],
      inspectorTitle: [
        [true, "⌥⌘I"],
        [false, "⌥⌘I"],
      ],
    },
    zoom: { outKeys: [["⌘−"]], inKeys: [["⌘="]], fitKeys: [["⌘0"]] },
    tray: {
      title: [
        [null, 0],
        [null, 1234],
        [3, 1234],
      ],
    },
    head: { choices: [[1], [3]] },
    trashed: MAYBE_PLAN,
    trashedElsewhere: MAYBE_PLAN,
    restored: MAYBE_PLAN,
    purge: { ask: MAYBE_PLAN, here: MAYBE_PLAN, everywhere: MAYBE_PLAN, done: MAYBE_PLAN },
    fullscreen: { unread: WHY, lost: WHY, stop: WHY },
    earlier: [[null], [1], [3]],
    local: { line: [[1], [3]], moveAll: [[1], [2], [3]] },
    converted: { from: [["MESA 1.0", "mesa.gantt"]], trimmed: [["1 item name"]] },
    update: {
      from: [["mesa.gantt"]],
      counts: [
        [1, 2, 0],
        [1, 2, 3],
      ],
      people: NAME_LISTS,
      added: NAMES,
      back: NAMES,
      field: [["Survey", "Start", "2026-11-03", "2026-11-05"]],
      notInFile: NAME_LISTS,
      notUpdated: NAME_LISTS,
    },
    version: {
      current: TIME,
      available: [["0.2.0"]],
      downloading: [
        ["0.2.0", null],
        ["0.2.0", 40],
      ],
      installing: [["0.2.0"]],
      checkFailed: WHY,
      installFailed: UPDATE_WHY,
    },
    app: [["0.2.0"]],
  },
};

const isTable = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;

const spokenAt = (path: string, value: unknown, samples: unknown): [string, string][] => {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") {
    if (!Array.isArray(samples) || samples.length === 0) throw new Error(`${path} takes arguments but has no samples`);
    return samples.map((args: readonly never[]): [string, string] => [`${path}(${args.map((a) => JSON.stringify(a)).join(", ")})`, (value as Say)(...args)]);
  }
  if (!isTable(value)) throw new Error(`${path} is ${typeof value}, not a text`);
  return Object.entries(value).flatMap(([k, v]) => spokenAt(path === "" ? k : `${path}.${k}`, v, isTable(samples) ? samples[k] : undefined));
};

export const spoken = (texts: Partial<Text>, samples: unknown = SAMPLES): Readonly<Record<string, string>> => Object.fromEntries(spokenAt("", texts, samples));
