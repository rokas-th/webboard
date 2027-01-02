import { createServer } from "node:http";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { buildFixtures, CONVERTED_FILE, DEVICE_DAMAGED, LONG_NAMES, PLAN_IDS, SHARE_ADOPT_REFUSED, SHARE_CODE, SHARE_END_REFUSED, SHARE_GONE, SHARE_GUEST, SHARE_KEY_KEPT, SHARE_LAPSED, SHARE_OWNER, SHARES_DAMAGED, STEP_QA, TABLE_FILE, TEMPLATE_NAMES, TEMPLATES_UNREAD, UNREADABLE_LINE, UPDATE_CHECK_FAILED, UPDATE_FILE, UPDATE_VERSION } from "./layout-fixtures.mjs";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));

const SHELL_CANDIDATES = [`${process.env.HOME}/Library/Caches/ms-playwright`, `${process.env.HOME}/.cache/ms-playwright`];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const desk = (w, h) => ({ size: [w, h], screen: [w, h], touch: false, form: "full" });
const touch = (w, h, form) => ({ size: [w, h], screen: [w, h], touch: true, form });
const cdesk = (w, h) => ({ size: [w, h], screen: [w, h], touch: false, form: "compact" });

const DESKTOP = [desk(1180, 760), desk(1440, 920), desk(1920, 1080)];
const BREAK_EDGE = [desk(1241, 800), desk(1260, 800)];
const ABOVE_BREAK = [desk(1280, 800)];
const COMPACT_DESK = [cdesk(1024, 700), cdesk(1100, 760), cdesk(1179, 760)];
const PHONE = [touch(390, 844, "phone")];
const PORTRAIT = [touch(820, 1180, "compact")];
const LANDSCAPE = [touch(1180, 820, "full"), touch(1366, 1024, "full")];
const NARROW = [{ size: [500, 820], screen: [820, 1180], touch: true, form: "compact" }];
const IPAD_11 = [touch(834, 1194, "compact"), { size: [1194, 834], screen: [834, 1194], touch: true, form: "full" }];
const PHONE_LANDSCAPE = [{ size: [844, 390], screen: [390, 844], touch: true, form: "phone" }];
const IPAD_WINDOWS = [
  { size: [700, 1000], screen: [834, 1194], touch: true, form: "compact" },
  { size: [699, 1000], screen: [834, 1194], touch: true, form: "compact" },
  { size: [1179, 820], screen: [834, 1194], touch: true, form: "compact" },
  { name: "1180x820-on-834x1194", size: [1180, 820], screen: [834, 1194], touch: true, form: "full" },
];
const IPAD_OWNER = [touch(970, 1389, "compact"), { size: [1389, 970], screen: [970, 1389], touch: true, form: "full" }];
const ANDROID_PHONES = [touch(412, 915, "phone"), touch(360, 800, "phone")];
// What a phone held sideways keeps under its status bar while the keyboard is open.
const ANDROID_KEYBOARD = [{ size: [914, 126], screen: [914, 411], touch: true, form: "phone" }, { size: [812, 83], screen: [812, 375], touch: true, form: "phone" }];
const ANDROID_SMALL = [touch(320, 640, "phone")];
const ANDROID_LANDSCAPE = [{ size: [800, 360], screen: [360, 800], touch: true, form: "phone" }];
const ANDROID_SPLIT = [{ size: [412, 220], screen: [412, 915], touch: true, form: "phone" }];
const ANDROID_TABLETS = [touch(800, 1280, "compact"), { ...touch(1280, 800, "full"), name: "1280x800-tablet" }];
const MAC_834 = [{ ...cdesk(834, 1194), name: "834x1194-desk" }];
const SHEET_DESK = [cdesk(820, 760), ...MAC_834];
const TIERS_TS = readFileSync(new URL("../src/ui/shell/planListMode.ts", import.meta.url), "utf8");
const tierMin = (name) => {
  const m = TIERS_TS.match(new RegExp(`^export const ${name} = (\\d+);$`, "m"));
  if (m === null) throw new Error(`layout-probe: src/ui/shell/planListMode.ts has no "export const ${name} = <number>;"`);
  return Number(m[1]);
};
const MEDIUM_MIN = tierMin("MEDIUM_MIN");
const BOUNDARY_SPARE = 16;
const IPAD_ZOOM_GAIN = 44;
const ROOMY_MIN = tierMin("ROOMY_MIN");
const constIn = (file, name, ts, pattern) => {
  const m = ts.match(new RegExp(`^export const ${name} = (${pattern});$`, "m"));
  if (m === null) throw new Error(`layout-probe: ${file} has no "export const ${name} = <number>;"`);
  return Number(m[1]);
};
const DEVICE_TS = readFileSync(new URL("../src/ui/device.ts", import.meta.url), "utf8");
const TEXT_ZOOM = { small: constIn("src/ui/device.ts", "SMALL_TEXT_ZOOM", DEVICE_TS, "\\d+\\.\\d+"), default: 1 };
const FORM_TS = readFileSync(new URL("../src/ui/shell/formFactor.ts", import.meta.url), "utf8");
const FULL_MIN_WIDTH = constIn("src/ui/shell/formFactor.ts", "FULL_MIN_WIDTH", FORM_TS, "\\d+");
const COLUMNS_TSX = readFileSync(new URL("../src/ui/list/columns.tsx", import.meta.url), "utf8");
const LIST_MIN = Object.fromEntries([...COLUMNS_TSX.matchAll(/\{ id: "([a-z]+)", title: (?:"[^"]+"|[A-Z]+(?:\.[a-z]+)+), minWidth: (\d+), defaultWidth: \d+/g)].map((m) => [m[1], Number(m[2])]));
if (Object.keys(LIST_MIN).length !== 14) throw new Error(`layout-probe: src/ui/list/columns.tsx gave ${Object.keys(LIST_MIN).length} column minimums, not 14`);
const LIST_DEFAULT = Object.fromEntries([...COLUMNS_TSX.matchAll(/\{ id: "([a-z]+)", title: (?:"[^"]+"|[A-Z]+(?:\.[a-z]+)+), minWidth: \d+, defaultWidth: (\d+)/g)].map((m) => [m[1], Number(m[2])]));
if (Object.keys(LIST_DEFAULT).length !== 14) throw new Error(`layout-probe: src/ui/list/columns.tsx gave ${Object.keys(LIST_DEFAULT).length} column default widths, not 14`);
const COLUMN_OPS_TS = readFileSync(new URL("../src/ui/list/columnOps.ts", import.meta.url), "utf8");
const TOUCH_HEAD_MIN = constIn("src/ui/list/columnOps.ts", "TOUCH_HEAD_MIN", COLUMN_OPS_TS, "\\d+");
const TOUCH_EDGE_OVERHANG = constIn("src/ui/list/columnOps.ts", "TOUCH_EDGE_OVERHANG", COLUMN_OPS_TS, "\\d+");
const zoomedSize = (w, h, zoom) => ({ width: Math.round(w / zoom), height: Math.round(h / zoom) });
const formAt = (size, zoom) => (zoom === 1 || size.form === "phone" ? size.form : zoomedSize(size.size[0], size.size[1], zoom).width >= FULL_MIN_WIDTH ? "full" : "compact");
const sizesIn = (name) => {
  const m = DEVICE_TS.match(new RegExp(`^export const ${name}: readonly TextSize\\[\\] = \\[((?:"[a-z]+"(?:, )?)+)\\];$`, "m"));
  if (m === null) throw new Error(`layout-probe: src/ui/device.ts has no "export const ${name}: readonly TextSize[] = [...];"`);
  return [...m[1].matchAll(/"([a-z]+)"/g)].map((x) => x[1]);
};
const TEXT_SIZES_ON = { desk: sizesIn("DESK_TEXT_SIZES"), pad: sizesIn("PAD_TEXT_SIZES"), phone: sizesIn("PHONE_TEXT_SIZES") };
const zoomOn = (device, platform) => {
  if (device === null) return 1;
  const shown = TEXT_SIZES_ON[platform.idiom ?? "desk"];
  if (shown === undefined) throw new Error(`layout-probe: no text sizes for ${JSON.stringify(platform)}`);
  const zoom = TEXT_ZOOM[shown.includes(device.text) ? device.text : "default"];
  if (zoom === undefined) throw new Error(`layout-probe: no text size ${JSON.stringify(device.text)}`);
  return zoom;
};
const padWindow = (w, h) => ({ size: [w, h], screen: [834, 1194], touch: true, form: "compact" });
const IPAD_TIERS = [padWindow(560, 1000), padWindow(MEDIUM_MIN - 1, 1000), padWindow(MEDIUM_MIN, 1000), padWindow(ROOMY_MIN - 1, 820), padWindow(ROOMY_MIN, 820)];
const VIEWPORTS = [...DESKTOP, ...BREAK_EDGE, ...ABOVE_BREAK, ...COMPACT_DESK, ...PHONE, ...PORTRAIT, ...LANDSCAPE, ...NARROW, ...IPAD_11, ...PHONE_LANDSCAPE, ...IPAD_WINDOWS, ...IPAD_TIERS, ...IPAD_OWNER, ...ANDROID_PHONES, ...ANDROID_KEYBOARD, ...ANDROID_SMALL, ...ANDROID_LANDSCAPE, ...ANDROID_SPLIT, ...ANDROID_TABLETS, ...SHEET_DESK];
const TOOLBAR = [...DESKTOP, ...BREAK_EDGE, ...ABOVE_BREAK, ...COMPACT_DESK, ...PORTRAIT, ...LANDSCAPE, ...NARROW, ...IPAD_11, ...IPAD_WINDOWS, ...IPAD_TIERS, ...IPAD_OWNER, ...ANDROID_TABLETS, ...SHEET_DESK];
const LOAD_MS = 2000;
const PHONE_TABS = [
  { id: "timeline", title: "Timeline", image: "calendar.day.timeline.left" },
  { id: "board", title: "Board", image: "rectangle.split.3x1" },
  { id: "list", title: "List", image: "list.bullet" },
];

const nameOf = (v) => v.name ?? `${v.size[0]}x${v.size[1]}`;
const CONTROL = ":is(button, a[href], select, summary)";
export const CHROME = Object.freeze({
  toolbar: [`.toolbar ${CONTROL}:not(.overlay *)`],
  phoneBars: [`.phone-head ${CONTROL}:not(.overlay *)`],
  phoneViews: [`.phone-views ${CONTROL}`],
  phoneStatus: [`.phone-status ${CONTROL}`],
  planList: [`.sidebar ${CONTROL}`],
  sheetHead: [`.sheet-head ${CONTROL}`],
  dialogHead: [`.modal-head ${CONTROL}`],
  drawerHead: [`.drawer-head ${CONTROL}`],
  detailHead: [`.detail-head ${CONTROL}`],
  dialogActions: [`.modal-actions ${CONTROL}`],
  panelActions: [`.panel .actions ${CONTROL}`],
  summaryRows: [`.panel .summary-rows ${CONTROL}`],
  settingsNavApp: [`.settings-nav-group[data-group="app"] ${CONTROL}`],
  settingsNavPlan: [`.settings-nav-group[data-group="plan"] ${CONTROL}`],
  settingsRows: [".settings-row .settings-control button"],
  settingsRoot: [".settings-root-row"],
  sheetBar: [".sheet-back, .sheet-edit"],
  iosRows: [".ios-row button", ".ios-add"],
  sync: [`.sync-tabs ${CONTROL}`, `.sync-buttons ${CONTROL}`],
  store: [`.sync-store ${CONTROL}`],
  banners: [`.banner ${CONTROL}`],
  choiceBanners: [`.choice-banner ${CONTROL}`],
  boardHead: [".col-head .col-btn", ".col-strip"],
  peopleRows: [".people-row button", ".people-add"],
  defaultsRows: [".defaults-row button", ".defaults-row input"],
  generalRows: [".general-row button", ".general-row input"],
  assignees: [".assignees .chip-x", ".assignees .chip-add"],
  links: ["button.link-text", ".link-remove", ".link-add"],
  linkEdit: [".kind-card", ".link-wait button", ".link-wait input"],
  linkPicker: [".link-picker input", ".link-option"],
  listBar: [".filter-bar button", ".list-status button", ".th-sort", ".th-edge", ".cols-btn", ".add-row input"],
  filterPop: [".filter-pop .popover-close", ".filter-pop .filter-row"],
  filterSheet: [".sheet-close"],
  viewsBar: [".views-bar button"],
  columnsPop: [".cols-pop .popover-close", ".cols-pop .cols-handle", ".cols-pop .cols-check", ".cols-pop .cols-reset"],
  phoneList: [`.plist-top ${CONTROL}`, ".plist-top input", ".phone-filter button", ".phone-list .psec:first-of-type .prow", ".phone-list .psec:first-of-type button.psec-title", ".phone-list .psec:first-of-type .padd input"],
  phoneBoard: [".step-bar .step-tab", ".page-head .col-btn", ".page-show", ".board-line .chip-x", ".board-page .move-all", ".board-page .card"],
});
const [PB_TABS, PB_HEAD, PB_SHOW, PB_CHIP_X, PB_MOVE_ALL, PB_CARDS] = CHROME.phoneBoard;
const hitChrome = (...groups) => ({ hit44: groups.flatMap((g) => CHROME[g]) });
const READY_MS = 5000;
const QUIET_MS = 4000;
const SEND_TIMEOUT_MS = 30_000;
const DEVTOOLS_MS = 10_000;
const FONTS = [
  ["IBM Plex Mono", '13px "IBM Plex Mono"'],
  ["Chakra Petch", '600 12px "Chakra Petch"'],
];

const PHONE_NAME_MIN = 90;
const IOS_EDGE_HALF = 22;
const PHONE_DOME_ROWS = 4;
const PHONE_DOME_COUNT = "4 of 22";
const TOAST_TEXT_MIN = 240;
const UNCAUGHT = "Holiday warm for plan p failed: the holiday service did not answer in time";
const LISTED = ["WebBoard would show different dates than the .gantt file:", ...Array.from({ length: 40 }, (_, i) => `- Task ${i + 2} Step ${i + 2}: source 2026-09-07 → 2026-09-10, WebBoard 2026-09-07 → 2026-09-11`)].join("\n");
const EMPTY_PLAN = "No items yet. Add one with + New.";
const EXAMPLE_PLAN = "Example: Website relaunch";
const CALENDAR_BANNER = "The calendar was changed on two devices. Nothing moves until you choose.";
const NEWER_PLAN = "This plan has changes from a newer WebBoard. Update to edit.";
const PICKED = "Tracking: review results";
const HEAD_WORST = "9999 / 9999";
const HISTORY_ROW = '.slot-panel button.summary-row[data-summary-row="history"]';
const PICKED_CHOICE = "Tracking: review results and fixes";
const STATUS_FIRST = "Holidays for 2031 not loaded — load";
const STATUS_REFUSED = "Holidays for 2031 not available — open calendar";

const expect = (selector, text) => ({ expect: text === undefined ? [selector] : [selector, text] });
const count = (selector, n) => ({ count: [selector, n] });
const atMost = (selector, n) => ({ atMost: [selector, n] });
const loaded = (selector) => ({ loaded: selector });
const click = (selector, text) => ({ click: text === undefined ? [selector] : [selector, text] });
const clickWith = (selector, modifiers) => ({ clickWith: [selector, modifiers] });
const tap = (selector, text) => ({ tap: [selector, text] });
const context = (selector, text) => ({ context: text === undefined ? [selector] : [selector, text] });
const contrastMore = () => ({ contrastMore: true });
const dragAim = (card, onto) => ({ dragAim: [card, onto] });
const cardHold = (card, onto) => ({ cardHold: [card, onto] });
const rowDrag = (item, onto, by) => ({ rowDrag: [`[data-lrow="${item}"]`, onto, by] });
const rowsStill = () => ({ rowsStill: true });
const centreOnEdge = (line, row) => ({ centreOnEdge: [line, row] });
const cardsStill = () => ({ cardsStill: true });
const swipe = (selector, dx, dy) => ({ swipe: [selector, dx, dy] });
const doubleClick = (selector, text, dx) => ({ doubleClick: [selector, text ?? null, dx ?? 0] });
const nativeDoubleClick = (selector) => ({ nativeDoubleClick: [selector, null, 0] });
const doubleTap = (selector, text) => ({ doubleTap: [selector, text ?? null] });
const none = (selector, text) => ({ none: [selector, text] });
const key = (k, code, modifiers) => ({ key: { key: k, code, modifiers } });
const reveal = (selector, text) => ({ reveal: text === undefined ? [selector] : [selector, text] });
const nubs = (reach) => ({ nubs: reach });
const todayShown = () => ({ today: true });
const edges = () => ({ edges: true });
const shown = (selector, n) => ({ shown: [selector, n] });
const width = (selector, min, max) => ({ width: [selector, min, max] });
const height = (selector, min, max) => ({ height: [selector, min, max] });
const widths = (selector, min, max) => ({ widths: [selector, min, max] });
const eachWidth = (selector, min, max) => ({ eachWidth: [selector, min, max] });
const scrollsX = (selector, scrolls) => ({ scrollsX: [selector, scrolls] });
const movedBy = (selector, side, dx) => ({ movedBy: [selector, side, dx] });
const widest = (selector, which) => ({ widest: [selector, which] });
const shareOf = (selector, box, part, whole) => ({ shareOf: [selector, box, part, whole] });
const endsAbove = (selector, other) => ({ endsAbove: [selector, other] });
const endsBefore = (selector, box, gap) => ({ endsBefore: [selector, box, gap] });
const heightShare = (selector, min, max) => ({ heightShare: [selector, min, max] });
const peopleKeepHeight = (selector, min) => ({ peopleKeepHeight: [selector, min] });
const chart = (min) => ({ chart: min });
const aligned = (mode) => ({ aligned: mode ?? true });
const style = (selector, prop, value, pseudo) => ({ style: pseudo === undefined ? [selector, prop, value] : [selector, prop, value, pseudo] });
const valued = (selector, text) => ({ valued: [selector, text] });
const ellipsed = (selector) => ({ ellipsed: selector });
const unclipped = (selector) => ({ unclipped: selector });
const noOverhang = (scroller, content, allow) => ({ noOverhang: [scroller, content, allow] });
const relabel = (selector, text) => ({ relabel: [selector, text] });
const within_ = (selector, box, n) => ({ within: [selector, box, n] });
const fitLabels = (selector, box) => (selector === undefined ? { fitLabels: true } : { fitLabels: [selector, box] });
const weekStart = (day) => ({ weekStart: day });
const monthCut = () => ({ monthCut: true });
const scaleClear = () => ({ scaleClear: true });
const badgeClear = () => ({ badgeClear: true });
const raise = (message) => ({ raise: message });
const media = (kind) => ({ media: kind });
const oneRow = (selector, n) => ({ oneRow: [selector, n] });
const centred = (selector) => ({ centred: selector });
const nearCentre = (selector) => ({ nearCentre: selector });
const edgeAt = (selector, side, at) => ({ edgeAt: [selector, side, at] });
const headRows = (selector, rows) => ({ headRows: [selector, rows, HEAD_WORST] });
const oneLine = (selector, o) => (o !== undefined && o.scrolls === true ? { oneLine: selector, scrolls: true } : { oneLine: selector });
const partsInLine = (selector) => ({ oneLine: selector, parts: true });
const spare = (selector, min, below) => ({ spare: [selector, min, below === undefined ? null : below] });
const focus = (selector) => ({ focus: selector });
const focusOn = (selector) => ({ focusOn: selector });
const fill = (selector, text) => ({ fill: [selector, text] });
const paste = (selector, text) => ({ paste: [selector, text] });
const fontMin = (selector, px) => ({ fontMin: [selector, px] });
const keep = (selector) => ({ keep: selector });
const kept = (selector) => ({ kept: selector });
const meets = (selector, side, other, otherSide) => ({ meets: [selector, side, other, otherSide] });
const centreOn = (selector, other, axis) => ({ centreOn: [selector, other, axis] });
const trailsIn = (selector, box, gap, before) => ({ trailsIn: [selector, box, gap, before] });
const centredIn = (selector) => ({ centredIn: selector });
const centredAcross = (selector, box) => ({ centredAcross: [selector, box] });
const corner = (selector, box, at, gap) => ({ corner: [selector, box, at, gap] });
const inWindow = (selector) => ({ inWindow: selector });
const uncovered = (selector) => ({ uncovered: selector });
const whole = (selector) => ({ whole: selector });
const still = () => ({ still: true });
const paged = (page, o) => ({ paged: [page, o !== undefined && o.barMoved === true] });
const asked = (titles) => ({ nativeMenu: titles });
const askedExactly = (byWidth) => ({ nativeMenu: [], byWidth });
const chooseNative = (title) => ({ choose: title });
const htmlMenu = (rows) => ({ htmlMenu: rows });
const alerted = (asks) => ({ alerted: asks });
const THEME_CYAN = "#24E0FF";
const tabBar = (state, install = null) => ({ tabBar: { selected: state.selected, hidden: state.hidden, tint: THEME_CYAN, install } });
const pickTab = (id, again = false) => ({ pickTab: [id, again] });
const barGeometry = (h) => ({ barGeometry: h });
const insetBy = (h) => ({ insetBy: h });
const placed = (view) => ({ placed: view });
const scrolledTo = (selector, where) => ({ scrolledTo: [selector, where] });
const stripClear = () => ({ stripClear: true });
const hold = (selector, dx) => ({ hold: [selector, dx] });
const release = () => ({ release: true });
const wholeWords = (scope, skip) => ({ wholeWords: [scope, skip] });
const noEnglish = (scope, skip) => ({ noEnglish: [scope, skip] });

const VIEWS = [
  ["timeline-w", { view: "timeline", zoom: "W" }, ".tl-row .name"],
  ["timeline-m", { view: "timeline", zoom: "M" }, ".tl-row .name"],
  ["timeline-q", { view: "timeline", zoom: "Q" }, ".tl-row .name"],
  ["board", { view: "board", zoom: "W" }, ".card .card-name"],
  ["list", { view: "list", zoom: "W" }, null],
];

const DEVICE_DEFAULTS = { v: 1, tab: "timeline", week: 1, dates: "system", density: "comfortable", text: "default", glow: "full", me: {} };
const deviceWith = (patch) => ({ ...DEVICE_DEFAULTS, ...patch });

const PANE_OPEN = { open: true, w: null };
const panesFor = (place, o) => {
  const closed = o.closed ?? [];
  const sized = o.w ?? {};
  const listBase = { open: place === null || place.sidebarOpen === undefined ? true : place.sidebarOpen, w: place === null || place.sidebarWidth === undefined ? null : place.sidebarWidth };
  const pane = (key, base) => ({ open: base.open && !closed.includes(key), w: sized[key] ?? base.w });
  const set = { list: pane("list", listBase), outline: pane("outline", PANE_OPEN), inspector: pane("inspector", PANE_OPEN) };
  return { v: 1, desk: set, padLandscape: set, padPortrait: set };
};
const OUTLINE_CLOSED = { closed: ["outline"] };
const OUTLINE_TOGGLE = key("¬", "KeyL", 5);
const STRIP = ".outline-strip";
const L1_TICK = -383;
const SNAP_FRAME = 9;
const OUTLINE_STRIP_PX = 8;
const L1_TODAY = 174.5;
const L1_BAR = 70;
const stripShut = [style(STRIP, "background-color", "rgba(0, 0, 0, 0)"), style(STRIP, "background-image", "none"), style(STRIP, "border-right-color", "rgba(0, 0, 0, 0)"), style(STRIP, "border-right-width", "1px"), width(STRIP, 8, 8)];

const SHARED = '.sidebar section[aria-label="Shared"]';
const OPEN_SHARED = "Open a shared plan…";
const FROM_OWNER = `FROM ${SHARE_OWNER.toUpperCase()}`;

const viewExpect = (view) =>
  view === "timeline" ? expect(".tl-canvas") : view === "board" ? count('.nnl:has(> .col-strip[data-strip="done"]):not(:has(> .col-strip[data-strip="done"] ~ .col-strip[data-strip="done"])) > section.col', 3) : expect("table.list tbody tr");

function states() {
  const out = [];
  const add = (name, fixture, o = {}) =>
    out.push({
      name,
      fixture,
      language: o.language ?? "en",
      place: o.place ?? { view: "timeline", zoom: "W" },
      actions: o.actions ?? [],
      sizes: o.sizes ?? "desktop",
      opens: o.opens ?? true,
      dialog: o.dialog ?? false,
      across: o.across ?? [],
      floats: o.floats ?? [],
      clip: o.clip === true ? LONG_NAMES : o.clip ?? [],
      clipIn: o.clipIn ?? [],
      logs: o.logs ?? [],
      net: { ws: o.net?.ws ?? "none", online: o.net?.online ?? true },
      shotMedia: o.shotMedia ?? null,
      theme: o.theme ?? null,
      panes: o.panes === undefined ? null : panesFor(o.place === undefined ? { view: "timeline", zoom: "W" } : o.place, o.panes),
      board: o.board ?? null,
      list: o.list ?? null,
      filter: o.filter ?? null,
      views: o.views ?? null,
      device: o.device ?? null,
    });

  add("empty", "empty", {
    place: null,
    actions: [
      expect(".empty-state .first-plan h2", "No plan yet"),
      unclipped(".empty-state .first-plan p"),
      expect(".empty-state button", "New plan"),
      expect(".empty-state button", "Show an example plan"),
      expect(".empty-state button", "Import plan…"),
      expect(".empty-state button", "Join with a code"),
      expect(".empty-state button", "Set up sync"),
      expect(".empty-state button", OPEN_SHARED),
      expect(`${SHARED} p`, "Nothing shared yet."),
      expect(`${SHARED} button`, OPEN_SHARED),
      expect(".toolbar .sync-chip", "Local only"),
    ],
  });
  add("blank-plan", "blank-plan", { actions: [expect(".tl-empty", EMPTY_PLAN)] });
  VIEWS.forEach(([slug, place, names]) => {
    add(`mesa/${slug}/plan`, "mesa", {
      place,
      actions: [
        viewExpect(place.view),
        count(".toolbar .seg-zoom", place.view === "timeline" ? 1 : 0),
        ...(place.view === "list" ? [width("table.list tbody tr:not(.grp) td.item", 180, 100000)] : []),
        expect(".slot-panel .panel h2", "Plan"),
      ],
    });
    add(`mesa/${slug}/item`, "mesa", {
      place,
      actions: [viewExpect(place.view), names === null ? clickWith('[data-lrow="t3"] td > .st', 0) : tap(names, PICKED), expect(".slot-panel .panel .kind", "TASK")],
    });
  });
  add("fit/labels", "mesa", { place: { view: "timeline", zoom: "F" }, actions: [viewExpect("timeline"), fitLabels(), monthCut()] });
  const ZOOM_OUT_OFF = '.toolbar .seg-zoom .zoom-step[aria-label="Zoom out"]:disabled';
  const ZOOM_IN_OFF = '.toolbar .seg-zoom .zoom-step[aria-label="Zoom in"]:disabled';
  [
    ["Y", "Year", [count(".tl-tick:not(:empty)", 0), count(ZOOM_OUT_OFF, 1), count(ZOOM_IN_OFF, 0)]],
    ["2M", "2 months", []],
    ["2W", "2 weeks", []],
    ["D", "Days", [count(ZOOM_IN_OFF, 1), count(ZOOM_OUT_OFF, 0)]],
  ].forEach(([zoom, name, extra]) => {
    add(`timeline/zoom/${zoom}`, "mesa", { place: { view: "timeline", zoom }, actions: [viewExpect("timeline"), expect(".toolbar .zoom-level", name), ...extra, scaleClear()] });
  });
  ["F", "Y", "Q", "2M", "M", "2W", "W", "D"].forEach((zoom) => {
    add(`timeline/today-badge/${zoom}`, "mesa", { place: { view: "timeline", zoom }, actions: [viewExpect("timeline"), badgeClear()] });
    add(`timeline/today-badge/${zoom}/touch`, "mesa", {
      place: { view: "timeline", zoom },
      sizes: "touch-wide",
      panes: { closed: ["outline", "list", "inspector"] },
      actions: [viewExpect("timeline"), badgeClear()],
    });
    add(`timeline/today-badge/${zoom}/phone`, "example", {
      place: { view: "list", zoom },
      sizes: "phone",
      actions: [click('.phone-views [role="tab"]', "Timeline"), expect(".tl-canvas"), badgeClear()],
    });
  });
  const DATE_SAMPLES = { iso: ["2026-11-06", "2026-11-03 – 2026-11-06"], dmy: ["6.11.2026", "3.11.2026 – 6.11.2026"] };
  Object.entries(DATE_SAMPLES).forEach(([format, [sample, span]]) => {
    const device = deviceWith({ dates: format });
    add(`dates/${format}/list`, "mesa", {
      place: { view: "list", zoom: "W" },
      device,
      actions: [viewExpect("list"), expect("table.list tbody tr[data-lrow] td.end:not(.nil)", sample), fitLabels("table.list tbody tr[data-lrow] td.end:not(.nil)", "table.list")],
    });
    add(`dates/${format}/board`, "mesa", {
      place: { view: "board", zoom: "W" },
      device,
      actions: [viewExpect("board"), expect(".card .card-meta .when", span), fitLabels(".card .card-meta .when", ".card")],
    });
    add(`dates/${format}/timeline`, "mesa", { place: { view: "timeline", zoom: "F" }, device, actions: [viewExpect("timeline"), expect(".tl-chart .bar-label .meta", sample), fitLabels()] });
  });
  add("timeline/week-sunday", "mesa", { place: { view: "timeline", zoom: "M" }, device: deviceWith({ week: 7 }), actions: [viewExpect("timeline"), weekStart(0)] });
  const small = deviceWith({ text: "small" });
  const smallShown = [viewExpect("timeline"), count('html[data-text-size="small"]', 1)];
  [
    ["mac", "mesa"],
    ["linux", "mesa-linux"],
  ].forEach(([os, fixture]) => {
    const inPoints = os === "mac" ? [still(), edgeAt(".toolbar", "bottom", 52 / TEXT_ZOOM.small), edgeAt(".toolbar .brand", "left", 96 / TEXT_ZOOM.small)] : [];
    add(`text-size/small/${os}`, fixture, { sizes: "desk-toolbar", device: small, actions: [...smallShown, ...inPoints, oneLine(".toolbar")] });
    add(`text-size/small/${os}/centred`, fixture, { sizes: "widest", device: small, actions: [...smallShown, centred(".seg-modes")] });
    add(`text-size/small/${os}/near-centre`, fixture, { sizes: "above-break-and-standard", device: small, actions: [...smallShown, nearCentre(".seg-modes")] });
  });
  add("text-size/small-capped/ipad", "mesa-ios-pad", { sizes: "ipad-toolbar", device: small, actions: [viewExpect("timeline"), count('html[data-text-size="default"]', 1), oneLine(".toolbar"), hitChrome("toolbar")] });
  const compact = deviceWith({ density: "compact" });
  add("density/compact/list", "mesa", {
    place: { view: "list", zoom: "W" },
    device: compact,
    actions: [viewExpect("list"), count('html[data-density="compact"]', 1), height("table.list tbody tr[data-lrow]", 28, 28), height("table.list thead th", 34, 34), oneLine("table.list thead tr")],
  });
  add("density/compact/board", "mesa", {
    place: { view: "board", zoom: "W" },
    device: compact,
    actions: [viewExpect("board"), count('html[data-density="compact"]', 1), style(".card", "padding-top", "5px"), style(".card", "padding-left", "9px")],
  });
  add("glow/reduced", "mesa", {
    device: deviceWith({ glow: "reduced" }),
    actions: [viewExpect("timeline"), count('html[data-glow="reduced"]', 1), style(".tl-chart .ms", "box-shadow", "rgba(255, 176, 0, 0.45) 0px 0px 0px 1px", "::before")],
  });
  add("glow/contrast-more", "mesa", {
    actions: [viewExpect("timeline"), count('html[data-glow="full"]', 1), contrastMore(), style(".tl-chart .ms", "box-shadow", "rgba(255, 176, 0, 0.45) 0px 0px 0px 1px", "::before")],
  });
  add("glow/full", "mesa", {
    actions: [viewExpect("timeline"), count('html[data-glow="full"]', 1), style(".tl-chart .ms", "box-shadow", "rgba(255, 176, 0, 0.45) 0px 0px 8px 0px", "::before")],
  });
  add("scale", "scale", { actions: [expect(".tl-row .name", "WS01 task 01"), valued(".plan-head h1 input", "Scale: 1,000 items")] });
  const listPlace = { view: "list", zoom: "W" };
  const LIST_HEADS = [
    ["name", "Name"],
    ["step", "Step"],
    ["assignees", "Assignees"],
    ["start", "Start"],
    ["end", "End"],
    ["status", "Status"],
  ];
  const listTable = [
    viewExpect("list"),
    count("table.list thead th", LIST_HEADS.length),
    ...LIST_HEADS.map(([id, title]) => expect(`table.list thead th[data-col="${id}"] .th-sort`, title)),
    style("table.list", "table-layout", "fixed"),
    width("table.list tbody tr[data-lrow] td.item", 180, 100000),
    style('table.list th[data-col="name"]', "position", "sticky"),
    style('table.list th[data-col="name"]', "left", "0px"),
    style('table.list th[data-col="status"]', "top", "0px"),
    style("table.list td.item", "position", "sticky"),
    style("table.list td.item", "left", "0px"),
    style("table.list td.item", "background-color", "rgb(10, 10, 20)"),
    height("table.list tbody tr[data-lrow]", 34, 34),
    height("table.list tbody tr.grp", 34, 34),
    expect("table.list tbody tr[data-lrow] .cell-who .avatar"),
    partsInLine(".list-status"),
  ];
  add("list/table", "mesa-people", { place: listPlace, actions: listTable });
  add("list/table-ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-column", actions: [...listTable, height('table.list th[data-col="name"]', 44, 44)] });
  const ALL_COLUMNS = [
    ["name", 300],
    ["step", 140],
    ["status", 110],
    ["assignees", 170],
    ["start", 88],
    ["end", 88],
    ["days", 64],
    ["progress", 110],
    ["late", 84],
    ["deps", 180],
    ["blocks", 180],
    ["group", 160],
    ["kind", 90],
    ["note", 240],
  ];
  const ALL_MIN_SUM = ALL_COLUMNS.reduce((sum, [id]) => sum + LIST_MIN[id], 0);
  add("list/all-columns", "mesa-people", {
    place: listPlace,
    list: { v: 1, cols: ALL_COLUMNS.map(([id, w]) => ({ id, w })), sort: [], scope: "all", chips: [], group: "outline" },
    actions: [
      viewExpect("list"),
      count("table.list thead th", 14),
      oneLine("table.list thead tr"),
      height('table.list thead th[data-col="deps"]', 34, 34),
      height('table.list thead th[data-col="late"]', 34, 34),
      width("table.list", ALL_MIN_SUM, ALL_MIN_SUM),
      expect('table.list thead th[data-col="late"] .th-sort', "Late by"),
      expect('table.list thead th[data-col="deps"] .th-sort', "Waits for"),
      height("table.list tbody tr[data-lrow]", 34, 34),
    ],
  });
  add("list/virtual", "scale", {
    place: listPlace,
    actions: [viewExpect("list"), expect(".list .list-name", "WS01 task 01"), atMost("table.list tbody tr[data-lrow]", 60), count("table.list tbody tr.list-pad", 1), height("table.list tbody tr[data-lrow]", 34, 34)],
  });
  const listPrefs = (o) => ({ v: 1, cols: LIST_HEADS.map(([id]) => ({ id, w: ALL_COLUMNS.find(([c]) => c === id)[1] })), sort: [], scope: "open", chips: [], group: "outline", ...o });
  const filterOf = (o) => ({ v: 1, filter: { values: [], when: "any", only: "any", ...o }, view: null, others: "hide" });
  const filterButton = (part, text) => expect(`.filter-bar[role="group"][aria-label="Filter"] button[data-filter="${part}"] .filter-btn-text`, text);
  const filterButtons = (person, step, dates, more) => [filterButton("person", person), filterButton("step", step), filterButton("dates", dates), filterButton("more", more)];
  const everyRow = [
    expect(".list-status .list-count", "22 items"),
    atMost("table.list tbody tr[data-lrow]", 22),
    expect("table.list tbody tr[data-lrow] .list-name", "Pour the pier and the dome footings"),
    reveal("table.list tbody tr:last-child"),
    expect("table.list tbody tr[data-lrow] .list-name", "Gift shop counter"),
    reveal("table.list"),
    expect("table.list tbody tr[data-lrow] .list-name", "Pour the pier and the dome footings"),
  ];
  const filterBlank = [
    viewExpect("list"),
    ...filterButtons("Person: all", "Step: all", "Any dates", "More"),
    count('.filter-bar button[aria-haspopup="dialog"]', 4),
    count('.filter-bar [data-filter="clear"]', 0),
    count(".filter-bar .filter-count", 0),
    ...everyRow,
    unclipped(".filter-bar .filter-btn-text"),
    oneLine(".filter-bar"),
    partsInLine(".list-status"),
    trailsIn(".list-status > .list-tools", ".list-status", 0, ".list-status > .list-count"),
  ];
  const filterOn = (shown) => [
    expect('.filter-bar [data-filter="clear"]', "Clear"),
    expect('.filter-bar .filter-count[role="status"]', `${shown} of 22 tasks`),
    count("table.list tbody tr[data-lrow]", shown),
    count(".list-status .list-count", 0),
    trailsIn(".list-status > .list-tools", ".list-status", 0, ".list-status > .sort-summary"),
    inWindow(".filter-bar .filter-count"),
    uncovered(".filter-bar button"),
  ];
  const LATE_OPEN = filterOf({ values: [{ f: "kind", v: "task" }], when: "late", only: "open" });
  add("filter/bar/mac", "mesa", { place: listPlace, sizes: "standard", actions: [...filterBlank, count("table.list tbody tr[data-lrow]", 22)] });
  add("filter/bar/linux", "mesa-linux", { place: listPlace, sizes: "panes-1024", actions: filterBlank });
  add("filter/bar/smallest", "mesa", { place: listPlace, sizes: "smallest", filter: LATE_OPEN, actions: [...filterButtons("Person: all", "Step: all", "Late", "More: 2 chosen"), count(".filter-bar .tool-btn.on", 2), ...filterOn(1)] });
  add("filter/bar/ipad", "mesa-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    filter: LATE_OPEN,
    list: { v: 3, cols: LIST_HEADS.filter(([id]) => id !== "step" && id !== "assignees").map(([id]) => ({ id, w: null })), sort: [{ id: "start", dir: "asc" }], group: "outline" },
    actions: [...filterButtons("Person: all", "Step: all", "Late", "More: 2 chosen"), ...filterOn(1), expect(".list-status .link-button", "By hand"), hitChrome("listBar")],
  });
  const filterPop = (part, title, rows) => [
    viewExpect("list"),
    click(`.filter-bar [data-filter="${part}"]`),
    count(`.popover.filter-pop[role="dialog"][aria-label="${title}"]`, 1),
    count(".filter-pop .filter-row", rows),
    count(".filter-pop .popover-close", 1),
    inWindow(".popover.filter-pop"),
    uncovered(".filter-pop .popover-close"),
    uncovered(".filter-pop .filter-row"),
  ];
  const personPop = [
    ...filterPop("person", "Person", 4),
    click(".filter-pop .filter-row", "Mira Okafor"),
    filterButton("person", "Person: Mira Okafor"),
    click(".filter-pop .filter-row", "Ole Berg"),
    filterButton("person", "Person: 2 chosen"),
    count(".filter-pop input:checked", 2),
    count(".popover.filter-pop", 1),
    expect(".filter-bar .filter-count", "2 of 22 tasks"),
    count("table.list tbody tr[data-lrow]", 2),
  ];
  add("filter/person-popover", "mesa-people", { place: listPlace, sizes: "smallest", dialog: true, actions: personPop });
  add("filter/person-popover/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", dialog: true, actions: [...personPop, hitChrome("filterPop")] });
  add("filter/more-popover", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    dialog: true,
    actions: [...filterPop("more", "More", 13), expect(".filter-pop legend", "Show"), expect(".filter-pop legend", "Kind"), expect(".filter-pop legend", "Group"), count('.filter-pop input[type="radio"]', 6), count('.filter-pop input[type="checkbox"]', 7)],
  });
  add("filter/none-fits/list", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    filter: filterOf({ values: [{ f: "kind", v: "milestone" }], only: "done" }),
    actions: [
      expect(".none-fits p", "No task fits this filter. Press Clear to see all tasks."),
      expect(".filter-bar .filter-count", "0 of 22 tasks"),
      count("table.list", 0),
      count(".list-status", 0),
      inWindow(".none-fits"),
      click('.filter-bar [data-filter="clear"]'),
      count(".none-fits", 0),
      focusOn('.filter-bar [data-filter="person"]'),
      ...everyRow,
    ],
  });
  add("filter/removed-person", "mesa-people", {
    place: listPlace,
    sizes: "standard-and-smallest",
    dialog: true,
    filter: filterOf({ values: [{ f: "assignee", v: "dana" }, { f: "assignee", v: "mira" }] }),
    actions: [
      expect('.filter-notes p[role="status"]', "This filter names a person, step or group that was removed. That part matches nothing."),
      inWindow(".filter-notes p"),
      ...filterPop("person", "Person", 5),
      expect(".filter-pop .filter-row.removed", "Former: Dana Lee"),
      count(".filter-pop .filter-row.removed input:checked", 1),
      click(".filter-pop .filter-row.removed"),
      count(".filter-pop .filter-row", 4),
      count(".filter-notes", 0),
      filterButton("person", "Person: Mira Okafor"),
      count("table.list tbody tr[data-lrow]", 1),
    ],
  });
  const ME_MIRA = deviceWith({ me: { planMesa001: "mira" } });
  const savedView = (id, name, tab, o) => ({ id, name, tab, filter: filterOf(o).filter });
  const viewsOf = (views) => ({ v: 1, views });
  const shownView = (id, o) => ({ ...filterOf(o), view: id });
  const TWO_VIEWS = viewsOf([savedView("viewOpen", "Open work", "list", { only: "open" }), savedView("viewLate", "Late", "timeline", { when: "late" })]);
  const OPEN_CHANGED = shownView("viewOpen", { only: "open", values: [{ f: "kind", v: "task" }] });
  const VIEW_SHOWN = '.views-bar .view-btn[aria-pressed="true"]';
  const VIEW_MENU = 'button[aria-label="View menu"]';
  const VIEW_MENU_ROW = '.context-menu.headed [role="menu"] [role="menuitem"]';
  const CHANGED_ROWS = ["Save the changes", "Undo the changes", "Delete this view"];
  const viewMenuShown = (name, rows) => [
    expect(".context-menu.headed .context-menu-heading", name),
    htmlMenu(rows),
    inWindow(".context-menu.headed"),
    uncovered(".context-menu.headed .context-menu-heading"),
    uncovered(VIEW_MENU_ROW),
  ];
  const viewsBar = [
    viewExpect("list"),
    expect(".views-bar .filter-title", "Views"),
    count(".views-bar .view-btn", 3),
    expect(VIEW_SHOWN, "Open work (changed)"),
    expect('.filter-bar [data-filter="save"]', "Save as view…"),
    oneLine(".views-bar"),
    scrollsX(".views-row", false),
    unclipped(".view-btn .view-name"),
    uncovered(".views-bar button"),
    inWindow('.filter-bar [data-filter="save"]'),
  ];
  const viewsBarMenu = [...viewsBar, click(`.views-bar ${VIEW_MENU}`), ...viewMenuShown("Open work", CHANGED_ROWS)];
  add("views/bar", "mesa", { place: listPlace, sizes: "standard-and-smallest", views: TWO_VIEWS, filter: OPEN_CHANGED, actions: viewsBarMenu });
  add("views/bar/linux", "mesa-linux", { place: listPlace, sizes: "panes-1024", views: TWO_VIEWS, filter: OPEN_CHANGED, actions: viewsBarMenu });
  add("views/bar/ipad", "mesa-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    views: TWO_VIEWS,
    filter: OPEN_CHANGED,
    actions: [
      ...viewsBar,
      hitChrome("viewsBar"),
      { hit44: [".filter-bar button"] },
      click(`.views-bar ${VIEW_MENU}`),
      asked(CHANGED_ROWS),
      chooseNative("Delete this view"),
      expect(".toast", "View “Open work” deleted. No task was changed."),
      expect(VIEW_SHOWN, "All tasks"),
      count(".views-bar .view-btn", 2),
      count("table.list tbody tr[data-lrow]", 22),
    ],
  });
  add("views/bar/android", "mesa-android-pad", {
    place: listPlace,
    sizes: "android-tablet-portrait",
    views: TWO_VIEWS,
    filter: OPEN_CHANGED,
    actions: [...viewsBar, hitChrome("viewsBar"), click(`.views-bar ${VIEW_MENU}`), ...viewMenuShown("Open work", CHANGED_ROWS), { hit44: [VIEW_MENU_ROW] }],
  });
  const LONG_VIEWS = Array.from({ length: 20 }, (_, i) => `${i + 1} of the views kept for the long night on the dome, the crane and the bolts`);
  const twentyViews = [
    viewExpect("list"),
    count(".views-bar .view-btn", 21),
    expect(VIEW_SHOWN, LONG_VIEWS[19]),
    ellipsed(`${VIEW_SHOWN} .view-name`),
    eachWidth(".views-bar .view-btn", 0, 260),
    scrollsX(".views-row", true),
    oneLine(".views-row", { scrolls: true }),
    inWindow(VIEW_SHOWN),
    inWindow(`.views-bar ${VIEW_MENU}`),
    uncovered(`.views-bar ${VIEW_MENU}`),
  ];
  const twenty = { place: listPlace, views: viewsOf(LONG_VIEWS.map((name, i) => savedView(`view${i}`, name, "list", { only: "open" }))), filter: shownView("view19", { only: "open" }), clip: LONG_VIEWS, clipIn: [".view-btn .view-name"], actions: twentyViews };
  add("views/twenty-long-names", "mesa", { ...twenty, sizes: "standard-and-smallest" });
  add("views/twenty-long-names/ipad", "mesa-ios-pad", { ...twenty, sizes: "ipad-11-portrait" });
  const saveView = [
    viewExpect("list"),
    click('.filter-bar [data-filter="save"]'),
    expect('[role="dialog"] h3', "Save as view"),
    valued('[role="dialog"] .view-field input', "New view"),
    expect('[role="dialog"] .view-note', "A view keeps the filter and whether you look at Timeline, Board or List. It stays on this device."),
    count('[role="dialog"] .modal-close', 1),
    fill('[role="dialog"] .view-field input', "late"),
    click('[role="dialog"] button.button-primary', "Save"),
    expect('[role="dialog"] [role="alert"]', "A view named “Late” already exists."),
    inWindow('[role="dialog"]'),
    uncovered('[role="dialog"] button'),
  ];
  add("views/save-dialog", "mesa", { place: listPlace, sizes: "dialog", dialog: true, views: TWO_VIEWS, filter: filterOf({ only: "open" }), actions: saveView });
  add("views/save-dialog/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", dialog: true, views: TWO_VIEWS, filter: filterOf({ only: "open" }), actions: [...saveView, hitChrome("dialogHead", "dialogActions")] });
  const VIEWS_CUT = '{"v":1,"views":[{"id":"viewOpen"';
  const VIEWS_LOST = "The saved views for this plan could not be read. They were not changed.";
  const VIEWS_ASK = "Delete the unreadable views of this plan on this device?";
  const viewsUnreadable = [
    viewExpect("list"),
    expect('.views-trouble p[role="status"]', VIEWS_LOST),
    expect(".views-trouble button", "Copy details"),
    count(".views-bar .view-btn", 1),
    count('.filter-bar [data-filter="save"]', 0),
    inWindow(".views-trouble button"),
    uncovered(".views-trouble button"),
    click(".views-trouble button", "Start over…"),
  ];
  add("views/unreadable", "mesa", {
    place: listPlace,
    sizes: "dialog",
    dialog: true,
    views: VIEWS_CUT,
    filter: filterOf({ only: "open" }),
    actions: [...viewsUnreadable, expect('[role="dialog"] h3', VIEWS_ASK), expect('[role="dialog"] .modal-actions button', "Cancel"), expect('[role="dialog"] .button-danger', "Delete"), count('[role="dialog"] .modal-close', 1), inWindow('[role="dialog"]')],
  });
  add("views/unreadable/ipad", "mesa-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    views: VIEWS_CUT,
    actions: [{ hit44: [".views-trouble button"] }, ...viewsUnreadable, count('[role="dialog"]', 0), alerted([[VIEWS_ASK, VIEWS_LOST]])],
  });
  add("views/newer", "mesa", {
    place: listPlace,
    sizes: "smallest",
    views: '{"v":2,"kept":[]}',
    filter: filterOf({ only: "open" }),
    actions: [viewExpect("list"), expect(".views-trouble p", "The saved views for this plan come from a newer WebBoard. Update WebBoard to use them."), inWindow(".views-trouble p"), count('.filter-bar [data-filter="save"]', 0), count(".views-trouble button", 0)],
  });
  const mineBar = [viewExpect("list"), ...filterButtons("Person: all", "Step: all", "Any dates", "More: Mine"), ...filterOn(1), expect("table.list tbody tr[data-lrow] .list-name", "Dome shell delivery, crane and bolts"), count(".mine-note", 0), partsInLine(".list-status")];
  add("filter/bar/mine/mac", "mesa-people", { place: listPlace, sizes: "smallest", device: ME_MIRA, list: listPrefs({ scope: "mine" }), actions: mineBar });
  add("filter/bar/mine/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", device: ME_MIRA, list: listPrefs({ scope: "mine" }), actions: [...mineBar, { hit44: [".filter-bar button", ".list-status button"] }] });
  add("list/mine-needs-me", "mesa", {
    place: listPlace,
    sizes: "smallest",
    dialog: true,
    list: listPrefs({ scope: "mine" }),
    actions: [
      filterButton("more", "More: Mine"),
      expect(".none-fits p", "No task fits this filter. Press Clear to see all tasks."),
      count("table.list", 0),
      expect('.filter-notes p.mine-note[role="status"] .mine-note-text', "Mine needs “This is me”. Choose who you are in Settings › General."),
      expect(".filter-notes button.mine-choose", "Choose…"),
      inWindow(".filter-notes p.mine-note"),
      uncovered(".filter-notes button.mine-choose"),
      click(".filter-notes button.mine-choose"),
      expect(`.modal-settings[data-settings-modal] .modal-head h3`, "General"),
      expect(`.modal-settings[data-settings-modal] section.settings-section:not([hidden]) [data-settings-row="general.me"] button.settings-pick[data-pick="me"]`, "Nobody"),
      focusOn(`.modal-settings[data-settings-modal] section.settings-section:not([hidden]) [data-settings-row="general.me"] button.settings-pick[data-pick="me"]`),
      inWindow(`.modal-settings[data-settings-modal] section.settings-section:not([hidden]) [data-settings-row="general.me"] button.settings-pick[data-pick="me"]`),
    ],
  });
  add("list/old-chips", "mesa-people", {
    place: listPlace,
    list: listPrefs({ chips: [{ f: "assignee", v: "mira" }, { f: "assignee", v: "dana" }, { f: "kind", v: "task" }, { f: "group", v: "g1" }, { f: "group", v: null }] }),
    actions: [
      viewExpect("list"),
      ...filterButtons("Person: 2 chosen", "Step: all", "Any dates", "More: 4 chosen"),
      expect('.filter-bar [data-filter="clear"]', "Clear"),
      expect(".filter-bar .filter-count", "1 of 22 tasks"),
      expect('.filter-notes p[role="status"]', "This filter names a person, step or group that was removed. That part matches nothing."),
      count("table.list tbody tr[data-lrow]", 1),
      expect("table.list tbody tr[data-lrow] .list-name", "Dome shell delivery, crane and bolts"),
    ],
  });
  add("list/group-step", "mesa", {
    place: listPlace,
    list: listPrefs({ group: "step" }),
    actions: [
      viewExpect("list"),
      expect("table.list tr.grp .grp-name", "Now"),
      expect("table.list tr.grp .grp-name", "Later"),
      reveal("table.list tbody tr:last-child"),
      expect("table.list tr.grp .grp-name", "Done"),
      reveal("table.list"),
      ...filterButtons("Person: all", "Step: all", "Any dates", "More"),
      count('.filter-bar [data-filter="clear"]', 0),
      expect('.tool-btn[data-list="group"] .tool-val', "Step"),
      height("table.list tbody tr.grp", 34, 34),
    ],
  });
  add("list/group-assignee", "mesa-people", {
    place: listPlace,
    list: listPrefs({ group: "assignee", scope: "all" }),
    actions: [
      viewExpect("list"),
      expect("table.list tr.grp .grp-name", "Mira Okafor"),
      expect("table.list tr.grp .grp-name", "Ole Berg"),
      expect("table.list tr.grp .grp-name", "Former: Dana Lee"),
      expect("table.list tr.grp .grp-name", "Unassigned"),
      none("table.list tr.grp .grp-name", "Ana Ruiz"),
      expect('.tool-btn[data-list="group"] .tool-val', "Assignee"),
      height("table.list tbody tr.grp", 34, 34),
    ],
  });
  const RESIZED = [
    ["name", 360],
    ["step", 120],
    ["assignees", 150],
    ["start", 100],
    ["end", 96],
    ["status", 130],
  ];
  add("list/resized", "mesa-people", {
    place: listPlace,
    list: listPrefs({ cols: RESIZED.map(([id, w]) => ({ id, w })) }),
    actions: [
      viewExpect("list"),
      ...RESIZED.map(([id, w]) => width(`table.list thead th[data-col="${id}"]`, w, w)),
      width("table.list", 956, 956),
      count("table.list thead .th-edge", RESIZED.length),
      width('table.list thead .th-edge[data-col="start"]', 9, 9),
      oneLine("table.list thead tr"),
    ],
  });
  const WIDE = [
    ["name", 640],
    ["step", 400],
    ["assignees", 400],
    ["start", 400],
    ["end", 400],
    ["status", 400],
  ];
  const wide = (allow) => [viewExpect("list"), width("table.list", 2640, 2640), oneLine("table.list thead tr"), noOverhang(".list-wrap", "table.list", allow)];
  add("list/wide", "mesa", { place: listPlace, sizes: "standard", list: listPrefs({ cols: WIDE.map(([id, w]) => ({ id, w })) }), actions: wide(0) });
  add("list/wide/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: listPrefs({ cols: WIDE.map(([id, w]) => ({ id, w })) }), actions: wide(0) });
  const allDefault = { v: 2, cols: ALL_COLUMNS.map(([id]) => ({ id, w: LIST_DEFAULT[id] })), scope: "all", chips: [], group: "outline" };
  const NARROW = ["name", "days", "late", "start", "end", "kind"].map((id) => [id, id === "name" ? LIST_MIN.name : LIST_DEFAULT[id]]);
  const narrowDefault = { ...allDefault, cols: NARROW.map(([id, w]) => ({ id, w })) };
  const headsIpad = [viewExpect("list"), count("table.list thead th", NARROW.length), ...NARROW.slice(1).map(([id], i, rest) => width(`table.list thead th[data-col="${id}"]`, i === rest.length - 1 ? TOUCH_HEAD_MIN + TOUCH_EDGE_OVERHANG : TOUCH_HEAD_MIN, i === rest.length - 1 ? TOUCH_HEAD_MIN + TOUCH_EDGE_OVERHANG : TOUCH_HEAD_MIN)), unclipped("table.list thead .th-sort"), { hit44: ["table.list thead .th-sort", "table.list thead .th-edge", ".cols-btn"] }];
  add("list/heads/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: { ...narrowDefault, sort: [] }, actions: headsIpad });
  add("list/heads/ipad/sorted", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: { ...narrowDefault, sort: [{ id: "start", dir: "asc" }, { id: "days", dir: "desc" }, { id: "late", dir: "asc" }] }, actions: headsIpad });
  add("list/heads/mac/sorted", "mesa", {
    place: listPlace,
    sizes: "standard",
    list: { ...allDefault, sort: [{ id: "late", dir: "asc" }] },
    actions: [viewExpect("list"), count("table.list thead th", ALL_COLUMNS.length), unclipped("table.list thead .th-sort"), unclipped("table.list thead .th-in")],
  });
  add("list/fit", "mesa", {
    place: listPlace,
    sizes: "standard",
    list: listPrefs({ cols: [{ id: "name", w: 300 }, { id: "start", w: 88 }, { id: "deps", w: 120 }], scope: "all" }),
    actions: [viewExpect("list"), width('table.list thead th[data-col="deps"]', 120, 120), nativeDoubleClick('table.list thead .th-edge[data-col="deps"]'), width('table.list thead th[data-col="deps"]', 121, 640)],
  });
  add("list/head-menu", "mesa", {
    place: listPlace,
    sizes: "standard",
    list: listPrefs({ sort: [{ id: "name", dir: "asc" }] }),
    actions: [
      viewExpect("list"),
      context('table.list thead th[data-col="start"]'),
      count('.context-menu[role="menu"][aria-label="Column"]', 1),
      expect('.context-menu [role^="menuitem"]', "Sort ascending"),
      expect('.context-menu [role^="menuitem"]', "Add as second sort key"),
      expect('.context-menu [role^="menuitem"]', "Hide column"),
      expect('.context-menu [role^="menuitem"]', "Reset columns"),
      count('.context-menu [role="separator"]', 2),
      inWindow(".context-menu"),
    ],
  });
  const TASK_ROWS = ["Open", "group Move to", "Now ✓", "Next", "Later", "Done", "Move up", "Move down", "group Assign", "Mira Okafor ✓", "Ole Berg", "Ana Ruiz ✓", "Duplicate", "Delete"];
  const MENU_ENTRY = '.context-menu [role^="menuitem"]';
  const taskMenu = (view, on, rows = TASK_ROWS) => [viewExpect(view), context(on), htmlMenu(rows), inWindow(".context-menu"), uncovered(MENU_ENTRY)];
  const TASK_IN = [["list", '[data-lrow="t2"] .list-name'], ["timeline", '.tl-row[data-row="t2"] .name']];
  TASK_IN.forEach(([view, on]) => {
    const place = { view, zoom: "W" };
    add(`${view}/task-menu`, "mesa-people", { place, sizes: "standard-and-smallest", actions: taskMenu(view, on) });
    add(`${view}/task-menu/light`, "mesa-people", { place, sizes: "standard", theme: { v: 1, mode: "fixed", active: "paper", dark: "cyberdeck", light: "daylight", mine: [] }, actions: [count('html[data-scheme="light"]', 1), ...taskMenu(view, on)] });
    add(`${view}/task-menu/ipad`, "mesa-people-ios-pad", { place, sizes: "ipad-11-portrait", actions: [viewExpect(view), context(on), count(".context-menu", 0), askedExactly([[0, TASK_ROWS]])] });
    add(`${view}/task-menu/android`, "mesa-people-android-pad", { place, sizes: "android-tablets", actions: [...taskMenu(view, on), { hit44: [MENU_ENTRY] }] });
    add(`${view}/task-menu/read-only`, "share-viewer", { place, sizes: "smallest", net: { ws: "silent" }, actions: taskMenu(view, view === "list" ? "table.list tbody tr[data-lrow] .list-name" : ".tl-row[data-row]:not(.group) .name", ["Open"]) });
  });
  add("timeline/bar-menu", "mesa-people", { place: { view: "timeline", zoom: "W" }, sizes: "standard", actions: [viewExpect("timeline"), click('.tl-row[data-row="m1"] .name'), context('.tl-chart .ms[data-bar="m1"]'), expect(MENU_ENTRY, "Duplicate"), inWindow(".context-menu"), uncovered(MENU_ENTRY)] });
  [["list", '[data-lrow="t2"] .prow-name'], ["timeline", '.tl-row[data-row="t2"] .name']].forEach(([view, on]) =>
    add(`${view}/task-menu/android-phone`, "mesa-people-android-phone", { place: { view, zoom: "W" }, sizes: "android-phones", actions: [context(on), htmlMenu(TASK_ROWS), inWindow(".context-menu"), uncovered(MENU_ENTRY), { hit44: [MENU_ENTRY] }] }),
  );
  const OFFER_UNDO = ".toast-offer .toast-actions button";
  const undoUnderMenu = (on, next = on.replace("t2", "t3")) => [context(on), click(MENU_ENTRY, "Delete"), expect(OFFER_UNDO, "Undo"), context(next), expect(MENU_ENTRY, "Delete"), expect(OFFER_UNDO, "Undo"), inWindow(".context-menu"), uncovered(MENU_ENTRY)];
  [["list", '[data-lrow="t2"] .prow-name'], ["timeline", '.tl-row[data-row="t2"] .name'], ["board", '[data-card="t2"] .card-name']].forEach(([view, on]) =>
    add(`${view}/menu-over-undo/android-phone`, "mesa-people-android-phone", { place: { view, zoom: "W" }, sizes: "android-phones", actions: undoUnderMenu(on) }),
  );
  TASK_IN.forEach(([view, on]) => add(`${view}/menu-over-undo`, "mesa-people", { place: { view, zoom: "W" }, sizes: "smallest", actions: [viewExpect(view), ...undoUnderMenu(on, on.replace("t2", "t8"))] }));
  add("board/menu-over-undo", "mesa-people", { place: { view: "board", zoom: "W" }, sizes: "smallest", actions: [viewExpect("board"), ...undoUnderMenu('[data-card="t2"]')] });
  const columnsPopover = [
    viewExpect("list"),
    click(".list-body .cols-gutter .cols-btn"),
    count('.popover.cols-pop[role="dialog"][aria-label="Columns"]', 1),
    count(".cols-pop .cols-list > li.cols-row", 14),
    count(".cols-pop .cols-list > li.cols-row:not(.off)", 6),
    count(".cols-pop .popover-close", 1),
    expect(".cols-pop .cols-reset", "Reset columns"),
    inWindow(".popover.cols-pop"),
    uncovered(".cols-pop .cols-reset"),
    uncovered(".cols-pop .popover-close"),
  ];
  const LIST_WRAP = ".list-wrap";
  const listFills = [trailsIn("table.list", LIST_WRAP, 0, null), scrollsX(LIST_WRAP, false)];
  const listTh = (id) => `table.list thead th[data-col="${id}"]`;
  const listEdge = (id) => `table.list thead .th-edge[data-col="${id}"]`;
  const lastEdgeClear = (id) => [uncovered(listEdge(id)), inWindow(listEdge(id)), { hit44: ["table.list thead .th-sort", "table.list thead .th-edge"] }];
  const allAuto = { v: 1, cols: ALL_COLUMNS.map(([id, w]) => ({ id, w })), sort: [], scope: "all", chips: [], group: "outline" };
  const atMinimums = (minOf) => [count("table.list thead th", ALL_COLUMNS.length), ...ALL_COLUMNS.map(([id]) => width(listTh(id), minOf(id), minOf(id))), width("table.list", ALL_COLUMNS.reduce((sum, [id]) => sum + minOf(id), 0), ALL_COLUMNS.reduce((sum, [id]) => sum + minOf(id), 0)), scrollsX(LIST_WRAP, true)];
  add("list/fill", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    actions: [viewExpect("list"), count("table.list thead th", LIST_HEADS.length), ...listFills, widest("table.list thead th", listTh("name")), shareOf(listTh("name"), LIST_WRAP, 300, 896), shareOf(listTh("step"), LIST_WRAP, 140, 896)],
  });
  add("list/fill-ipad", "mesa-people-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-landscape",
    panes: { closed: ["list", "inspector"] },
    actions: [viewExpect("list"), count("table.list thead th", LIST_HEADS.length), ...listFills, widest("table.list thead th", listTh("name")), ...lastEdgeClear("status")],
  });
  const lastAtMin = (order, last, w) => ({ v: 2, cols: order.map((id) => ({ id, w: id === last ? w : null })), sort: [], scope: "open", chips: [], group: "outline" });
  const LAST_TOUCH_MIN = TOUCH_HEAD_MIN + TOUCH_EDGE_OVERHANG;
  add("list/ipad-last-min", "mesa-people-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    list: lastAtMin(["name", "step", "assignees", "start", "end", "status"], "status", LIST_MIN.status),
    actions: [viewExpect("list"), width(listTh("status"), LAST_TOUCH_MIN, LAST_TOUCH_MIN), ...listFills, ...lastEdgeClear("status")],
  });
  add("list/ipad-last-min-end", "mesa-people-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    list: lastAtMin(["name", "step", "assignees", "end", "status", "start"], "start", LIST_MIN.start),
    actions: [viewExpect("list"), count('table.list thead th.end[data-col="start"]:last-child', 1), width(listTh("start"), LAST_TOUCH_MIN, LAST_TOUCH_MIN), ...listFills, ...lastEdgeClear("start")],
  });
  const storedLast = (w) => ({ v: 2, cols: LIST_HEADS.map(([id]) => ({ id, w: id === "status" ? w : null })), sort: [], scope: "open", chips: [], group: "outline" });
  add("list/last-stored-narrow", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    list: storedLast(90),
    actions: [viewExpect("list"), width(listTh("status"), 90, 90), endsBefore("table.list", LIST_WRAP, 1), scrollsX(LIST_WRAP, false)],
  });
  add("list/last-stored-wide", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    list: storedLast(3000),
    actions: [viewExpect("list"), width(listTh("status"), 3000, 3000), scrollsX(LIST_WRAP, true)],
  });
  add("list/min-scroll", "mesa-people", { place: listPlace, sizes: "smallest", list: allAuto, actions: [viewExpect("list"), ...atMinimums((id) => LIST_MIN[id])] });
  add("list/min-scroll-ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: allAuto, actions: [viewExpect("list"), ...atMinimums((id) => Math.max(LIST_MIN[id], TOUCH_HEAD_MIN) + (id === ALL_COLUMNS[ALL_COLUMNS.length - 1][0] ? TOUCH_EDGE_OVERHANG : 0))] });
  const headsWhole = [unclipped("table.list thead .th-sort"), unclipped("table.list thead .th-in")];
  const SORT_TRIPLES = [0, 3, 6, 9, 12].map((from) => ALL_COLUMNS.slice(from, from + 3).map(([id]) => ({ id, dir: "asc" })));
  SORT_TRIPLES.forEach((sort, i) => {
    add(`list/heads/min-sorted/${i + 1}`, "mesa-people", { place: listPlace, sizes: "smallest", list: { ...allAuto, sort }, actions: [viewExpect("list"), ...atMinimums((id) => LIST_MIN[id]), count("table.list thead .sort-rank", sort.length === 1 ? 0 : sort.length), ...headsWhole] });
    add(`list/heads/min-sorted-ipad/${i + 1}`, "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: { ...allAuto, sort }, actions: [viewExpect("list"), count("table.list thead th", ALL_COLUMNS.length), count("table.list thead .sort-rank", sort.length === 1 ? 0 : sort.length), unclipped("table.list thead .th-sort"), within_("table.list thead .sort-chev", "th", sort.length)] });
  });
  const BELOW_MIN = { late: 70, days: 56 };
  const belowMin = [viewExpect("list"), count("table.list thead th", ALL_COLUMNS.length), width(listTh("late"), LIST_MIN.late, LIST_MIN.late), width(listTh("days"), LIST_MIN.days, LIST_MIN.days)];
  add("list/stored-below-min", "mesa-people", { place: listPlace, sizes: "widest", list: { v: 2, cols: ALL_COLUMNS.map(([id]) => ({ id, w: BELOW_MIN[id] ?? null })), sort: [], scope: "all", chips: [], group: "outline" }, actions: belowMin });
  add("list/stored-below-min-v1", "mesa-people", { place: listPlace, sizes: "widest", list: { ...allAuto, cols: ALL_COLUMNS.map(([id, w]) => ({ id, w: BELOW_MIN[id] ?? w })) }, actions: belowMin });
  add("list/resize-keeps-left", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    actions: [
      viewExpect("list"),
      ...listFills,
      keep(listTh("name")),
      keep(listTh("step")),
      hold(listEdge("step"), 60),
      kept(listTh("name")),
      movedBy(listTh("step"), "right", 60),
      ...listFills,
      release(),
      still(),
      kept(listTh("name")),
      movedBy(listTh("step"), "right", 60),
      ...listFills,
    ],
  });
  add("list/last-set-gap", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    actions: [viewExpect("list"), ...listFills, keep("table.list"), hold(listEdge("status"), -40), release(), still(), movedBy("table.list", "right", -40), trailsIn("table.list", LIST_WRAP, 40, null), scrollsX(LIST_WRAP, false)],
  });
  add("list/v1-set-width", "mesa-people", {
    place: listPlace,
    sizes: "widest",
    list: listPrefs({ cols: LIST_HEADS.map(([id]) => ({ id, w: id === "step" ? 200 : ALL_COLUMNS.find(([c]) => c === id)[1] })) }),
    actions: [viewExpect("list"), width(listTh("step"), 200, 200), width(listTh("name"), ALL_COLUMNS[0][1] + 1, 100000), ...listFills],
  });
  add("list/columns-popover", "mesa", { place: listPlace, sizes: "standard", dialog: true, actions: columnsPopover });
  add("list/columns-popover/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", dialog: true, actions: [...columnsPopover, hitChrome("columnsPop")] });
  const ROW = (id) => `[data-lrow="${id}"]`;
  const rowDragged = (by) => [
    viewExpect("list"),
    expect(`${ROW("t2")} .row-grip`),
    count(".row-line", 0),
    rowDrag("m1", ROW("t2"), by),
    count(".row-line", 1),
    height(".row-line", 2, 2),
    centreOnEdge(".row-line", ROW("t2")),
    count("tr.row-lifted", 1),
    count("tr.grp.lit", 0),
    expect(".row-label"),
    inWindow(".row-label"),
    rowsStill(),
    count(".row-line", 1),
  ];
  const rowLit = (by) => [
    viewExpect("list"),
    rowDrag("t10", 'tr.grp[data-group-row="step:next"]', by),
    count(".row-line", 0),
    rowsStill(),
    count("tr.grp.lit", 1),
  ];
  const refused = (by) => [
    viewExpect("list"),
    count(".sorted-note", 0),
    rowDrag("m1", ROW("t2"), by),
    count(".row-line", 0),
    release(),
    expect(".sorted-note .sorted-note-text", "The list is sorted by Start, so rows keep that order. To place rows yourself, switch the order to By hand."),
    expect(".sorted-note .sorted-note-arrange", "Arrange by hand"),
    shown(".sorted-note .sorted-note-x", 1),
    inWindow(".sorted-note"),
  ];
  const NOTE_BUTTONS = { hit44: [".sorted-note button"] };
  const byStart = listPrefs({ scope: "all", sort: [{ id: "start", dir: "asc" }] });
  const byHand = listPrefs({ scope: "all" });
  add("list/row-drag/mac", "mesa", { place: listPlace, sizes: "standard", list: byHand, actions: rowDragged("mouse") });
  add("list/row-drag/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: byHand, actions: [...rowDragged("touch"), widths(".row-grip", 44, 44)] });
  add("list/row-drag/section/mac", "mesa", { place: listPlace, sizes: "standard", list: listPrefs({ scope: "all", group: "step" }), actions: rowLit("mouse") });
  add("list/row-drag/moved/mac", "mesa", {
    place: listPlace,
    sizes: "standard",
    list: byHand,
    actions: [viewExpect("list"), rowDrag("m1", ROW("t2"), "mouse"), release(), count(".row-line", 0), expect(".toast-offer .toast", "Moved “Dome set”."), expect(".toast-offer .button-small", "Undo"), shown(".toast-offer .toast-x", 1), inWindow(".toast-offer")],
  });
  add("list/sorted-refusal/mac", "mesa", { place: listPlace, sizes: "smallest", list: byStart, actions: refused("mouse") });
  add("list/sorted-refusal/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: byStart, actions: [...refused("touch"), NOTE_BUTTONS] });
  const ADD_IN = (section) => `tr.add-row[data-add="${section}"] input`;
  const NOTICE = ".list-body + .list-notice";
  const addRows = (sections, px, part = ".add-cell") => [
    viewExpect("list"),
    count("table.list tbody tr.grp", sections),
    count("table.list tr.add-row", sections),
    height("table.list tr.add-row", px, px),
    within_(`tr.add-row ${part}`, "td", sections),
  ];
  const noticed = (text) => [expect(`${NOTICE} [role="status"]`, text), expect(`${NOTICE} .list-notice-undo`, "Undo"), count(`${NOTICE} button[aria-label="Close"]`, 1), inWindow(NOTICE), uncovered(`${NOTICE} button`)];
  const addTyped = [
    fill(ADD_IN("outline:g1"), "Balance the mirror cell"),
    key("Enter", "Enter"),
    ...noticed("Added task “Balance the mirror cell”."),
    paste(ADD_IN("outline:g1"), "- Coat the mirror\n- Align the finder"),
    ...noticed("Added 2 tasks to “Site works · dome and pier”."),
    expect("table.list tr[data-lrow] .list-name", "Align the finder"),
    valued(ADD_IN("outline:g1"), ""),
    inWindow(ADD_IN("outline:g1")),
  ];
  add("list/add/mac", "mesa-people", { place: listPlace, sizes: "widest", list: byHand, actions: [...addRows(5, 34), within_("tr.add-row input", "td", 5), ...addTyped] });
  add("list/add/ipad", "mesa-people-ios-pad", {
    place: listPlace,
    sizes: "ipad-11-portrait",
    list: byHand,
    actions: [...addRows(5, 34, ".add-plus"), height("tr.add-row .add-in", 44, 44), fontMin("tr.add-row input", 16), { hit44: [".add-row input"], whole: true }, ...addTyped, { hit44: [`${NOTICE} button`] }],
  });
  add("list/add/compact", "mesa-people", { place: listPlace, sizes: "standard", device: compact, list: byHand, actions: [...addRows(5, 28), within_("tr.add-row input", "td", 5)] });
  add("list/add/empty", "blank-plan", {
    place: listPlace,
    sizes: "standard-and-smallest",
    actions: [
      count("table.list tr.add-row", 1),
      count("table.list tbody tr", 1),
      expect(".list-wrap .note", EMPTY_PLAN),
      endsAbove("table.list", ".list-wrap .note"),
      fill(ADD_IN("outline:none"), "Balance the mirror cell"),
      key("Enter", "Enter"),
      ...noticed("Added task “Balance the mirror cell”."),
      count(".list-wrap .note", 0),
      count("table.list tr.add-row", 1),
    ],
  });
  add("list/add/step", "mesa-steps", {
    place: listPlace,
    sizes: "standard",
    list: listPrefs({ scope: "all", group: "step" }),
    actions: [viewExpect("list"), expect("table.list tr.grp .grp-name", "No step"), count('tr.add-row[data-add="step:none"]', 0), count('tr.add-row[data-add="step:now"]', 1)],
  });
  add("list/add/too-many", "mesa", {
    place: listPlace,
    sizes: "smallest",
    list: byHand,
    actions: [
      viewExpect("list"),
      paste(ADD_IN("outline:g1"), Array.from({ length: 201 }, (_, i) => `Task ${i + 1}`).join("\n")),
      expect(`${NOTICE} [role="alert"]`, "That is 201 lines. Paste at most 200 at a time."),
      count(`${NOTICE} .list-notice-undo`, 0),
      inWindow(NOTICE),
      uncovered(`${NOTICE} button`),
      inWindow(ADD_IN("outline:g1")),
    ],
  });
  const ROW_NAME = (id) => `${ROW(id)} .list-name`;
  const ROW_STATUS = (id) => `${ROW(id)} td > .st`;
  const CELL = (id, col) => `${ROW(id)} td[data-cell="${col}"]`;
  const EDITOR = ".cell-edit input";
  const editing = (id, col, px) => [count(".cell-edit", 1), count(`${CELL(id, col)} > .cell-edit`, 1), height(ROW(id), px, px), height(EDITOR, px - 1, px - 1), inWindow(EDITOR), uncovered(EDITOR)];
  const nameOpened = [
    viewExpect("list"),
    height(ROW("t2"), 34, 34),
    clickWith(ROW_NAME("t2"), 0),
    ...editing("t2", "name", 34),
    within_(EDITOR, "td", 1),
    meets(EDITOR, "right", `${ROW("t2")} td.item`, "right"),
    count("table.list tr.selected", 1),
  ];
  add("list/edit/name", "mesa-people", { place: listPlace, sizes: "widest", list: byHand, actions: [...nameOpened, valued(EDITOR, "Dome shell delivery, crane and bolts")] });
  add("list/edit/name/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: byHand, actions: [...nameOpened, count(".inspector-overlay-layer", 0), fontMin(EDITOR, 16)] });
  add("list/edit/name/compact", "mesa-people", { place: listPlace, sizes: "standard", device: compact, list: byHand, actions: [viewExpect("list"), clickWith(ROW_NAME("t2"), 0), ...editing("t2", "name", 28), within_(EDITOR, "td", 1)] });
  const dateOpened = [viewExpect("list"), clickWith(CELL("t2", "start"), 0), ...editing("t2", "start", 34), widths(EDITOR, 140, 240)];
  const DATE_FLOATS = [`${EDITOR}[type="date"]`];
  add("list/edit/date", "mesa-people", { place: listPlace, sizes: "widest", floats: DATE_FLOATS, list: byHand, actions: [...dateOpened, count(`${EDITOR}[type="date"]`, 1)] });
  add("list/edit/date/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", floats: DATE_FLOATS, list: byHand, actions: [...dateOpened, fontMin(EDITOR, 16)] });
  const SELECT = ".cell-edit select";
  const stepOpened = [viewExpect("list"), clickWith(CELL("t2", "step"), 0), count(`${CELL("t2", "step")} > .cell-edit`, 1), height(ROW("t2"), 34, 34), height(SELECT, 33, 33), within_(SELECT, "td", 1), valued(SELECT, "now"), inWindow(SELECT), uncovered(SELECT)];
  add("list/edit/step", "mesa-people", { place: listPlace, sizes: "standard-and-smallest", list: byHand, actions: stepOpened });
  add("list/edit/step/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: byHand, actions: [...stepOpened, fontMin(SELECT, 16)] });
  const PEOPLE_POP = '.filter-pop[role="dialog"][aria-label="Assignees"]';
  const peopleCell = (id) => [
    viewExpect("list"),
    clickWith(CELL(id, "assignees"), 0),
    height(ROW(id), 34, 34),
    height(".cell-people", 33, 33),
    within_(".cell-people", "td", 1),
    count(PEOPLE_POP, 1),
    count(`${PEOPLE_POP} .filter-row`, 3),
    count(`${PEOPLE_POP} .popover-close`, 1),
    inWindow(PEOPLE_POP),
    uncovered(`${PEOPLE_POP} .filter-row`),
    uncovered(`${PEOPLE_POP} .popover-close`),
  ];
  add("list/edit/people", "mesa-people", { place: listPlace, sizes: "standard-and-smallest", list: byHand, dialog: true, actions: [...peopleCell("t2"), count(`${PEOPLE_POP} input:checked`, 2)] });
  add("list/edit/people/ipad", "mesa-people-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", list: byHand, dialog: true, actions: [...peopleCell("t2"), { hit44: [`${PEOPLE_POP} .filter-row`, `${PEOPLE_POP} .popover-close`] }] });
  add("list/edit/people/low", "mesa-people", { place: listPlace, sizes: "smallest", list: byHand, dialog: true, actions: [viewExpect("list"), reveal(ROW("t10")), still(), reveal(ROW("u5")), still(), ...peopleCell("u5"), endsAbove(PEOPLE_POP, ".cell-people")] });
  add("list/edit/refused", "mesa-people", {
    place: listPlace,
    sizes: "standard-and-smallest",
    list: byHand,
    actions: [
      viewExpect("list"),
      clickWith(ROW_NAME("t2"), 0),
      fill(EDITOR, ""),
      key("Enter", "Enter"),
      expect(`${NOTICE} [role="alert"]`),
      count(`${NOTICE} button[aria-label="Close"]`, 1),
      count(`${NOTICE} .list-notice-undo`, 0),
      inWindow(NOTICE),
      uncovered(`${NOTICE} button`),
      count(`${EDITOR}[aria-invalid="true"]`, 1),
      ...editing("t2", "name", 34),
    ],
  });
  const lastRows = reveal("table.list tbody tr:last-child");
  add("list/edit/pinned", "scale", {
    place: listPlace,
    sizes: "standard",
    actions: [
      viewExpect("list"),
      count("table.list tbody tr.list-pad", 1),
      clickWith("table.list tbody tr[data-lrow] .list-name", 0),
      valued(EDITOR, "WS01 task 01"),
      lastRows,
      still(),
      lastRows,
      still(),
      lastRows,
      still(),
      scrolledTo(".list-wrap", "down"),
      count("table.list tbody tr.list-pad", 3),
      atMost("table.list tbody tr[data-lrow]", 61),
      valued(EDITOR, "WS01 task 01"),
    ],
  });
  const quietEdit = [viewExpect("list"), clickWith(ROW_NAME("t2"), 0), count(EDITOR, 1), count("table.list tr.selected", 1), count(".inspector-overlay-layer", 0), count(".sheet", 0), inWindow(EDITOR), uncovered(EDITOR)];
  add("list/edit/narrow", "mesa-people", { place: listPlace, sizes: "smallest", list: byHand, actions: quietEdit });
  add("list/edit/narrow/sheet", "mesa-people", { place: listPlace, sizes: "narrow", list: byHand, actions: quietEdit });
  const GROUP_ROWS = { list: ["Open", "New task in this group", "Delete"], timeline: ["Open", "New task in this group", "Collapse", "Delete"] };
  const groupMenu = (on, rows) => [context(on), htmlMenu(rows), inWindow(".context-menu"), uncovered('.context-menu [role="menuitem"]')];
  const GROUP_IN = { list: 'tr.grp[data-group-row^="outline:"] .grp-name', timeline: ".tl-row.group .name" };
  ["list", "timeline"].forEach((view) => {
    const place = { view, zoom: "W" };
    add(`${view}/group-menu`, "mesa-people", { place, sizes: "standard-and-smallest", actions: [viewExpect(view), ...groupMenu(GROUP_IN[view], GROUP_ROWS[view])] });
    add(`${view}/group-menu/android`, "mesa-people-android-pad", { place, sizes: "android-tablets", actions: [viewExpect(view), ...groupMenu(GROUP_IN[view], GROUP_ROWS[view]), { hit44: ['.context-menu [role="menuitem"]'] }] });
  });
  add("timeline/group-menu/collapsed", "mesa-people", { place: { view: "timeline", zoom: "W" }, sizes: "smallest", actions: [viewExpect("timeline"), context(GROUP_IN.timeline), click('.context-menu [role="menuitem"]', "Collapse"), count(".context-menu", 0), ...groupMenu(GROUP_IN.timeline, GROUP_ROWS.timeline.map((r) => (r === "Collapse" ? "Expand" : r)))] });
  add("list/group-menu/android-phone", "mesa-people-android-phone", { place: listPlace, sizes: "android-phones", actions: [...groupMenu("button.psec-title", GROUP_ROWS.list), { hit44: ['.context-menu [role="menuitem"]'] }] });
  add("list/edit/read-only", "share-viewer", { place: listPlace, sizes: "smallest", net: { ws: "silent" }, actions: [viewExpect("list"), atMost("table.list tbody tr[data-lrow]", 60), expect("table.list tr[data-lrow] .list-name"), count(".cell-open", 0), count("td[data-cell]", 0), count(".add-row", 0)] });
  const PADD_IN = '.padd[data-add="outline:g1"] input';
  const PHONE_NOTICE = ".phone-list > .list-notice";
  [
    ["ios", "mesa-ios-phone", "phone"],
    ["android", "mesa-android-phone", "android-phones"],
  ].forEach(([os, fixture, sizes]) =>
    add(`list/add/phone/${os}`, fixture, {
      place: listPlace,
      sizes,
      list: byHand,
      actions: [
        count(".phone-list .psec > .prows > .padd:last-child", 5),
        height(".padd input", 44, 44),
        within_(".padd input", ".padd", 5),
        fontMin(".padd input", 16),
        { hit44: [PADD_IN] },
        fill(PADD_IN, "Balance the mirror cell"),
        key("Enter", "Enter"),
        expect(`${PHONE_NOTICE} [role="status"]`, "Added task “Balance the mirror cell”."),
        paste(PADD_IN, "- Coat the mirror\n- Align the finder"),
        expect(`${PHONE_NOTICE} [role="status"]`, "Added 2 tasks to “Site works · dome and pier”."),
        expect(".phone-list .prow-name", "Align the finder"),
        valued(PADD_IN, ""),
        inWindow(PHONE_NOTICE),
        uncovered(`${PHONE_NOTICE} button`),
        { hit44: [`${PHONE_NOTICE} button`] },
        partsInLine(PHONE_NOTICE),
        inWindow(PADD_IN),
        uncovered(PADD_IN),
        endsAbove(PADD_IN, PHONE_NOTICE),
        within_(PHONE_NOTICE, ".phone-main", 1),
        ...(os === "ios" ? [] : [endsAbove(PHONE_NOTICE, ".phone-views")]),
        count(".phone-list .psec:first-of-type .prow", 7),
      ],
    }),
  );
  add("phone-list/row-drag", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    list: byHand,
    actions: [
      { hit44: [".phone-list .psec:first-of-type .row-grip"] },
      count("[data-insert]", 0),
      rowDrag("m1", ROW("t2"), "touch"),
      count(`${ROW("t2")}[data-insert="before"]`, 1),
      count("[data-insert]", 1),
      style(ROW("t2"), "height", "2px", "::after"),
      style(ROW("t2"), "position", "absolute", "::after"),
      count(".row-lifted", 1),
      inWindow(".row-label"),
      rowsStill(),
      count("[data-insert]", 1),
    ],
  });
  add("phone-list/row-moved", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    list: byHand,
    actions: [rowDrag("m1", ROW("t2"), "touch"), release(), count("[data-insert]", 0), expect(".toast-offer .button-small", "Undo"), inWindow(".toast-offer"), { hit44: [".toast-offer button"] }],
  });
  add("phone-list/sorted-refusal", "mesa-ios-phone", { place: listPlace, sizes: "phone", list: byStart, actions: [...refused("touch").slice(1), NOTE_BUTTONS] });
  const BOX = (id) => `${ROW(id)} .pick-box`;
  const BULK = (name) => `.selbar [data-bulk="${name}"]`;
  const BULK_ROW = '.context-menu.headed [role="menu"] [role^="menuitem"]';
  const picks = (...ids) => [viewExpect("list"), count(".selbar", 0), ...ids.map((id) => click(BOX(id)))];
  const pickedAre = (n) => [expect(".selbar .selbar-count", `${n} selected`), count('.pick-box[aria-checked="true"]', n), count("table.list tr.selected", n), count("table.list.picking", 1)];
  const selbarPlaced = [inWindow(".selbar"), inWindow(".selbar button"), uncovered(".selbar button"), within_(".selbar", ".view", 1), centredAcross(".selbar", ".view")];
  const threePicked = [...picks("t2", "t3", "t4"), ...pickedAre(3), ...selbarPlaced];
  const DATES_ROWS = ["1 week earlier", "1 day earlier", "1 day later", "1 week later", "2 weeks later"];
  const bulkMenu = (heading, rows) => [
    expect(".context-menu.headed .context-menu-heading", heading),
    ...(rows === null ? [] : [htmlMenu(rows)]),
    inWindow(".context-menu.headed"),
    endsAbove(".context-menu.headed", ".selbar"),
    uncovered(".context-menu.headed .context-menu-heading"),
  ];
  const SELECT_HITS = { hit44: [".selbar button", ".filter-bar [data-select-mode]"] };
  const boxesOnTouch = [widths(".pick-box", 44, 44), widths(".pick-mark", 18, 18), meets(BOX("t2"), "right", `${ROW("t2")} .row-grip`, "left")];
  const BULK_STEPS = ["Now", "Next", "Later", "Done"];
  add("select/list/three", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    actions: [
      viewExpect("list"),
      clickWith(ROW_STATUS("t2"), 0),
      count("table.list tr.selected", 1),
      count(".selbar", 0),
      clickWith(ROW_NAME("t3"), 4),
      clickWith(ROW_NAME("t4"), 4),
      ...pickedAre(3),
      expect(".slot-panel .panel h2", "Plan"),
      widths(".pick-mark", 18, 18),
      meets(BOX("t2"), "right", `${ROW("t2")} .row-grip`, "left"),
      oneLine(".selbar"),
      ...selbarPlaced,
    ],
  });
  add("select/list/range", "mesa", { place: listPlace, sizes: "standard", actions: [viewExpect("list"), clickWith(ROW_STATUS("t3"), 0), clickWith(ROW_NAME("t7"), 8), ...pickedAre(4), ...selbarPlaced] });
  add("select/list/three/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", actions: [...threePicked, count(".inspector-overlay-layer", 0), ...boxesOnTouch, SELECT_HITS] });
  add("select/list/three/android", "mesa-android-pad", { place: listPlace, sizes: "android-tablet-portrait", actions: [...threePicked, count(".inspector-overlay-layer", 0), ...boxesOnTouch, SELECT_HITS] });
  add("select/list/all", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    actions: [viewExpect("list"), key("a", "KeyA", 4), expect(".selbar .selbar-count", "22 selected"), reveal(ROW("t10")), reveal(ROW("u5")), endsAbove(ROW("u5"), ".selbar"), ...selbarPlaced],
  });
  add("select/list/extend", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    actions: [
      viewExpect("list"),
      clickWith(ROW_STATUS("t3"), 0),
      ...Array.from({ length: 12 }, () => key("ArrowDown", "ArrowDown", 8)),
      ...pickedAre(13),
      endsAbove("table.list tbody tr:nth-last-child(1 of .selected)", ".selbar"),
      ...selbarPlaced,
    ],
  });
  add("select/palette", "mesa", {
    place: listPlace,
    sizes: "standard",
    dialog: true,
    actions: [
      ...threePicked,
      key("k", "KeyK", 4),
      expect('.palette[role="dialog"]'),
      expect(".palette-item .palette-label", "Clear the selection"),
      expect(".palette-item .palette-label", "Move 3 tasks to the Trash"),
      expect(".palette-item .palette-label", "Move 3 tasks to Done"),
    ],
  });
  add("select/list/drag", "mesa", {
    place: listPlace,
    sizes: "standard",
    list: listPrefs({ scope: "all", group: "step" }),
    actions: [
      ...threePicked,
      rowDrag("t2", 'tr.grp[data-group-row="step:next"]', "mouse"),
      count("tr.row-lifted", 3),
      count(".row-line", 0),
      expect(".row-label", "3 tasks"),
      inWindow(".row-label"),
      rowsStill(),
      count("tr.grp.lit", 1),
    ],
  });
  add("select/step-menu", "mesa", { place: listPlace, sizes: "smallest", actions: [...threePicked, click(BULK("step")), ...bulkMenu("Set the step", BULK_STEPS), uncovered(BULK_ROW)] });
  add("select/step-menu/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", actions: [...threePicked, click(BULK("step")), asked(BULK_STEPS)] });
  add("select/step-menu/android", "mesa-android-pad", {
    place: listPlace,
    sizes: "android-tablet-portrait",
    actions: [...threePicked, click(BULK("step")), ...bulkMenu("Set the step", BULK_STEPS), uncovered(BULK_ROW), { hit44: [BULK_ROW] }],
  });
  add("select/assign-menu", "mesa-people", {
    place: listPlace,
    sizes: "smallest",
    actions: [viewExpect("list"), click(".filter-bar [data-select-mode]", "Select"), click(BOX("t2")), ...pickedAre(1), click(BULK("assign")), ...bulkMenu("Assign to", ["Mira Okafor ✓", "Ole Berg", "Ana Ruiz ✓", "Nobody"]), uncovered(BULK_ROW)],
  });
  add("select/dates-menu", "mesa", {
    place: listPlace,
    sizes: "smallest",
    actions: [...threePicked, click(BULK("dates")), ...bulkMenu("Move by working days", DATES_ROWS), uncovered(BULK_ROW)],
  });
  add("select/group-menu", "mesa", {
    place: listPlace,
    sizes: "smallest",
    actions: [...threePicked, click(BULK("group")), ...bulkMenu("Move to group", ["Site works · dome and pier", "Commission", "Visitor services", "Debut", "Not in a group"]), uncovered(BULK_ROW)],
  });
  add("select/group-menu/many", "scale", {
    place: listPlace,
    sizes: "smallest",
    actions: [viewExpect("list"), click('.pick-box[aria-label="Select “WS01 task 01”"]'), click('.pick-box[aria-label="Select “WS01 task 02”"]'), expect(".selbar .selbar-count", "2 selected"), click(BULK("group")), ...bulkMenu("Move to group", null)],
  });
  add("select/toast", "mesa", {
    place: listPlace,
    sizes: "standard-and-smallest",
    actions: [...picks("t2", "m1", "m2"), ...pickedAre(3), click(BULK("step")), click(BULK_ROW, "Done"), ...pickedAre(3), count(".toasts .toast", 1), endsAbove(".toasts", ".selbar"), ...selbarPlaced, inWindow(".toasts")],
  });
  const menuOverUndo = [click(BULK("step")), click(BULK_ROW, "Done"), expect(".toast-offer .toast-actions button", "Undo"), click(BULK("dates")), ...bulkMenu("Move by working days", DATES_ROWS), expect(".toast-offer .toast-actions button", "Undo"), uncovered(BULK_ROW)];
  add("select/menu-over-undo", "mesa", { place: listPlace, sizes: "smallest", actions: [...threePicked, ...menuOverUndo] });
  add("select/menu-over-undo/android", "mesa-android-pad", { place: listPlace, sizes: "android-tablet-portrait", actions: [...threePicked, ...menuOverUndo] });
  add("select/narrow", "mesa", { place: listPlace, sizes: "sheet-desk", actions: [...picks("t2"), ...pickedAre(1), click(BOX("t3")), ...pickedAre(2), count(".inspector-overlay-layer", 0), ...selbarPlaced] });
  const PAPER = { v: 1, mode: "fixed", active: "paper", dark: "cyberdeck", light: "daylight", mine: [] };
  const onPaper = count('html[data-scheme="light"]', 1);
  const pickedRows = ["group Move to", "Now ✓", "Next", "Later", "Done", "group Assign", "Mira Okafor", "Ole Berg", "Ana Ruiz", "Delete"];
  const pickedMenu = (on, rows = pickedRows) => [context(on), expect(".context-menu-heading", "3 tasks"), htmlMenu(rows), inWindow(".context-menu"), uncovered(".context-menu-heading"), uncovered(BULK_ROW), count(".selbar", 1)];
  add("select/row-menu/list", "mesa-people", { place: listPlace, sizes: "standard-and-smallest", actions: [...threePicked, ...pickedMenu(ROW_NAME("t2"))] });
  add("select/row-menu/list/android", "mesa-people-android-pad", { place: listPlace, sizes: "android-tablets", actions: [...threePicked, ...pickedMenu(ROW_NAME("t2")), { hit44: [BULK_ROW] }] });
  add("select/list/light", "mesa-people", { place: listPlace, sizes: "standard", theme: PAPER, actions: [onPaper, ...threePicked, click(BULK("assign")), ...bulkMenu("Assign to", null), uncovered(BULK_ROW)] });
  add("list/edit/light", "mesa-people", { place: listPlace, sizes: "smallest", theme: PAPER, list: byHand, actions: [onPaper, ...nameOpened, fill(EDITOR, ""), key("Enter", "Enter"), expect(`${NOTICE} [role="alert"]`), inWindow(NOTICE), uncovered(`${NOTICE} button`)] });
  add("select/read-only", "share-viewer", { place: listPlace, sizes: "smallest", net: { ws: "silent" }, actions: [viewExpect("list"), expect(".filter-bar"), count(".pick-box", 0), count("[data-select-mode]", 0), count("table.list.rows-pick", 0)] });
  add("select/density-compact", "mesa", { place: listPlace, sizes: "standard", device: compact, actions: [...threePicked, height("table.list tbody tr[data-lrow]", 28, 28), height(".pick-mark", 18, 18)] });
  add("select/text-small", "mesa", { place: listPlace, sizes: "standard", device: small, actions: [...threePicked, oneLine(".selbar")] });
  add("print/scale", "scale-print", {
    sizes: "standard",
    shotMedia: "print",
    actions: [
      expect(".tl-row .name", "WS01 task 01"),
      key("p", "KeyP", 4),
      click(".modal-print .button-primary"),
      count(".modal-print", 0),
      count("body > .print-sheet", 1),
      style("body > .print-sheet", "display", "none"),
      media("print"),
      expect(".print-sheet h1", "Scale: 1,000 items"),
      count(".print-sheet tbody tr", 1000),
      style("#root", "display", "none"),
      style("body > .print-sheet", "display", "block"),
      style("body", "background-color", "rgb(255, 255, 255)"),
      style(".print-sheet .print-bar:not(.group)", "border-top-color", "rgb(43, 110, 128)"),
      style(".print-sheet .print-bar:not(.group)", "border-top-style", "solid"),
      media("screen"),
      style("body > .print-sheet", "display", "none"),
    ],
  });
  const printAsked = (title, rows) => [
    key("p", "KeyP", 4),
    expect('.modal-print[role="dialog"] h3', title),
    count(".print-options fieldset", 3),
    count(".print-desk .print-paper", 1),
    count(".print-desk tbody tr", rows),
    within_(".print-paper", ".print-desk", 1),
    scrollsX(".modal-print", false),
    inWindow(".modal-print .modal-actions button:last-child"),
  ];
  add("print/dialog", "mesa", { sizes: "desktop-and-compact", dialog: true, actions: [...printAsked("Print plan", 16), inWindow(".modal-print"), corner(".modal-close", ".modal", "top-leading", 20)] });
  add("print/dialog-compact", "mesa", { sizes: "mac-compact", dialog: true, actions: printAsked("Print plan", 16) });
  add("print/dialog-portrait", "scale-print", { sizes: "standard-and-smallest", dialog: true, actions: [...printAsked("Print plan", 18), click(".print-options label", "Portrait"), count(".print-desk tbody tr", 12), expect(".print-preview .note", "The preview shows only the first A4 page. All 1,000 rows are printed.")] });
  add("print/dialog-long", "long-names", { sizes: "standard-and-smallest", dialog: true, actions: [key("p", "KeyP", 4), expect('.modal-print[role="dialog"] h3', "Print plan"), within_(".print-paper", ".print-desk", 1)] });
  add("print/filtered", "mesa-print", {
    sizes: "standard",
    shotMedia: "print",
    filter: filterOf({ when: "now" }),
    actions: [
      expect(".filter-bar .filter-count", "4 of 22 tasks"),
      key("p", "KeyP", 4),
      click(".modal-print .button-primary"),
      count(".modal-print", 0),
      count("body > .print-sheet", 1),
      media("print"),
      count(".print-sheet .print-sub", 2),
      expect(".print-sheet .print-sub", "Filter: Dates Running this week · 4 of 22 tasks"),
      style(".print-sheet .print-sub", "margin-bottom", "0px"),
      count(".print-sheet tbody tr:not(.print-group)", 4),
      count(".print-sheet tbody tr.print-group", 2),
      media("screen"),
      style("body > .print-sheet", "display", "none"),
    ],
  });
  VIEWS.forEach(([slug, place]) =>
    add(`long-names/${slug}`, "long-names", {
      place,
      ...(place.view === "timeline" ? { panes: OUTLINE_CLOSED } : {}),
      clip: true,
      actions: [
        viewExpect(place.view),
        ...(place.view === "list" ? [width("table.list tbody tr:not(.grp) td.item", 180, 100000)] : []),
        ...(place.view === "board" ? [style(".card .card-name", "-webkit-line-clamp", "2")] : []),
        ...(place.view === "list" ? [ellipsed(".plan-head .plan-name-input")] : []),
        shown(".sidebar .entry-more", 1),
        count(".sidebar .entry", 2),
      ],
    }),
  );
  add("choices", "choices", {
    dialog: true,
    actions: [
      expect(".plan-head .chip-amber", "3 open choices · Choose…"),
      expect(".plan-head button.chip-amber", "1 held"),
      expect(".plan-head .calendar-banner .banner-text", CALENDAR_BANNER),
      tap(".tl-row .name", PICKED_CHOICE),
      expect(".slot-panel .choice-banner button", "Choose"),
      click(".slot-panel .choice-banner button", "Choose"),
      count('[role="dialog"] .choice-col', 3),
    ],
  });
  add("unreadable", "unreadable", {
    actions: [
      count(".plan-head .head-line.bad", 1),
      expect(".plan-head .head-line.bad", UNREADABLE_LINE),
      expect(".plan-head .chip-cyan", "Receiving… · 1 change waiting"),
      count(".plan-head .forward-lock", 1),
      expect(".plan-head .forward-lock", NEWER_PLAN),
      expect(".toolbar button:disabled", "+ New"),
    ],
  });
  add("unreadable/ios-pad", "unreadable-ios-pad", {
    sizes: "ipad-11-landscape",
    actions: [expect(".plan-head .forward-lock", NEWER_PLAN), expect(".toolbar button:disabled", "+ New"), hitChrome("toolbar")],
  });
  add("unreadable/ios-phone", "unreadable-ios-phone", {
    sizes: "phone",
    actions: [expect(".phone-status .status-strip .status-text", NEWER_PLAN), hitChrome("phoneBars", "phoneStatus")],
  });
  add("two-choices", "two-choices", {
    actions: [
      expect(".plan-head .chip-amber", "2 open choices · Choose…"),
      click(".plan-head .chip-button", "Choose…"),
      count(".plan-head .choice-list li", 2),
    ],
  });
  const WORKING_ROW = '.summary-row[data-summary-row="working-time"]';
  const WORKING_MODAL = ".modal-settings[data-settings-modal]";
  const workingTimeShown = [
    expect(`${WORKING_MODAL} .modal-head h3`, "Working time"),
    expect(`${WORKING_MODAL} .settings-nav-item[aria-current="page"]`, "Working time"),
    count('[role="dialog"]', 1),
    count(".modal-wide", 0),
    expect(`${WORKING_MODAL} section.settings-section[data-section="working-time"]:not([hidden]) .cal-grid select`),
    expect(`${WORKING_MODAL} .cal-inline-actions button`, "Review changes…"),
    inWindow(WORKING_MODAL),
  ];
  add("calendar-dialog", "mesa", {
    sizes: "both",
    dialog: true,
    actions: [click(`.slot-panel ${WORKING_ROW}`), ...workingTimeShown, width('.closure-add input[type="text"]', 300, 100000)],
  });
  const calendarFromSheet = [click(".toolbar button", "Plan"), click(`.sheet[role="dialog"] ${WORKING_ROW}`), count(".sheet", 0), ...workingTimeShown];
  add("calendar-dialog/compact", "mesa", { sizes: "compact-all", dialog: true, actions: calendarFromSheet });
  add("choice-dialog", "choices", {
    sizes: "dialog",
    dialog: true,
    actions: [click(".plan-head button.chip-amber", "1 held"), count('[role="dialog"] .choice-col', 3)],
  });
  add("palette", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [key("k", "KeyK", 4), expect('.palette[role="dialog"]'), expect(".palette-item .palette-label")],
  });
  const SETTINGS_MODAL = ".modal-settings[data-settings-modal]";
  const SETTINGS_SHOWN = `${SETTINGS_MODAL} section.settings-section:not([hidden])`;
  const SETTINGS_SHEET = '.sheet[role="dialog"][aria-label="Settings"]';
  const SHEET_TITLE = `${SETTINGS_SHEET} .sheet-head .sheet-title`;
  const SHEET_BACK = `${SETTINGS_SHEET} .sheet-head .sheet-start .sheet-lead button.sheet-back`;
  const ROOT_SHOWN = `${SETTINGS_SHEET} .settings-root:not([hidden])`;
  const sheetPage = (slug) => `${SETTINGS_SHEET} section.settings-page[data-section="${slug}"]:not([hidden])`;
  const pushPage = (label) => [click(`${ROOT_SHOWN} button.settings-root-row .settings-root-name`, label), expect(SHEET_TITLE, label), count(ROOT_SHOWN, 0), expect(`${SHEET_BACK}[aria-label="Back to Settings"]`), focusOn(SHEET_BACK)];
  const backToRoot = (slug) => [click(SHEET_BACK), focusOn(`${SETTINGS_SHEET} button.settings-root-row[data-section="${slug}"]`), expect(SHEET_TITLE, "Settings"), count(ROOT_SHOWN, 1), count(SHEET_BACK, 0), count(`${SETTINGS_SHEET} section.settings-page[data-section="${slug}"][hidden]`, 1)];
  const rootOpened = (opener) => [...opener, expect(SHEET_TITLE, "Settings"), count(ROOT_SHOWN, 1), count(`${SETTINGS_SHEET} section.settings-page`, 0)];
  const fromPlans = [click(".phone-head button", "Plans"), click(".plans-sheet button.plans-settings-row", "Settings…")];
  const SETTINGS_GEAR = '.toolbar button[aria-label="Settings"]';
  const APP_LABELS = ["General", "Theme", "Sync", "Import & export"];
  const PLAN_LABELS = ["Overview", "People", "Workflow", "Working time", "Defaults", "Baselines", "Danger zone"];
  const SECTION_LABELS = [...APP_LABELS, ...PLAN_LABELS];
  const SECTION_SLUGS = ["general", "theme", "sync", "files", "overview", "people", "workflow", "working-time", "defaults", "baselines", "danger"];
  const PLAN_NAME = "MESA 1.0";
  const sectionOn = (label) => [expect(`${SETTINGS_MODAL} .modal-head h3`, label), expect(`${SETTINGS_MODAL} .settings-nav-item[aria-current="page"]`, label), count(`${SETTINGS_MODAL} section.settings-section:not([hidden])`, 1)];
  const ICS_HINT = `Dated milestones of “${PLAN_NAME}” as all-day events.`;
  const BACKUP_HINT = "One .zip with every plan as a .webboard file. Unzip it and import a plan to restore it. Templates, saved views and plans in the Trash are not included.";
  const PEOPLE_EMPTY_LINE = "No people yet. Add someone to assign tasks and milestones.";
  const peopleTable = (scope) => [
    expect(`${scope} [data-settings-row="people.people"] .settings-label`, "People"),
    expect(`${scope} [data-settings-row="people.people"] p.settings-line.people-empty`, PEOPLE_EMPTY_LINE),
    count(`${scope} p.people-line[role="status"]:empty`, 1),
    style(`${scope} p.people-line`, "display", "none"),
    count(`${scope} li.people-row`, 0),
    count(`${scope} .people-head`, 0),
    expect(`${scope} [data-settings-row="people.people"] .people-foot`, "Order here is the order of avatars on cards. Up to 8 people per item."),
    expect(`${scope} [data-settings-row="people.add"] button.people-add`, "+ Add person"),
  ];
  const peopleList = (scope) => [
    expect(`${SETTINGS_SHEET} .sheet-head .sheet-actions button.sheet-edit:not([aria-pressed])`, "Edit"),
    expect(`${scope} [data-settings-row="people.people"] p.settings-line.people-empty`, PEOPLE_EMPTY_LINE),
    count(`${scope} p.people-line[role="status"]:empty`, 1),
    style(`${scope} p.people-line`, "display", "none"),
    count(`${scope} ul.ios-list[data-list="people"] > li.ios-row[data-person]`, 0),
    count(`${scope} li.people-row`, 0),
    count(`${scope} .people-head`, 0),
    expect(`${scope} ul.ios-list[data-list="people"] > li:last-child[data-settings-row="people.add"] button.ios-add`, "+Add person"),
    count(`${scope} button.ios-add .ios-plus[aria-hidden="true"]`, 1),
    height(`${scope} button.ios-add`, 44, 60),
    expect(`${scope} p.settings-foot`, "Tap Edit to reorder or remove people."),
  ];
  const BY_DATES_LINE = "Columns follow dates. Edit a step or drag a card to use your own steps.";
  const workflowList = (scope) => [
    expect(`${SETTINGS_SHEET} .sheet-head .sheet-actions button.sheet-edit:not([aria-pressed])`, "Edit"),
    expect(`${scope} [data-settings-row="workflow.steps"] .workflow-line[role="status"] [data-by-dates]`, BY_DATES_LINE),
    count(`${scope} .workflow-line .board-problem`, 0),
    count(`${scope} ul.ios-list[data-list="workflow"] > li.ios-row[data-step]`, 4),
    count(`${scope} li.workflow-row`, 0),
    count(`${scope} .workflow-head`, 0),
    count(`${scope} [role="radiogroup"]`, 0),
    expect(`${scope} li.ios-row[data-step="now"] button.ios-row-main .ios-row-name`, "Now"),
    count(`${scope} li.ios-row[data-step] button.ios-row-main .swatch`, 4),
    expect(`${scope} li.ios-row[data-step="done"] button.ios-row-main .ios-flag`, "completes"),
    count(`${scope} .ios-flag`, 1),
    count(`${scope} button.ios-row-main .ios-row-count`, 4),
    count(`${scope} button.ios-row-main .settings-chev[aria-hidden="true"]`, 4),
    count(`${scope} button.ios-minus, ${scope} button.ios-grip`, 0),
    height(`${scope} li.ios-row[data-step="now"] button.ios-row-main`, 44, 60),
    expect(`${scope} ul.ios-list[data-list="workflow"] > li:last-child[data-settings-row="workflow.add"] button.ios-add`, "+Add step"),
    height(`${scope} button.ios-add`, 44, 60),
    expect(`${scope} p.settings-foot`, "Tap Edit to reorder or delete steps."),
    expect(`${scope} [data-settings-row="workflow.new-items"] .workflow-new`, "New undated items go to “Later” until this plan uses steps."),
  ];
  const HOLIDAY_SOURCES = [
    "Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.",
    "UK bank holidays: GOV.UK, Open Government Licence v3.0.",
    "US federal holidays: opm.gov.",
  ];
  const aboutChecks = (scope) => [expect(`${scope} .settings-about .out-link`, "Privacy policy"), unclipped(`${scope} .settings-about .out-link`), ...HOLIDAY_SOURCES.map((line) => expect(`${scope} .settings-about p`, line))];
  const sectionChecks = (scope, form = "table") => [
    ["general", "General", [count(`${scope} [data-settings-row="general.device"] input.settings-device-name[aria-label="Device name"]`, 1), expect(`${scope} [data-settings-row="general.me"] button.settings-pick[data-pick="me"]`, "Nobody"), expect(`${scope} [data-settings-row="general.updates"] .update-line .update-status`, "Up to date · checked 09:00"), count(`${scope} img.about-mark`, 1), loaded(`${scope} img.about-mark`), ...aboutChecks(scope)]],
    ["theme", "Theme", [expect(`${scope} .theme-body`), expect(`${scope} button`, "Save theme")]],
    ["sync", "Sync", [expect(`${scope} .settings-status.cyan`, "Local only"), count(`${scope} .settings-sync .sync-tabs [role="tab"]`, 4), expect(`${scope} .settings-sync [role="tab"][aria-selected="true"]`, "Set up sync"), expect(`${scope} .settings-sync .sync-pane[data-settings-row="sync.setup"] button`, "Create or join space"), count(`${scope} .settings-row[data-settings-row^="sync."] button`, 0)]],
    [
      "files",
      "Import & export",
      [
        expect(`${scope} [data-settings-row="files.import"] button`, "Import plan…"),
        expect(`${scope} [data-settings-row="files.table"] button`, "Import CSV…"),
        expect(`${scope} [data-settings-row="files.export"] button`, "Export plan…"),
        expect(`${scope} [data-settings-row="files.ics"] .settings-label`, "Calendar (ICS)"),
        expect(`${scope} [data-settings-row="files.ics"] .settings-hint`, ICS_HINT),
        expect(`${scope} [data-settings-row="files.ics"] button`, "Export milestones…"),
        expect(`${scope} [data-settings-row="files.backup"] .settings-label`, "Back up all plans"),
        expect(`${scope} [data-settings-row="files.backup"] .settings-hint`, BACKUP_HINT),
        expect(`${scope} [data-settings-row="files.backup"] button`, "Back up…"),
      ],
    ],
    ["overview", "Overview", [expect(`${scope} [data-settings-row="overview.name"] .settings-label`, "Name"), count(`${scope} [data-settings-row="overview.name"] input.settings-plan-name[aria-label="Plan name"]`, 1), inWindow(`${scope} input.settings-plan-name`)]],
    ["people", "People", form === "list" ? peopleList(scope) : peopleTable(scope)],
    [
      "workflow",
      "Workflow",
      form === "list" ? workflowList(scope) : [
        expect(`${scope} [data-settings-row="workflow.steps"] .settings-label`, "Steps"),
        expect(`${scope} .workflow-line[role="status"] [data-by-dates]`, "Columns follow dates. Edit a step or drag a card to use your own steps."),
        count(`${scope} .workflow-line .board-problem`, 0),
        count(`${scope} li.workflow-row`, 4),
        count(`${scope} li.workflow-row button.workflow-grip`, 4),
        count(`${scope} li.workflow-row input.workflow-name`, 4),
        count(`${scope} li.workflow-row input.workflow-limit[placeholder="None"]`, 4),
        expect(`${scope} li.workflow-row[data-step="now"] input.workflow-name[aria-label="Name of Now"]`),
        count(`${scope} li.workflow-row[data-step="done"] button.workflow-completes[aria-checked="true"]`, 1),
        count(`${scope} button.workflow-completes[aria-checked="true"]`, 1),
        expect(`${scope} li.workflow-row button.workflow-delete`, "Delete…"),
        expect(`${scope} button.workflow-none[aria-checked="false"]`, "No step completes items"),
        expect(`${scope} [data-settings-row="workflow.add"] button.workflow-add`, "+ Add step"),
        expect(`${scope} [data-settings-row="workflow.new-items"] .workflow-new`, "New undated items go to “Later” until this plan uses steps."),
      ],
    ],
    [
      "working-time",
      "Working time",
      [
        count(`${scope} .cal-body`, 1),
        none(`${scope} .cal-inline-actions button`, "Apply"),
        expect(`${scope} [data-settings-row="working-time.days"] .seg-days button`, "Mon"),
        expect(`${scope} [data-settings-row="working-time.region"] select`),
        expect(`${scope} .impact`, "Applying changes no dates in this plan."),
        expect(`${scope} .cal-inline-actions button:disabled`, "Discard changes"),
        expect(`${scope} .cal-inline-actions button:disabled`, "Review changes…"),
      ],
    ],
    [
      "defaults",
      "Defaults",
      [
        count(`${scope} .defaults-row`, 5),
        expect(`${scope} [data-settings-row="defaults.duration"] .settings-label`, "New task duration"),
        expect(`${scope} [data-settings-row="defaults.duration"] .settings-hint`, "A new task lasts this long once it has dates."),
        count(`${scope} p.defaults-line[role="status"]:empty`, 1),
        style(`${scope} p.defaults-line`, "display", "none"),
        valued(`${scope} [data-settings-row="defaults.duration"] .stepper input.defaults-dur`, "3"),
        count(`${scope} .stepper button.step-btn`, 2),
        expect(`${scope} .stepper .defaults-unit`, "working days"),
        expect(`${scope} [data-settings-row="defaults.dated"] .seg[role="radiogroup"] [role="radio"][aria-checked="true"]`, "Dated"),
        expect(`${scope} [data-settings-row="defaults.dated"] .seg[role="radiogroup"] [role="radio"][aria-checked="false"]`, "Undated"),
        expect(`${scope} button.defaults-pick[data-pick="who"]`, "Nobody"),
        expect(`${scope} button.defaults-pick[data-pick="group"]`, "Plan root"),
        count(`${scope} button.defaults-pick[data-pick="step"]`, 0),
        expect(`${scope} [data-settings-row="defaults.step"] .workflow-new`, "New undated items go to “Later” until this plan uses steps."),
      ],
    ],
    ["baselines", "Baselines", [expect(`${scope} [data-settings-row="baselines.baselines"] .actions button`, "Save baseline"), expect(`${scope} .baselines-none h3`, "No baseline yet"), unclipped(`${scope} .baselines-none p`), count(`${scope} [data-settings-row="baselines.baselines"] h2`, 0)]],
    [
      "danger",
      "Danger zone",
      [
        expect(`${scope} [data-settings-row="danger.trash"] button.button-danger`, "Move to Trash"),
        expect(`${scope} [data-settings-row="danger.trash"] .settings-line`, `Moves “${PLAN_NAME}” to the Trash. Restore it from the plan list's Trash.`),
        expect(`${scope} [data-settings-row="danger.delete"] .settings-line`, "To delete this plan forever, move it to the Trash, then choose Delete forever there."),
        count(`${scope} button`, 1),
      ],
    ],
  ];
  const revealLastNav = reveal(`${SETTINGS_MODAL} .settings-nav-item`, "Danger zone");
  const revealFirstNav = reveal(`${SETTINGS_MODAL} input.settings-search`);
  const navHit = (...more) => [revealFirstNav, hitChrome("dialogHead", "settingsNavApp", ...more), revealLastNav, hitChrome("dialogHead", "settingsNavPlan", ...more)];
  const modalFrame = (lo, hi) => [width(SETTINGS_MODAL, lo, 780), height(SETTINGS_MODAL, hi, 580), width(`${SETTINGS_MODAL} .settings-side`, 212, 212), inWindow(SETTINGS_MODAL), centredIn(SETTINGS_MODAL)];
  add("about", "mesa", {
    dialog: true,
    actions: [key("k", "KeyK", 4), tap(".palette-item .palette-label", "About WebBoard"), ...sectionOn("General"), ...sectionChecks(SETTINGS_SHOWN)[0][2]],
  });
  add("theme", "mesa", {
    dialog: true,
    actions: [key("k", "KeyK", 4), tap(".palette-item .palette-label", "Theme…"), ...sectionOn("Theme"), expect(`${SETTINGS_SHOWN} .theme-body`)],
  });
  add("theme-compact", "mesa", {
    sizes: "compact-all",
    dialog: true,
    actions: [key("k", "KeyK", 4), tap(".palette-item .palette-label", "Theme…"), ...sectionOn("Theme"), inWindow(SETTINGS_MODAL), count(".sheet", 0)],
  });
  add("settings-button", "mesa", {
    dialog: true,
    actions: [viewExpect("timeline"), count(`${SETTINGS_GEAR}[aria-pressed="false"]`, 1), click(SETTINGS_GEAR), ...sectionOn("General"), count(`${SETTINGS_GEAR}[aria-pressed="true"]`, 1), expect(".slot-panel .panel h2", "Plan")],
  });
  add("settings-button-compact", "mesa", {
    sizes: "compact-all",
    dialog: true,
    actions: [viewExpect("timeline"), click(SETTINGS_GEAR), ...sectionOn("General"), inWindow(SETTINGS_MODAL), count(".sheet", 0)],
  });
  add("settings-modal/desk", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [viewExpect("timeline"), key(",", "Comma", 4), ...sectionOn("General"), ...modalFrame(780, 580), expect(`${SETTINGS_MODAL} .settings-nav-title`, "App"), expect(`${SETTINGS_MODAL} .settings-nav-group[data-group="plan"] .settings-nav-title`, PLAN_NAME), count(`${SETTINGS_MODAL} .settings-nav-item`, SECTION_LABELS.length)],
  });
  add("settings-modal/linux", "mesa-linux", {
    sizes: "smallest",
    dialog: true,
    actions: [viewExpect("timeline"), key(",", "Comma", 2), ...sectionOn("General"), ...modalFrame(780, 580), expect(`${SETTINGS_MODAL} .settings-nav-title`, "App")],
  });
  add("settings-modal/windows", "mesa-windows", {
    sizes: "smallest",
    dialog: true,
    actions: [viewExpect("timeline"), key(",", "Comma", 2), ...sectionOn("General"), ...modalFrame(780, 580), expect(`${SETTINGS_SHOWN} [data-settings-row="general.updates"] .update-status`, "No update is published for this platform yet"), count(`${SETTINGS_SHOWN} [data-settings-row="general.updates"] button`, 0)],
  });
  add("settings-modal/search", "mesa", {
    sizes: "smallest",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click(SETTINGS_GEAR),
      fill(`${SETTINGS_MODAL} input.settings-search`, "join"),
      count(`${SETTINGS_MODAL} .settings-nav-item`, 1),
      expect(`${SETTINGS_MODAL} .settings-nav-item`, "Sync"),
      click(`${SETTINGS_MODAL} .settings-nav-row[data-row="sync.join"]`, "Join with a code"),
      ...sectionOn("Sync"),
      expect(`${SETTINGS_SHOWN} .sync-tabs [role="tab"][aria-selected="true"]`, "Join with a code"),
      count(`${SETTINGS_SHOWN} .sync-pane[data-settings-row="sync.join"]`, 1),
      fill(`${SETTINGS_MODAL} input.settings-search`, "zzzz"),
      count(`${SETTINGS_MODAL} .settings-nav-item`, 0),
      expect(`${SETTINGS_MODAL} .settings-empty`, "No setting matches “zzzz”."),
      ...modalFrame(780, 580),
    ],
  });
  add("settings-modal/pad-landscape", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click(SETTINGS_GEAR),
      ...sectionOn("General"),
      ...modalFrame(780, 580),
      count(".settings-root", 0),
      ...navHit(),
      click(`${SETTINGS_MODAL} .settings-nav-item`, "Import & export"),
      ...sectionOn("Import & export"),
      expect(`${SETTINGS_SHOWN} [data-settings-row="files.import"] button`, "Import plan…"),
      expect(`${SETTINGS_SHOWN} [data-settings-row="files.table"] button`, "Import CSV…"),
      expect(`${SETTINGS_SHOWN} [data-settings-row="files.export"] button`, "Export plan…"),
      ...navHit("settingsRows"),
    ],
  });
  add("settings-workflow/pad-landscape", "mesa-steps-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    actions: [
      click(SETTINGS_GEAR),
      click(`${SETTINGS_MODAL} .settings-nav-item`, "Workflow"),
      ...sectionOn("Workflow"),
      ...modalFrame(780, 580),
      count(`${SETTINGS_SHOWN} [data-by-dates]`, 0),
      count(`${SETTINGS_SHOWN} li.workflow-row`, 5),
      expect(`${SETTINGS_SHOWN} li.workflow-row[data-step="${STEP_QA}"] input.workflow-name[aria-label="Name of QA"]`),
      expect(`${SETTINGS_SHOWN} li.workflow-row[data-step="next"] .workflow-count.over[title="Over the limit of 2"]`, "3 items"),
      expect(`${SETTINGS_SHOWN} [data-settings-row="workflow.new-items"] .workflow-new`, "New undated items go to “Now”, the first step that does not complete items."),
      height(`${SETTINGS_SHOWN} li.workflow-row[data-step="next"]`, 100, 106),
      width(`${SETTINGS_SHOWN} li.workflow-row[data-step="next"] button.workflow-grip`, 44, 44),
      { hit44: [...CHROME.dialogHead, ".workflow-row button"] },
      click(`${SETTINGS_SHOWN} li.workflow-row[data-step="next"] button.workflow-swatch`),
      expect('.colour-pop[role="dialog"] .step-pop-title', "Colour · Review"),
      uncovered('.colour-pop [role="radio"]'),
      click('.colour-pop [data-colour="amber"]'),
      count(".colour-pop", 0),
      count(`${SETTINGS_SHOWN} li.workflow-row[data-step="next"][style*="--s-amber"]`, 1),
      reveal(`${SETTINGS_SHOWN} button.workflow-add`),
      { hit44: [".workflow-add"] },
    ],
  });
  const PEOPLE_ROW = (id) => `${SETTINGS_SHOWN} li.people-row[data-person="${id}"]`;
  const peopleOpened = [click(SETTINGS_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, "People"), ...sectionOn("People"), ...modalFrame(780, 580)];
  const peopleRows = [
    count(`${SETTINGS_SHOWN} li.people-row`, 3),
    count(`${SETTINGS_SHOWN} li.people-row[data-person="dana"]`, 0),
    count(`${SETTINGS_SHOWN} .people-empty`, 0),
    expect(`${PEOPLE_ROW("mira")} input.people-name[aria-label="Name of Mira Okafor"]`),
    expect(`${PEOPLE_ROW("mira")} button.people-avatar[aria-label="Colour of Mira Okafor"] .avatar`, "MO"),
    valued(`${PEOPLE_ROW("ole")} input.people-initials`, "OB"),
    expect(`${PEOPLE_ROW("mira")} .people-count`, "1 item"),
    expect(`${PEOPLE_ROW("ole")} .people-count`, "1 item"),
    expect(`${PEOPLE_ROW("ana")} .people-count`, "1 item"),
    expect(`${PEOPLE_ROW("ana")} button.people-remove[aria-label="Remove Ana Ruiz"]`, "Remove…"),
    expect(`${SETTINGS_SHOWN} [data-settings-row="people.add"] button.people-add`, "+ Add person"),
  ];
  add("settings-people/desk", "mesa-people", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      ...peopleOpened,
      ...peopleRows,
      inWindow(`${SETTINGS_SHOWN} button.people-add`),
      click(`${PEOPLE_ROW("mira")} button.people-avatar`),
      expect('.colour-pop[role="dialog"] .step-pop-title', "Colour · Mira Okafor"),
      count('.colour-pop [role="radio"]', 9),
      count('.colour-pop [role="radio"][aria-checked="true"][data-colour="violet"]', 1),
      count(".colour-pop > .popover-close:last-child", 1),
      width(".colour-pop .popover-close", 20, 20),
      corner(".colour-pop .popover-close", ".colour-pop", "top-trailing", 12),
      inWindow(".colour-pop"),
      uncovered('.colour-pop [role="radio"]'),
      uncovered(".colour-pop .popover-close"),
      click('.colour-pop [data-colour="amber"]'),
      count(".colour-pop", 0),
      count(`${PEOPLE_ROW("mira")} .avatar[style*="--s-amber"]`, 1),
    ],
  });
  add("settings-people/pad-landscape", "mesa-people-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    actions: [
      ...peopleOpened,
      ...peopleRows,
      height(PEOPLE_ROW("ole"), 52, 54),
      width(`${PEOPLE_ROW("ole")} button.people-grip`, 44, 44),
      hitChrome("dialogHead", "peopleRows"),
    ],
  });
  const DANA_GONE = "The default assignee “Dana Lee” was removed from people. New items are unassigned until you choose another.";
  const defaultsOpened = [click(SETTINGS_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, "Defaults"), ...sectionOn("Defaults"), ...modalFrame(780, 580)];
  const defaultsRows = (scope) => [
    count(`${scope} .defaults-row`, 5),
    count(`${scope} p.defaults-line[role="status"] span.board-problem`, 1),
    expect(`${scope} p.defaults-line[role="status"] span.board-problem`, DANA_GONE),
    valued(`${scope} input.defaults-dur`, "5"),
    expect(`${scope} [data-settings-row="defaults.dated"] [role="radio"][aria-checked="true"]`, "Undated"),
    expect(`${scope} button.defaults-pick[data-pick="who"]`, "Nobody"),
    expect(`${scope} button.defaults-pick[data-pick="group"]`, "Commission"),
    expect(`${scope} [data-settings-row="defaults.step"] .workflow-new`, "New undated items go to “Later” until this plan uses steps."),
  ];
  add("settings-defaults/desk", "mesa-defaults", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      ...defaultsOpened,
      ...defaultsRows(SETTINGS_SHOWN),
      inWindow(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="group"]`),
      unclipped(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="group"]`),
      click(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="who"]`),
      count('.context-menu[aria-label="Default assignee"] [role="menuitemcheckbox"]', 4),
      expect('.context-menu [role="menuitemcheckbox"][aria-checked="true"]', "Nobody"),
      expect('.context-menu [role="menuitemcheckbox"][aria-checked="false"]', "Mira Okafor"),
      inWindow(".context-menu"),
      meets(".context-menu", "right", `${SETTINGS_SHOWN} button.defaults-pick[data-pick="who"]`, "right"),
      uncovered('.context-menu [role="menuitemcheckbox"]'),
      key("Escape", "Escape"),
      count(".context-menu", 0),
      click(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="group"]`),
      expect('.context-menu[aria-label="Board + puts items in"] [role="menuitemcheckbox"][aria-checked="true"]', "Commission"),
      inWindow(".context-menu"),
      meets(".context-menu", "right", `${SETTINGS_SHOWN} button.defaults-pick[data-pick="group"]`, "right"),
    ],
  });
  add("settings-defaults/pad-landscape", "mesa-defaults-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    actions: [
      ...defaultsOpened,
      ...defaultsRows(SETTINGS_SHOWN),
      width(`${SETTINGS_SHOWN} .stepper button.step-btn`, 44, 44),
      height(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="who"]`, 44, 60),
      revealLastNav,
      hitChrome("dialogHead", "defaultsRows"),
      click(`${SETTINGS_SHOWN} button.defaults-pick[data-pick="who"]`),
      count(".context-menu", 0),
      askedExactly([[0, ["Nobody ✓", "Mira Okafor", "Ole Berg", "Ana Ruiz"]]]),
    ],
  });
  const ME_HINT = `For “${PLAN_NAME}” on this device only. Turns on Mine under More in the filter.`;
  const DEVICE_HINT = "Shown in History and on your other devices. The sync server keeps the name this device joined with.";
  const LANGUAGE_HINT = "WebBoard reloads to change the language. Undo starts empty. Names in your plans stay as they are. The Theme page and a few buttons are in English.";
  const GENERAL_PULLS = [
    ["language", ["English ✓", "Deutsch"]],
    ["tab", ["Timeline ✓", "Board", "List"]],
    ["week", ["Monday ✓", "Sunday"]],
    ["dates", ["System ✓", "ISO", "D.M.YYYY"]],
  ];
  const generalRows = (scope, device, rows) => [
    count(`${scope} .general-row`, rows),
    expect(`${scope} [data-settings-row="general.language"] .settings-label`, "Language"),
    expect(`${scope} [data-settings-row="general.language"] .settings-hint`, LANGUAGE_HINT),
    expect(`${scope} [data-settings-row="general.me"] .settings-label`, "This is me"),
    expect(`${scope} [data-settings-row="general.me"] .settings-hint`, ME_HINT),
    count(`${scope} [data-settings-row="general.me"] p.settings-row-status[role="status"][hidden]`, 1),
    expect(`${scope} [data-settings-row="general.me"] button.settings-pick[data-pick="me"]`, "Mira Okafor"),
    expect(`${scope} [data-settings-row="general.device"] .settings-label`, "Device name"),
    expect(`${scope} [data-settings-row="general.device"] .settings-hint`, DEVICE_HINT),
    valued(`${scope} [data-settings-row="general.device"] input.settings-device-name`, device),
  ];
  const generalOpened = [click(SETTINGS_GEAR), ...sectionOn("General"), ...modalFrame(780, 580)];
  const ME_PICK = `${SETTINGS_SHOWN} button.settings-pick[data-pick="me"]`;
  add("settings-general/desk", "mesa-people", {
    sizes: "desktop-and-compact",
    dialog: true,
    device: ME_MIRA,
    actions: [
      ...generalOpened,
      ...generalRows(SETTINGS_SHOWN, "Mac", 6),
      count(`${SETTINGS_SHOWN} [role="radiogroup"]`, 4),
      count(`${SETTINGS_SHOWN} [data-general="language"] [role="radio"]`, 2),
      inWindow(`${SETTINGS_SHOWN} [data-general="language"]`),
      reveal(ME_PICK),
      inWindow(ME_PICK),
      unclipped(ME_PICK),
      inWindow(`${SETTINGS_SHOWN} input.settings-device-name`),
      click(ME_PICK),
      count('.context-menu[aria-label="This is me"] [role="menuitemcheckbox"]', 4),
      expect('.context-menu [role="menuitemcheckbox"][aria-checked="true"]', "Mira Okafor"),
      expect('.context-menu [role="menuitemcheckbox"][aria-checked="false"]', "Nobody"),
      inWindow(".context-menu"),
      meets(".context-menu", "right", ME_PICK, "right"),
      uncovered('.context-menu [role="menuitemcheckbox"]'),
    ],
  });
  const ME_ROWS = ["Nobody", "Mira Okafor ✓", "Ole Berg", "Ana Ruiz"];
  add("settings-general/pad-landscape", "mesa-people-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    device: ME_MIRA,
    actions: [
      ...generalOpened,
      ...generalRows(SETTINGS_SHOWN, "iPad", 6),
      count(`${SETTINGS_SHOWN} [role="radiogroup"]`, 0),
      reveal(ME_PICK),
      height(ME_PICK, 44, 60),
      height(`${SETTINGS_SHOWN} input.settings-device-name`, 44, 60),
      ...GENERAL_PULLS.map(([field]) => height(`${SETTINGS_SHOWN} button.settings-pick[data-pick="${field}"]`, 44, 60)),
      hitChrome("dialogHead", "generalRows"),
      reveal(ME_PICK),
      click(ME_PICK),
      count(".context-menu", 0),
      askedExactly([[0, ME_ROWS]]),
      ...GENERAL_PULLS.flatMap(([field, rows]) => [reveal(`${SETTINGS_SHOWN} button.settings-pick[data-pick="${field}"]`), click(`${SETTINGS_SHOWN} button.settings-pick[data-pick="${field}"]`), count(".context-menu", 0), askedExactly([[0, rows]])]),
    ],
  });
  const FILES_ROWS = ["import", "table", "export", "ics", "backup"].map((row) => `${SETTINGS_SHOWN} [data-settings-row="files.${row}"]`);
  add("settings-files/desk", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      click(SETTINGS_GEAR),
      click(`${SETTINGS_MODAL} .settings-nav-item`, "Import & export"),
      ...sectionOn("Import & export"),
      ...modalFrame(780, 580),
      count(`${SETTINGS_SHOWN} .settings-row`, FILES_ROWS.length),
      ...sectionChecks(SETTINGS_SHOWN)[SECTION_SLUGS.indexOf("files")][2],
      ...FILES_ROWS.map((row) => within_(row, SETTINGS_MODAL, 1)),
      ...["ics", "backup"].flatMap((row) => [
        inWindow(`${SETTINGS_SHOWN} [data-settings-row="files.${row}"] button`),
        unclipped(`${SETTINGS_SHOWN} [data-settings-row="files.${row}"] button`),
        height(`${SETTINGS_SHOWN} [data-settings-row="files.${row}"] button`, 24, 36),
        within_(`${SETTINGS_SHOWN} [data-settings-row="files.${row}"] .settings-hint`, `${SETTINGS_SHOWN} [data-settings-row="files.${row}"]`, 1),
      ]),
      uncovered(`${SETTINGS_SHOWN} [data-settings-row="files.backup"] button`),
    ],
  });
  const themeOpened = [click(SETTINGS_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, "Theme"), ...sectionOn("Theme"), ...modalFrame(780, 580)];
  const SWITCHES = `${SETTINGS_SHOWN} button.switch[role="switch"]`;
  add("settings-theme-look/desk", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      ...themeOpened,
      count(`${SETTINGS_SHOWN} .general-row`, 3),
      count(SWITCHES, 2),
      reveal(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"]`),
      ...[`${SETTINGS_SHOWN} [data-general="density"]`, `${SETTINGS_SHOWN} [data-general="text-size"]`, `${SETTINGS_SHOWN} [data-settings-row="theme.glow"] button.switch`].flatMap((sel) => [inWindow(sel), unclipped(sel)]),
      count(`${SETTINGS_SHOWN} [data-general="text-size"] [role="radio"]`, 2),
      width(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"] .switch-track`, 34, 34),
      height(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"] .switch-track`, 20, 20),
      uncovered(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"] button.switch`),
    ],
  });
  add("settings-theme-look/pad-landscape", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    dialog: true,
    actions: [
      ...themeOpened,
      count(`${SETTINGS_SHOWN} .general-row`, 1),
      count(`${SETTINGS_SHOWN} [data-general]`, 0),
      count(SWITCHES, 2),
      reveal(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"]`),
      inWindow(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"] button.switch`),
      unclipped(`${SETTINGS_SHOWN} [data-settings-row="theme.glow"] button.switch`),
      width(SWITCHES, 44, 60),
      height(SWITCHES, 44, 60),
      { hit44: [SWITCHES] },
    ],
  });
  add("settings-sheet/phone", "mesa", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button", "Plans"),
      style(".plans-sheet button.plans-settings-row", "padding-left", "12px"),
      style(".plans-sheet button.plans-settings-row", "border-bottom-width", "0px"),
      click(".plans-sheet button.plans-settings-row", "Settings…"),
      expect(SHEET_TITLE, "Settings"),
      count(".modal-settings", 0),
      count(`${SETTINGS_SHEET} .sheet-back`, 0),
      count(`${SETTINGS_SHEET} input[type="search"]`, 0),
      count(`${SETTINGS_SHEET} section.settings-page`, 0),
      count(`${ROOT_SHOWN} > .settings-root-group:nth-child(1)[data-group="app"][aria-label="App"]`, 1),
      count(`${ROOT_SHOWN} > .settings-root-group[data-group="app"] .settings-root-title`, 0),
      count(`${ROOT_SHOWN} > .settings-root-group:nth-child(2)[data-group="plan"]`, 1),
      ...APP_LABELS.map((label, i) => expect(`${ROOT_SHOWN} > .settings-root-group[data-group="app"] .settings-root-row:nth-child(${i + 1}) .settings-root-name`, label)),
      expect(`${ROOT_SHOWN} > .settings-root-group[data-group="plan"] > h2.settings-root-title:first-child`, PLAN_NAME),
      ...PLAN_LABELS.map((label, i) => expect(`${ROOT_SHOWN} > .settings-root-group[data-group="plan"] .settings-root-row:nth-child(${i + 1}) .settings-root-name`, label)),
      count(`${ROOT_SHOWN} button.settings-root-row`, SECTION_LABELS.length),
      count(`${ROOT_SHOWN} button.settings-root-row .settings-chev[aria-hidden="true"]`, SECTION_LABELS.length),
      inWindow(SETTINGS_SHEET),
      hitChrome("settingsRoot"),
    ],
  });
  sectionChecks(SETTINGS_SHOWN).forEach(([slug, label, shownSection]) => {
    add(`settings/${slug}`, "mesa", {
      sizes: "smallest",
      dialog: true,
      actions: [viewExpect("timeline"), click(SETTINGS_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, label), ...sectionOn(label), ...shownSection],
    });
    add(`settings-compact/${slug}`, "mesa", {
      sizes: "compact-all",
      dialog: true,
      actions: [viewExpect("timeline"), click(SETTINGS_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, label), ...sectionOn(label), ...shownSection, inWindow(SETTINGS_MODAL)],
    });
  });
  const REVIEW = '[role="dialog"][aria-label="Review changes"]';
  add("settings/review", "mesa", {
    sizes: "smallest",
    dialog: false,
    actions: [
      viewExpect("timeline"),
      click(SETTINGS_GEAR),
      click(`${SETTINGS_MODAL} .settings-nav-item`, "Working time"),
      ...sectionOn("Working time"),
      click(`${SETTINGS_SHOWN} [data-settings-row="working-time.days"] .seg-days button`, "Fri"),
      expect(`${SETTINGS_SHOWN} .cal-inline-actions button:not(:disabled)`, "Discard changes"),
      click(`${SETTINGS_SHOWN} .cal-inline-actions button:not(:disabled)`, "Review changes…"),
      count('[role="dialog"]', 2),
      expect(`${REVIEW} .modal-head h3`, "Review changes"),
      expect(`${REVIEW} .modal-head .modal-close`),
      expect(`${REVIEW} .review-impact`),
      expect(`${REVIEW} .modal-actions button`, "Cancel"),
      expect(`${REVIEW} .modal-actions button.button-primary`, "Apply"),
      within_(`${REVIEW} .review-impact`, REVIEW, 1),
      within_(`${REVIEW} .modal-actions`, REVIEW, 1),
      inWindow(REVIEW),
      centredIn(REVIEW),
      ...modalFrame(780, 580),
    ],
  });
  SECTION_LABELS.forEach((label, i) => {
    const slug = SECTION_SLUGS[i];
    add(`phone-settings/${slug}`, "mesa", {
      sizes: "phone",
      dialog: true,
      actions: [
        ...rootOpened(fromPlans),
        ...pushPage(label),
        width(SHEET_BACK, 44, 44),
        height(SHEET_BACK, 44, 44),
        count(`${SETTINGS_SHEET} section.settings-page:not([hidden])`, 1),
        ...sectionChecks(sheetPage(slug), "list")[i][2],
        ...backToRoot(slug),
      ],
    });
  });
  const PHONE_PEOPLE = sheetPage("people");
  const IOS_PERSON = (id) => `${PHONE_PEOPLE} ul.ios-list[data-list="people"] > li.ios-row[data-person="${id}"]`;
  const SHEET_EDIT = `${SETTINGS_SHEET} .sheet-head .sheet-actions button.sheet-edit`;
  const peopleListed = [
    ...rootOpened(fromPlans),
    ...pushPage("People"),
    count(`${PHONE_PEOPLE} ul.ios-list[data-list="people"] > li.ios-row[data-person]`, 3),
    count(`${PHONE_PEOPLE} li.ios-row[data-person="dana"]`, 0),
    count(`${PHONE_PEOPLE} li.people-row`, 0),
    expect(`${IOS_PERSON("mira")} button.ios-row-main .avatar`, "MO"),
    expect(`${IOS_PERSON("mira")} button.ios-row-main .ios-row-name`, "Mira Okafor"),
    expect(`${IOS_PERSON("ole")} button.ios-row-main .ios-row-count`, "1 item"),
    count(`${PHONE_PEOPLE} button.ios-row-main .settings-chev[aria-hidden="true"]`, 3),
    expect(SHEET_EDIT, "Edit"),
  ];
  add("phone-settings/people-edit", "mesa-people-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...peopleListed,
      count(`${PHONE_PEOPLE} button.ios-minus`, 0),
      count(`${PHONE_PEOPLE} button.ios-grip`, 0),
      height(`${IOS_PERSON("ole")} button.ios-row-main`, 44, 60),
      hitChrome("sheetHead", "sheetBar", "iosRows"),
      click(SHEET_EDIT, "Edit"),
      expect(`${SHEET_EDIT}:not([aria-pressed])`, "Done"),
      width(SHEET_EDIT, 44, 80),
      height(SHEET_EDIT, 44, 44),
      count(`${PHONE_PEOPLE} button.ios-minus[aria-label^="Remove "]`, 3),
      count(`${PHONE_PEOPLE} button.ios-grip[aria-label^="Reorder "]`, 3),
      count(`${PHONE_PEOPLE} button.ios-row-main:disabled`, 3),
      count(`${PHONE_PEOPLE} button.ios-row-main .settings-chev`, 0),
      expect(`${IOS_PERSON("ole")} button.ios-minus[aria-label="Remove Ole Berg"]`),
      width(`${IOS_PERSON("ole")} button.ios-minus`, 44, 44),
      height(`${IOS_PERSON("ole")} button.ios-minus`, 44, 44),
      width(`${IOS_PERSON("ole")} button.ios-grip`, 44, 44),
      style(`${IOS_PERSON("ole")} button.ios-grip`, "touch-action", "none"),
      style(`${IOS_PERSON("ole")} button.ios-minus .danger-disc`, "width", "22px"),
      within_(`${IOS_PERSON("ole")} button.ios-minus`, `${PHONE_PEOPLE} ul.ios-list`, 1),
      within_(`${IOS_PERSON("ole")} button.ios-grip`, `${PHONE_PEOPLE} ul.ios-list`, 1),
      expect(`${PHONE_PEOPLE} button.ios-add`, "+Add person"),
      expect(`${PHONE_PEOPLE} p.settings-foot`, "Drag a handle to reorder, tap the red minus to remove. Tap Done when finished."),
      inWindow(`${PHONE_PEOPLE} ul.ios-list`),
      hitChrome("sheetHead", "sheetBar", "iosRows"),
      click(SHEET_EDIT, "Done"),
      expect(`${SHEET_EDIT}:not([aria-pressed])`, "Edit"),
      count(`${PHONE_PEOPLE} button.ios-minus`, 0),
      click(`${PHONE_PEOPLE} button.ios-add`),
      expect(`${PHONE_PEOPLE} li.ios-row.ios-draft input.people-draft-name`),
      fontMin(`${PHONE_PEOPLE} li.ios-draft input`, 16),
    ],
  });
  const PERSON_PAGE = `${SETTINGS_SHEET} section.settings-page[data-detail="person"]:not([hidden])`;
  add("phone-settings/person-page", "mesa-people-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...peopleListed,
      click(`${IOS_PERSON("ole")} button.ios-row-main`),
      expect(SHEET_TITLE, "Ole Berg"),
      centredAcross(SHEET_TITLE, `${SETTINGS_SHEET} .sheet-head`),
      fontMin(`${PERSON_PAGE} input`, 16),
      expect(`${SHEET_BACK}[aria-label="Back to People"]`),
      focusOn(SHEET_BACK),
      count(SHEET_EDIT, 0),
      count(`${SETTINGS_SHEET} section.settings-page:not([hidden])`, 1),
      count(`${SETTINGS_SHEET} section.settings-page[data-section="people"][hidden]`, 1),
      expect(`${PERSON_PAGE} .settings-detail-row .settings-detail-label`, "Name"),
      valued(`${PERSON_PAGE} input.people-name`, "Ole Berg"),
      valued(`${PERSON_PAGE} input.people-initials`, "OB"),
      expect(`${PERSON_PAGE} button.people-avatar[aria-label="Colour of Ole Berg"] .avatar`, "OB"),
      expect(`${PERSON_PAGE} .settings-detail-value`, "1 item"),
      expect(`${PERSON_PAGE} button.settings-detail-danger`, "Remove person"),
      height(`${PERSON_PAGE} .settings-detail-row`, 44, 60),
      width(`${PERSON_PAGE} button.people-avatar`, 44, 44),
      height(`${PERSON_PAGE} button.settings-detail-danger`, 44, 60),
      inWindow(`${PERSON_PAGE} button.settings-detail-danger`),
      hitChrome("sheetHead", "sheetBar"),
      { hit44: [`${PERSON_PAGE} button`, `${PERSON_PAGE} input`] },
      click(SHEET_BACK),
      expect(SHEET_TITLE, "People"),
      count(PERSON_PAGE, 0),
      focusOn(`${IOS_PERSON("ole")} button.ios-row-main`),
      expect(SHEET_EDIT, "Edit"),
    ],
  });
  const PHONE_WORKFLOW = sheetPage("workflow");
  const IOS_STEP = (id) => `${PHONE_WORKFLOW} ul.ios-list[data-list="workflow"] > li.ios-row[data-step="${id}"]`;
  const workflowListed = [
    ...rootOpened(fromPlans),
    ...pushPage("Workflow"),
    count(`${PHONE_WORKFLOW} ul.ios-list[data-list="workflow"] > li.ios-row[data-step]`, 5),
    count(`${PHONE_WORKFLOW} li.workflow-row`, 0),
    expect(`${IOS_STEP("next")} button.ios-row-main .ios-row-name`, "Review"),
    expect(`${IOS_STEP("next")} button.ios-row-main .ios-row-count.over[title="Over the limit of 2"]`, "3/2"),
    expect(`${IOS_STEP(STEP_QA)} button.ios-row-main .ios-row-name`, "QA"),
    expect(`${IOS_STEP("done")} button.ios-row-main .ios-flag`, "completes"),
    count(`${PHONE_WORKFLOW} button.ios-row-main .settings-chev[aria-hidden="true"]`, 5),
    expect(SHEET_EDIT, "Edit"),
  ];
  add("phone-settings/workflow-edit", "mesa-steps-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...workflowListed,
      count(`${PHONE_WORKFLOW} button.ios-minus`, 0),
      count(`${PHONE_WORKFLOW} button.ios-grip`, 0),
      height(`${IOS_STEP("next")} button.ios-row-main`, 44, 60),
      hitChrome("sheetHead", "sheetBar", "iosRows"),
      click(SHEET_EDIT, "Edit"),
      expect(`${SHEET_EDIT}:not([aria-pressed])`, "Done"),
      width(SHEET_EDIT, 44, 80),
      height(SHEET_EDIT, 44, 44),
      count(`${PHONE_WORKFLOW} button.ios-minus[aria-label^="Delete "]`, 5),
      count(`${PHONE_WORKFLOW} button.ios-grip[aria-label^="Reorder "]`, 5),
      count(`${PHONE_WORKFLOW} button.ios-row-main:disabled`, 5),
      count(`${PHONE_WORKFLOW} button.ios-row-main .settings-chev`, 0),
      expect(`${IOS_STEP("next")} button.ios-minus[aria-label="Delete Review"]`),
      expect(`${IOS_STEP("next")} button.ios-grip[aria-label="Reorder Review"]`),
      width(`${IOS_STEP("next")} button.ios-minus`, 44, 44),
      height(`${IOS_STEP("next")} button.ios-minus`, 44, 44),
      width(`${IOS_STEP("next")} button.ios-grip`, 44, 44),
      style(`${IOS_STEP("next")} button.ios-grip`, "touch-action", "none"),
      style(`${IOS_STEP("next")} button.ios-minus .danger-disc`, "width", "22px"),
      within_(`${IOS_STEP("next")} button.ios-minus`, `${PHONE_WORKFLOW} ul.ios-list`, 1),
      within_(`${IOS_STEP("next")} button.ios-grip`, `${PHONE_WORKFLOW} ul.ios-list`, 1),
      expect(`${PHONE_WORKFLOW} button.ios-add`, "+Add step"),
      expect(`${PHONE_WORKFLOW} p.settings-foot`, "Drag a handle to reorder, tap the red minus to delete. Tap Done when finished."),
      inWindow(`${PHONE_WORKFLOW} ul.ios-list`),
      hitChrome("sheetHead", "sheetBar", "iosRows"),
      click(SHEET_EDIT, "Done"),
      expect(`${SHEET_EDIT}:not([aria-pressed])`, "Edit"),
      count(`${PHONE_WORKFLOW} button.ios-minus`, 0),
    ],
  });
  const STEP_PAGE = `${SETTINGS_SHEET} section.settings-page[data-detail="step"]:not([hidden])`;
  add("phone-settings/step-page", "mesa-steps-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...workflowListed,
      click(`${IOS_STEP("next")} button.ios-row-main`),
      expect(SHEET_TITLE, "Review"),
      centredAcross(SHEET_TITLE, `${SETTINGS_SHEET} .sheet-head`),
      fontMin(`${STEP_PAGE} input`, 16),
      expect(`${SHEET_BACK}[aria-label="Back to Workflow"]`),
      focusOn(SHEET_BACK),
      count(SHEET_EDIT, 0),
      count(`${SETTINGS_SHEET} section.settings-page:not([hidden])`, 1),
      count(`${SETTINGS_SHEET} section.settings-page[data-section="workflow"][hidden]`, 1),
      expect(`${STEP_PAGE} .settings-detail-row .settings-detail-label`, "Name"),
      expect(`${STEP_PAGE} .settings-detail-row .settings-detail-label`, "Completes items"),
      count(`${STEP_PAGE} .settings-detail-row`, 5),
      valued(`${STEP_PAGE} input.workflow-name`, "Review"),
      expect(`${STEP_PAGE} button.workflow-swatch[aria-label="Colour · Review"] .swatch`),
      valued(`${STEP_PAGE} input.workflow-limit`, "2"),
      expect(`${STEP_PAGE} button.switch[role="switch"][aria-checked="false"][aria-label="Review completes items"]`),
      expect(`${STEP_PAGE} .settings-detail-value.over[title="Over the limit of 2"]`, "3 items"),
      expect(`${STEP_PAGE} button.settings-detail-danger`, "Delete step"),
      height(`${STEP_PAGE} .settings-detail-row`, 44, 60),
      width(`${STEP_PAGE} button.workflow-swatch`, 44, 44),
      height(`${STEP_PAGE} button.workflow-swatch`, 44, 44),
      width(`${STEP_PAGE} button.switch`, 44, 60),
      height(`${STEP_PAGE} button.switch`, 44, 44),
      height(`${STEP_PAGE} input.workflow-limit`, 44, 60),
      height(`${STEP_PAGE} button.settings-detail-danger`, 44, 60),
      inWindow(`${STEP_PAGE} button.settings-detail-danger`),
      hitChrome("sheetHead", "sheetBar"),
      { hit44: [`${STEP_PAGE} button`, `${STEP_PAGE} input`] },
      click(SHEET_BACK),
      expect(SHEET_TITLE, "Workflow"),
      count(STEP_PAGE, 0),
      focusOn(`${IOS_STEP("next")} button.ios-row-main`),
      expect(SHEET_EDIT, "Edit"),
    ],
  });
  const LONG_STEP = "Spectrograph calibration and dome seeing measurements, parts";
  const LONGEST_STEP_NAME = "Wavefront measurements on mirror";
  add("phone-settings/step-long-name", "mesa-steps-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...workflowListed,
      click(`${IOS_STEP(STEP_QA)} button.ios-row-main`),
      expect(SHEET_TITLE, "QA"),
      fill(`${STEP_PAGE} input.workflow-name`, LONGEST_STEP_NAME),
      key("Enter", "Enter"),
      valued(`${STEP_PAGE} input.workflow-name`, LONGEST_STEP_NAME),
      expect(SHEET_TITLE, LONGEST_STEP_NAME),
      relabel(SHEET_TITLE, LONG_STEP),
      ellipsed(SHEET_TITLE),
      inWindow(SHEET_TITLE),
      inWindow(`${STEP_PAGE} input.workflow-name`),
      hitChrome("sheetHead", "sheetBar"),
      click(SHEET_BACK),
      expect(SHEET_TITLE, "Workflow"),
      expect(`${IOS_STEP(STEP_QA)} button.ios-row-main .ios-row-name`, LONGEST_STEP_NAME),
      relabel(`${IOS_STEP(STEP_QA)} button.ios-row-main .ios-row-name`, LONG_STEP),
      ellipsed(`${IOS_STEP(STEP_QA)} button.ios-row-main .ios-row-name`),
      inWindow(`${IOS_STEP(STEP_QA)} button.ios-row-main .ios-row-count`),
      inWindow(`${IOS_STEP(STEP_QA)} button.ios-row-main .settings-chev`),
      hitChrome("sheetHead", "sheetBar", "iosRows"),
    ],
  });
  const PHONE_GENERAL = sheetPage("general");
  add("phone-settings/general-rows", "mesa-people-ios-phone", {
    sizes: "phone",
    dialog: true,
    device: ME_MIRA,
    actions: [
      ...rootOpened(fromPlans),
      ...pushPage("General"),
      ...generalRows(PHONE_GENERAL, "iPhone", 6),
      count(`${PHONE_GENERAL} [data-settings-row="general.tab"]`, 1),
      count(`${PHONE_GENERAL} [role="radiogroup"]`, 0),
      ...GENERAL_PULLS.flatMap(([field, rows]) => [
        reveal(`${PHONE_GENERAL} button.settings-pick[data-pick="${field}"]`),
        height(`${PHONE_GENERAL} button.settings-pick[data-pick="${field}"]`, 44, 60),
        click(`${PHONE_GENERAL} button.settings-pick[data-pick="${field}"]`),
        count(".context-menu", 0),
        askedExactly([[0, rows]]),
      ]),
      reveal(`${PHONE_GENERAL} [data-settings-row="general.me"]`),
      height(`${PHONE_GENERAL} button.settings-pick[data-pick="me"]`, 44, 60),
      { hit44: [CHROME.generalRows[0]] },
      reveal(`${PHONE_GENERAL} [data-settings-row="general.device"]`),
      height(`${PHONE_GENERAL} input.settings-device-name`, 44, 60),
      { hit44: [CHROME.generalRows[1]] },
    ],
  });
  const THEME_HEX = `${sheetPage("theme")} input.theme-hex[aria-label="Background hex"]`;
  const THEME_DRAFT_ASK = [["Discard theme changes?", "Your colour changes are not saved yet."]];
  const themeDrafted = [
    ...rootOpened(fromPlans),
    ...pushPage("Theme"),
    fill(THEME_HEX, "#222222"),
    expect(`${sheetPage("theme")} .theme-tag`, "Unsaved"),
    click(`${SETTINGS_SHEET} .sheet-head button.sheet-close`),
    alerted(THEME_DRAFT_ASK),
  ];
  add("phone-settings/theme-draft-keep", "mesa-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [...themeDrafted, count(SETTINGS_SHEET, 1), expect(SHEET_TITLE, "Theme"), count(`${SETTINGS_SHEET} section.settings-page:not([hidden])`, 1), valued(THEME_HEX, "#222222"), expect(`${sheetPage("theme")} .theme-tag`, "Unsaved"), count(".discard-ask", 0), count(".toasts .toast", 0)],
  });
  add("phone-settings/theme-draft-discard", "mesa-discard-ios-phone", {
    sizes: "phone",
    actions: [...themeDrafted, count('[role="dialog"]', 0), count(".sheet", 0), expect(".phone-head button", "Plans"), count(".discard-ask", 0), count(".toasts .toast", 0)],
  });
  const discardAsked = (title, keep, discard) => [
    expect(".discard-ask h4", title),
    count(".discard-ask button", 3),
    count(".discard-ask .modal-head > .modal-close:first-child", 1),
    expect(".discard-ask .modal-actions button:first-child", keep),
    expect(".discard-ask .modal-actions button:last-child", discard),
    corner(".discard-ask .modal-close", ".discard-ask", "top-leading", 20),
    scrollsX(".discard-ask", false),
    inWindow(".discard-ask"),
    uncovered(".discard-ask button"),
  ];
  const ASK_EN = ["Discard theme changes?", "Keep editing", "Discard"];
  add("discard/phone", "mesa-android-phone", { sizes: "android-phones", actions: [...themeDrafted.slice(0, -1), ...discardAsked(...ASK_EN), { hit44: [".discard-ask button"] }] });
  const PHONE_DEFAULTS = sheetPage("defaults");
  add("phone-settings/defaults-rows", "mesa-defaults-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...rootOpened(fromPlans),
      ...pushPage("Defaults"),
      ...defaultsRows(PHONE_DEFAULTS),
      reveal(`${PHONE_DEFAULTS} [data-settings-row="defaults.group"]`),
      width(`${PHONE_DEFAULTS} .stepper button.step-btn`, 44, 44),
      hitChrome("defaultsRows"),
    ],
  });
  add("light-timeline", "mesa", {
    theme: { v: 1, mode: "fixed", active: "paper", dark: "cyberdeck", light: "daylight", mine: [] },
    actions: [viewExpect("timeline"), count(".toolbar .seg-zoom", 1), expect(".slot-panel .panel h2", "Plan"), expect('html[data-scheme="light"]')],
  });
  add("linux-toolbar", "mesa-linux", {
    sizes: "smallest",
    actions: [viewExpect("timeline"), expect("header.toolbar .wordmark", "WebBoard"), count(".toolbar-mac", 0)],
  });
  [
    ["mac", "mesa", 96],
    ["linux", "mesa-linux", 24],
  ].forEach(([os, fixture, inset]) => {
    add(`brand/${os}`, fixture, {
      sizes: "standard-and-smallest",
      actions: [
        viewExpect("timeline"),
        count(".toolbar-start > .brand:first-child", 1),
        width(".toolbar .brand-mark", 22, 22),
        height(".toolbar .brand-mark", 22, 22),
        expect("header.toolbar .brand .wordmark", "WebBoard"),
        expect("header.toolbar .brand .wordmark b", "Board"),
        edgeAt(".toolbar .brand", "left", inset),
        oneLine(".toolbar"),
      ],
    });
  });
  add("brand/ipad-compact", "mesa-ios-pad", { sizes: "ipad-portraits", actions: [viewExpect("timeline"), count(".toolbar-start > .brand:first-child", 1), shown(".toolbar .brand", 0)] });
  const fullscreen = [viewExpect("timeline"), count(".toolbar.toolbar-mac.toolbar-fullscreen", 1), still(), edgeAt(".toolbar .brand", "left", 24), oneLine(".toolbar")];
  add("fullscreen/mac", "mesa-fullscreen", { sizes: "fullscreen-mac", actions: fullscreen });
  add("fullscreen/mac/centred", "mesa-fullscreen", { sizes: "widest", actions: [...fullscreen, centred(".seg-modes")] });
  [
    ["mac", "mesa"],
    ["linux", "mesa-linux"],
  ].forEach(([os, fixture]) => {
    const timeline = [viewExpect("timeline"), count(".toolbar .seg-zoom", 1)];
    const board = { place: { view: "board", zoom: "W" } };
    const boardShown = [viewExpect("board"), count(".toolbar .seg-zoom", 0)];
    add(`tabs-centred/${os}`, fixture, { sizes: "widest", actions: [...timeline, centred(".seg-modes")] });
    add(`tabs-centred/${os}/board`, fixture, { ...board, sizes: "widest", actions: [...boardShown, centred(".seg-modes")] });
    add(`tabs-near-centre/${os}`, fixture, { sizes: "above-break-and-standard", actions: [...timeline, nearCentre(".seg-modes")] });
    add(`tabs-near-centre/${os}/board`, fixture, { ...board, sizes: "above-break-and-standard", actions: [...boardShown, nearCentre(".seg-modes")] });
    const control = [viewExpect("timeline"), count(".toolbar .seg-zoom", 1), expect(".toolbar .zoom-level", "2 months"), unclipped(".seg-zoom .zoom-level"), oneLine(".toolbar")];
    const twoMonths = { place: { view: "timeline", zoom: "2M" } };
    add(`zoom-control/${os}`, fixture, { ...twoMonths, sizes: "standard-and-smallest", actions: control });
    add(`zoom-control/${os}/widest`, fixture, { ...twoMonths, sizes: "widest", actions: [...control, centred(".seg-modes")] });
  });
  add("tabs-near-centre/offline", "sync-space", {
    sizes: "above-break-and-wide",
    net: { ws: "silent", online: false },
    actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-amber", "Offline — 1 change waiting"), nearCentre(".seg-modes")],
  });
  add("sync-chip/off", "mesa", { actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-cyan", "Local only")] });
  add("sync-chip/syncing", "sync-space", { net: { ws: "silent" }, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-cyan", "Syncing")] });
  add("sync-chip/synced", "sync-space", {
    net: { ws: "sync" },
    actions: [viewExpect("timeline"), count(".toolbar .sync-chip .dot-live", 1), expect(".toolbar button.sync-chip.chip-cyan", "Synced")],
  });
  add("sync-chip/receiving", "sync-receiving", { net: { ws: "sync" }, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-cyan", "Receiving…")] });
  add("sync-chip/offline", "sync-space", { net: { ws: "silent", online: false }, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-amber", "Offline — 1 change waiting")] });
  add("sync-chip/offline-note", "sync-space-note", {
    net: { ws: "silent", online: false },
    actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-amber", "Offline — 2 changes waiting")],
  });
  add("sync-chip/error", "sync-removed", { actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-magenta", "Device removed")] });
  add("removed-banner", "sync-removed", {
    actions: [
      viewExpect("timeline"),
      expect(".removed-banner button", "Join with a code"),
      expect(".removed-banner button", "Set up sync"),
      count(".removed-banner button", 2),
    ],
  });
  const shareClip = [...LONG_NAMES, FROM_OWNER, SHARE_OWNER, "Mac, The workshop computer next to the big telescope, Linux desktop in the observatory basement"];
  const joinForm = [
    expect('[role="dialog"] h3', "Open a shared plan"),
    count('[role="dialog"] .sync-field input', 2),
    expect('[role="dialog"] button.button-primary', "Open plan"),
    count('[role="dialog"] .modal-close', 1),
    inWindow('[role="dialog"]'),
  ];
  const sharedPeople = [
    expect(".plan-head .share-role-button", "EDITOR"),
    click(".plan-head .share-role-button"),
    count('[role="dialog"] .share-person', 3),
    count('[role="dialog"] .modal-close', 1),
    expect('[role="dialog"] button', "Add another device"),
    expect('[role="dialog"] button', "Leave this plan"),
    inWindow('[role="dialog"]'),
  ];
  const ENDED_BANNER = [expect(".share-banner button", "Export…"), expect(".share-banner button", "Remove from this computer"), count(".share-banner button", 2)];
  const live = { net: { ws: "sync" }, clip: shareClip };
  ["standard", "widest"].forEach((sizes) =>
    add(`share/section/${sizes}`, "share-beside-own", {
      ...live,
      sizes,
      actions: [
        viewExpect("timeline"),
        expect(`${SHARED} .tag-shared`, FROM_OWNER),
        expect(`${SHARED} .entry-bad`, `The key of an ended shared plan could not be deleted from this computer. WebBoard tries again at the next start. ${SHARE_KEY_KEPT.message}`),
        expect(`${SHARED} button`, OPEN_SHARED),
      ],
    }),
  );
  add("share/editor", "share-editor", { ...live, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip", "Synced"), count(".share-banner", 0), expect(".plan-head .share-role-button", "EDITOR")] });
  const lapse = { net: { ws: "lapse" }, clip: shareClip, logs: [{ refusedReconnect: `Failed to refresh params, reconnecting with stale params AppError: ${SHARE_LAPSED.message}` }] };
  ["standard", "narrow"].forEach((sizes) =>
    add(`share/lapsed/${sizes}`, "share-lapsed", {
      ...lapse,
      sizes,
      actions: [viewExpect("timeline"), expect(".share-banner", "The owner's subscription has ended, so this plan is not syncing. Your changes stay on this computer and are sent when it resumes."), expect(".plan-head .share-role-button", "EDITOR")],
    }),
  );
  const ownerClip = [...shareClip, SHARE_GUEST];
  const owned = { net: { ws: "sync" }, clip: ownerClip };
  const D = '[role="dialog"]';
  const ownerPeople = [
    expect(".plan-head .share-role-button", "SHARED · 3"),
    click(".plan-head .share-role-button"),
    count(`${D} .share-people[aria-label="People"] .share-person`, 3),
    count(`${D} .share-invites .share-person`, 2),
    count(`${D} .modal-close`, 1),
    count(`${D} .share-roles tbody tr`, 5),
    expect(`${D} button`, "+ Invite a person"),
    expect(`${D} button`, "Stop sharing"),
    ellipsed(`${D} .modal-head h3`),
    inWindow(D),
  ];
  const ownerForms = [
    ["people", []],
    ["invite", [click(`${D} button`, "+ Invite a person"), count(`${D} .share-invite-fields .sync-field`, 2)]],
    ["code", [click(`${D} button`, "+ Invite a person"), fill(`${D} .share-invite-fields input`, "Dana"), click(`${D} button`, "Show invite code"), expect(`${D} .sync-code-value`, SHARE_CODE)]],
    ["rename", [click(`${D} button`, "Rename"), expect(`${D} button`, "Save name")]],
    ["remove", [click(`${D} button`, "Remove"), expect(`${D} button`, "Remove Ben")]],
    ["stop", [click(`${D} .share-stop button`, "Stop sharing"), expect(`${D} .sync-confirm p`, "Everyone else keeps a read-only copy. The plan stays in your plans with everything in it.")]],
  ];
  ["standard", "narrow"].forEach((sizes) =>
    ownerForms.forEach(([name, steps]) => add(`share/owner-${name}/${sizes}`, "share-owner", { ...owned, sizes, dialog: true, actions: [viewExpect("timeline"), ...ownerPeople, ...steps, inWindow(D)] })),
  );
  ["standard", "narrow", "desk-toolbar"].forEach((sizes) =>
    add(`share/chip-fault/${sizes}`, "share-beside-own", { net: { ws: "sync" }, sizes, panes: { closed: ["list", "inspector"] }, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-magenta", "Sharing needs attention"), whole(".toolbar .sync-chip")] }),
  );
  const manage = `${SHARED} .shared-fault button[aria-label^="Sharing"]`;
  ["standard", "narrow"].forEach((sizes) => {
    add(`share/owner-stopping/${sizes}`, "share-owner-stopping", {
      ...owned,
      sizes,
      dialog: true,
      actions: [viewExpect("timeline"), click(".plan-head .share-role-button"), expect(`${D} p`, "Stopping is not finished."), expect(`${D} p`, SHARE_END_REFUSED.message), expect(`${D} button`, "Try again"), count(`${D} .modal-close`, 1), inWindow(D)],
    });
    add(`share/owner-refused/${sizes}`, "share-owner-refused", {
      ...owned,
      sizes,
      dialog: true,
      actions: [viewExpect("timeline"), click(".plan-head .share-role-button"), expect(`${D} p`, SHARE_ADOPT_REFUSED.message), expect(`${D} button`, "Try again"), count(`${D} .modal-close`, 1), inWindow(D)],
    });
    add(`share/owner-stop-behind/${sizes}`, "share-owner", {
      net: { ws: "silent" },
      clip: ownerClip,
      sizes,
      dialog: true,
      actions: [
        viewExpect("timeline"),
        click(".plan-head .share-role-button"),
        click(`${D} .share-stop button`, "Stop sharing"),
        expect(`${D} .sync-confirm p`, "People's latest changes may not have arrived on this computer. Stop anyway?"),
        count(`${D} .modal-close`, 1),
        inWindow(D),
      ],
    });
  });
  ["standard", "narrow"].forEach((sizes) => {
    add(`share/owner-store/${sizes}`, "share-owner-store", {
      ...owned,
      sizes,
      dialog: true,
      actions: [viewExpect("timeline"), ...ownerPeople, expect(`${D} p`, "Your own devices open this plan through your sync space. Changes from your iPhone, iPad or an older WebBoard reach the others while WebBoard runs on a computer of yours."), inWindow(D)],
    });
    add(`share/owner-lapsed/${sizes}`, "share-owner-lapsed", {
      ...lapse,
      clip: ownerClip,
      sizes,
      dialog: true,
      actions: [viewExpect("timeline"), click(".plan-head .share-role-button"), expect(`${D} p`, "Your subscription has ended, so this plan is not syncing with the people you invited. Sharing goes on when you renew it."), expect(`${D} button`, "Open sync"), count(`${D} .modal-close`, 1), inWindow(D)],
    });
  });
  add("share/owner-fault-line", "share-owner-refused", { ...owned, sizes: "widest", actions: [viewExpect("timeline"), count(`${SHARED} .entry-bad`, 1), expect(manage, "Sharing…")] });
  add("share/owner-section", "share-owner", { ...owned, sizes: "widest", actions: [viewExpect("timeline"), expect(`${SHARED} .tag-shared`, "3 PEOPLE")] });
  ["standard", "narrow"].forEach((sizes) => {
    add(`share/start/${sizes}`, "sync-space", { net: { ws: "sync" }, sizes, dialog: true, actions: [viewExpect("timeline"), click(".plan-head .share-role-button", "SHARE…"), expect(`${D} p`, "Sharing also moves this plan to your sync space."), expect(`${D} button`, "Share this plan"), count(`${D} .modal-close`, 1), inWindow(D)] });
    add(`share/no-sync/${sizes}`, "mesa", { sizes, dialog: true, actions: [viewExpect("timeline"), click(".plan-head .share-role-button", "SHARE…"), expect(`${D} p`, "Sharing needs WebBoard Sync on this computer. People you invite do not pay."), expect(`${D} button`, "Set up sync"), count(`${D} .modal-close`, 1), inWindow(D)] });
  });
  add("share/viewer", "share-viewer", { net: { ws: "silent" }, clip: shareClip, actions: [viewExpect("timeline"), expect(".share-banner", "You can view this plan. Ask the owner if you need to edit."), expect(".plan-head .share-role-button", "VIEWER")] });
  add("share/viewer-unsent", "share-viewer", { ...live, actions: [viewExpect("timeline"), expect(".share-banner button", "Export…"), count(".share-banner button", 1)] });
  add("share/removed", "share-removed", { clip: shareClip, actions: [viewExpect("timeline"), expect(".plan-head .share-role-button", "ACCESS ENDED"), ...ENDED_BANNER] });
  add("share/removed-narrow", "share-removed", { sizes: "narrow", clip: shareClip, actions: [viewExpect("timeline"), ...ENDED_BANNER] });
  add("share/remove-dialog", "share-removed", {
    sizes: "dialog",
    dialog: true,
    clip: shareClip,
    actions: [viewExpect("timeline"), click(".share-banner button", "Remove from this computer"), count('[role="dialog"] .modal-close', 1), inWindow('[role="dialog"]')],
  });
  const H = '[data-summary-page="history"]';
  const PILLS = `${H} .history-who`;
  const NAME = `${H} .history li .who`;
  const NOTE = `${H} .history-note`;
  const GONE = `${SHARE_GONE} (removed)`;
  const HISTORY_ROWS = 45;
  const deskHistory = [viewExpect("timeline"), click(HISTORY_ROW), reveal(`${H} h2`, "History")];
  const narrowHistory = [viewExpect("timeline"), click(".toolbar button", "Plan"), click('.sheet .panel button.summary-row[data-summary-row="history"]'), reveal(`${H} h2`, "History"), count('.sheet[role="dialog"] .sheet-close', 1)];
  const historyAt = (sizes, o) => ({ ...o, sizes, dialog: sizes === "narrow", actions: [...(sizes === "narrow" ? narrowHistory : deskHistory), ...o.actions] });
  const pressed = (text) => [count(`${PILLS} button[aria-pressed="true"]`, 1), expect(`${PILLS} button[aria-pressed="true"]`, text)];
  const noSideways = [scrollsX(`${H} .history`, false), scrollsX(PILLS, false)];
  const named = [
    count(`${PILLS} button`, 5),
    ...pressed("All"),
    ...["You", "Ada", "Ilse", GONE].map((text) => expect(`${PILLS} button`, text)),
    ellipsed(`${PILLS} button:last-child`),
    style(`${PILLS} button`, "text-transform", "none"),
    style(`${H} .history li`, "border-top-width", "1px"),
    ...["You", "Ada", "Ilse", GONE, "Unknown person"].map((text) => expect(NAME, text)),
    expect(`${H} .history li .what`, "Renamed the plan to “MESA 1.2”"),
    count(NOTE, 0),
    ...noSideways,
  ];
  ["standard", "narrow", "widest"].forEach((sizes) => add(`share/history/${sizes}`, "share-history", historyAt(sizes, { net: { ws: "sync" }, actions: named })));
  ["standard", "narrow"].forEach((sizes) => {
    add(`share/history-person/${sizes}`, "share-history", historyAt(sizes, { net: { ws: "sync" }, actions: [click(`${PILLS} button`, "Ilse"), ...pressed("Ilse"), count(`${H} .history li`, 2), count(NAME, 2), none(NAME, "You"), ...noSideways] }));
    add(
      `share/history-old-server/${sizes}`,
      "share-history-old-server",
      historyAt(sizes, { net: { ws: "sync" }, actions: [expect(NOTE, "Names are not available yet. The sync server has to be updated first."), count(NOTE, 1), count(PILLS, 0), count(NAME, 0), count(`${H} .history li`, HISTORY_ROWS), scrollsX(`${H} .history`, false)] }),
    );
  });
  add("share/history-owner", "share-history-owner", historyAt("standard", { net: { ws: "sync" }, actions: [count(`${PILLS} button`, 5), ...pressed("All"), expect(NAME, "You"), expect(NAME, "Noor"), none(NAME, "Ada"), none(NAME, "You on Mac"), count(NOTE, 0), ...noSideways] }));
  add(
    "share/history-offline",
    "share-history-offline",
    historyAt("standard", {
      net: { ws: "silent", online: false },
      actions: [expect(NOTE, "This computer is offline. Names of newer changes appear when it is connected again."), count(NOTE, 1), count(`${PILLS} button`, 5), expect(NAME, "Ilse"), expect(NAME, "Name not loaded yet"), ...noSideways],
    }),
  );
  add(
    "share/history-removed",
    "share-history-removed",
    historyAt("standard", {
      actions: [expect(NOTE, "This copy no longer updates. The names are the last ones it received."), count(NOTE, 1), count(`${PILLS} button`, 5), expect(NAME, "Ilse"), expect(NAME, "Unknown person"), count(`${H} .history li button`, 0), ...noSideways],
    }),
  );
  add("share/join", "empty", { place: null, dialog: true, actions: [click(`${SHARED} button`, OPEN_SHARED), ...joinForm] });
  add("share/join-narrow", "empty", { place: null, sizes: "narrow", dialog: true, actions: [click(".empty-state button", OPEN_SHARED), ...joinForm] });
  add("share/people", "share-editor", { ...live, dialog: true, actions: [viewExpect("timeline"), ...sharedPeople] });
  add("share/people-narrow", "share-editor", { ...live, sizes: "narrow", dialog: true, actions: [viewExpect("timeline"), ...sharedPeople] });
  add("share/people-code", "share-editor", { ...live, dialog: true, actions: [viewExpect("timeline"), ...sharedPeople, click('[role="dialog"] button', "Add another device"), expect('[role="dialog"] .sync-code-value', SHARE_CODE), inWindow('[role="dialog"]')] });
  add("share/people-leave", "share-editor", { ...live, dialog: true, actions: [viewExpect("timeline"), ...sharedPeople, click('[role="dialog"] button', "Leave this plan"), expect('[role="dialog"] .sync-confirm button.button-danger', "Leave this plan"), inWindow('[role="dialog"]')] });
  const syncInSettings = [
    click(".toolbar .sync-chip", "Local only"),
    ...sectionOn("Sync"),
    count('[role="dialog"]', 1),
    expect(`${SETTINGS_SHOWN} .sync-tabs [role="tab"][aria-selected="true"]`, "Set up sync"),
    expect(`${SETTINGS_SHOWN} .sync-pane button`, "Create or join space"),
    inWindow(SETTINGS_MODAL),
  ];
  const offered = (scope) => [
    count(`${scope} .settings-sync [role="tab"]`, 0),
    count(`${scope} .settings-sync input`, 0),
    expect(`${scope} .sync-store[data-store-pane="offer"] .sync-store-title`, "WebBoard Sync"),
    count(`${scope} button.sync-product`, 4),
    expect(`${scope} button.sync-product[data-product="org.rokass.webboard.sync.year"].button-primary .sync-product-price`, "CHF 11.11 per year"),
    expect(`${scope} .sync-legal .out-link:last-child`, "Terms of use"),
    unclipped(`${scope} .sync-legal .out-link:last-child`),
    expect(`${scope} .sync-store button`, "Restore purchases"),
    expect(`${scope} .sync-store button.sync-have-code`, "Already syncing on another device? Enter its code"),
  ];
  const subscribed = (scope) => [
    count(`${scope} .settings-sync [role="tab"]`, 0),
    expect(`${scope} .sync-store[data-store-pane="subscribed"] .sync-plan-name`, "WebBoard Sync, yearly"),
    expect(`${scope} .sync-plan .dim`, "Renews on 9 Nov 2027"),
    expect(`${scope} .sync-store button`, "Show link code"),
    count(`${scope} .sync-store li.sync-device`, 2),
    expect(`${scope} .sync-store button`, "Manage subscription"),
    expect(`${scope} .sync-store button`, "Delete sync account…"),
  ];
  const CODE_WHERE = "On the other device, open Sync in Settings and choose Add a device.";
  const claiming = (scope) => [
    click(`${scope} button.sync-have-code`),
    expect(`${scope} .sync-store p`, CODE_WHERE),
    expect(`${scope} .sync-store .sync-field`, "Pairing or link code"),
    reveal(`${scope} .sync-store button`, "Join this device"),
  ];
  const DELETE_ACCOUNT = '[role="dialog"][aria-label="Delete the sync account?"]';
  const DELETE_ACCOUNT_ASK = [
    ["Delete the sync account?", "The copy on the server is erased now and your other devices stop syncing. The plans stay on each device. This does not cancel the subscription. You cancel that in your App Store account."],
  ];
  const openMacStore = (label) => [click(".toolbar .sync-chip", label), ...sectionOn("Sync")];
  const openPhoneStore = [click(".phone-head button.sync-chip"), expect(SHEET_TITLE, "Sync")];
  add("store/offer", "store-offer", { sizes: "dialog", dialog: true, actions: [...openMacStore("Local only"), ...offered(SETTINGS_SHOWN), inWindow(SETTINGS_MODAL)] });
  add("store/invited", "store-offer", {
    sizes: "dialog",
    dialog: true,
    actions: [...openMacStore("Local only"), expect(`${SETTINGS_SHOWN} .sync-store button`, OPEN_SHARED), inWindow(SETTINGS_MODAL)],
  });
  add("store/claim", "store-offer", { sizes: "dialog", dialog: true, actions: [...openMacStore("Local only"), ...claiming(SETTINGS_SHOWN), inWindow(SETTINGS_MODAL)] });
  add("store/claim-invite", "store-offer", {
    sizes: "dialog",
    dialog: true,
    actions: [
      ...openMacStore("Local only"),
      ...claiming(SETTINGS_SHOWN),
      fill(`${SETTINGS_SHOWN} .sync-store .sync-field input`, SHARE_CODE),
      click(`${SETTINGS_SHOWN} .sync-store button`, "Join this device"),
      expect(`${SETTINGS_SHOWN} .sync-store .sync-error`, "This looks like an invite code for a shared plan. Choose “Open a shared plan…” and enter it there."),
      inWindow(SETTINGS_MODAL),
    ],
  });
  add("store/subscribed", "store-subscribed", { sizes: "dialog", dialog: true, net: { ws: "sync" }, actions: [...openMacStore("Synced"), ...subscribed(SETTINGS_SHOWN), inWindow(SETTINGS_MODAL)] });
  add("store/delete", "store-subscribed", {
    sizes: "dialog",
    dialog: false,
    net: { ws: "sync" },
    actions: [
      ...openMacStore("Synced"),
      click(`${SETTINGS_SHOWN} .sync-store button`, "Delete sync account…"),
      expect(`${DELETE_ACCOUNT} p`, "Every plan you share stops being shared. The people you invited keep a copy to read and export."),
      whole(`${DELETE_ACCOUNT} .modal-head`),
      whole(`${DELETE_ACCOUNT} .modal-actions`),
      expect(`${DELETE_ACCOUNT} .modal-head .modal-close`),
      expect(`${DELETE_ACCOUNT} .modal-actions button`, "Cancel"),
      expect(`${DELETE_ACCOUNT} .modal-actions button.button-danger`, "Delete account"),
    ],
  });
  add("store/phone-offer", "store-offer-ios-phone", { sizes: "phone", dialog: true, actions: [...openPhoneStore, ...offered(sheetPage("sync")), hitChrome("sheetHead", "store"), inWindow(SETTINGS_SHEET)] });
  add("store/phone-claim", "store-offer-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [...openPhoneStore, ...claiming(sheetPage("sync")), height(`${sheetPage("sync")} .sync-store input`, 44, 60), hitChrome("sheetHead", "store"), inWindow(SETTINGS_SHEET)],
  });
  add("store/phone-subscribed", "store-subscribed-ios-phone", { sizes: "phone", dialog: true, net: { ws: "sync" }, actions: [...openPhoneStore, ...subscribed(sheetPage("sync")), hitChrome("sheetHead", "store"), inWindow(SETTINGS_SHEET)] });
  add("store/phone-delete", "store-subscribed-ios-phone", {
    sizes: "phone",
    dialog: true,
    net: { ws: "sync" },
    actions: [...openPhoneStore, click(`${sheetPage("sync")} .sync-store button`, "Delete sync account…"), count(DELETE_ACCOUNT, 0), alerted(DELETE_ACCOUNT_ASK)],
  });
  add("sync-dialog", "sync-dialog", { sizes: "dialog", dialog: true, actions: syncInSettings });
  const UPDATE_AVAILABLE = `WebBoard ${UPDATE_VERSION} is available`;
  const UPDATE_FAILED = `Could not check for updates: ${UPDATE_CHECK_FAILED}`;
  const UPDATE_DOWNLOADING = `Downloading ${UPDATE_VERSION}… 50%`;
  const exampleHead = valued(".plan-head h1 input", EXAMPLE_PLAN);
  add("example/timeline", "example", {
    sizes: "timeline",
    place: { view: "timeline", zoom: "W" },
    actions: [viewExpect("timeline"), todayShown(), edges(), exampleHead, expect(".tl-row .name", "Visual design"), count(".plan-head .chip-magenta", 0), count(".plan-head .chip-amber", 0)],
  });
  add("example/board", "example", {
    sizes: "standard",
    place: { view: "board", zoom: "W" },
    actions: [viewExpect("board"), exampleHead, expect(".card .card-name", "Visual design")],
  });
  const boardPlace = { view: "board", zoom: "W" };
  add("board/by-dates", "mesa", {
    place: boardPlace,
    actions: [
      viewExpect("board"),
      expect('.board-line[role="status"] [data-by-dates]', "Columns follow dates. Edit a step or drag a card to use your own steps."),
      count(".board-line .board-problem", 0),
      widths(".nnl > section.col", 280, null),
      width('.nnl > .col-strip[data-strip="done"]', 40, 40),
      expect('.col-strip[data-strip="done"] .strip-count', "2"),
      style(".nnl", "overflow-x", "auto"),
    ],
  });
  add("board/steps", "mesa-steps", {
    place: boardPlace,
    actions: [
      count(".nnl > section.col", 5),
      count('.nnl > .col-strip[data-strip="done"]', 1),
      count("[data-by-dates]", 0),
      expect(".nnl > section.col:first-child .col-head h2", "NO STEP"),
      expect('.nnl > section.col:first-child .col-note button.move-all', "Move all to…"),
      expect('[data-col="next"] .col-count.over', "3/2"),
      expect('[data-col="stepQa00001"] .col-head h2', "QA"),
      count('[data-col="no-step"] [data-card="u2"]', 1),
      width(".nnl > section.col", 280, 280),
      count('[data-col="next"] .col-head > .col-btn', 3),
      width('[data-col="next"] .col-head h2', 100, 106),
    ],
  });
  const RUNNING = filterOf({ when: "now" });
  const NOTHING = filterOf({ values: [{ f: "kind", v: "milestone" }], only: "done" });
  const NONE_FIT_TEXT = "No task fits this filter. Press Clear to see all tasks.";
  const boardFiltered = [
    filterButton("dates", "Running this week"),
    expect(".filter-bar .filter-count", "4 of 22 tasks"),
    count(".nnl > section.col", 5),
    count(".nnl [data-card]", 4),
    count('[data-col="next"] .col-count.over[title="3 items in all, over the limit of 2"]', 1),
    expect('[data-col="next"] .col-count', "2"),
    expect('[data-col="now"] .col-count', "1"),
    expect('[data-col="no-step"] .col-badge', "0"),
    expect('[data-col="later"] .col-body .note', "No task here fits the filter."),
    expect('.col-strip[data-strip="done"] .strip-count', "0"),
    count("[data-filter-chip]", 0),
    inWindow(".filter-bar .filter-count"),
    uncovered(".filter-bar button"),
  ];
  add("filter/board", "mesa-steps", { place: boardPlace, sizes: "widest", filter: RUNNING, actions: [...boardFiltered, oneLine(".filter-bar")] });
  add("filter/board/1440", "mesa-steps", { place: boardPlace, sizes: "panes-1440", filter: RUNNING, actions: [...boardFiltered, height(".filter-bar", 76, 76)] });
  add("filter/board/smallest", "mesa-steps", { place: boardPlace, sizes: "smallest", filter: RUNNING, actions: [...boardFiltered, height(".filter-bar", 76, 76)] });
  add("filter/board/ipad", "mesa-steps-ios-pad", { place: boardPlace, sizes: "ipad-11-portrait", filter: RUNNING, actions: [...boardFiltered, oneLine(".filter-bar"), { hit44: [".filter-bar button"] }] });
  add("filter/none-fits/board", "mesa", {
    place: boardPlace,
    sizes: "standard-and-smallest",
    filter: NOTHING,
    actions: [
      expect(".board .none-fits p", NONE_FIT_TEXT),
      expect(".filter-bar .filter-count", "0 of 22 tasks"),
      count(".nnl", 0),
      count(".board-line", 0),
      inWindow(".none-fits"),
      click('.filter-bar [data-filter="clear"]'),
      count(".none-fits", 0),
      count(".nnl > section.col", 3),
    ],
  });
  const timelinePlace = { view: "timeline", zoom: "W" };
  const RUNNING_DIMMED = { ...RUNNING, others: "dim" };
  const othersSwitch = (chosen) => [
    expect(".filter-others > span", "In the Timeline, other tasks are"),
    count('.filter-others .seg[role="group"][aria-label="Other tasks in the Timeline"] > button', 2),
    expect('.filter-others button[aria-pressed="true"]', chosen),
    partsInLine(".filter-others"),
    uncovered(".filter-others button"),
  ];
  const timelineHidden = [
    viewExpect("timeline"),
    filterButton("dates", "Running this week"),
    expect(".filter-bar .filter-count", "4 of 22 tasks"),
    ...othersSwitch("hidden"),
    count(".tl-row", 6),
    count(".tl-row.group", 2),
    count(".tl-chart [data-bar]", 4),
    count("[data-aside]", 0),
    expect(".tray-title", "Unscheduled · 0 of 5"),
    uncovered(".filter-bar button"),
  ];
  const timelineDimmed = [
    viewExpect("timeline"),
    expect(".filter-bar .filter-count", "4 of 22 tasks"),
    ...othersSwitch("dimmed"),
    count(".tl-row", 21),
    count(".tl-row.group.aside", 0),
    count(".tl-row.aside", 13),
    count(".tl-chart [data-bar]", 4),
    style(".tl-row.aside", "opacity", "0.22"),
    style(".tl-chart .bar[data-aside]", "opacity", "0.22"),
    count(".tl-row.aside[tabindex]", 0),
  ];
  add("filter/timeline-hidden", "mesa", { place: timelinePlace, sizes: "widest", filter: RUNNING, actions: [...timelineHidden, oneLine(".filter-bar")] });
  add("filter/timeline-hidden/1440", "mesa", { place: timelinePlace, sizes: "panes-1440", filter: RUNNING, actions: [...timelineHidden, height(".filter-bar", 76, 76)] });
  add("filter/timeline-hidden/smallest", "mesa", { place: timelinePlace, sizes: "smallest", filter: RUNNING, actions: [...timelineHidden, height(".filter-bar", 76, 76)] });
  add("filter/timeline-hidden/ipad", "mesa-ios-pad", { place: timelinePlace, sizes: "ipad-11-portrait", filter: RUNNING, actions: [...timelineHidden, oneLine(".filter-bar"), { hit44: [".filter-bar button", ".filter-others button"] }] });
  add("filter/timeline-dimmed", "mesa", { place: timelinePlace, sizes: "standard-and-smallest", filter: RUNNING_DIMMED, actions: timelineDimmed });
  add("filter/timeline-dimmed/ipad", "mesa-ios-pad", { place: timelinePlace, sizes: "ipad-11-portrait", filter: RUNNING_DIMMED, actions: [...timelineDimmed, { hit44: [".filter-others button"] }] });
  add("filter/timeline-switch", "mesa", {
    place: timelinePlace,
    sizes: "smallest",
    filter: RUNNING,
    actions: [count(".tl-row", 6), click('.filter-others [data-others="dim"]'), ...timelineDimmed, click('.filter-others [data-others="hide"]'), ...timelineHidden, height(".filter-bar", 76, 76)],
  });
  add("filter/none-fits/timeline", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    filter: { ...NOTHING, others: "dim" },
    actions: [
      expect(".tl-scroll .none-fits p", NONE_FIT_TEXT),
      expect(".filter-bar .filter-count", "0 of 22 tasks"),
      count(".tl-canvas", 0),
      count(".outline-resizer", 0),
      inWindow(".none-fits"),
      click('.filter-bar [data-filter="clear"]'),
      count(".none-fits", 0),
      count(".filter-others", 0),
      todayShown(),
      count(".tl-row", 21),
    ],
  });
  add("filter/only-undated/timeline", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    filter: filterOf({ only: "unscheduled" }),
    actions: [
      expect(".tl-over .none-fits p", "Only tasks without dates fit this filter. Board and List show them."),
      count(".tl-chart", 1),
      count(".tl-row", 0),
      style(".tl-over", "pointer-events", "none"),
      expect(".tray-hint", "Drag one onto the timeline to give it dates."),
      expect(".tray-title", "Unscheduled · 5 of 5"),
      count(".tray [data-chip]", 5),
      inWindow(".none-fits"),
    ],
  });
  add("filter/tray", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    filter: filterOf({ values: [{ f: "kind", v: "milestone" }] }),
    actions: [
      expect(".tray-title", "Unscheduled · 0 of 5"),
      expect(".tray-hint", "No unscheduled task fits."),
      count(".tray [data-chip]", 0),
      count(".tl-chart [data-bar]", 4),
      click('.filter-bar [data-filter="clear"]'),
      expect(".tray-title", "Unscheduled · 5"),
      count(".tray [data-chip]", 5),
    ],
  });
  const LINE = (id) => `.tl-row[data-row="${id}"]`;
  const LINE_NAME = (id) => `${LINE(id)} .name`;
  const LINE_MARK = (id) => `${LINE(id)} > .pick-box`;
  const BAR = (id) => `[data-bar="${id}"]`;
  const linesPicked = (n) => [
    expect(".selbar .selbar-count", `${n} selected`),
    count(".tl-row > .pick-box.on", n),
    count(".tl-row.selected", n),
    count(".tl-rowline.selected", n),
    count("[data-bar].selected.picked", n),
    count(".tl-frame.rows-pick.picking", 1),
  ];
  const onTray = [endsAbove(".selbar", ".tray"), ...selbarPlaced];
  const threeLines = [viewExpect("timeline"), count(".selbar", 0), ...["t2", "t3", "t4"].map((id) => click(LINE_MARK(id))), ...linesPicked(3), ...onTray];
  const outlineMarks = (w) => [count(".tl-row.group > .pick-box", 0), widths(".tl-row > .pick-box", w, w), widths(".tl-row .pick-mark", 18, 18), aligned()];
  add("select/timeline/three", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    actions: [
      viewExpect("timeline"),
      tap(LINE_NAME("t2"), "Dome shell delivery, crane and bolts"),
      count(".tl-row.selected", 1),
      count(".selbar", 0),
      clickWith(LINE_NAME("t3"), 4),
      clickWith(LINE_NAME("t4"), 4),
      ...linesPicked(3),
      expect(".slot-panel .panel h2", "Plan"),
      ...outlineMarks(26),
      oneLine(".selbar"),
      ...onTray,
    ],
  });
  add("select/timeline/range", "mesa", { place: timelinePlace, sizes: "standard", actions: [viewExpect("timeline"), clickWith(LINE_NAME("t2"), 0), clickWith(LINE_NAME("t4"), 8), ...linesPicked(5), count(".tl-row.group.selected", 0), ...onTray] });
  add("select/timeline/bars", "mesa", {
    place: timelinePlace,
    sizes: "standard",
    actions: [viewExpect("timeline"), clickWith(BAR("t3"), 0), clickWith(BAR("t5"), 4), ...linesPicked(2), still(), style(`${BAR("t3")} .nub`, "opacity", "0"), count(".tl-links path.hot", 0), ...onTray],
  });
  add("select/row-menu/timeline", "mesa-people", { place: timelinePlace, sizes: "standard-and-smallest", actions: [...threeLines, ...pickedMenu('.tl-row[data-row="t2"] .name')] });
  add("select/row-menu/timeline-over-bar", "mesa-people", { place: timelinePlace, sizes: "smallest", actions: [...threeLines, ...pickedMenu('.tl-row[data-row="t4"] .name')] });
  add("select/timeline/three/ipad", "mesa-ios-pad", { place: timelinePlace, sizes: "ipad-11-portrait", actions: [...threeLines, count(".inspector-overlay-layer", 0), ...outlineMarks(44), SELECT_HITS] });
  add("select/timeline/three/android", "mesa-android-pad", { place: timelinePlace, sizes: "android-tablet-portrait", actions: [...threeLines, count(".inspector-overlay-layer", 0), ...outlineMarks(44), SELECT_HITS] });
  const LAST_LINE = ".tl-rows > .tl-row:last-child";
  add("select/timeline/all", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    actions: [viewExpect("timeline"), key("a", "KeyA", 4), ...linesPicked(17), reveal(LAST_LINE), endsAbove(LAST_LINE, ".selbar"), ...onTray],
  });
  add("select/timeline/toast", "mesa", {
    place: timelinePlace,
    sizes: "standard-and-smallest",
    actions: [...threeLines, click(BULK("dates")), click(BULK_ROW, "1 day later"), ...linesPicked(3), count(".toasts .toast", 1), endsAbove(".toasts", ".selbar"), ...onTray, inWindow(".toasts")],
  });
  add("select/timeline/narrow-outline", "mesa", {
    place: timelinePlace,
    sizes: "panes-1440",
    panes: { w: { outline: 170 } },
    actions: [...threeLines, width(".tl-grid", 170, 170), ...outlineMarks(26), widths(".tl-row.task .name", 90, null)],
  });
  add("board/hidden-strip", "mesa-steps", {
    place: boardPlace,
    board: { v: 1, hidden: [STEP_QA], doneOpen: false },
    actions: [count('[data-col="stepQa00001"].col', 0), width('.nnl > .col-strip[data-strip="hidden"]', 36, 36), expect('.col-strip[data-strip="hidden"] .strip-count', "1")],
  });
  add("board/folded-middle", "mesa", {
    place: boardPlace,
    board: { v: 2, hidden: [], folded: ["next"], doneOpen: false },
    actions: [
      count(".nnl > section.col", 2),
      count('.nnl > section.col[data-col="now"] + .col-strip[data-col="next"][data-strip="folded"] + section.col[data-col="later"]', 1),
      width('.nnl > .col-strip[data-strip="folded"]', 40, 40),
      count('.nnl > .col-strip[data-strip="done"]', 1),
      click('.col-strip[data-strip="folded"]'),
      count('.nnl > section.col[data-col="next"]', 1),
      focusOn('.nnl > section.col[data-col="next"] .col-head > .col-collapse'),
      click('[data-col="next"] .col-head > .col-collapse'),
      focusOn('.nnl > .col-strip[data-col="next"][data-strip="folded"]'),
      count('.nnl > .col-strip[data-col="next"][data-strip="folded"]', 1),
    ],
  });
  add("board/done-open", "mesa", {
    place: boardPlace,
    board: { v: 1, hidden: [], doneOpen: true },
    actions: [count(".nnl .col-strip", 0), count('.nnl > section.col[data-col="done"]', 1), widths(".nnl > section.col", 280, null), count('[data-col="done"] [data-card]', 2), count('[data-col="done"] .col-collapse', 1)],
  });
  const laneFills = [widths(".nnl > section.col", 280, null), trailsIn(".nnl > :last-child", ".nnl", 0, ".nnl > :nth-last-child(2)"), scrollsX(".nnl", false)];
  const laneScrolls = [widths(".nnl > section.col", 280, 280), scrollsX(".nnl", true)];
  add("board/fill", "mesa-steps", {
    sizes: "widest",
    place: boardPlace,
    panes: { closed: ["list", "inspector"] },
    actions: [count(".nnl > section.col", 5), count('.nnl > section.col[data-col="no-step"]', 1), count('.nnl > :last-child[data-strip="done"]', 1), ...laneFills],
  });
  add("board/fill-ipad", "mesa-ios-pad", {
    sizes: "ipad-pro",
    place: boardPlace,
    panes: { closed: ["list", "inspector"] },
    actions: [count(".nnl > section.col", 3), count('.nnl > :last-child[data-strip="done"]', 1), ...laneFills],
  });
  add("board/min-scroll", "mesa-steps", {
    sizes: "smallest",
    place: boardPlace,
    actions: [count(".nnl > section.col", 5), count('.nnl > section.col[data-col="no-step"]', 1), ...laneScrolls],
  });
  add("board/min-scroll-ipad", "mesa-steps-ios-pad", {
    sizes: "ipad-11-landscape",
    place: boardPlace,
    actions: [count(".nnl > section.col", 5), ...laneScrolls, count('[data-col="next"] .col-head > .col-btn', 2), width('[data-col="next"] .col-head h2', 92, 98)],
  });
  const HEAD_ROWS = ["Rename", "Colour…", "Limit…", "Completes items", "Insert left", "Insert right", "Hide on this device", "Delete…"];
  const stepMenu = (col) => [click(`[data-col="${col}"] .col-head .col-more`), count('.context-menu[role="menu"]', 1)];
  const menuRow = (text) => click('.context-menu [role^="menuitem"]', text);
  add("board/header-menu", "mesa-steps", {
    place: boardPlace,
    actions: [
      count('[data-col="next"] .col-head .col-btn', 3),
      ...stepMenu("next"),
      count('.context-menu [role^="menuitem"]', 8),
      ...HEAD_ROWS.map((t) => expect('.context-menu [role^="menuitem"]', t)),
      count('.context-menu [role="separator"]', 2),
      count(".context-menu .popover-close", 0),
      inWindow(".context-menu"),
      style(".context-menu", "position", "fixed"),
    ],
  });
  add("board/colour-popover", "mesa-steps", {
    place: boardPlace,
    actions: [
      count('[role="dialog"]', 0),
      ...stepMenu("next"),
      menuRow("Colour…"),
      count(".context-menu", 0),
      expect('.colour-pop[role="dialog"] .step-pop-title', "Colour · Review"),
      count('.colour-pop [role="radio"]', 9),
      count('.colour-pop [role="radio"][aria-checked="true"][data-colour="violet"]', 1),
      count('.colour-pop[role="dialog"]', 1),
      count(".colour-pop > .popover-close:last-child", 1),
      width(".colour-pop .popover-close", 20, 20),
      corner(".colour-pop .popover-close", ".colour-pop", "top-trailing", 12),
      inWindow(".colour-pop"),
      uncovered('.colour-pop [role="radio"]'),
      uncovered(".colour-pop .popover-close"),
      click('.colour-pop [data-colour="amber"]'),
      count(".colour-pop", 0),
      count('[data-col="next"][style*="--s-amber"]', 1),
    ],
  });
  add("board/limit-popover", "mesa-steps", {
    place: boardPlace,
    actions: [
      count('[role="dialog"]', 0),
      ...stepMenu("next"),
      menuRow("Limit…"),
      expect('.limit-pop[role="dialog"] .step-pop-title', "Limit · Review"),
      expect(".limit-pop .pop-note", "Shown as count/limit in amber when passed. A limit never blocks a drop."),
      valued(".limit-pop .limit-input", "2"),
      expect(".limit-pop .limit-row button", "Clear"),
      expect(".limit-pop .limit-row button", "Apply"),
      count('.limit-pop[role="dialog"]', 1),
      count(".limit-pop > .popover-close:last-child", 1),
      width(".limit-pop .popover-close", 20, 20),
      corner(".limit-pop .popover-close", ".limit-pop", "top-trailing", 12),
      inWindow(".limit-pop"),
      uncovered(".limit-pop .limit-input"),
      uncovered(".limit-pop .limit-row button"),
      uncovered(".limit-pop .popover-close"),
      click(".limit-pop .limit-row button", "Clear"),
      count(".limit-pop", 0),
      expect('[data-col="next"] .col-count', "3"),
    ],
  });
  add("board/new-card", "mesa-steps", {
    place: boardPlace,
    actions: [
      click('[data-col="now"] .col-head .col-add'),
      count('[data-col="now"] .col-body > .card.card-draft:first-child > input.card-draft-name[placeholder="New task"]', 1),
      width('[data-col="now"] .card-draft', 250, 262),
      width('[data-col="now"] .card-draft-name', 230, 250),
    ],
  });
  add("board/delete-step", "mesa-steps", {
    place: boardPlace,
    dialog: true,
    actions: [
      ...stepMenu(STEP_QA),
      menuRow("Delete…"),
      expect('.modal[role="dialog"] .modal-head h3', "Move 1 item from QA to…"),
      count('.modal [role="radiogroup"] .step-pick-row', 4),
      count('.modal .step-pick-row input[type="radio"]:checked', 1),
      expect(".modal .step-pick-row.on .step-pick-name", "Now"),
      expect(".modal .pick-note", "marks them done"),
      expect(".modal .modal-actions .button-danger", "Delete and move"),
      count(".modal .modal-head .modal-close", 1),
      inWindow(".modal"),
    ],
  });
  const T2 = '[data-card="t2"]';
  const T4 = '[data-card="t4"]';
  const avatarChecks = [
    viewExpect("board"),
    count(`${T2} .card-meta > .card-people:last-child`, 1),
    expect(`${T2} .card-people[aria-label="Assignees: Mira Okafor, Ana Ruiz"] .avatar:not(.former)`, "MO"),
    expect(`${T2} .card-people .avatar-more`, "+1"),
    expect(`${T4} .card-people[aria-label="Assignees: Former: Dana Lee"] .avatar.former`, "DL"),
    count(`${T4} .card-people .avatar-more`, 0),
    count('[data-card="t5"] .card-people', 0),
    width(`${T2} .avatar`, 18, 18),
    height(`${T2} .avatar`, 18, 18),
    style(`${T2} .avatar`, "background-color", "rgb(169, 139, 255)"),
    style(`${T2} .avatar`, "color", "rgb(10, 10, 20)"),
    peopleKeepHeight(".card:has(.card-people)", 3),
  ];
  add("board/avatars", "mesa-people", {
    place: boardPlace,
    actions: [...avatarChecks, style(`${T2} .avatar`, "box-shadow", "none")],
  });
  add("board/avatars-contrast", "mesa-people", {
    place: boardPlace,
    actions: [contrastMore(), ...avatarChecks, style(`${T2} .avatar`, "box-shadow", "rgb(234, 243, 255) 0px 0px 0px 1.5px"), style(`${T4} .avatar`, "box-shadow", "rgb(234, 243, 255) 0px 0px 0px 1.5px")],
  });
  add("board/avatars-long-group", "mesa-people", {
    place: boardPlace,
    actions: [
      viewExpect("board"),
      count('[data-card="t3"] .card-meta > .card-people:last-child', 1),
      relabel('[data-card="t3"] .card-group', "Commission › Mirror cell and optics"),
      peopleKeepHeight('[data-card="t3"]', 1),
      ellipsed('[data-card="t3"] .card-group'),
      peopleKeepHeight(".card:has(.card-people)", 3),
      expect('[data-card="t3"] .card-people .avatar', "OB"),
    ],
  });
  const ASSIGN_ROWS = '.context-menu [role="group"][aria-label="Assign"] [role="menuitemcheckbox"]';
  add("board/card-menu-assign", "mesa-people", {
    place: boardPlace,
    actions: [
      viewExpect("board"),
      context(T2),
      count('.context-menu[role="menu"]', 1),
      count(ASSIGN_ROWS, 3),
      count(`${ASSIGN_ROWS}[aria-checked="true"]`, 2),
      expect(`${ASSIGN_ROWS}[aria-checked="false"]`, "Ole Berg"),
      expect('.context-menu [role^="menuitem"]', "Move down"),
      count('.context-menu [role="separator"]', 4),
      inWindow(".context-menu"),
    ],
  });
  const CARD_ROWS = ["Open", "group Move to", "Now ✓", "Next", "Later", "Done", "Move down", "group Assign", "Mira Okafor ✓", "Ole Berg", "Ana Ruiz ✓", "Duplicate", "Delete"];
  add("board/ipad-card-menu", "mesa-people-ios-pad", {
    sizes: "ipad-11-landscape",
    place: boardPlace,
    panes: { closed: ["list", "inspector"] },
    actions: [
      context(T2),
      count(".context-menu", 0),
      askedExactly([[0, CARD_ROWS]]),
    ],
  });
  add("board/insert-line", "mesa", {
    place: boardPlace,
    actions: [
      viewExpect("board"),
      count("[data-insert]", 0),
      dragAim(T4, '[data-card="t3"]'),
      count('[data-card="t3"][data-insert="before"]', 1),
      count("[data-insert]", 1),
      style('[data-card="t3"]', "height", "2px", "::after"),
      style('[data-card="t3"]', "position", "absolute", "::after"),
      cardsStill(),
      count("[data-insert]", 1),
    ],
  });
  const CARD_BOX = (id) => `[data-card="${id}"] > .pick-box`;
  const CARD_NAME = (id) => `[data-card="${id}"] .card-name`;
  const cardsPicked = (n) => [expect(".selbar .selbar-count", `${n} selected`), count('.card > .pick-box[aria-checked="true"]', n), count(".card.selected", n), count(".board.cards-pick.picking", 1)];
  const threeCards = [viewExpect("board"), count(".selbar", 0), ...["t2", "t3", "t4"].map((id) => click(CARD_BOX(id))), ...cardsPicked(3), ...selbarPlaced];
  const cardBoxes = [widths(".card > .pick-box", 18, 18), widths(".card .pick-mark", 18, 18), centreOn(`${T4} .pick-mark`, `${T4} .card-top .dot`, "y")];
  add("select/board/three", "mesa", {
    place: boardPlace,
    sizes: "standard-and-smallest",
    actions: [
      viewExpect("board"),
      tap(CARD_NAME("t2"), "Dome shell delivery, crane and bolts"),
      count(".card.selected", 1),
      count(".selbar", 0),
      clickWith(CARD_NAME("t3"), 4),
      clickWith(CARD_NAME("t4"), 4),
      ...cardsPicked(3),
      expect(".slot-panel .panel h2", "Plan"),
      ...cardBoxes,
      oneLine(".selbar"),
      ...selbarPlaced,
    ],
  });
  const BOARD_HITS = [viewExpect("board"), { hit44: [".card > .pick-box", ".filter-bar [data-select-mode]"] }];
  add("select/board/three/ipad", "mesa-ios-pad", { place: boardPlace, sizes: "ipad-11-portrait", actions: [...BOARD_HITS, ...threeCards, count(".inspector-overlay-layer", 0), ...cardBoxes, { hit44: [".selbar button"] }] });
  add("select/board/three/android", "mesa-android-pad", { place: boardPlace, sizes: "android-tablet-portrait", actions: [...BOARD_HITS, ...threeCards, count(".inspector-overlay-layer", 0), ...cardBoxes, { hit44: [".selbar button"] }] });
  const LAST_LATER = '[data-col="later"] .col-body > .card:last-child';
  add("select/board/all", "mesa", {
    place: boardPlace,
    sizes: "standard-and-smallest",
    actions: [viewExpect("board"), key("a", "KeyA", 4), ...cardsPicked(20), reveal(LAST_LATER), endsAbove(LAST_LATER, ".selbar"), ...selbarPlaced],
  });
  const cardsInHand = (n, over) => [count(".card.lifted", n), count("[data-insert]", 0), count("[data-drop].over", over), cardsStill(), count(".card.lifted", n)];
  add("select/board/drag", "mesa", { place: boardPlace, sizes: "standard", actions: [...threeCards, dragAim(T4, '[data-col="next"] .card'), ...cardsInHand(3, 1)] });
  add("select/board/drag/ipad", "mesa-ios-pad", { place: boardPlace, sizes: "ipad-11-portrait", actions: [...threeCards, cardHold(T4, '[data-card="t3"]'), ...cardsInHand(3, 0)] });
  add("select/board/density-compact", "mesa", { place: boardPlace, sizes: "standard", device: compact, actions: [...threeCards, ...cardBoxes, style(".card", "padding-left", "9px")] });
  add("example/list", "example", {
    sizes: "standard",
    place: { view: "list", zoom: "W" },
    actions: [viewExpect("list"), exampleHead, expect(".list .list-name", "QA and fixes")],
  });
  add("example/phone-timeline", "example", {
    place: listPlace,
    sizes: "phone",
    actions: [
      expect(".phone-head .phone-plan-name", EXAMPLE_PLAN),
      expect('.phone-views [role="tab"][aria-selected="true"]', "List"),
      click('.phone-views [role="tab"]', "Timeline"),
      expect('.phone-views [role="tab"][aria-selected="true"]', "Timeline"),
      expect(".tl-canvas"),
      todayShown(),
      width(".tl-corner", 132, 132),
      shown(".tl-corner .days", 0),
      shown(".tl-row .days", 0),
      width(".phone-head .phone-glyph", 36, 40),
      width(".phone-head .phone-plan-name", PHONE_NAME_MIN, 390),
      expect(".tl-row .name", "Visual design"),
    ],
  });
  add("phone-toast/uncaught", "example", {
    sizes: "phone",
    actions: [
      expect(".phone-head .phone-plan-name", EXAMPLE_PLAN),
      raise(UNCAUGHT),
      expect('.toast-bad [role="alert"]', UNCAUGHT),
      expect(".toast-bad .toast-actions button", "Copy details"),
      width(".toast-bad .toast", TOAST_TEXT_MIN, 390),
    ],
  });
  add("toast/listed", "mesa", {
    actions: [
      viewExpect("timeline"),
      raise(LISTED),
      expect('.toast-bad [role="alert"]', LISTED),
      style(".toast-bad .toast", "white-space", "pre-line"),
      style(".toast-bad .toast", "overflow-y", "auto"),
      expect(".toast-bad .toast-actions button", "Copy details"),
    ],
  });
  add("toast/uncaught", "mesa", {
    actions: [viewExpect("timeline"), raise(UNCAUGHT), expect('.toast-bad [role="alert"]', UNCAUGHT), width(".toast-bad .toast", TOAST_TEXT_MIN, 640)],
  });
  const startScreen = (message, again, button, note) => [
    count("header.toolbar", 0),
    expect(".start-failed .start-bad", message),
    expect(".start-actions button.button-primary", again),
    expect(".start-actions button", button),
    expect(".start-note", note),
    unclipped(".start-failed p"),
    inWindow(".start-actions button"),
  ];
  [
    ["", "both"],
    ["-phone", "phone"],
  ].forEach(([suffix, sizes]) => {
    add(`start/device-damaged${suffix}`, "start-device-damaged", {
      sizes,
      opens: false,
      logs: [{ thrown: DEVICE_DAMAGED.message }],
      actions: startScreen(DEVICE_DAMAGED.message, "Try again", "Give this device a new identity", "This device gets a new identity: its earlier changes count as those of another device, and a space it joins later lists it as a new device. Plans, the device's name and running sync stay; the damaged file is kept."),
    });
    add(`start/shares-damaged${suffix}`, "start-shares-damaged", {
      sizes,
      opens: false,
      logs: [{ thrown: SHARES_DAMAGED.message }],
      actions: startScreen(SHARES_DAMAGED.message, "Try again", "Start a new list of shared plans", "Access to plans that others share with you is lost: their copies stay here, read-only, until you enter a new invitation. Plans you share stay shared. The damaged file is kept."),
    });
    add(`de/start/device-damaged${suffix}`, "start-device-damaged", {
      language: "de",
      sizes,
      opens: false,
      logs: [{ thrown: DEVICE_DAMAGED.message }],
      actions: startScreen(`Die Datei device.json mit der Kennung dieses Geräts ist beschädigt.${DEVICE_DAMAGED.message}`, "Erneut versuchen", "Neue Gerätekennung anlegen", "Dieses Gerät erhält eine neue Kennung: Seine früheren Änderungen gelten als die eines anderen Geräts, und ein Space, mit dem Sie es später verbinden, führt es als neues Gerät. Die Pläne, der Gerätename und eine laufende Synchronisierung bleiben; die beschädigte Datei bleibt erhalten."),
    });
    add(`de/start/shares-damaged${suffix}`, "start-shares-damaged", {
      language: "de",
      sizes,
      opens: false,
      logs: [{ thrown: SHARES_DAMAGED.message }],
      actions: startScreen(`Die Datei shares.json mit der Liste der geteilten Pläne ist beschädigt.${SHARES_DAMAGED.message}`, "Erneut versuchen", "Neue Liste der geteilten Pläne anlegen", "Der Zugriff auf Pläne, die andere mit Ihnen teilen, geht verloren: Die Kopien bleiben schreibgeschützt auf diesem Gerät, bis Sie eine neue Einladung eingeben. Pläne, die Sie selbst teilen, bleiben geteilt. Die beschädigte Datei bleibt erhalten."),
    });
  });
  add("update/current", "mesa", { panes: OUTLINE_CLOSED, actions: [viewExpect("timeline"), expect(".sidebar .update-line .update-status", "Up to date · checked 09:00")] });
  add("update/available", "update-available", {
    panes: OUTLINE_CLOSED,
    clip: [UPDATE_AVAILABLE],
    actions: [viewExpect("timeline"), expect(".sidebar .update-line button", "Install and restart"), expect(".sidebar .update-line .update-status.amber", UPDATE_AVAILABLE)],
  });
  add("update/check-failed", "update-check-failed", {
    panes: OUTLINE_CLOSED,
    clip: [UPDATE_FAILED],
    logs: [UPDATE_CHECK_FAILED],
    actions: [viewExpect("timeline"), expect(".sidebar .update-line button", "Try again"), expect(".sidebar .update-line .update-status.bad", UPDATE_FAILED)],
  });
  add("update/downloading", "update-downloading", {
    panes: OUTLINE_CLOSED,
    clip: [UPDATE_DOWNLOADING],
    actions: [viewExpect("timeline"), click(".sidebar .update-line button", "Install and restart"), expect(".sidebar .update-line .update-status", UPDATE_DOWNLOADING)],
  });
  add("update/store", "mesa-store", {
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [
      viewExpect("timeline"),
      expect(".sidebar"),
      count(".update-line", 0),
      key("k", "KeyK", 4),
      expect('.palette[role="dialog"]'),
      expect(".palette-item .palette-label", "About WebBoard"),
      none(".palette-item .palette-label", "Check for updates"),
      count(".update-line", 0),
    ],
  });
  const planSheet = [click(".toolbar button", "Plan"), expect('.sheet[role="dialog"] .sheet-title', "Plan"), expect(".sheet .panel h2", "Plan")];
  add("phone/list", "mesa", {
    place: listPlace,
    sizes: "phone",
    actions: [count(".sidebar", 0), expect('.phone-views [role="tab"][aria-selected="true"]', "List"), expect(".phone-list .prow .prow-name"), expect(".phone-list .prow .prow-meta")],
  });
  add("phone/list-rows", "mesa", {
    place: listPlace,
    sizes: "phone",
    actions: [
      expect(".phone-list .plist-top .search-field input"),
      expect('.phone-list .plist-top button[data-list="sort"]'),
      expect('.phone-filter [data-filter="open"]', "Filter"),
      expect(".phone-filter [data-select-mode]", "Select"),
      count(".phone-filter button", 2),
      count(".phone-list .scope-bar, .phone-list .chip-row", 0),
      height(".phone-list .prow", 56, 56),
      style(".phone-list .prow-name", "text-overflow", "ellipsis"),
      style(".phone-list .prow-meta", "text-overflow", "ellipsis"),
    ],
  });
  add("phone/list-search", "mesa", {
    place: listPlace,
    sizes: "phone",
    actions: [fill(".phone-list .plist-top input", "dome"), count(".phone-list .prow", PHONE_DOME_ROWS), expect(".phone-list .list-status .list-count", PHONE_DOME_COUNT)],
  });
  const phoneFilter = [
    expect(".phone-filter .phone-filter-name", "All tasks"),
    expect(".phone-filter button", "Filter"),
    count(".phone-filter .filter-count", 0),
    count(".phone-list .prow", 22),
    partsInLine(".phone-filter"),
    unclipped(".phone-filter .view-name"),
    { hit44: [".phone-filter button"] },
  ];
  const sheetRowsHit = (parts) => [
    hitChrome("filterSheet"),
    ...Array.from({ length: parts }, (_, i) => `.filter-sheet .filter-part:nth-of-type(${i + 1})`).flatMap((part) => [reveal(part), { hit44: [`${part} .filter-row`] }]),
  ];
  const phoneFilterSheet = [
    click(".phone-filter button"),
    expect('.sheet[role="dialog"] .sheet-title', "Filter"),
    still(),
    count(".filter-sheet .filter-part", 7),
    ...["Views", "Person", "Step", "Dates", "Show", "Kind", "Group"].map((title) => expect(".filter-sheet legend", title)),
    count('.filter-sheet [data-filter="clear"]', 0),
    click(".filter-sheet .filter-row", "Mira Okafor"),
    click(".filter-sheet .filter-row", "Open"),
    count(".filter-sheet input:checked", 3),
    expect(".phone-filter .phone-filter-name", "All tasks (changed)"),
    expect(".phone-filter .filter-count", "1 of 22 tasks"),
    expect(".phone-filter button", "Filter · 2"),
    partsInLine(".phone-filter-name"),
    inWindow(".sheet"),
    style(".filter-sheet", "padding-left", "20px"),
    trailsIn(".phone-filter > .filter-count", ".phone-filter", 0, ".phone-filter > button"),
    ...sheetRowsHit(7),
    reveal('.filter-sheet [data-filter="clear"]'),
    expect('.filter-sheet [data-filter="save"]', "Save as view…"),
    { hit44: ['.filter-sheet [data-filter="clear"]', '.filter-sheet [data-filter="save"]'] },
  ];
  const sheetView = (name) => click(".filter-sheet [data-view-id]", name);
  const phoneViewsSheet = [
    click('.phone-filter [data-filter="open"]'),
    still(),
    expect(".filter-sheet legend", "Views"),
    count(".filter-sheet [data-view-id]", 3),
    expect('.filter-sheet [data-view-id=""][aria-pressed="true"] .view-name', "All tasks"),
    count(`.filter-sheet ${VIEW_MENU}`, 0),
    sheetView("Open work"),
    expect(".phone-filter .phone-filter-name", "Open work"),
    expect('.filter-sheet [data-view-id="viewOpen"][aria-pressed="true"] .view-name', "Open work"),
    unclipped(".phone-filter .view-name"),
    { hit44: [".filter-sheet [data-view-id]", `.filter-sheet ${VIEW_MENU}`] },
    click(`.filter-sheet ${VIEW_MENU}`),
  ];
  const phoneViewSave = [
    click('.phone-filter [data-filter="open"]'),
    still(),
    reveal('.filter-sheet [data-filter="save"]'),
    click('.filter-sheet [data-filter="save"]'),
    still(),
    expect(".sheet .sheet-title", "Save as view"),
    valued(".sheet .view-field input", "New view"),
    fill(".sheet .view-field input", "All tasks"),
    click(".view-form .button-primary", "Save"),
    expect('.view-form [role="alert"]', "“All tasks” is always there. Choose another name."),
    inWindow(".view-form"),
    { hit44: [".view-form button"] },
  ];
  const phoneLongView = [
    expect(".phone-filter .phone-filter-name", `${LONG_VIEWS[0]} (changed)`),
    ellipsed(".phone-filter .view-name"),
    unclipped(".phone-filter .view-changed"),
    partsInLine(".phone-filter-name"),
    inWindow(".phone-filter .filter-count"),
    trailsIn(".phone-filter > .filter-count", ".phone-filter", 0, ".phone-filter > button"),
    { hit44: [".phone-filter button"] },
  ];
  [
    ["", "mesa-people-ios-phone", "phone"],
    ["/android", "mesa-people-android-phone", "android-phones"],
  ].forEach(([suffix, fixture, sizes]) => {
    add(`phone-filter/line${suffix}`, fixture, { place: listPlace, sizes, actions: phoneFilter });
    add(`phone-filter/sheet${suffix}`, fixture, { place: listPlace, sizes, dialog: true, actions: phoneFilterSheet });
    add(`phone-views/sheet${suffix}`, fixture, {
      place: listPlace,
      sizes,
      dialog: true,
      views: TWO_VIEWS,
      actions: [...phoneViewsSheet, ...(suffix === "" ? [asked(["Delete this view"])] : [...viewMenuShown("Open work", ["Delete this view"]), { hit44: [VIEW_MENU_ROW] }])],
    });
    add(`phone-views/save${suffix}`, fixture, { place: listPlace, sizes, views: TWO_VIEWS, filter: filterOf({ only: "open" }), actions: phoneViewSave });
    add(`phone-views/long-name${suffix}`, fixture, {
      place: listPlace,
      sizes,
      views: viewsOf([savedView("view0", LONG_VIEWS[0], "list", { only: "open" })]),
      filter: shownView("view0", { only: "open", values: [{ f: "kind", v: "task" }] }),
      actions: phoneLongView,
    });
    add(`phone-views/unreadable${suffix}`, fixture, {
      place: listPlace,
      sizes,
      dialog: true,
      views: VIEWS_CUT,
      actions: [
        click('.phone-filter [data-filter="open"]'),
        still(),
        expect('.filter-sheet .views-trouble p[role="status"]', VIEWS_LOST),
        reveal(".filter-sheet .views-trouble button"),
        { hit44: [".filter-sheet .views-trouble button"] },
        click(".filter-sheet .views-trouble button", "Start over…"),
        ...(suffix === ""
          ? [alerted([[VIEWS_ASK, VIEWS_LOST]])]
          : [still(), expect(".reload-sheet p", VIEWS_LOST), inWindow(".reload-sheet"), click(".reload-sheet .button-danger", "Delete"), count(".reload-sheet", 0), count(".views-trouble", 0), focusOn('.filter-sheet [data-view-id=""]'), count(".filter-sheet", 1)]),
      ],
    });
    add(`phone-filter/none-fits${suffix}`, fixture, {
      place: listPlace,
      sizes,
      filter: filterOf({ values: [{ f: "kind", v: "milestone" }], only: "done" }),
      actions: [expect(".none-fits p", "No task fits this filter. Press Clear to see all tasks."), count(".phone-list .prow", 0), inWindow(".none-fits"), { hit44: [".none-fits button"] }, click(".none-fits button", "Clear"), focusOn('.phone-filter [data-filter="open"]'), count(".phone-list .prow", 22)],
    });
  });
  add("phone-plans", "phone-plans", {
    place: { plan: PLAN_IDS.long, view: "timeline", zoom: "W" },
    sizes: "phone",
    dialog: true,
    clip: true,
    clipIn: [".plans-sheet .entry-name", ".phone-plan-name"],
    actions: [
      click(".phone-head button", "Plans"),
      expect('.sheet[role="dialog"] .sheet-title', "Plans"),
      count(".plans-sheet .entries .entry", 3),
      expect(".plans-sheet section .entry-name", "Blank plan"),
    ],
  });
  add("phone-choice", "phone-choice", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button.chip-amber", "2 held"),
      count('.sheet[role="dialog"] .choice-col', 2),
      count('.sheet[role="dialog"] [role="switch"]', 2),
      count('.sheet[role="dialog"] .pick-row', 2),
      expect('.sheet[role="dialog"] button.button-primary', "Apply"),
    ],
  });
  add("phone-plan-sheet", "mesa", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button.phone-more", "⋯"),
      expect('.sheet[role="dialog"] .sheet-title', "Plan"),
      expect(".plan-sheet h2", "History"),
      expect(".plan-sheet button", "Export plan…"),
      expect(".plan-sheet button.plans-settings-row", "Settings…"),
      style(".plan-sheet button.plans-settings-row", "padding-left", "12px"),
      style(".plan-sheet button.plans-settings-row", "border-bottom-width", "0px"),
    ],
  });
  const NO_SYNC_LABELS = APP_LABELS.filter((label) => label !== "Sync");
  add("no-sync/empty", "empty-store-no-sync", {
    place: null,
    actions: [
      expect(".toolbar"),
      count(".sync-chip", 0),
      count(".empty-state button", 3),
      expect(".empty-state button", "New plan"),
      expect(".empty-state button", "Show an example plan"),
      expect(".empty-state button", "Import plan…"),
    ],
  });
  const EARLIER_LINE = "2 plans from an earlier version are stored on this device but cannot be opened in this version. Nothing was deleted.";
  add("no-sync/earlier-plans", "mesa-store-no-sync", {
    sizes: "widest",
    actions: [count(".sidebar .local-line", 1), expect(".sidebar .local-line p", EARLIER_LINE), within_(".local-line p", ".local-line", 1), within_(".local-line", ".sidebar", 1)],
  });
  add("no-sync/phone-earlier-plans", "mesa-no-sync-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button", "Plans"),
      count(".plans-sheet .local-line", 1),
      expect(".plans-sheet .local-line p", EARLIER_LINE),
      within_(".local-line p", ".local-line", 1),
      within_(".local-line", ".plans-sheet", 1),
    ],
  });
  add("no-sync/settings", "mesa-store-no-sync", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      click(SETTINGS_GEAR),
      ...sectionOn("General"),
      count(`${SETTINGS_MODAL} .settings-nav-item`, NO_SYNC_LABELS.length + PLAN_LABELS.length),
      ...NO_SYNC_LABELS.map((label) => expect(`${SETTINGS_MODAL} .settings-nav-item`, label)),
      count(".sync-chip", 0),
      expect(`${SETTINGS_SHOWN} [data-settings-row="general.device"] .settings-hint`, "Shown in History."),
      ...aboutChecks(SETTINGS_SHOWN),
      inWindow(SETTINGS_MODAL),
    ],
  });
  add("no-sync/phone-settings", "mesa-no-sync-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      count(".sync-chip", 0),
      ...rootOpened(fromPlans),
      count(`${ROOT_SHOWN} button.settings-root-row`, NO_SYNC_LABELS.length + PLAN_LABELS.length),
      ...NO_SYNC_LABELS.map((label) => expect(`${ROOT_SHOWN} .settings-root-name`, label)),
      ...pushPage("General"),
      expect(`${sheetPage("general")} [data-settings-row="general.device"] .settings-hint`, "Shown in History."),
      reveal(`${sheetPage("general")} [data-settings-row="general.about"]`),
      ...aboutChecks(sheetPage("general")),
      height(`${sheetPage("general")} .settings-about .out-link`, 44, 60),
      inWindow(SETTINGS_SHEET),
    ],
  });
  add("phone-theme", "mesa", {
    sizes: "phone",
    dialog: true,
    actions: [...rootOpened(fromPlans), ...pushPage("Theme"), expect(`${sheetPage("theme")} .theme-body`)],
  });
  add("phone-about", "mesa", {
    sizes: "phone",
    dialog: true,
    actions: [
      ...rootOpened([click(".phone-head button.phone-more", "⋯"), click(".plan-sheet button.plans-settings-row", "Settings…")]),
      ...pushPage("General"),
      reveal(`${sheetPage("general")} [data-settings-row="general.about"]`),
      count(`${SETTINGS_SHEET} img.about-mark`, 1),
      loaded(`${SETTINGS_SHEET} img.about-mark`),
      ...aboutChecks(SETTINGS_SHEET),
      inWindow(`${SETTINGS_SHEET} .settings-about .out-link`),
    ],
  });
  add("phone-status/strip", "phone-status", {
    sizes: "phone",
    clip: [LONG_NAMES[0], STATUS_FIRST],
    clipIn: [".phone-plan-name", ".status-strip .status-text"],
    actions: [expect(".phone-status .status-strip .status-text", STATUS_FIRST), expect(".phone-status .status-strip .status-more", "· +1 more")],
  });
  add("phone-status", "phone-status", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-status .status-strip", `${STATUS_FIRST} · +1 more`),
      expect('.sheet[role="dialog"] .sheet-title', "Status"),
      count(".status-lines .status-line", 2),
      expect(".status-line.note .status-text", STATUS_FIRST),
      click(".status-line.note .status-actions button", "Load"),
      expect(".status-line.warn .status-text", STATUS_REFUSED),
      expect(".status-line.warn .status-actions button", "Change calendar…"),
      expect(".status-line.magenta .status-text", "1 conflict"),
      expect(".status-line.magenta .status-actions button", "Go to first conflict"),
    ],
  });
  const fullShell = [viewExpect("timeline"), expect(".sidebar"), expect(".slot-panel .panel h2", "Plan")];
  add("touch/full", "mesa", { sizes: "landscape", panes: OUTLINE_CLOSED, actions: fullShell });
  add("desk/full-1180", "mesa", { sizes: "smallest", panes: OUTLINE_CLOSED, actions: [...fullShell, expect("header.toolbar .wordmark", "WebBoard"), count('.toolbar button[aria-label="Settings"]', 1), width(".main", 582, 582)] });
  add("touch/nub", "mesa", {
    sizes: "ipad-pro",
    actions: [viewExpect("timeline"), click(".tl-row .name", PICKED), expect(".bar.selected .nub"), nubs(60), expect(".slot-panel .panel .kind", "TASK")],
  });
  add("compact/shell", "mesa", {
    sizes: "compact-all",
    actions: [
      viewExpect("timeline"),
      expect(".toolbar button", "Plans"),
      expect(".toolbar button", "Plan"),
      count(".sidebar", 0),
      count(".slot-panel", 0),
      count('[role="dialog"]', 0),
    ],
  });
  add("compact/plan-sheet", "mesa", { sizes: "compact-all", dialog: true, actions: planSheet });
  add("compact/item", "mesa", {
    sizes: "compact-all",
    dialog: true,
    actions: [viewExpect("timeline"), tap(".tl-row .name", PICKED), count('.sheet[role="dialog"]', 1), expect('.sheet[role="dialog"] .kind', "TASK")],
  });
  add("compact/empty", "all-trashed", {
    place: null,
    actions: [
      expect(".toolbar button", "Plans"),
      none(".toolbar button", "Plan"),
      expect(".empty-state button", "New plan"),
      expect(".empty-state button", "Show an example plan"),
      expect(".empty-state button", "Import plan…"),
      expect(".empty-state button", "Join with a code"),
      expect(".empty-state button", "Set up sync"),
      expect(".empty-state button", OPEN_SHARED),
      expect(".toolbar .sync-chip", "Local only"),
      count('.toolbar button[aria-label="Settings"]', 1),
    ],
    sizes: "compact-all",
  });
  add("narrow-shell", "mesa", { sizes: "narrow", actions: [viewExpect("timeline"), expect(".toolbar button", "Plans"), expect(".toolbar button", "Plan")] });
  add("narrow-sheet", "mesa", { sizes: "narrow", dialog: true, actions: planSheet });
  add("narrow-dialog", "mesa", { sizes: "narrow", dialog: true, actions: calendarFromSheet });
  add("narrow-sync-dialog", "sync-dialog", { sizes: "narrow", dialog: true, actions: syncInSettings });
  add("compact-desk/sync-dialog", "sync-dialog", { sizes: "sheet-desk", dialog: true, actions: syncInSettings });
  add("long-names/compact/list", "long-names", {
    sizes: "compact-all",
    place: { view: "list", zoom: "W" },
    clip: true,
    actions: [viewExpect("list"), width("table.list tbody tr:not(.grp) td.item", 180, 100000)],
  });
  add("long-names/compact/board", "long-names", {
    sizes: "compact-all",
    place: { view: "board", zoom: "W" },
    clip: true,
    actions: [viewExpect("board"), style(".card .card-name", "-webkit-line-clamp", "2")],
  });
  const localTags = [count(".entry-open .entry-tag", 3), within_(".entry-tag", ".entry-open", 3), expect(".local-line button", "Move both")];
  add("sync-local", "sync-local", {
    place: { plan: PLAN_IDS.long, view: "timeline", zoom: "W" },
    panes: OUTLINE_CLOSED,
    net: { ws: "sync" },
    clip: true,
    actions: [viewExpect("timeline"), ...localTags],
  });
  add("phone-sync-local", "sync-local", {
    place: { plan: PLAN_IDS.long, view: "timeline", zoom: "W" },
    sizes: "phone",
    net: { ws: "sync" },
    dialog: true,
    actions: [click(".phone-head button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), ...localTags],
  });
  add("long-names/touch", "long-names", { sizes: "touch-wide", clip: true, actions: [viewExpect("timeline"), expect(".tl-row .name")] });
  const phoneChip = (tone, label) => expect(`.phone-head button.sync-chip.chip-compact.${tone}[aria-label="${label}"]`);
  add("phone-sync/off", "mesa", { sizes: "phone", actions: [phoneChip("chip-cyan", "Local only")] });
  add("phone-sync/syncing", "sync-space", { sizes: "phone", net: { ws: "silent" }, actions: [phoneChip("chip-cyan", "Syncing")] });
  add("phone-sync/synced", "sync-space", {
    sizes: "phone",
    net: { ws: "sync" },
    actions: [count(".phone-head .chip-compact .dot-live", 1), phoneChip("chip-cyan", "Synced")],
  });
  add("phone-sync/receiving", "sync-receiving", { sizes: "phone", net: { ws: "sync" }, actions: [phoneChip("chip-cyan", "Receiving…")] });
  add("phone-sync/offline", "sync-space", { sizes: "phone", net: { ws: "silent", online: false }, actions: [phoneChip("chip-amber", "Offline — 1 change waiting")] });
  add("phone-sync/error", "sync-removed", { sizes: "phone", actions: [phoneChip("chip-magenta", "Device removed")] });
  add("phone-sync-sheet", "phone-sync-sheet", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button", "Plans"),
      click(".plans-sync button", "Set up sync"),
      expect(SHEET_TITLE, "Sync"),
      count(ROOT_SHOWN, 0),
      count('[role="dialog"]', 1),
      expect(`${sheetPage("sync")} [role="tab"][aria-selected="true"]`, "Set up sync"),
      expect(`${sheetPage("sync")} .sync-pane button`, "Create or join space"),
      inWindow(SETTINGS_SHEET),
    ],
  });
  add("phone-removed-banner", "phone-removed-banner", {
    sizes: "phone",
    actions: [
      expect(".removed-banner button", "Export…"),
      expect(".removed-banner button", "Join with a code"),
      expect(".removed-banner button", "Set up sync"),
      count(".removed-banner button", 3),
    ],
  });
  add("long-names/phone", "long-names", { place: listPlace, sizes: "phone", clip: true, actions: [expect(".phone-list .prow .prow-name")] });
  add("detail/summary", "mesa", {
    actions: [
      viewExpect("timeline"),
      expect(".slot-panel .plan-summary h2", "Plan"),
      count(".slot-panel .summary-row", 4),
      expect('.slot-panel .summary-row[data-summary-row="working-time"]:first-child .summary-row-label', "Working time"),
      expect('.slot-panel .summary-row[data-summary-row="working-time"] .summary-row-value', "CH-ZH · Mon–Fri · no closures"),
      width('.slot-panel .summary-row[data-summary-row="working-time"] .summary-row-label', 70, 100000),
      within_('.slot-panel .summary-row[data-summary-row="working-time"] .summary-row-value', '.slot-panel .summary-row[data-summary-row="working-time"]', 1),
      expect('.slot-panel .summary-row[data-summary-row="baselines"] .summary-row-label', "Baselines"),
      count(".slot-panel .plan-summary .val-line", 0),
      expect(".slot-panel .summary-row .summary-row-label", "History"),
      expect(".slot-panel .summary-row .summary-row-label", "Trash"),
      count(".slot-panel .baselines", 0),
      expect(".slot-panel .summary-bar span"),
      click(HISTORY_ROW),
      expect(".slot-panel .summary-back", "‹ Plan"),
      expect(".slot-panel .panel h2", "History"),
      click(".slot-panel .summary-back"),
      count(".slot-panel .summary-row", 4),
    ],
  });
  add("detail/summary-baselines", "mesa", {
    sizes: "smallest",
    dialog: true,
    actions: [viewExpect("timeline"), click('.slot-panel .summary-row[data-summary-row="baselines"]'), ...sectionOn("Baselines"), ...sectionChecks(SETTINGS_SHOWN)[SECTION_SLUGS.indexOf("baselines")][2]],
  });
  const T2_NAME = "Dome shell delivery, crane and bolts";
  const T4_NAME = "Camera and filter kit";
  const DESK_ASSIGNEES = '.slot-panel [data-detail] .assignees[data-detail-field="assignees"]';
  add("detail/assignees", "mesa-people", {
    sizes: "standard",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("timeline"),
      click(".tl-row .name", T2_NAME),
      count('.slot-panel [data-detail-item="t2"]', 1),
      reveal(`${DESK_ASSIGNEES} .chip-add`, "Assign…"),
      count(`${DESK_ASSIGNEES} .who-chip`, 2),
      expect(`${DESK_ASSIGNEES} .who-chip:nth-child(1) .who-name`, "Mira Okafor"),
      expect(`${DESK_ASSIGNEES} .who-chip:nth-child(2) .who-name`, "Ana Ruiz"),
      expect(`${DESK_ASSIGNEES} .who-chip:nth-child(1) .avatar`, "MO"),
      expect(`${DESK_ASSIGNEES} button.chip-x[aria-label="Unassign Mira Okafor"]`),
      height(`${DESK_ASSIGNEES} .who-chip`, 28, 28),
      width(`${DESK_ASSIGNEES} .chip-x`, 22, 22),
      height(`${DESK_ASSIGNEES} .chip-add`, 28, 28),
      width(`${DESK_ASSIGNEES} .avatar`, 18, 18),
      click(`${DESK_ASSIGNEES} .chip-add`, "Assign…"),
      count('.context-menu[role="menu"][aria-label="Assign"]', 1),
      count('.context-menu [role="menuitemcheckbox"]', 3),
      count('.context-menu [role="menuitemcheckbox"][aria-checked="true"]', 2),
      count(".context-menu .context-menu-title", 0),
      inWindow(".context-menu"),
      key("Escape", "Escape"),
      count(".context-menu", 0),
      click(".tl-row .name", T4_NAME),
      count('.slot-panel [data-detail-item="t4"]', 1),
      reveal(`${DESK_ASSIGNEES} .who-chip.former .who-name`, "Former: Dana Lee"),
      count(`${DESK_ASSIGNEES} .who-chip`, 1),
      expect(`${DESK_ASSIGNEES} .who-chip.former .avatar.former`, "DL"),
      expect(`${DESK_ASSIGNEES} button.chip-x[aria-label="Unassign Former: Dana Lee"]`),
    ],
  });
  add("history", "mesa", {
    actions: [click(HISTORY_ROW), reveal(".slot-panel .panel h2", "History"), width(".slot-panel .history li button", 1, 90), count(".slot-panel .history li", 40)],
  });
  add("converted-report", "converted", {
    place: null,
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      click(".empty-state button", "Import plan…"),
      expect('[role="dialog"] p', `Plan “Probe plan” from ${CONVERTED_FILE}`),
      count(".converted-dropped li", 4),
      style(".converted-dropped", "list-style-type", "none"),
      style(".converted-dropped", "padding-left", "10px"),
      within_(".converted-dropped li", ".converted-dropped", 4),
      count(".converted-trimmed", 0),
    ],
  });
  add("converted-report/phone", "converted-android-phone", {
    place: null,
    sizes: "android-phones",
    dialog: true,
    actions: [
      click(".empty-state button", "Import plan…"),
      still(),
      expect(".sheet .sheet-title", "From a .gantt file"),
      unclipped(".sheet .sheet-title"),
      expect('[role="dialog"] p', `Plan “Probe plan” from ${CONVERTED_FILE}`),
      style(".converted-sheet", "padding-left", "20px"),
      style(".converted-sheet", "padding-right", "20px"),
      hitChrome("sheetHead"),
    ],
  });
  add("converted-report/trimmed", "converted-trimmed", {
    place: null,
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      click(".empty-state button", "Import plan…"),
      expect('[role="dialog"] p', `Plan “Probe plan” from ${CONVERTED_FILE}`),
      expect('[role="dialog"] p.converted-trimmed', "Spaces removed at the start or end of 1 item name"),
      count(".converted-trimmed", 1),
      within_(".converted-trimmed", '[role="dialog"]', 1),
    ],
  });
  add("converted-report/people", "converted-people", {
    place: null,
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      click(".empty-state button", "Import plan…"),
      expect('[role="dialog"] p', `Plan “Probe plan” from ${CONVERTED_FILE}`),
      expect('[role="dialog"] p', "1 group, 2 tasks, 1 milestone, 2 links, 1 note, 2 people, 3 assignments"),
      count(".converted-dropped li", 6),
      within_(".converted-dropped li", '[role="dialog"]', 6),
      count(".converted-trimmed", 0),
    ],
  });
  const UPDATE_DIALOG = '[role="dialog"][aria-label="Update from file"]';
  const UPDATE_CLOSE = `${UPDATE_DIALOG} .modal-head button[aria-label="Close"]`;
  const updateShown = [
    expect(`${UPDATE_DIALOG} p`, `From ${UPDATE_FILE}`),
    expect(`${UPDATE_DIALOG} p.update-counts`, "1 added, 2 changed"),
    count(".update-rows li", 5),
    expect(".update-rows li", "Added: Inspect"),
    expect(".update-rows li", "Build — name: Build → Build the frame"),
    expect(".update-rows li", "Build — start: 2026-09-14 → 2026-09-15"),
    expect(".update-rows li", "Handover — start: 2026-09-18 → 2026-09-21"),
    expect(".update-rows li", "Build — note: empty → Frame first, then the dome ring"),
    within_(".update-rows li", ".update-rows", 5),
    within_(".update-rows li", UPDATE_DIALOG, 5),
    unclipped(".update-rows li"),
    expect(`${UPDATE_DIALOG} p.update-left`, "Not updated: baselines"),
    expect(`${UPDATE_DIALOG} p.update-warn`, "Undo brings back everything except replaced notes."),
    count(`${UPDATE_DIALOG} p.update-warn`, 1),
    inWindow(`${UPDATE_DIALOG} p.update-warn`),
    unclipped(`${UPDATE_DIALOG} p.update-warn`),
    style(`${UPDATE_DIALOG} p.update-warn`, "margin-bottom", "12px"),
    inWindow(UPDATE_CLOSE),
    uncovered(UPDATE_CLOSE),
    inWindow(`${UPDATE_DIALOG} .modal-actions`),
    expect(`${UPDATE_DIALOG} .modal-actions button`, "Cancel"),
    expect(`${UPDATE_DIALOG} .modal-actions button`, "Apply"),
    uncovered(`${UPDATE_DIALOG} .modal-actions button.button-primary`),
  ];
  add("update-preview/desktop", "update", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Plan menu"]'), click('.plan-head [role="menuitem"]', "Update from file…"), ...updateShown],
  });
  add("update-preview/trash", "update-trash", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click('.plan-head button[aria-label="Plan menu"]'),
      click('.plan-head [role="menuitem"]', "Update from file…"),
      expect(`${UPDATE_DIALOG} p.update-counts`, "2 added, 2 changed"),
      count(".update-rows li", 7),
      expect(".update-rows li", "Brought back from the Trash: Survey"),
      expect(".update-rows li", "Survey — note: Gate code at the office → Site & access"),
      expect(".update-rows li", "Added: Inspect"),
      within_(".update-rows li", UPDATE_DIALOG, 7),
      unclipped(".update-rows li"),
      expect(`${UPDATE_DIALOG} p.update-warn`, "Undo brings back everything except replaced notes."),
      count(`${UPDATE_DIALOG} p.update-warn`, 1),
      inWindow(UPDATE_CLOSE),
      uncovered(UPDATE_CLOSE),
      inWindow(`${UPDATE_DIALOG} .modal-actions`),
    ],
  });
  add("update-preview/ipad", "update-ios-pad", {
    sizes: "ipad-all",
    dialog: true,
    actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Plan menu"]'), asked(["Duplicate plan…", "Save as template…", "Export plan…", "Import plan…", "Import CSV…", "Update from file…"]), chooseNative("Update from file…"), ...updateShown],
  });
  const TOGGLE = 'button[aria-label="Plan list"]';
  const hiddenPlace = { view: "timeline", zoom: "W", sidebarOpen: false };
  const hiddenList = [viewExpect("timeline"), count(".sidebar", 0), count(".sidebar-resizer", 0), count(".plan-overlay-layer", 0), count(`${TOGGLE}[aria-expanded="false"]`, 1), oneLine(".toolbar"), edgeAt(".main", "left", 9)];
  add("plan-list/hidden", "mesa", { place: hiddenPlace, panes: OUTLINE_CLOSED, sizes: "full-all", actions: hiddenList });
  [
    ["mac", "mesa"],
    ["linux", "mesa-linux"],
  ].forEach(([os, fixture]) => {
    add(`plan-list/hidden-centred/${os}`, fixture, { place: hiddenPlace, panes: OUTLINE_CLOSED, sizes: "widest", actions: [...hiddenList, centred(".seg-modes")] });
    add(`plan-list/hidden-near-centre/${os}`, fixture, { place: hiddenPlace, panes: OUTLINE_CLOSED, sizes: "above-break-and-standard", actions: [...hiddenList, nearCentre(".seg-modes")] });
  });
  add("plan-list/toggle", "mesa", {
    sizes: "full-all",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("timeline"),
      count(`${TOGGLE}[aria-expanded="true"]`, 1),
      expect(".sidebar"),
      expect(".sidebar-resizer"),
      click(TOGGLE),
      count(".sidebar", 0),
      count(`${TOGGLE}[aria-expanded="false"]`, 1),
      edgeAt(".main", "left", 9),
      click(TOGGLE),
      count(`${TOGGLE}[aria-expanded="true"]`, 1),
      expect(".sidebar"),
      oneLine(".toolbar"),
    ],
  });
  add("plan-list/attention", "update-available", {
    place: hiddenPlace,
    panes: OUTLINE_CLOSED,
    sizes: "smallest",
    actions: [viewExpect("timeline"), count(".sidebar", 0), count(`${TOGGLE}[data-attention="true"]`, 1), oneLine(".toolbar")],
  });
  const resizedBare = (keyName, size) => [
    viewExpect("timeline"),
    focus(".sidebar-resizer"),
    key(keyName, keyName),
    width(".sidebar", size, size),
    expect(`.sidebar-resizer[aria-valuenow="${size}"]`),
    count(".slot-panel", 0),
    meets(".main", "right", '[data-pane-edge-host="inspector"]', "left"),
    edgeAt(".sidebar", "left", 0),
    oneLine(".toolbar"),
  ];
  const resized = (keyName, size) => [
    viewExpect("timeline"),
    focus(".sidebar-resizer"),
    key(keyName, keyName),
    width(".sidebar", size, size),
    expect(`.sidebar-resizer[aria-valuenow="${size}"]`),
    expect(".slot-panel .panel h2", "Plan"),
    edgeAt(".slot-panel", "right", "window"),
    edgeAt(".sidebar", "left", 0),
    oneLine(".toolbar"),
  ];
  add("plan-list/min", "mesa", { sizes: "full-all", panes: OUTLINE_CLOSED, actions: resized("Home", 200) });
  add("plan-list/max", "mesa", { sizes: "full-480", panes: { closed: ["outline", "inspector"] }, actions: resizedBare("End", 480) });
  add("plan-list/max-1180", "mesa", { sizes: "full-1180", panes: { closed: ["outline", "inspector"] }, actions: resizedBare("End", 472) });
  add("plan-list/no-toggle/compact", "mesa", {
    sizes: "compact-all",
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("timeline"), expect(".toolbar button", "Plans"), count(TOGGLE, 0), count(".sidebar-resizer", 0)],
  });
  add("plan-list/no-toggle/narrow", "mesa", { sizes: "narrow", actions: [viewExpect("timeline"), expect(".toolbar button", "Plans"), count(TOGGLE, 0), count(".sidebar-resizer", 0)] });
  add("plan-list/no-toggle/phone", "mesa", {
    sizes: "phone",
    actions: [expect(".phone-head button", "Plans"), count('button[aria-label="Plan list"]', 0), count(".sidebar-resizer", 0)],
  });
  const stamped = (os, idiom) => [count(`html[data-os="${os}"]`, 1), count(idiom === null ? "html[data-idiom]" : `html[data-idiom="${idiom}"]`, idiom === null ? 0 : 1)];
  const bar = (selector, value) => style(selector, "width", value, "::-webkit-scrollbar");
  add("platform/macos", "mesa", { sizes: "standard", actions: [viewExpect("timeline"), ...stamped("macos", null), bar(".tl-scroll", "auto")] });
  add("platform/linux", "mesa-linux", { sizes: "standard", actions: [viewExpect("timeline"), ...stamped("linux", null), bar(".tl-scroll", "auto")] });
  add("platform/windows", "mesa-windows", { sizes: "standard", actions: [viewExpect("timeline"), ...stamped("windows", null), bar(".tl-scroll", "10px"), style(".tl-scroll", "display", "none", "::-webkit-scrollbar-button")] });
  add("platform/windows-light", "mesa-windows", {
    sizes: "smallest",
    theme: { v: 1, mode: "fixed", active: "paper", dark: "cyberdeck", light: "daylight", mine: [] },
    actions: [viewExpect("timeline"), count('html[data-scheme="light"]', 1), bar(".tl-scroll", "10px")],
  });
  add("platform/ipad-11-portrait", "mesa-ios-pad", { sizes: "ipad-11-portrait", actions: [viewExpect("timeline"), count(`${TOGGLE}[aria-expanded="false"]`, 1), none(".toolbar button", "Plans"), count(".sidebar", 0), ...stamped("ios", "pad")] });
  add("platform/ipad-11-landscape", "mesa-ios-pad", { sizes: "ipad-11-landscape", panes: OUTLINE_CLOSED, actions: [...fullShell, ...stamped("ios", "pad"), count(".pane-edge", 0)] });
  add("platform/iphone-landscape", "mesa-ios-phone", { sizes: "phone-landscape", actions: [expect(".phone-head button", "Plans"), ...stamped("ios", "phone")] });
  const FIELDS = '.sheet input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), .sheet select, .sheet textarea';
  const phoneItemSheet = [click(".phone-list .prow"), expect('.sheet[role="dialog"] [data-detail="sheet"] .detail-body')];
  const pageFields = (slug) => ['input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"])', "select", "textarea"].map((s) => `${sheetPage(slug)} ${s}`).join(", ");
  const FIELD_PAGES = [
    ["General", "general"],
    ["Theme", "theme"],
    ["Sync", "sync"],
    ["Overview", "overview"],
    ["Working time", "working-time"],
    ["Defaults", "defaults"],
  ];
  const phoneSettingsFields = [...rootOpened(fromPlans), ...FIELD_PAGES.flatMap(([label, slug]) => [...pushPage(label), ...(slug === "sync" ? [click(`${sheetPage(slug)} button.sync-have-code`)] : []), fontMin(pageFields(slug), 16), ...backToRoot(slug)])];
  add("ios-fields/phone-item", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneItemSheet, fontMin(FIELDS, 16)] });
  const LINKED = "First light: dry runs";
  const HOLDER = "Image quality check: mirror and camera";
  const WHY = `Starts Wed 18 Nov because “${HOLDER}” finishes Tue 17 Nov.`;
  const linkedLists = (root) => [
    count(`${root} [data-links="waits"] .link-card`, 3),
    count(`${root} [data-links="blocks"] .link-card`, 1),
    count(`${root} .link-card.holds`, 1),
    expect(`${root} .link-card.holds .link-badge`, "holds the date"),
    expect(`${root} [data-links="blocks"] .link-sentence`, "It starts after this finishes."),
  ];
  const linkedWhy = (root) => [
    reveal(`${root} .why-rows .why-name.own`, LINKED),
    expect(`${root} .why-text`, WHY),
    count(`${root} [data-why-row]`, 4),
    within_(`${root} .why-rows li`, `${root} .why-picture`, 4),
    within_(`${root} .why-bar`, `${root} .why-picture`, 4),
  ];
  const holderOpen = (root) => [
    reveal(`${root} [data-dep="t5"] button.link-text`),
    click(`${root} [data-dep="t5"] button.link-text`),
    count(`${root} .kind-card`, 4),
    count(`${root} .kind-card[aria-checked="true"] .kind-tick`, 1),
    reveal(`${root} .link-wait`),
    within_(`${root} .kind-card`, `${root} .link-edit`, 4),
    within_(`${root} .link-wait > *`, `${root} .link-edit`, 5),
  ];
  const pickerOpen = (root, frame) => [
    reveal(`${root} .link-add`, "+ This waits for…"),
    click(`${root} .link-add`, "+ This waits for…"),
    still(),
    expect(`${frame} .link-option .link-refusal`, "Groups take no dependencies; link the tasks inside them."),
    expect(`${frame} .link-option .link-refusal`, "Already linked."),
  ];
  const DESK_ITEM = ".slot-panel";
  const DESK_PICKER = '.modal[aria-label="This waits for…"]';
  const PHONE_ITEM = '.sheet [data-detail="sheet"]';
  const PHONE_PICKER = '.sheet[data-sheet="link-picker"]';
  const deskLinked = [viewExpect("timeline"), click(".tl-row .name", LINKED), expect('.slot-panel [data-detail-item="t7"]')];
  const phoneLinked = [click(".phone-list .prow .prow-name", LINKED), expect('.sheet [data-detail-item="t7"]'), still()];
  add("links/lists", "mesa", { sizes: "standard", actions: [...deskLinked, reveal(".slot-panel .link-card.holds"), ...linkedLists(DESK_ITEM)] });
  add("links/why", "mesa", { sizes: "standard", actions: [...deskLinked, ...linkedWhy(DESK_ITEM)] });
  add("links/kinds", "mesa", { sizes: "standard", actions: [...deskLinked, ...holderOpen(DESK_ITEM)] });
  add("links/picker", "mesa", { sizes: "standard", dialog: true, actions: [...deskLinked, ...pickerOpen(DESK_ITEM, DESK_PICKER), count(`${DESK_PICKER} .modal-close`, 1), centredIn(DESK_PICKER), inWindow(DESK_PICKER)] });
  add("links/picker-none", "mesa", { sizes: "standard", dialog: true, actions: [...deskLinked, ...pickerOpen(DESK_ITEM, DESK_PICKER), fill(".link-picker input", "zzz"), count(".link-option", 0), expect(".link-picker-foot", "No task with that name.")] });
  add("links/phone-lists", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneLinked, ...linkedLists(PHONE_ITEM), reveal(`${PHONE_ITEM} [data-succ] button.link-text`), hitChrome("links")] });
  add("links/phone-why", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneLinked, ...linkedWhy(PHONE_ITEM)] });
  add("links/phone-kinds", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneLinked, ...holderOpen(PHONE_ITEM), reveal(`${PHONE_ITEM} .kind-card[data-kind="SF"]`), hitChrome("linkEdit")] });
  add("links/phone-picker", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    actions: [...phoneLinked, ...pickerOpen(PHONE_ITEM, PHONE_PICKER), count(`${PHONE_PICKER} .sheet-close`, 1), inWindow(PHONE_PICKER), fontMin(".link-picker input", 16), { ...hitChrome("linkPicker"), whole: true }],
  });
  add("ios-fields/phone-settings", "store-offer-ios-phone", { sizes: "phone", dialog: true, actions: phoneSettingsFields });
  const settingsFromMore = [click('.toolbar button[aria-label="More"]'), chooseNative("Settings")];
  const NEW_ROWS = ["New task", "New milestone", "New group"];
  const PLAN_ROWS = ["Duplicate plan…", "Save as template…", "Export plan…", "Import plan…", "Import CSV…", "Update from file…"];
  const INSPECTOR_DRAWER = '.inspector-overlay[role="dialog"][aria-label="Inspector"]';
  const padItem = [click(".tl-row .name", PICKED), still(), expect(`${INSPECTOR_DRAWER} .panel .kind`, "TASK"), count(".sheet", 0)];
  add("ios44/phone/plan", "mesa-ios-phone", { sizes: "phone", actions: [expect(".phone-head button", "Plans"), hitChrome("phoneBars")] });
  add("ios44/phone/list", "mesa-ios-phone", { place: listPlace, sizes: "phone", actions: [expect(".phone-list .prow .prow-meta"), hitChrome("phoneBars", "phoneList")] });
  add("ios44/phone/plans", "mesa-ios-phone", { sizes: "phone", dialog: true, actions: [click(".phone-head button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), hitChrome("sheetHead", "planList")] });
  add("ios44/phone/item", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneItemSheet, reveal('.sheet .detail-body [data-detail-field="group"]'), expect(".sheet .detail-body .actions button", "Move up"), hitChrome("sheetHead", "panelActions")] });
  add("ios44/phone/item-end", "mesa-ios-phone", { place: listPlace, sizes: "phone", dialog: true, actions: [...phoneItemSheet, reveal(".sheet .detail-body > .actions button", "Delete"), hitChrome("sheetHead", "panelActions")] });
  add("phone/detent-medium", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    dialog: true,
    actions: [...phoneItemSheet, still(), count('.sheet[data-detent="medium"]', 1), heightShare(".sheet", 50, 54), expect(".sheet .detail-head .detail-expand"), inWindow(".sheet"), hitChrome("sheetHead", "detailHead")],
  });
  add("phone/detent-large", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    dialog: true,
    actions: [...phoneItemSheet, still(), swipe(".sheet .sheet-title", 0, -120), still(), count('.sheet[data-detent="large"]', 1), heightShare(".sheet", 95, 100), inWindow(".sheet")],
  });
  const phoneBoardPlace = { view: "board", zoom: "W" };
  const PHONE_BY_DATES = "Pages follow dates. Move a card or add one to use your own steps.";
  const pageOf = (key) => `.board-page[data-page="${key}"]`;
  const tabOf = (key) => `.step-bar .step-tab[data-page="${key}"]`;
  const pageTo = (key) => [click(tabOf(key)), still(), paged(key)];
  const boardHit = (...picked) => ({ hit44: [...CHROME.phoneBars, PB_TABS, ...picked], whole: true });
  add("phone-board/page", "mesa-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [
      count(".phone-views", 0),
      tabBar({ selected: "board", hidden: false }),
      count('.phone-main[role="region"][aria-label="Board"]', 1),
      count(".board-pages > .board-page", 4),
      count(".step-bar > .step-tab", 4),
      width(".board-pages", 390, 390),
      width(".board-page", 390, 390),
      expect('.step-bar .step-tab[aria-selected="true"] .step-tab-name', "Now"),
      expect(".phone-board .board-line [data-by-dates]", PHONE_BY_DATES),
      paged("now"),
      height(PB_TABS, 44, 44),
      fontMin(".board-page .card-name", 15),
      fontMin(".board-page .card-meta", 11.5),
      boardHit(PB_HEAD, PB_CARDS),
    ],
  });
  [
    ["", "mesa-steps-ios-phone", "phone"],
    ["/android", "mesa-steps-android-phone", "android-phones"],
  ].forEach(([suffix, fixture, sizes]) => {
    add(`phone-filter/board${suffix}`, fixture, {
      place: phoneBoardPlace,
      sizes,
      filter: RUNNING,
      board: { v: 1, hidden: [STEP_QA], doneOpen: false },
      actions: [
        expect(".phone-filter .filter-count", "4 of 22 tasks"),
        partsInLine(".phone-filter-name"),
        count(`${tabOf("next")} .step-tab-count.over`, 1),
        expect(`${tabOf("next")} .step-tab-count`, "2"),
        ...pageTo("next"),
        count(`${pageOf("next")} [data-card]`, 2),
        ...pageTo(STEP_QA),
        expect(`${pageOf(STEP_QA)} .page-hidden`, "Hidden on this device: 1 item."),
        expect(`${pageOf(STEP_QA)} .page-left`, "1 of them fits the filter."),
        ...pageTo("later"),
        expect(`${pageOf("later")} .page-body .note`, "No task here fits the filter."),
        boardHit(".phone-filter button"),
      ],
    });
    add(`phone-filter/timeline${suffix}`, fixture, {
      place: timelinePlace,
      sizes,
      dialog: true,
      filter: RUNNING,
      actions: [
        expect(".phone-filter .filter-count", "4 of 22 tasks"),
        partsInLine(".phone-filter-name"),
        count(".tl-row", 6),
        count(".filter-others", 0),
        { hit44: [".phone-filter button"] },
        click('.phone-filter [data-filter="open"]'),
        still(),
        count(".filter-sheet .filter-part", 8),
        expect(".filter-sheet legend", "Other tasks"),
        reveal(".filter-sheet .filter-row", "Dimmed"),
        click(".filter-sheet .filter-row", "Dimmed"),
        ...sheetRowsHit(8),
        count(".tl-row", 21),
        count(".tl-row.aside", 13),
      ],
    });
    add(`phone-filter/none-fits/timeline${suffix}`, fixture, {
      place: timelinePlace,
      sizes,
      filter: NOTHING,
      actions: [expect(".none-fits p", NONE_FIT_TEXT), count(".tl-canvas", 0), inWindow(".none-fits"), { hit44: [".none-fits button"] }, click(".none-fits button", "Clear"), focusOn('.phone-filter [data-filter="open"]'), count(".tl-row", 21)],
    });
    add(`phone-filter/none-fits/board${suffix}`, fixture, {
      place: phoneBoardPlace,
      sizes,
      filter: NOTHING,
      actions: [expect(".none-fits p", NONE_FIT_TEXT), count(".step-bar", 0), inWindow(".none-fits"), { hit44: [".none-fits button"] }, click(".none-fits button", "Clear"), focusOn('.phone-filter [data-filter="open"]'), count(".step-bar > .step-tab", 6)],
    });
  });
  const PROW = (id) => `[data-lrow="${id}"] .prow`;
  const PHONE_CARD = (id) => `.board-page [data-card="${id}"]`;
  const PHONE_SELECT = ".phone-filter [data-select-mode]";
  const selectOn = [count(".pick-mark", 0), click(PHONE_SELECT, "Select"), expect(PHONE_SELECT, "Done selecting"), count(".selbar", 0), oneLine(".phone-filter")];
  const UPRIGHT = { below: null, room: null };
  const ABOVE_TABS = { below: ".phone-views", room: null };
  const SIDEWAYS = { below: null, room: 150, wide: true };
  const SPLIT = { below: null, room: 90 };
  const phoneBar = (n, at) => [
    expect(".phone .selbar .selbar-count", `${n} selected`),
    count('[role="dialog"]', 0),
    endsAbove(".phone-main", ".selbar"),
    ...(at.below === null ? [] : [endsAbove(".selbar", at.below)]),
    ...(at.wide === true ? [oneLine(".phone .selbar")] : []),
    ...(at.room === null ? [] : [shown(".phone-filter", 0), shown(".phone-views", 0), height(".phone-main", at.room, 400)]),
    inWindow(".selbar"),
    inWindow(".selbar button"),
    uncovered(".selbar button"),
    { hit44: at.room === null ? [".selbar button", ".phone-filter button"] : [".selbar button"] },
  ];
  const phoneRows = (at) => [...selectOn, click(PROW("t2")), click(PROW("t3")), count('.prow[role="checkbox"][aria-checked="true"]', 2), count(".prow.selected", 2), widths(".prow .pick-mark", 18, 18), meets(`${PROW("t2")} > .pick-box`, "right", `${ROW("t2")} > .row-grip`, "left"), ...phoneBar(2, at)];
  const phoneCards = (at) => [paged("now"), ...selectOn, clickWith(PHONE_CARD("t2"), 0), clickWith(PHONE_CARD("t3"), 0), count('.card[role="checkbox"][aria-checked="true"]', 2), count(".card.selected", 2), ...phoneBar(2, at)];
  const phoneLines = (at) => [...selectOn, click('.tl-row[data-row="t2"]'), click('.tl-row[data-row="t3"]'), count(".tl-row > .pick-box.on", 2), widths(".tl-row > .pick-box", 26, 26), count("[data-bar].selected.picked", 2), ...phoneBar(2, at)];
  const phoneToast = (at) => [...phoneRows(at), click(BULK("trash")), count(".selbar", 0), expect(PHONE_SELECT, "Done selecting"), click(PROW("t4")), click(PROW("m1")), count(".toasts .toast", 1), endsAbove(".toasts", ".selbar"), inWindow(".toasts"), ...phoneBar(2, at)];
  [
    ["", "mesa-ios-phone", "phone", UPRIGHT],
    ["/landscape", "mesa-ios-phone", "phone-landscape", SIDEWAYS],
    ["/android", "mesa-android-phone", "android-phones", ABOVE_TABS],
    ["/android-landscape", "mesa-android-phone", "android-landscape", SIDEWAYS],
  ].forEach(([suffix, fixture, sizes, at]) => {
    add(`select/phone/list${suffix}`, fixture, { place: listPlace, sizes, list: byHand, actions: phoneRows(at) });
    add(`select/phone/board${suffix}`, fixture, { place: phoneBoardPlace, sizes, actions: phoneCards(at) });
    add(`select/phone/timeline${suffix}`, fixture, { place: timelinePlace, sizes, actions: phoneLines(at) });
    add(`select/phone/toast${suffix}`, fixture, { place: listPlace, sizes, list: byHand, actions: phoneToast(at) });
  });
  add("select/phone/list/android-split", "mesa-android-phone", { place: listPlace, sizes: "android-split", list: byHand, actions: [...phoneRows(SPLIT), shown(".phone-head", 0)] });
  add("select/phone/list/light", "mesa-android-phone", { place: listPlace, sizes: "android-phones", theme: PAPER, list: byHand, actions: [onPaper, ...phoneRows(ABOVE_TABS)] });
  add("select/phone/board-drag", "mesa-android-phone", {
    place: phoneBoardPlace,
    sizes: "android-phones",
    actions: [...phoneCards(ABOVE_TABS), cardHold(T2, PHONE_CARD("t3")), count(".card.lifted", 2), count("[data-insert]", 0), count(".page-head.lit", 0), cardsStill(), count(".card.lifted", 2)],
  });
  add("select/phone/step-menu", "mesa-android-phone", {
    place: listPlace,
    sizes: "android-phones",
    list: byHand,
    actions: [...phoneRows(ABOVE_TABS), click(BULK("step")), ...bulkMenu("Set the step", BULK_STEPS), uncovered(BULK_ROW)],
  });
  add("select/phone/menu-over-undo", "mesa-android-phone", { place: listPlace, sizes: "android-phones", list: byHand, actions: [...phoneRows(ABOVE_TABS), ...menuOverUndo] });
  add("select/phone/undo-over-tabs", "mesa-android-phone", {
    place: listPlace,
    sizes: "android-phones",
    list: byHand,
    actions: [...phoneRows(ABOVE_TABS), click(BULK("trash")), click(PHONE_SELECT, "Done selecting"), count(".selbar", 0), expect(".toast-offer .toast-actions button", "Undo"), endsAbove(".toasts", ".phone-views"), inWindow(".toasts"), uncovered(".phone-views button")],
  });
  add("select/phone/filter-line", "mesa-people-android-phone", {
    place: listPlace,
    sizes: "android-phones-and-small",
    views: viewsOf([savedView("view0", LONG_VIEWS[0], "list", { only: "open" })]),
    filter: shownView("view0", { only: "open", values: [{ f: "kind", v: "task" }] }),
    actions: [click(PHONE_SELECT, "Select"), ellipsed(".phone-filter .view-name"), oneLine(".phone-filter"), inWindow(".phone-filter button"), unclipped(".phone-filter .filter-count"), inWindow(".phone-filter .filter-count"), { hit44: [".phone-filter button"] }],
  });
  add("phone-board/step-bar-scrolled", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [count(".step-bar > .step-tab", 6), click(tabOf("done")), still(), paged("done", { barMoved: true })],
  });
  add("phone-board/no-step", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    board: { v: 1, hidden: [], doneOpen: false },
    actions: [
      paged("no-step"),
      expect(`${pageOf("no-step")} .page-head h2`, "NO STEP"),
      expect(`${pageOf("no-step")} .page-head .col-badge`, "1"),
      expect(`${pageOf("no-step")} .col-note button.move-all`, "Move all to…"),
      count(`${pageOf("no-step")} [data-card="u2"]`, 1),
      height(`${pageOf("no-step")} .page-head`, 44, 60),
      boardHit(PB_MOVE_ALL, PB_CARDS),
    ],
  });
  add("phone-board/folded", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    board: { v: 1, hidden: [], doneOpen: false },
    actions: [
      ...pageTo("done"),
      expect(`${pageOf("done")} .page-folded`, "Collapsed on this device: 2 items."),
      expect(`${pageOf("done")} button.page-show`, "Expand"),
      count(`${pageOf("done")} [data-card]`, 0),
      height(`${pageOf("done")} .page-head`, 44, 60),
      boardHit(PB_SHOW),
    ],
  });
  add("phone-board/done-open", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    board: { v: 1, hidden: [], doneOpen: true },
    actions: [
      ...pageTo("done"),
      count(`${pageOf("done")} [data-card]`, 2),
      count(`${pageOf("done")} .page-head .col-add`, 1),
      count(`${pageOf("done")} .page-head .col-collapse`, 1),
      height(`${pageOf("done")} .page-head`, 44, 60),
      boardHit(PB_HEAD, PB_CARDS),
    ],
  });
  add("phone-board/hidden", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    board: { v: 1, hidden: [STEP_QA], doneOpen: false },
    actions: [
      count(`${tabOf(STEP_QA)}[data-hidden]`, 1),
      ...pageTo(STEP_QA),
      expect(`${pageOf(STEP_QA)} .page-hidden`, "Hidden on this device: 1 item."),
      expect(`${pageOf(STEP_QA)} button.page-show`, "Show"),
      count(`${pageOf(STEP_QA)} [data-card]`, 0),
      height(`${pageOf(STEP_QA)} .page-head`, 44, 60),
      boardHit(PB_SHOW),
    ],
  });
  add("phone-board/long-names", "mesa-steps-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [
      paged("no-step"),
      relabel(`${tabOf("no-step")} .step-tab-name`, LONG_STEP),
      relabel(`${pageOf("no-step")} .page-head h2`, LONG_STEP.toLocaleUpperCase()),
      still(),
      ellipsed(`${tabOf("no-step")} .step-tab-name`),
      ellipsed(`${pageOf("no-step")} .page-head h2`),
      width(tabOf("no-step"), 44, 220),
      oneLine(".step-bar", { scrolls: true }),
    ],
  });
  add("phone-board/chip", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    actions: [
      fill(".phone-list .plist-top input", "dome"),
      pickTab("board"),
      tabBar({ selected: "board", hidden: false }),
      expect(".phone-board .board-line .filter-chip .chip-text", "Filtered: dome"),
      height(PB_CHIP_X, 44, 60),
      width(PB_CHIP_X, 44, 60),
      { hit44: [PB_CHIP_X] },
      click(PB_CHIP_X),
      count(".phone-board .board-line .filter-chip", 0),
    ],
  });
  add("phone-board/card-menu", "mesa-people-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [
      paged("now"),
      context(T2),
      count(".context-menu", 0),
      askedExactly([[0, CARD_ROWS]]),
    ],
  });
  add("phone-board/insert-line", "mesa-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [
      paged("now"),
      count("[data-insert]", 0),
      cardHold(T4, '[data-card="t3"]'),
      count(`${pageOf("now")} [data-card="t3"][data-insert="before"]`, 1),
      count("[data-insert]", 1),
      style('[data-card="t3"]', "height", "2px", "::after"),
      style('[data-card="t3"]', "position", "absolute", "::after"),
      cardsStill(),
      count("[data-insert]", 1),
    ],
  });
  add("ios44/phone/board", "mesa-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone",
    actions: [expect(".phone-board .step-bar .step-tab"), boardHit(PB_HEAD, PB_CARDS)],
  });
  const filesRows = [...pushPage("Import & export"), expect(`${sheetPage("files")} [data-settings-row="files.import"] button`, "Import plan…"), expect(`${sheetPage("files")} [data-settings-row="files.table"] button`, "Import CSV…"), expect(`${sheetPage("files")} [data-settings-row="files.export"] button`, "Export plan…")];
  add("ios44/phone/settings", "mesa-ios-phone", { sizes: "phone", dialog: true, actions: [...rootOpened(fromPlans), hitChrome("sheetHead", "settingsRoot"), ...filesRows, hitChrome("sheetHead", "sheetBar", "settingsRows")] });
  add("ios44/phone/sync", "store-offer-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button", "Plans"),
      click(".plans-sync button", "Set up sync"),
      expect(SHEET_TITLE, "Sync"),
      count(ROOT_SHOWN, 0),
      expect(`${sheetPage("sync")} .sync-store[data-store-pane="offer"] .sync-store-title`, "WebBoard Sync"),
      hitChrome("sheetHead", "sheetBar", "store"),
    ],
  });
  add("ios44/phone/new-menu", "mesa-ios-phone", {
    sizes: "phone",
    actions: [click(".phone-head button.phone-add", "+"), asked(NEW_ROWS), hitChrome("phoneBars")],
  });
  add("ios44/phone/plan-sheet", "mesa-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [click('.phone-head button[aria-label="Plan"]'), expect('.sheet[role="dialog"] .sheet-title', "Plan"), expect(".sheet .history button", "Revert"), style(".sheet .history li button", "position", "static"), hitChrome("sheetHead")],
  });
  add("ios44/phone/removed-banner", "phone-removed-banner-ios", { sizes: "phone", actions: [count(".removed-banner button", 3), hitChrome("phoneBars", "banners")] });
  add("ios44/pad-landscape/removed-banner", "sync-removed-ios-pad", { sizes: "ipad-11-landscape", actions: [count(".removed-banner button", 2), hitChrome("toolbar", "banners")] });
  add("ios44/pad-landscape/choice-banner", "choices-ios-pad", {
    sizes: "ipad-11-landscape",
    actions: [tap(".tl-row .name", PICKED_CHOICE), expect(".slot-panel .choice-banner button", "Choose"), hitChrome("choiceBanners", "panelActions")],
  });
  add("ios44/pad-portrait/new-menu", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    actions: [viewExpect("timeline"), click(".toolbar button", "+ New"), asked(NEW_ROWS), hitChrome("toolbar")],
  });
  add("ios44/pad-landscape/board-head", "mesa-steps-ios-pad", {
    sizes: "ipad-11-landscape",
    place: { view: "board", zoom: "W" },
    panes: { closed: ["list", "inspector"] },
    board: { v: 1, hidden: ["now", "next", STEP_QA], doneOpen: true },
    actions: [
      count(".col-head .col-btn", 4),
      count('[data-col="later"] .col-head .col-add', 1),
      count('[data-col="later"] .col-head .col-more', 1),
      count(".col-head .col-collapse", 0),
      count('[data-col="done"] .col-head .col-more', 1),
      count('.col-strip[data-strip="hidden"]', 3),
      width('[data-col="later"] .col-head h2', 40, 280),
      hitChrome("boardHead"),
    ],
  });
  add("ios44/pad-landscape/board-folded", "mesa-steps-ios-pad", {
    sizes: "ipad-11-landscape",
    place: { view: "board", zoom: "W" },
    panes: { closed: ["list", "inspector"] },
    board: { v: 2, hidden: ["now", "later"], folded: [STEP_QA], doneOpen: false },
    actions: [
      count('.nnl > .col-strip[data-col="stepQa00001"][data-strip="folded"]', 1),
      width('.nnl > .col-strip[data-strip="folded"]', 44, 44),
      count('[data-col="next"] .col-head > .col-btn', 2),
      count(".col-head .col-collapse", 0),
      hitChrome("boardHead"),
      click('.nnl > .col-strip[data-col="stepQa00001"]'),
      focusOn('.nnl > section.col[data-col="stepQa00001"] .col-head > .col-more'),
      count('.nnl > section.col[data-col="stepQa00001"]', 1),
    ],
  });
  const STEP_ROWS = ["Rename", "Colour…", "Limit…", "Completes items", "Insert left", "Insert right", "Collapse", "Hide on this device", "Delete…"];
  add("board/ipad-header-menu", "mesa-steps-ios-pad", {
    sizes: "ipad-11-landscape",
    place: { view: "board", zoom: "W" },
    panes: { closed: ["list", "inspector"] },
    actions: [
      click('[data-col="next"] .col-head .col-more'),
      askedExactly([[0, STEP_ROWS]]),
      count(".context-menu", 0),
      chooseNative("Collapse"),
      focusOn('.nnl > .col-strip[data-col="next"][data-strip="folded"]'),
      count('.nnl > .col-strip[data-col="next"][data-strip="folded"]', 1),
    ],
  });
  add("ios44/pad-landscape/plan-menu", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    actions: [...fullShell, click('.plan-head button[aria-label="Plan menu"]'), asked(PLAN_ROWS)],
  });
  const TABBAR_FAILED = "The tab bar could not be installed: The system image calendar.day.timeline.left does not exist. The views stay at the bottom of the screen.";
  add("phone-tabbar/installed", "mesa-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone-tabbar",
    actions: [expect(".phone-board .step-bar .step-tab"), count(".phone-views", 0), count('.phone-main[role="region"][aria-label="Board"]', 1), insetBy(83), tabBar({ selected: "board", hidden: false }, { selected: "board", hidden: true, tint: THEME_CYAN })],
  });
  add("phone-tabbar/pick", "mesa-ios-phone", {
    place: phoneBoardPlace,
    sizes: "phone-tabbar",
    actions: [
      pickTab("list"),
      expect(".phone-list .prow .prow-name"),
      count('.phone-main[aria-label="List"]', 1),
      placed("list"),
      tabBar({ selected: "list", hidden: false }),
      pickTab("timeline"),
      expect(".phone-main .tl-canvas"),
      count('.phone-main[aria-label="Timeline"]', 1),
      placed("timeline"),
      tabBar({ selected: "timeline", hidden: false }),
    ],
  });
  add("phone-tabbar/again", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone-tabbar",
    actions: [
      expect(".phone-list .prow .prow-name"),
      reveal(".phone-list .psec:last-of-type .prow:last-of-type"),
      scrolledTo(".phone-main", "down"),
      pickTab("list", true),
      scrolledTo(".phone-main", "top"),
      count('.phone-main[aria-label="List"]', 1),
      tabBar({ selected: "list", hidden: false }),
    ],
  });
  add("phone-tabbar/sheet", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone-tabbar",
    actions: [
      ...phoneItemSheet,
      tabBar({ selected: "list", hidden: true }),
      count('html[data-tabbar="covered"]', 1),
      insetBy(83),
      style(".toasts", "bottom", "26px"),
      click(".sheet .sheet-close"),
      count('.sheet[role="dialog"]', 0),
      count('html[data-tabbar="bar"]', 1),
      style(".toasts", "bottom", "109px"),
      insetBy(83),
      tabBar({ selected: "list", hidden: false }),
    ],
  });
  add("phone-tabbar/landscape", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone-tabbar",
    actions: [expect(".phone-list .prow .prow-name"), insetBy(83), barGeometry(64), insetBy(64), style(".toasts", "bottom", "90px"), tabBar({ selected: "list", hidden: false })],
  });
  add("phone-tabbar/failed", "mesa-tabbar-failed-ios-phone", {
    place: listPlace,
    sizes: "phone-tabbar",
    actions: [
      expect('.phone-views [role="tab"][aria-selected="true"]', "List"),
      count('.phone-main[role="tabpanel"]', 1),
      count("html[data-tabbar]", 0),
      count(".toasts .toast-bad", 1),
      expect('.toast-bad [role="alert"]', TABBAR_FAILED),
      click('.phone-views [role="tab"]', "Board"),
      expect('.phone-views [role="tab"][aria-selected="true"]', "Board"),
      hitChrome("phoneBars", "phoneViews"),
    ],
  });
  add("ios44/phone-landscape/plan", "mesa-ios-phone", { sizes: "phone-landscape", actions: [expect(".phone-head button", "Plans"), hitChrome("phoneBars")] });
  const PLANS_FIRST = ".phone-head > button:first-child";
  const noPlanHead = [
    expect(PLANS_FIRST, "Plans"),
    count(".phone-plan-name", 0),
    count(".phone-head > *", 2),
    count('.phone-head > button.sync-chip.chip-compact[aria-label="Local only"]', 1),
    edgeAt(PLANS_FIRST, "left", 12),
    trailsIn(".phone-head > .sync-chip", ".phone-head", 2, PLANS_FIRST),
    count(".empty-actions button", 5),
    style(".empty-actions", "flex-direction", "column"),
    width(".empty-actions", 280, 280),
    width(".empty-actions button", 280, 280),
    height(".empty-actions button", 44, 44),
    within_(".empty-actions button", ".empty-state", 5),
    hitChrome("phoneBars"),
  ];
  add("ios44/phone/no-plan", "empty-ios-phone", { place: null, sizes: "phone", actions: noPlanHead });
  add("ios44/phone-landscape/no-plan", "empty-ios-phone", { place: null, sizes: "phone-landscape", actions: noPlanHead });
  add("ios44/phone/status-strip", "phone-status-ios", { sizes: "phone", actions: [expect(".phone-status .status-strip .status-text", STATUS_FIRST), hitChrome("phoneBars", "phoneStatus")] });
  add("ios44/pad-landscape/dialog", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [...fullShell, click(HISTORY_ROW), click(".slot-panel .history button", "Revert"), expect('[role="dialog"] h3', "Revert this action"), hitChrome("dialogActions", "dialogHead")],
  });
  add("ios44/pad-portrait/plan", "mesa-ios-pad", { sizes: "ipad-11-portrait", actions: [viewExpect("timeline"), hitChrome("toolbar")] });
  add("ios44/pad-portrait/plans", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), click(TOGGLE), still(), expect('.plan-overlay[role="dialog"] .sidebar'), hitChrome("toolbar", "planList")],
  });
  add("ios44/pad-portrait/item", "mesa-ios-pad", { sizes: "ipad-11-portrait", dialog: true, actions: [viewExpect("timeline"), ...padItem, count(`${INSPECTOR_DRAWER} .detail-expand`, 1), hitChrome("drawerHead", "detailHead", "panelActions")] });
  add("ios44/pad-portrait/detail-head", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), ...padItem, count(`${INSPECTOR_DRAWER} .detail-head .inspector-close`, 0), count(`${INSPECTOR_DRAWER} .detail-head .detail-next`, 1), hitChrome("detailHead")],
  });
  add("ios44/pad-landscape/detail-head", "mesa-ios-pad", {
    place: { view: "board", zoom: "W" },
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("board"), tap(".card .card-name", PICKED), expect(".slot-panel .detail .kind", "TASK"), count(".slot-panel .detail-head .inspector-close", 1), hitChrome("detailHead")],
  });
  const MILESTONE = "Dome set";
  const headAt = (w, rows) => [viewExpect("timeline"), click(".tl-row .name", MILESTONE), still(), expect(".slot-panel .detail .kind", "MILESTONE"), width(".slot-panel", w, w), headRows(".slot-panel .detail-head", rows)];
  [300, 360, 640].forEach((w) => {
    add(`detail/head-row/${w}`, "mesa", { sizes: "widest", panes: { closed: ["outline"], w: { inspector: w } }, actions: headAt(w, 1) });
  });
  [
    [300, 2],
    [360, 1],
  ].forEach(([w, rows]) => {
    add(`ios44/pad-landscape/head-row/${w}`, "mesa-ios-pad", { sizes: "ipad-11-landscape", panes: { closed: ["outline"], w: { inspector: w } }, actions: [...headAt(w, rows), hitChrome("detailHead")] });
  });
  add("ios44/pad-portrait/head-row/640", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    panes: { w: { inspector: 640 } },
    actions: [viewExpect("timeline"), click(".tl-row .name", MILESTONE), still(), expect(`${INSPECTOR_DRAWER} .panel .kind`, "MILESTONE"), width(INSPECTOR_DRAWER, 640, 640), hitChrome("detailHead"), headRows(`${INSPECTOR_DRAWER} .detail-head`, 1)],
  });
  add("detail/head-row/modal", "mesa", {
    sizes: "standard",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [viewExpect("timeline"), doubleClick('.tl-chart .ms[data-bar="m1"]'), still(), count(".modal-item", 1), count(".modal-item .modal-head", 0), count(".modal-item .detail-head > .modal-close:last-child", 1), headRows(".modal-item .detail-head", 1)],
  });
  add("ios44/pad-landscape/assignees", "mesa-people-ios-pad", {
    place: { view: "board", zoom: "W" },
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("board"),
      tap(".card .card-name", T2_NAME),
      count('.slot-panel [data-detail-item="t2"]', 1),
      reveal('.slot-panel [data-detail-field="status"]'),
      count(".slot-panel .assignees .who-chip", 2),
      count(".slot-panel .assignees .chip-x", 2),
      height(".slot-panel .assignees .who-chip", 44, 44),
      hitChrome("assignees"),
    ],
  });
  add("ios44/phone/assignees", "mesa-people-ios-phone", {
    place: listPlace,
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-list .prow .prow-name", T2_NAME),
      expect('.sheet[role="dialog"] [data-detail="sheet"] .detail-body'),
      count('.sheet [data-detail-item="t2"]', 1),
      reveal(".sheet .assignees .chip-add", "Assign…"),
      count(".sheet .assignees .who-chip", 2),
      count(".sheet .assignees .chip-x", 2),
      height(".sheet .assignees .who-chip", 44, 44),
      hitChrome("assignees"),
    ],
  });
  const PICKED_BAR = '.tl-chart .bar[data-bar="t3"]';
  add("detail/pair-ipad-bar", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [viewExpect("timeline"), doubleTap(PICKED_BAR), still(), count(".modal-item", 1), count(".slot-panel", 0), count(".modal-item .modal-head", 0), count(".modal-item .detail-head > .modal-close:last-child", 1), expect(".modal-item [data-detail] .kind", "TASK"), hitChrome("detailHead")],
  });
  add("detail/pair-ipad-drawer", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), doubleTap(".tl-row .name", PICKED), still(), count(".modal-item", 1), count(".inspector-overlay-layer", 0), count(".modal-item .modal-head", 0), count(".modal-item .detail-head > .modal-close:last-child", 1), expect(".modal-item [data-detail] .kind", "TASK"), hitChrome("detailHead")],
  });
  add("detail/pair-desk-bar", "mesa", {
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [viewExpect("timeline"), doubleClick(PICKED_BAR), still(), count(".modal-item", 1), count(".slot-panel", 0), count('.modal-item [data-detail-item="t3"]', 1), centredIn(".modal-item")],
  });
  add("detail/pair-desk-card", "mesa", {
    place: { view: "board", zoom: "W" },
    dialog: true,
    actions: [viewExpect("board"), doubleClick(".card .card-name", PICKED), still(), count(".modal-item", 1), count(".slot-panel", 0), expect('.modal-item [data-detail="modal"] .kind', "TASK")],
  });
  add("detail/modal-close-scrolled", "mesa", {
    place: { view: "board", zoom: "W" },
    sizes: "smallest",
    dialog: true,
    actions: [
      viewExpect("board"),
      doubleClick(".card .card-name", PICKED),
      still(),
      count(".modal-item", 1),
      reveal(".modal-item-body .detail-body > :last-child"),
      scrolledTo(".modal-item-body", "down"),
      within_(".modal-item .detail-head > .modal-close", ".modal-item", 1),
      reveal(".modal-item-body .title-input"),
      uncovered(".modal-item-body .title-input"),
      count(".modal-item", 1),
      whole(".modal-item-body .title-input"),
    ],
  });
  add("ios44/pad-landscape/modal-close-scrolled", "mesa-ios-pad", {
    place: { view: "board", zoom: "W" },
    sizes: "ipad-11-landscape",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [
      viewExpect("board"),
      doubleTap(".card .card-name", PICKED),
      still(),
      count(".modal-item", 1),
      reveal(".modal-item-body .detail-body > :last-child"),
      scrolledTo(".modal-item-body", "down"),
      within_(".modal-item .detail-head > .modal-close", ".modal-item", 1),
      reveal(".modal-item-body .title-input"),
      uncovered(".modal-item-body .title-input"),
      count(".modal-item", 1),
      whole(".modal-item-body .title-input"),
      headRows(".modal-item .detail-head", 1),
    ],
  });
  add("detail/micro-drag", "mesa", {
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("timeline"), doubleClick(PICKED_BAR, null, 5), still(), count(".modal-item", 0), count('.slot-panel [data-detail-item="t3"]', 1), count(".tl-row.selected", 1)],
  });
  add("detail/modal-size", "mesa", {
    sizes: "standard",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [viewExpect("timeline"), doubleClick(PICKED_BAR), still(), width(".modal-item", 720, 720), heightShare(".modal-item", 79, 81), inWindow(".modal-item"), centredIn(".modal-item")],
  });
  add("detail/ipad-form-sheet", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), ...padItem, click(`${INSPECTOR_DRAWER} .detail-expand`), still(), count(".modal-item", 1), count(".inspector-overlay-layer", 0), width(".modal-item", 600, 786), inWindow(".modal-item"), centredIn(".modal-item")],
  });
  add("ios44/pad-portrait/settings", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), ...settingsFromMore, ...sectionOn("General"), count(".sheet", 0), inWindow(SETTINGS_MODAL), centredIn(SETTINGS_MODAL), ...navHit()],
  });
  add("ios44/pad-landscape/plan", "mesa-ios-pad", { sizes: "ipad-landscapes", panes: OUTLINE_CLOSED, actions: [...fullShell, hitChrome("toolbar", "planList", "summaryRows")] });
  [
    ["landscape", "ipad-landscapes"],
    ["portrait", "ipad-portraits"],
  ].forEach(([turn, sizes]) => {
    add(`ios44/pad-${turn}/shut-panes`, "mesa-ios-pad", {
      sizes,
      panes: { closed: ["outline", "list", "inspector"] },
      actions: [viewExpect("timeline"), count(".pane-edge-host", 0), count(".pane-edge", 0), count(".sidebar", 0), count(".slot-panel", 0), count(`${TOGGLE}[aria-expanded="false"]`, 1), hitChrome("toolbar")],
    });
  });
  add("ios44/pad-landscape/settings", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    actions: [viewExpect("timeline"), click(SETTINGS_GEAR), ...sectionOn("General"), inWindow(SETTINGS_MODAL), ...navHit()],
  });
  const OVERLAY = '.plan-overlay[role="dialog"][aria-label="Plans"]';
  add("ipad-mode/overlay", "mesa-ios-pad", {
    sizes: "ipad-overlay",
    actions: [
      viewExpect("timeline"),
      count(`${TOGGLE}[aria-expanded="false"]`, 1),
      none(".toolbar button", "Plans"),
      count(".sidebar", 0),
      count(".sidebar-resizer", 0),
      count(".plan-overlay-layer", 0),
      count(".toolbar .kbd-button", 0),
      count('.toolbar button.glyph-button[aria-label="Undo"]', 1),
      count('.toolbar button.glyph-button[aria-label="Redo"]', 1),
      hitChrome("toolbar"),
    ],
  });
  add("ipad-mode/one-row", "mesa-ios-pad", { sizes: "ipad-1179", actions: [viewExpect("timeline"), oneLine(".toolbar")] });
  add("ipad-mode/sheet", "mesa-ios-pad", { sizes: "ipad-699", actions: [viewExpect("timeline"), expect(".toolbar button", "Plans"), count(TOGGLE, 0), count(".sidebar", 0), count(".plan-overlay-layer", 0), hitChrome("toolbar")] });
  add("ipad-mode/column", "mesa-ios-pad", {
    sizes: "ipad-column",
    panes: OUTLINE_CLOSED,
    actions: [...fullShell, count(`${TOGGLE}[aria-expanded="true"]`, 1), expect(".sidebar-resizer"), count(".plan-overlay-layer", 0), expect(".toolbar .kbd-button", "⌘K"), expect(".toolbar button", "Undo")],
  });
  const overlayOpened = [viewExpect("timeline"), keep(".main"), keep(".toolbar"), click(TOGGLE), still(), count(`${TOGGLE}[aria-expanded="true"]`, 1), expect(`${OVERLAY} nav.sidebar`)];
  add("ipad-overlay/open", "mesa-ios-pad", {
    sizes: "ipad-overlay-open",
    dialog: true,
    actions: [
      ...overlayOpened,
      count(".plan-overlay-layer[data-shown]", 1),
      count("main.main[inert]", 1),
      edgeAt(OVERLAY, "left", 0),
      meets(OVERLAY, "top", ".toolbar", "bottom"),
      meets(".plan-overlay-scrim", "top", ".toolbar", "bottom"),
      edgeAt(".plan-overlay-scrim", "right", "window"),
      kept(".toolbar"),
      kept(".main"),
      uncovered(".toolbar button"),
      inWindow(OVERLAY),
      width(OVERLAY, 320, 320),
    ],
  });
  add("ipad-overlay/hit44", "mesa-ios-pad", { sizes: "ipad-overlay-open", dialog: true, actions: [...overlayOpened, hitChrome("toolbar", "planList", "drawerHead")] });
  add("ipad-overlay/closed", "mesa-ios-pad", {
    sizes: "ipad-overlay-open",
    actions: [...overlayOpened, click(TOGGLE), still(), count(".plan-overlay-layer", 0), count("main.main[inert]", 0), count(`${TOGGLE}[aria-expanded="false"]`, 1), kept(".main")],
  });
  add("ipad-overlay/escape", "mesa-ios-pad", {
    sizes: "ipad-portraits",
    actions: [...overlayOpened, key("Escape", "Escape"), still(), count(".plan-overlay-layer", 0), count(`${TOGGLE}:focus`, 1), count(`${TOGGLE}[aria-expanded="false"]`, 1)],
  });
  add("ipad-overlay/cmd-b", "mesa-ios-pad", {
    sizes: "ipad-portraits",
    actions: [viewExpect("timeline"), key("b", "KeyB", 4), still(), expect(`${OVERLAY} nav.sidebar`), key("b", "KeyB", 4), still(), count(".plan-overlay-layer", 0)],
  });
  add("ipad-form-sheet/settings", "mesa-ios-pad", {
    sizes: "ipad-more-open",
    dialog: true,
    actions: [viewExpect("timeline"), ...settingsFromMore, ...sectionOn("General"), count(".sheet", 0), count(".settings-root", 0), width(SETTINGS_MODAL, 600, 780), inWindow(SETTINGS_MODAL), centredIn(SETTINGS_MODAL)],
  });
  add("ipad-form-sheet/settings-owner-portrait", "mesa-ios-pad", {
    sizes: "ipad-owner-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), click(SETTINGS_GEAR), ...sectionOn("General"), count(".sheet", 0), width(SETTINGS_MODAL, 600, 780), inWindow(SETTINGS_MODAL), centredIn(SETTINGS_MODAL)],
  });
  add("ipad-form-sheet/settings-below-700", "mesa-ios-pad", {
    sizes: "ipad-699",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      ...rootOpened(settingsFromMore),
      count(".modal-settings", 0),
      count(`${ROOT_SHOWN} button.settings-root-row`, SECTION_LABELS.length),
      style(".sheet", "border-bottom-width", "0px"),
      edgeAt(".sheet", "bottom", 1000),
      hitChrome("sheetHead", "settingsRoot"),
      ...filesRows,
      hitChrome("sheetHead", "sheetBar", "settingsRows"),
    ],
  });
  add("ipad-form-sheet/settings-below-700-page", "mesa-ios-pad", {
    sizes: "ipad-699",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      ...rootOpened(settingsFromMore),
      ...pushPage("Workflow"),
      count(".modal-settings", 0),
      count(`${sheetPage("workflow")} ul.ios-list[data-list="workflow"] > li.ios-row[data-step]`, 4),
      count(`${sheetPage("workflow")} li.workflow-row`, 0),
      centredAcross(SHEET_TITLE, `${SETTINGS_SHEET} .sheet-head`),
      width(SHEET_BACK, 44, 44),
      height(SHEET_BACK, 44, 44),
      hitChrome("sheetHead", "sheetBar"),
      ...backToRoot("workflow"),
    ],
  });
  add("ipad-form-sheet/item", "mesa-ios-pad", {
    sizes: "ipad-portraits",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      ...padItem,
      count(`${INSPECTOR_DRAWER} > .drawer-head:first-child > .drawer-close`, 1),
      edgeAt(INSPECTOR_DRAWER, "right", "window"),
      width(INSPECTOR_DRAWER, 360, 360),
      hitChrome("drawerHead"),
      click(`${INSPECTOR_DRAWER} .detail-expand`),
      still(),
      count(".inspector-overlay-layer", 0),
      count(".modal-item .modal-head", 0),
      count(".modal-item .detail-head > .modal-close:last-child", 1),
      expect('.modal-item [data-detail="modal"] .kind', "TASK"),
      inWindow(".modal-item"),
      centredIn(".modal-item"),
      hitChrome("detailHead"),
    ],
  });
  add("ipad-form-sheet/plans-below-700", "mesa-ios-pad", {
    sizes: "ipad-699",
    dialog: true,
    actions: [viewExpect("timeline"), click(".toolbar button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), hitChrome("sheetHead", "planList"), style(".sheet", "border-bottom-width", "0px"), edgeAt(".sheet", "bottom", 1000)],
  });
  add("ipad-menus/new", "mesa-ios-pad", {
    sizes: "ipad-all",
    actions: [viewExpect("timeline"), click(".toolbar button", "+ New"), asked(NEW_ROWS)],
  });
  add("ipad-menus/plan", "mesa-ios-pad", {
    sizes: "ipad-all",
    actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Plan menu"]'), asked(PLAN_ROWS)],
  });
  const MORE = '.toolbar button[aria-label="More"]';
  const INSPECTOR_TOGGLE = 'button[aria-label="Inspector"]';
  const oneRowBar = [oneLine(".toolbar"), hitChrome("toolbar")];
  add("ipad-toolbar/roomy", "mesa-ios-pad", { sizes: "ipad-roomy", actions: [viewExpect("timeline"), oneLine(".toolbar"), count(MORE, 0), count(".toolbar .seg-zoom", 1), expect(".toolbar .sync-chip-text"), expect('.toolbar button[aria-label="Settings"]'), ...oneRowBar] });
  add("ipad-toolbar/medium", "mesa-ios-pad", {
    sizes: "ipad-medium",
    actions: [viewExpect("timeline"), oneLine(".toolbar"), count(MORE, 1), count(".toolbar .seg-zoom", 1), expect(".toolbar button", "Today"), count(".toolbar .chip-compact", 1), count('.toolbar button[aria-label="Settings"]', 0), expect(".toolbar .seg-modes button", "Board"), ...oneRowBar],
  });
  add("ipad-toolbar/narrow", "mesa-ios-pad", {
    sizes: "ipad-narrow",
    actions: [viewExpect("timeline"), oneLine(".toolbar"), count(MORE, 1), count(".toolbar .seg-zoom", 0), none(".toolbar button", "Today"), count(".toolbar .chip-compact", 1), expect(".toolbar .seg-modes button", "Board"), ...oneRowBar],
  });
  add("ipad-toolbar/roomy-min", "mesa-ios-pad", { sizes: "ipad-roomy-min", actions: [viewExpect("timeline"), count(MORE, 0), oneLine(".toolbar"), spare(".toolbar", BOUNDARY_SPARE, BOUNDARY_SPARE + 10 + IPAD_ZOOM_GAIN)] });
  add("ipad-toolbar/medium-min", "mesa-ios-pad", { sizes: "ipad-medium-min", actions: [viewExpect("timeline"), count(MORE, 1), count(".toolbar .seg-zoom", 1), oneLine(".toolbar"), spare(".toolbar", BOUNDARY_SPARE, BOUNDARY_SPARE + 10 + IPAD_ZOOM_GAIN), count(".toolbar-start .sidebar-toggle", 1), style(".toolbar .chip-compact", "margin-left", "7px"), hitChrome("toolbar")] });
  add("ipad-toolbar/narrow-min", "mesa-ios-pad", { sizes: "ipad-narrow-min", actions: [viewExpect("timeline"), count(MORE, 1), count(".toolbar .seg-zoom", 0), oneLine(".toolbar"), spare(".toolbar", 0), count(".toolbar-start .sidebar-toggle", 0), style(".toolbar .chip-compact", "margin-left", "6px"), hitChrome("toolbar")] });
  const zoomPlace = { place: { view: "timeline", zoom: "2M" } };
  add("zoom-control/ipad-compact", "mesa-ios-pad", { ...zoomPlace, sizes: "ipad-roomy", actions: [viewExpect("timeline"), count(".toolbar .seg-zoom", 1), shown(".seg-zoom .zoom-level", 0), hitChrome("toolbar"), oneLine(".toolbar")] });
  add("zoom-control/ipad-compact/medium", "mesa-ios-pad", { ...zoomPlace, sizes: "ipad-medium", actions: [viewExpect("timeline"), count(".toolbar .seg-zoom", 1), shown(".seg-zoom .zoom-level", 0), hitChrome("toolbar"), oneLine(".toolbar")] });
  add("zoom-control/ipad-full", "mesa-ios-pad", { ...zoomPlace, sizes: "ipad-owner-landscape", panes: OUTLINE_CLOSED, actions: [viewExpect("timeline"), count(".toolbar .seg-zoom", 1), shown(".seg-zoom .zoom-level", 0), count(".toolbar.toolbar-tight", 0), ...oneRowBar] });
  add("ipad-toolbar/owner-landscape", "mesa-ios-pad", { sizes: "ipad-owner-landscape", panes: OUTLINE_CLOSED, actions: [...fullShell, ...oneRowBar, count(".pane-edge", 0)] });
  add("ipad-toolbar/overlay-open", "mesa-ios-pad", {
    sizes: "ipad-more-open",
    dialog: true,
    actions: [...overlayOpened, still(), uncovered(MORE), ...oneRowBar],
  });
  add("ipad-toolbar/owner-portrait-overlay-open", "mesa-ios-pad", {
    sizes: "ipad-owner-portrait",
    dialog: true,
    actions: [...overlayOpened, still(), count(MORE, 0), uncovered(SETTINGS_GEAR), ...oneRowBar],
  });
  add("ipad-toolbar/owner-portrait-settings-over-overlay", "mesa-ios-pad", {
    sizes: "ipad-owner-portrait",
    actions: [...overlayOpened, click(SETTINGS_GEAR), ...sectionOn("General"), still(), count(`${TOGGLE}[aria-expanded="true"]`, 1), uncovered(`${SETTINGS_MODAL} .modal-head ${CONTROL}`)],
  });
  const MORE_ROWS = [
    [0, ["Search…", "group Zoom", "Year", "Quarter", "2 months", "Month", "2 weeks", "Week ✓", "Days", "Fit", "Go to today", "Settings"]],
    [MEDIUM_MIN, ["Search…", "Settings"]],
  ];
  add("ipad-toolbar/more-open", "mesa-ios-pad", {
    sizes: "ipad-more-open",
    actions: [viewExpect("timeline"), click(MORE), askedExactly(MORE_ROWS)],
  });
  const DISPLAY = '.toolbar button[data-tb="display"]';
  const DISPLAY_MENU = '.context-menu[role="menu"][aria-label="Display"]';
  const displayShown = (view) => [viewExpect(view), count(DISPLAY, 1), count(`${DISPLAY}[aria-label="Display options"][aria-haspopup="menu"]`, 1), count(".toolbar .kbd-button", 0), oneLine(".toolbar")];
  const displayDesk = {
    list: [
      ...displayShown("list"),
      click(DISPLAY),
      count(DISPLAY_MENU, 1),
      count(`${DISPLAY_MENU} [role="group"][aria-label="Group by"] [role="menuitemcheckbox"]`, 4),
      expect(`${DISPLAY_MENU} [role="menuitemcheckbox"][aria-checked="true"]`, "Plan outline"),
      expect(`${DISPLAY_MENU} [role="menuitem"]`, "Columns…"),
      expect(`${DISPLAY_MENU} [role="menuitem"]`, "Reset columns"),
      count(`${DISPLAY_MENU} [role^="menuitem"]`, 6),
      inWindow(DISPLAY_MENU),
    ],
    board: [
      ...displayShown("board"),
      click(DISPLAY),
      count(DISPLAY_MENU, 1),
      expect(`${DISPLAY_MENU} [role="menuitemcheckbox"]`, "Expand the Done column"),
      expect(`${DISPLAY_MENU} [role="menuitemcheckbox"][aria-checked="true"]`, "Now"),
      expect(`${DISPLAY_MENU} [role="menuitemcheckbox"]`, "Done"),
      inWindow(DISPLAY_MENU),
    ],
  };
  [
    ["mac", "mesa"],
    ["linux", "mesa-linux"],
  ].forEach(([os, fixture]) =>
    Object.entries(displayDesk).forEach(([view, actions]) => add(`display/${view}/${os}`, fixture, { place: { view, zoom: "W" }, sizes: "display-desk", actions })),
  );
  add("display/ipad-roomy", "mesa-ios-pad", {
    place: listPlace,
    sizes: "ipad-roomy-min",
    actions: [...displayShown("list"), count(MORE, 0), spare(".toolbar", 16), hitChrome("toolbar"), click(DISPLAY), asked(["group Group by", "Plan outline ✓", "Step", "Assignee", "None", "Columns…", "Reset columns"])],
  });
  add("display/ipad-roomy/board", "mesa-ios-pad", {
    place: boardPlace,
    sizes: "ipad-roomy-min",
    actions: [...displayShown("board"), count(MORE, 0), spare(".toolbar", 16), hitChrome("toolbar"), click(DISPLAY), asked(["Expand the Done column", "group Steps", "Now ✓"])],
  });
  add("display/ipad-more", "mesa-ios-pad", {
    place: listPlace,
    sizes: "ipad-medium-and-narrow",
    actions: [viewExpect("list"), count(DISPLAY, 0), count(MORE, 1), oneLine(".toolbar"), click(MORE), asked(["Search…", "group Group by", "Plan outline ✓", "Columns…", "Reset columns", "Settings"])],
  });
  const SEARCH_GLASS = '.toolbar [data-tb="search"]';
  const SEARCH_FIELD = ".toolbar .search-field";
  const SEARCH_POP = '.search-pop[role="dialog"]';
  const fieldShown = [viewExpect("list"), count(SEARCH_FIELD, 1), count(SEARCH_GLASS, 0), expect(`${SEARCH_FIELD} input[placeholder="Search"]`), width(SEARCH_FIELD, 180, 180), oneLine(".toolbar"), centred(".seg-modes")];
  const listGlass = [viewExpect("list"), count(SEARCH_GLASS, 1), count(SEARCH_FIELD, 0), oneLine(".toolbar")];
  add("search/field/mac", "mesa", { place: listPlace, sizes: "widest", actions: fieldShown });
  add("search/glass/list-mac-standard", "mesa", { place: listPlace, sizes: "standard-only", actions: [...listGlass, centred(".seg-modes")] });
  add("search/glass/list-linux", "mesa-linux", { place: listPlace, sizes: "standard-only", actions: [...listGlass, centred(".seg-modes")] });
  add("search/field/linux-widest", "mesa-linux", { place: listPlace, sizes: "widest", actions: fieldShown });
  add("search/glass/list-ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-pro", actions: [...listGlass, nearCentre(".seg-modes"), hitChrome("toolbar")] });
  add("search/glass/timeline-centred", "mesa", { sizes: "widest", actions: [viewExpect("timeline"), count(SEARCH_GLASS, 1), count(SEARCH_FIELD, 0), centred(".seg-modes")] });
  const glassShown = [viewExpect("timeline"), count(SEARCH_GLASS, 1), count(SEARCH_FIELD, 0), oneLine(".toolbar")];
  const glassPop = [click(SEARCH_GLASS), expect(`${SEARCH_POP} input[aria-label="Search this plan"]`), count(`${SEARCH_POP} .popover-close`, 1), inWindow(SEARCH_POP), uncovered(`${SEARCH_POP} input`), uncovered(`${SEARCH_POP} .popover-close`)];
  add("search/glass/mac", "mesa", { sizes: "search-glass-desk", actions: glassShown });
  add("search/glass/linux", "mesa-linux", { sizes: "search-glass-desk", actions: glassShown });
  add("search/glass/ipad", "mesa-ios-pad", { sizes: "search-glass-ipad", actions: [...glassShown, count(MORE, 0), hitChrome("toolbar")] });
  add("search/glass/mac-open", "mesa", { sizes: "panes-1024", dialog: true, actions: [...glassShown, ...glassPop, count('[role="dialog"]', 1)] });
  add("search/glass/ipad-open", "mesa-ios-pad", { sizes: "ipad-owner-portrait", dialog: true, actions: [...glassShown, ...glassPop, hitChrome("toolbar")] });
  add("search/in-more", "mesa-ios-pad", {
    sizes: "search-in-more",
    dialog: true,
    actions: [viewExpect("timeline"), count(MORE, 1), count(SEARCH_GLASS, 0), count(SEARCH_FIELD, 0), oneLine(".toolbar"), click(MORE), chooseNative("Search…"), expect(`${SEARCH_POP} input[aria-label="Search this plan"]`), count(`${SEARCH_POP} .popover-close`, 1), inWindow(SEARCH_POP)],
  });
  add("search/board", "mesa-people", {
    place: boardPlace,
    sizes: "widest",
    actions: [expect(".nnl section.col"), count("[data-filter-chip]", 0), count(SEARCH_FIELD, 1), fill(`${SEARCH_FIELD} input`, "Mira"), expect(".board-line span.filter-chip[data-filter-chip]", "Filtered: Mira"), expect('[data-filter-chip] button.chip-x[aria-label="Clear search"]'), expect(".nnl .card"), oneLine(".toolbar")],
  });
  add("search/board/glass", "mesa-people", {
    place: boardPlace,
    sizes: "standard-only",
    dialog: true,
    actions: [expect(".nnl section.col"), count("[data-filter-chip]", 0), count(SEARCH_FIELD, 0), click(SEARCH_GLASS), fill(`${SEARCH_POP} input`, "Mira"), expect(".board-line span.filter-chip[data-filter-chip]", "Filtered: Mira"), expect('[data-filter-chip] button.chip-x[aria-label="Clear search"]'), expect(".nnl .card"), oneLine(".toolbar")],
  });
  const TL_ROWS = 21;
  add("search/timeline", "mesa", {
    sizes: "search-glass-desk",
    dialog: true,
    actions: [...glassShown, count(".tl-row", TL_ROWS), count(".tl-row.dimmed", 0), keep('.tl-row[data-index="3"]'), click(SEARCH_GLASS), fill(`${SEARCH_POP} input`, "camera"), count(".tl-row", TL_ROWS), atMost(".tl-row.dimmed", TL_ROWS - 1), atMost("[data-bar].dimmed", TL_ROWS - 1), kept('.tl-row[data-index="3"]')],
  });
  add("search/timeline/tray", "mesa", {
    sizes: "search-glass-desk",
    dialog: true,
    actions: [
      ...glassShown,
      expect(".tray-title", "Unscheduled · 5"),
      click(SEARCH_GLASS),
      fill(`${SEARCH_POP} input`, "solar"),
      expect(`${SEARCH_POP} [data-search-count]`, "1 of 22"),
      expect(".tray-title", "Unscheduled · 1 of 5"),
      count(".tray-chip", 1),
      expect('.tray-chip[data-chip="u2"]'),
      unclipped(".tray-title"),
      fill(`${SEARCH_POP} input`, "camera"),
      count(".tray-chip", 0),
      expect(".tray-hint", "No unscheduled task fits."),
      unclipped(".tray-hint"),
    ],
  });
  add("ipad-toolbar/settings-over-overlay", "mesa-ios-pad", {
    sizes: "ipad-more-open",
    actions: [...overlayOpened, click(MORE), chooseNative("Settings"), ...sectionOn("General"), still(), count(`${TOGGLE}[aria-expanded="true"]`, 1), uncovered(`${SETTINGS_MODAL} .modal-head ${CONTROL}`)],
  });
  add("ipad-toolbar/inspector-over-overlay", "mesa-ios-pad", {
    sizes: "ipad-overlay-open",
    dialog: true,
    actions: [...overlayOpened, click(INSPECTOR_TOGGLE), still(), count(".plan-overlay-layer", 0), count(`${INSPECTOR_TOGGLE}[aria-expanded="true"]`, 1), expect(`${INSPECTOR_DRAWER} .panel h2`, "Plan"), count("main.main[inert]", 1), uncovered(INSPECTOR_TOGGLE)],
  });
  add("ipad-toolbar/more-over-overlay", "mesa-ios-pad", {
    sizes: "ipad-more-open",
    dialog: true,
    actions: [...overlayOpened, click(MORE), count(`${TOGGLE}[aria-expanded="true"]`, 1), askedExactly(MORE_ROWS)],
  });
  add("ipad-mode/mac-compact", "mesa", { sizes: "mac-compact", actions: [viewExpect("timeline"), expect(".toolbar button", "Plans"), count(TOGGLE, 0), count(".plan-overlay-layer", 0), expect(".toolbar .kbd-button", "⌘K"), expect(".toolbar button", "Undo")] });
  add("ipad-mode/mac-834-plans", "mesa", {
    sizes: "mac-834",
    dialog: true,
    actions: [viewExpect("timeline"), click(".toolbar button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), count(".plan-overlay-layer", 0), style(".sheet", "border-bottom-width", "0px"), edgeAt(".sheet", "bottom", 1194)],
  });
  const PANE_TOGGLE = 'button[aria-label="Inspector"]';
  [
    [1024, false, 174],
    [1100, false, 250],
    [1180, false, 300],
    [1280, false, 300],
    [1440, true, 300],
  ].forEach(([w, listColumn, grid]) => {
    add(`panes/budget-${w}`, "mesa", {
      sizes: `panes-${w}`,
      actions: [
        viewExpect("timeline"),
        count(".sidebar", listColumn ? 1 : 0),
        count(`${TOGGLE}[aria-expanded="${listColumn ? "true" : "false"}"]`, 1),
        width(".slot-panel", 360, 360),
        edgeAt(".slot-panel", "right", "window"),
        chart(480),
        oneLine(".toolbar"),
        width(".tl-grid", grid, grid),
      ],
    });
  });
  add("panes/budget-linux-1024", "mesa-linux", {
    sizes: "panes-1024",
    actions: [viewExpect("timeline"), count(".sidebar", 0), width(".slot-panel", 360, 360), chart(480), oneLine(".toolbar"), width(".tl-grid", 174, 174)],
  });
  const LIST_EDGE = '[data-pane-edge="list"]';
  const INSPECTOR_EDGE = '[data-pane-edge="inspector"]';
  const LIST_HOST = '[data-pane-edge-host="list"]';
  const INSPECTOR_HOST = '[data-pane-edge-host="inspector"]';
  const chevronsCentred = [
    centreOn(`${LIST_EDGE} svg`, LIST_EDGE, "x"),
    centreOn(`${LIST_EDGE} svg`, LIST_EDGE, "y"),
    centreOn(`${INSPECTOR_EDGE} svg`, INSPECTOR_EDGE, "x"),
    centreOn(`${INSPECTOR_EDGE} svg`, INSPECTOR_EDGE, "y"),
  ];
  const railsShut = [LIST_HOST, INSPECTOR_HOST].flatMap((host) => [
    style(host, "background-color", "rgba(0, 0, 0, 0)"),
    style(host, "background-image", "none"),
    ...["top", "right", "bottom", "left"].map((side) => style(host, `border-${side}-width`, "0px")),
    style(host, "box-shadow", "none"),
    style(`${host} .pane-edge`, "opacity", "0.38"),
  ]).concat([width(LIST_HOST, 9, 9), width(INSPECTOR_HOST, 9, 9), edgeAt(".main", "left", 9), meets(".main", "right", INSPECTOR_HOST, "left")]);
  [
    ["mac", "mesa"],
    ["linux", "mesa-linux"],
  ].forEach(([os, fixture]) => {
    add(`pane-edge/rest/${os}`, fixture, {
      sizes: "panes-1440",
      panes: OUTLINE_CLOSED,
      actions: [
        viewExpect("timeline"),
        count(".pane-edge", 2),
        count('.toolbar button[aria-label="Plan list"], .toolbar button[aria-label="Inspector"]', 0),
        count(`${LIST_HOST}[data-state="column"]`, 1),
        count(`${INSPECTOR_HOST}[data-state="column"]`, 1),
        width(LIST_EDGE, 22, 22),
        height(LIST_EDGE, 44, 44),
        width(INSPECTOR_EDGE, 22, 22),
        height(INSPECTOR_EDGE, 44, 44),
        centreOn(LIST_EDGE, '[data-pane-divider="list"]', "x"),
        centreOn(INSPECTOR_EDGE, '[data-pane-divider="inspector"]', "x"),
        centreOn(LIST_EDGE, ".app-body", "y"),
        centreOn(INSPECTOR_EDGE, ".app-body", "y"),
        ...chevronsCentred,
        style(LIST_EDGE, "opacity", "0"),
        style(INSPECTOR_EDGE, "opacity", "0"),
        style(LIST_EDGE, "pointer-events", "none"),
        oneLine(".toolbar"),
      ],
    });
  });
  add("pane-edge/focus", "mesa", {
    sizes: "panes-1440",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("timeline"),
      count(`${LIST_HOST}[data-state="column"]`, 1),
      key("Tab", "Tab"),
      focus(LIST_EDGE),
      still(),
      focusOn(`${LIST_EDGE}:focus-visible`),
      style(LIST_EDGE, "opacity", "1"),
      style(LIST_EDGE, "pointer-events", "auto"),
      style(LIST_EDGE, "border-top-color", "rgb(36, 224, 255)"),
      style(LIST_EDGE, "color", "rgb(36, 224, 255)"),
      style(INSPECTOR_EDGE, "opacity", "0"),
      whole(LIST_EDGE),
    ],
  });
  add("pane-edge/rails", "mesa", {
    sizes: "panes-1440-and-smallest",
    panes: { closed: ["outline", "list", "inspector"] },
    actions: [
      viewExpect("timeline"),
      count(".sidebar", 0),
      count(".slot-panel", 0),
      count(`${LIST_HOST}[data-state="rail"]`, 1),
      count(`${INSPECTOR_HOST}[data-state="rail"]`, 1),
      width(LIST_HOST, 9, 9),
      width(INSPECTOR_HOST, 9, 9),
      edgeAt(".main", "left", 9),
      meets(".main", "right", INSPECTOR_HOST, "left"),
      width(LIST_EDGE, 15, 15),
      height(LIST_EDGE, 36, 36),
      width(INSPECTOR_EDGE, 15, 15),
      height(INSPECTOR_EDGE, 36, 36),
      edgeAt(LIST_EDGE, "left", 0),
      edgeAt(INSPECTOR_EDGE, "right", "window"),
      inWindow(".pane-edge"),
      whole(".pane-edge"),
      centreOn(LIST_EDGE, ".app-body", "y"),
      centreOn(INSPECTOR_EDGE, ".app-body", "y"),
      ...chevronsCentred,
      ...railsShut,
      oneLine(".toolbar"),
    ],
  });
  add("pane-edge/shut-light", "mesa", {
    sizes: "panes-1440",
    theme: { v: 1, mode: "fixed", active: "paper", dark: "cyberdeck", light: "daylight", mine: [] },
    panes: { closed: ["outline", "list", "inspector"] },
    actions: [viewExpect("timeline"), expect('html[data-scheme="light"]'), count(`${LIST_HOST}[data-state="rail"]`, 1), count(`${INSPECTOR_HOST}[data-state="rail"]`, 1), ...railsShut],
  });
  add("pane-edge/rail-focus", "mesa", {
    sizes: "panes-1440",
    panes: { closed: ["outline", "list", "inspector"] },
    actions: [
      viewExpect("timeline"),
      count(`${LIST_HOST}[data-state="rail"]`, 1),
      style(LIST_EDGE, "opacity", "0.38"),
      key("Tab", "Tab"),
      focus(LIST_EDGE),
      still(),
      focusOn(`${LIST_EDGE}:focus-visible`),
      style(LIST_EDGE, "opacity", "1"),
      style(LIST_EDGE, "color", "rgb(36, 224, 255)"),
      style(INSPECTOR_EDGE, "opacity", "0.38"),
      whole(LIST_EDGE),
    ],
  });
  add("pane-edge/drawer", "mesa", {
    sizes: "panes-1180",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      count(".sidebar", 0),
      count(`${LIST_HOST}[data-state="rail"]`, 1),
      click(LIST_EDGE),
      still(),
      count(`${LIST_EDGE}[aria-expanded="true"]`, 1),
      count(`${LIST_HOST}[data-drawer="open"]`, 1),
      inWindow(".plan-overlay"),
      meets(".plan-overlay", "left", LIST_HOST, "right"),
      uncovered(LIST_EDGE),
      whole(LIST_EDGE),
    ],
  });
  add("panes/board-1180", "mesa", {
    place: { view: "board", zoom: "W" },
    sizes: "panes-1180",
    actions: [viewExpect("board"), width(".sidebar", 236, 236), width(".slot-panel", 360, 360), width(".main", 582, 582)],
  });
  add("panes/inspector-collapsed", "mesa", {
    sizes: "panes-1440",
    panes: { closed: ["outline", "list", "inspector"] },
    actions: [viewExpect("timeline"), count(".slot-panel", 0), count(".inspector-resizer", 0), count(`${PANE_TOGGLE}[aria-expanded="false"]`, 1), meets(".main", "right", '[data-pane-edge-host="inspector"]', "left"), oneLine(".toolbar")],
  });
  add("panes/inspector-reveal", "mesa", {
    sizes: "panes-1440",
    panes: { closed: ["inspector"] },
    actions: [
      viewExpect("timeline"),
      count(".slot-panel", 0),
      click(".tl-row .name", PICKED),
      count(".slot-panel", 1),
      expect(".slot-panel .detail .kind", "TASK"),
      edgeAt(".slot-panel", "right", "window"),
      click(".slot-panel .inspector-close"),
      count(".slot-panel", 0),
      count(".tl-row.selected", 1),
      meets(".main", "right", '[data-pane-edge-host="inspector"]', "left"),
    ],
  });
  [
    ["Home", 300],
    ["End", 640],
  ].forEach(([keyName, size]) => {
    add(`panes/inspector-${keyName.toLowerCase()}`, "mesa", {
      sizes: "panes-1440",
      panes: OUTLINE_CLOSED,
      actions: [
        viewExpect("timeline"),
        focus(".inspector-resizer"),
        key(keyName, keyName),
        width(".slot-panel", size, size),
        expect(`.inspector-resizer[aria-valuenow="${size}"]`),
        edgeAt(".slot-panel", "right", "window"),
        expect(".sidebar"),
      ],
    });
  });
  add("panes/inspector-drawer", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), click(PANE_TOGGLE), still(), count("main.main[inert]", 1), edgeAt(".inspector-overlay", "right", "window"), meets(".inspector-overlay", "top", ".toolbar", "bottom"), width(".inspector-overlay", 360, 360), inWindow(".inspector-overlay")],
  });
  add("panes/inspector-drawer-85", "mesa-ios-pad", {
    sizes: "ipad-700",
    dialog: true,
    panes: { w: { inspector: 640 } },
    actions: [viewExpect("timeline"), click(PANE_TOGGLE), still(), edgeAt(".inspector-overlay", "right", "window"), width(".inspector-overlay", 595, 595)],
  });
  add("panes/list-edge", "mesa-ios-pad", {
    sizes: "ipad-portraits",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      count(".app-body > .list-edge:first-child", 1),
      width(".list-edge", 20, 20),
      edgeAt(".list-edge", "left", 0),
      meets(".list-edge", "top", ".toolbar", "bottom"),
      style(".list-edge", "touch-action", "pan-y"),
      count(`${TOGGLE}[aria-expanded="false"]`, 1),
      swipe(".list-edge", 60, 6),
      still(),
      expect(`${OVERLAY} nav.sidebar`),
      count(`${TOGGLE}[aria-expanded="true"]`, 1),
      count("main.main[inert]", 1),
      count(".list-edge", 0),
      width(OVERLAY, 320, 320),
    ],
  });
  add("panes/list-edge-vertical", "mesa-ios-pad", {
    sizes: "ipad-11-portrait",
    actions: [viewExpect("timeline"), swipe(".list-edge", 10, 90), still(), count(".plan-overlay-layer", 0), count(`${TOGGLE}[aria-expanded="false"]`, 1), count(".list-edge", 1)],
  });
  add("panes/list-edge-column", "mesa-ios-pad", { sizes: "ipad-column", panes: OUTLINE_CLOSED, actions: [...fullShell, count(".list-edge", 0)] });
  add("panes/list-edge-landscape-yield", "mesa-ios-pad", {
    sizes: "ipad-owner-landscape",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      count(".sidebar", 0),
      count(`${TOGGLE}[aria-expanded="false"]`, 1),
      count(".app-body > .list-edge:first-child", 1),
      width(".list-edge", 20, 20),
      swipe(".list-edge", 60, 6),
      still(),
      expect(`${OVERLAY} nav.sidebar`),
      count(".list-edge", 0),
    ],
  });
  add("panes/pad-dividers-44", "mesa-ios-pad", {
    sizes: "ipad-landscapes",
    panes: OUTLINE_CLOSED,
    actions: [
      ...fullShell,
      style('[data-pane-divider="list"]', "width", "44px", "::before"),
      style('[data-pane-divider="list"]', "left", "-22px", "::before"),
      style('[data-pane-divider="inspector"]', "width", "44px", "::before"),
      style('[data-pane-divider="inspector"]', "left", "-22px", "::before"),
      style('[data-pane-divider="list"]', "touch-action", "none"),
    ],
  });
  add("panes/pad-outline-divider-44", "mesa-ios-pad", {
    sizes: "ipad-11-landscape",
    actions: [viewExpect("timeline"), chart(480), style('[data-pane-divider="outline"]', "width", "44px", "::before")],
  });
  const OUTLINE_DIVIDER = '[data-pane-divider="outline"]';
  [
    ["Home", 160],
    ["End", 314],
  ].forEach(([keyName, size]) => {
    add(`panes/outline-${keyName.toLowerCase()}`, "mesa", {
      sizes: "panes-1440",
      actions: [
        viewExpect("timeline"),
        focus(OUTLINE_DIVIDER),
        key(keyName, keyName),
        width(".tl-grid", size, size),
        width(".tl-corner", size, size),
        expect(`${OUTLINE_DIVIDER}[aria-valuenow="${size}"]`),
        chart(480),
        expect(".sidebar"),
        width(".slot-panel", 360, 360),
        ...(size >= 220 ? [style(".tl-row .days", "display", "block"), style(".tl-corner .days", "display", "block"), style(".tl-row .dot", "display", "block")] : [shown(".tl-row .days", 0), shown(".tl-row .dot", 0)]),
        aligned(),
      ],
    });
  });
  add("panes/outline-200", "mesa", {
    sizes: "panes-1440",
    panes: { w: { outline: 200 } },
    actions: [viewExpect("timeline"), width(".tl-grid", 200, 200), shown(".tl-row .days", 0), shown(".tl-corner .days", 0), style(".tl-row .dot", "display", "block"), expect(".tl-row .name"), aligned()],
  });
  add("panes/outline-170", "mesa", {
    sizes: "panes-1440",
    panes: { w: { outline: 170 } },
    actions: [viewExpect("timeline"), width(".tl-grid", 170, 170), shown(".tl-row .days", 0), shown(".tl-corner .days", 0), shown(".tl-row .dot", 0), expect(".tl-row .name"), aligned()],
  });
  add("panes/outline-strip", "mesa", {
    sizes: "panes-1440",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("timeline"),
      count('.tl-frame[data-outline="collapsed"]', 1),
      count(OUTLINE_DIVIDER, 0),
      ...stripShut,
      style(STRIP, "opacity", "0.38"),
      stripClear(),
      shown(".tl-row", 0),
      expect(".bar-label.group-label"),
      chart(480),
      aligned("chart"),
      click(".outline-strip"),
      count('.tl-frame[data-outline="open"]', 1),
      width(".tl-grid", 300, 300),
      count(".outline-strip", 0),
      count(".bar-label.group-label", 0),
      aligned(),
    ],
  });
  add("panes/outline-strip-clear", "mesa", {
    sizes: "panes-1440",
    panes: { closed: ["outline", "list", "inspector"] },
    actions: [
      viewExpect("timeline"),
      count('.tl-frame[data-outline="collapsed"]', 1),
      edgeAt(".tl-tick", "left", L1_TICK),
      edgeAt(".tl-today-label", "left", L1_TODAY),
      edgeAt('[data-bar="m1"]', "left", L1_BAR),
      ...stripShut,
      style(STRIP, "opacity", "0.38"),
      stripClear(),
    ],
  });
  add("panes/outline-strip-focus", "mesa", {
    sizes: "panes-1440",
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("timeline"), style(STRIP, "opacity", "0.38"), key("Tab", "Tab"), focus(STRIP), still(), focusOn(`${STRIP}:focus-visible`), style(STRIP, "opacity", "1")],
  });
  add("panes/outline-strip-contrast", "mesa", {
    sizes: "panes-1440",
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("timeline"), contrastMore(), still(), ...stripShut, style(STRIP, "opacity", "1")],
  });
  add("panes/outline-reopen-keeps-scroll", "mesa", {
    sizes: "panes-1440",
    actions: [
      viewExpect("timeline"),
      count('.tl-frame[data-outline="open"]', 1),
      keep('[data-bar="m1"]'),
      OUTLINE_TOGGLE,
      still(),
      count('.tl-frame[data-outline="collapsed"]', 1),
      stripClear(),
      OUTLINE_TOGGLE,
      still(),
      count('.tl-frame[data-outline="open"]', 1),
      kept('[data-bar="m1"]'),
    ],
  });
  add("panes/outline-snap-preview", "mesa", {
    sizes: "panes-1440",
    panes: { closed: ["list", "inspector"] },
    actions: [
      viewExpect("timeline"),
      count('.tl-frame[data-outline="open"]', 1),
      edgeAt(".tl-frame", "left", SNAP_FRAME),
      hold(OUTLINE_DIVIDER, -200),
      still(),
      count('.tl-frame[data-outline="open"][data-pane-snap="outline"]', 1),
      edgeAt(".tl-scroll", "left", SNAP_FRAME + OUTLINE_STRIP_PX),
      style(".tl-grid", "display", "none"),
      style(".tl-corner", "display", "none"),
      keep('[data-bar="m1"]'),
      keep(".tl-today-label"),
      release(),
      still(),
      count('.tl-frame[data-outline="collapsed"]', 1),
      count('.tl-frame[data-pane-snap]', 0),
      count(STRIP, 1),
      edgeAt(".tl-scroll", "left", SNAP_FRAME + OUTLINE_STRIP_PX),
      ...stripShut,
      stripClear(),
      kept(".tl-today-label"),
      kept('[data-bar="m1"]'),
    ],
  });
  add("panes/outline-strip-over-edge", "mesa-ios-pad", {
    sizes: "ipad-portraits",
    panes: OUTLINE_CLOSED,
    actions: [viewExpect("timeline"), count(".list-edge", 1), count('.tl-frame[data-outline="collapsed"]', 1), uncovered(".outline-strip"), ...stripShut, style(STRIP, "opacity", "1"), stripClear(), click(".outline-strip"), count('.tl-frame[data-outline="open"]', 1), count(".plan-overlay-layer", 0)],
  });
  add("panes/outline-phone", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phone",
    actions: [
      tabBar({ selected: "list", hidden: false }),
      pickTab("timeline"),
      tabBar({ selected: "timeline", hidden: false }),
      expect(".tl-canvas"),
      width(".tl-grid", 132, 132),
      width(".tl-corner", 132, 132),
      count(OUTLINE_DIVIDER, 0),
      width(".outline-collapse", 44, 44),
      style(".tl-row .dot", "display", "block"),
      aligned(),
      click(".outline-collapse"),
      ...stripShut,
      style(STRIP, "opacity", "1"),
      stripClear(),
      count(".outline-collapse", 0),
      count(OUTLINE_DIVIDER, 0),
      click(".outline-strip"),
      width(".tl-grid", 132, 132),
      count(OUTLINE_DIVIDER, 0),
    ],
  });
  add("close/dialog", "mesa", {
    dialog: true,
    actions: [click(HISTORY_ROW), click(".slot-panel .history button", "Revert"), expect('[role="dialog"] h3', "Revert this action"), width(".modal-close", 28, 28), style(".modal-close", "width", "24px", "::after"), style(".modal-close", "height", "24px", "::after"), corner(".modal-close", ".modal", "top-leading", 20)],
  });
  add("close/sheet-mac", "mesa", {
    sizes: "mac-compact",
    dialog: true,
    actions: [viewExpect("timeline"), click(".toolbar button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), width(".sheet-close", 28, 28), style(".sheet-close", "width", "24px", "::after"), style(".sheet-close", "height", "24px", "::after"), corner(".sheet-close", ".sheet", "top-leading", 24)],
  });
  add("close/sheet-ios", "mesa-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      click(".phone-head button", "Plans"),
      expect('.sheet[role="dialog"] .sheet-title', "Plans"),
      count(".sheet > .sheet-grabber:first-child", 1),
      width(".sheet-grabber", 36, 36),
      style(".sheet-grabber", "height", "5px"),
      within_(".sheet-grabber", ".sheet", 1),
      style(".sheet-head", "touch-action", "none"),
      corner(".sheet-close", ".sheet", "top-leading", 16),
      hitChrome("sheetHead"),
    ],
  });
  const shortcutList = (title, first) => [key("?", "Slash", 8), expect('.modal[role="dialog"] h3', title), count(".shortcuts section", 4), expect(".shortcuts h4", first), scrollsX(".modal", false)];
  add("shortcuts/desk", "mesa", { sizes: "standard-and-smallest", dialog: true, actions: [...shortcutList("Shortcuts", "Move around"), corner(".modal-close", ".modal", "top-leading", 20), inWindow(".modal"), count(".shortcuts dl > div", 30)] });
  add("shortcuts/ipad", "mesa-ios-pad", { sizes: "ipad-11-portrait", dialog: true, actions: [...shortcutList("Shortcuts", "Move around"), inWindow(".modal"), hitChrome("dialogHead")] });
  add("shortcuts/narrow", "mesa", { sizes: "mac-compact", dialog: true, actions: shortcutList("Shortcuts", "Move around") });
  add("close/palette", "mesa", {
    dialog: true,
    actions: [key("k", "KeyK", 4), expect('.palette[role="dialog"] .palette-field input'), count(".palette-field > *", 2), count(".palette-field > .palette-close:last-child", 1), width(".palette-close", 28, 28), corner(".palette-close", ".palette-field", "top-trailing", 8)],
  });
  add("close/popover", "two-choices", {
    actions: [
      expect(".plan-head .chip-amber", "2 open choices · Choose…"),
      click(".plan-head .chip-button", "Choose…"),
      count('.plan-head .popover[role="dialog"]:not([aria-modal]) .choice-list li', 2),
      count(".plan-head .popover > .popover-close:last-child", 1),
      width(".popover-close", 20, 20),
      style(".popover-close", "width", "28px", "::before"),
      style(".popover-close", "height", "28px", "::before"),
      corner(".popover-close", ".popover", "top-trailing", 12),
    ],
  });
  add("close/drawer", "mesa-ios-pad", {
    sizes: "ipad-overlay-open",
    dialog: true,
    actions: [...overlayOpened, count(`${OVERLAY} > .drawer-head:first-child > .drawer-close`, 1), width(".drawer-close", 44, 44), corner(".drawer-close", OVERLAY, "top-leading", 16)],
  });
  add("revert-preview", "mesa", {
    dialog: true,
    actions: [click(HISTORY_ROW), click(".slot-panel .history button", "Revert"), expect('[role="dialog"] h3', "Revert this action"), expect(".revert-text p")],
  });

  const COPY = '.modal[role="dialog"][aria-label="Duplicate plan"]';
  const copyOpened = [
    viewExpect("timeline"),
    click('.plan-head button[aria-label="Plan menu"]'),
    click('.plan-menu [role="menuitem"]', "Duplicate plan…"),
    expect(`${COPY} h3`, "Duplicate plan"),
    count(`${COPY} .modal-close`, 1),
  ];
  const copyWhole = [
    count(`${COPY} .copy-take input[type="checkbox"]`, 3),
    expect(`${COPY} .copy-plan .note`, "History, baselines, Trash and sharing are not copied."),
    scrollsX(COPY, false),
    inWindow(COPY),
    inWindow(`${COPY} .modal-actions button`),
    uncovered(`${COPY} .modal-actions button`),
    expect(`${COPY} .modal-actions button.button-primary`, "Duplicate"),
  ];
  add("plan-copy/dialog", "mesa-people", {
    dialog: true,
    actions: [...copyOpened, valued(`${COPY} input[type="text"]`, "MESA 1.0 copy"), valued(`${COPY} input[type="date"]`, "2026-11-16"), count(`${COPY} .copy-range`, 1), ...copyWhole],
  });
  add("plan-copy/dialog-long", "long-names", {
    dialog: true,
    clip: true,
    actions: [...copyOpened, valued(`${COPY} input[type="text"]`, `${LONG_NAMES[0]} copy`), inWindow(`${COPY} input[type="text"]`), count(`${COPY} .copy-range`, 1), ...copyWhole],
  });
  add("plan-copy/no-dates", "undated", {
    dialog: true,
    actions: [...copyOpened, expect(`${COPY} .copy-plan > .note`, "This plan has no dates, so there is no start to choose."), count(`${COPY} input[type="date"]`, 0), count(`${COPY} .copy-range`, 0), ...copyWhole],
  });
  add("plan-copy/holidays-failed", "mesa-holidays-failed", {
    dialog: true,
    actions: [
      ...copyOpened,
      fill(`${COPY} input[type="date"]`, "2028-01-10"),
      expect(`${COPY} .copy-dates .note.bad`, "Holidays for 2028 could not be loaded: No network connection. The dates are worked out without them."),
      count(`${COPY} .copy-range`, 1),
      ...copyWhole,
    ],
  });

  const COPY_SHEET = '.sheet[role="dialog"]';
  add("plan-copy/phone", "mesa-ios-phone", {
    sizes: "phone",
    dialog: true,
    actions: [
      click('.phone-head button[aria-label="Plan"]'),
      click(".plan-sheet .actions button", "Duplicate plan…"),
      expect(`${COPY_SHEET} .sheet-title`, "Duplicate plan"),
      count(".sheet", 1),
      count(`${COPY_SHEET} .sheet-close`, 1),
      count(`${COPY_SHEET} .copy-take input[type="checkbox"]`, 3),
      count(`${COPY_SHEET} .copy-range`, 1),
      fontMin(`${COPY_SHEET} .sync-field input`, 16),
      height(`${COPY_SHEET} .copy-take label`, 44, 60),
      scrollsX(COPY_SHEET, false),
      hitChrome("sheetHead"),
      reveal(`${COPY_SHEET} .modal-actions button.button-primary`, "Duplicate"),
      hitChrome("dialogActions"),
      expect(`${COPY_SHEET} .modal-actions button.button-primary`, "Duplicate"),
    ],
  });

  const SAVE_TEMPLATE = '.modal[role="dialog"][aria-label="Save as template"]';
  add("template/save", "mesa", {
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click('.plan-head button[aria-label="Plan menu"]'),
      click('.plan-menu [role="menuitem"]', "Save as template…"),
      expect(`${SAVE_TEMPLATE} h3`, "Save as template"),
      count(`${SAVE_TEMPLATE} .modal-close`, 1),
      valued(`${SAVE_TEMPLATE} input[type="text"]`, "MESA 1.0 template"),
      expect(`${SAVE_TEMPLATE} .view-note`, "A template keeps groups, tasks, lengths, order, links and notes. It leaves out people, progress and real dates; you pick a start date when you use it. It is kept on this device and is not in “Back up…”."),
      unclipped(`${SAVE_TEMPLATE} .view-note`),
      scrollsX(SAVE_TEMPLATE, false),
      inWindow(SAVE_TEMPLATE),
      uncovered(`${SAVE_TEMPLATE} .modal-actions button`),
      expect(`${SAVE_TEMPLATE} .modal-actions button.button-primary`, "Save"),
    ],
  });
  const TEMPLATES = '.sidebar section[aria-label="Templates"]';
  const TEMPLATE_MORE = `${TEMPLATES} .template-more`;
  const templatesListed = [
    expect(`${TEMPLATES} .group-title`, "Templates"),
    count(`${TEMPLATES} .entry-template`, TEMPLATE_NAMES.length),
    ...TEMPLATE_NAMES.map((name) => expect(`${TEMPLATES} .entry-name`, name)),
    count(TEMPLATE_MORE, TEMPLATE_NAMES.length),
    within_(TEMPLATE_MORE, `${TEMPLATES} .entry-template`, TEMPLATE_NAMES.length),
    scrollsX(".sidebar", false),
  ];
  const templateMenu = [click(TEMPLATE_MORE), ...viewMenuShown(TEMPLATE_NAMES[0], ["Rename…", "Delete template"])];
  add("template/sidebar", "mesa-templates", {
    sizes: "both",
    panes: OUTLINE_CLOSED,
    clip: true,
    actions: [viewExpect("timeline"), ...templatesListed, inWindow(`${TEMPLATES} .entry-template`), uncovered(`${TEMPLATES} .entry-open`), uncovered(TEMPLATE_MORE), ...templateMenu],
  });
  add("template/sidebar/overlay", "mesa-templates-ios-pad", {
    sizes: "ipad-overlay-open",
    dialog: true,
    clip: true,
    actions: [...overlayOpened, ...templatesListed, inWindow(`${TEMPLATES} .entry-template`), uncovered(TEMPLATE_MORE), hitChrome("planList", "drawerHead"), click(TEMPLATE_MORE), asked(["Rename…", "Delete template"])],
  });
  add("template/use", "mesa-templates", {
    sizes: "both",
    panes: OUTLINE_CLOSED,
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click(`${TEMPLATES} .entry-open`, TEMPLATE_NAMES[0]),
      expect('.modal[role="dialog"] h3', `New plan from “${TEMPLATE_NAMES[0]}”`),
      count('.modal[role="dialog"] .modal-close', 1),
      valued('.modal[role="dialog"] input[type="text"]', TEMPLATE_NAMES[0]),
      valued('.modal[role="dialog"] input[type="date"]', "2026-11-16"),
      count('.modal[role="dialog"] .copy-take input[type="checkbox"]', 1),
      count('.modal[role="dialog"] .copy-range', 1),
      inWindow('.modal[role="dialog"]'),
      expect('.modal[role="dialog"] .modal-actions button.button-primary', "Create"),
    ],
  });
  add("template/phone", "mesa-templates-ios-phone", {
    sizes: "phone",
    dialog: true,
    clip: true,
    actions: [
      click(".phone-head button", "Plans"),
      expect('.sheet[role="dialog"] .sheet-title', "Plans"),
      reveal(TEMPLATES),
      ...templatesListed,
      hitChrome("sheetHead", "planList"),
    ],
  });
  const NEW_PLAN_ROWS = ["Empty plan", ...TEMPLATE_NAMES.map((name) => `From template: ${name}`), "From this plan: MESA 1.0"];
  const NEW_PLAN_POP = '.popover.filter-pop[role="dialog"][aria-label="New plan"]';
  const newPlanShown = [
    click(".sidebar-new .new-plan", "New plan…"),
    count(NEW_PLAN_POP, 1),
    count('.sidebar-new .new-plan[aria-expanded="true"]', 1),
    expect(`${NEW_PLAN_POP} .filter-pop-title`, "New plan"),
    count(`${NEW_PLAN_POP} .new-plan-row`, NEW_PLAN_ROWS.length),
    ...NEW_PLAN_ROWS.map((title) => expect(`${NEW_PLAN_POP} .new-plan-row`, title)),
    unclipped(`${NEW_PLAN_POP} .new-plan-row`),
    count(`${NEW_PLAN_POP} .popover-close`, 1),
    inWindow(NEW_PLAN_POP),
    uncovered(`${NEW_PLAN_POP} .popover-close`),
  ];
  const newPlanRowsAtOnce = uncovered(`${NEW_PLAN_POP} .new-plan-row`);
  const newPlanRowsScrolled = NEW_PLAN_ROWS.flatMap((title, i) => {
    const row = `${NEW_PLAN_POP} li:nth-child(${i + 1}) .new-plan-row`;
    return [reveal(row, title), uncovered(row)];
  });
  const newPlanInSheet = [viewExpect("timeline"), click(".toolbar button", "Plans"), expect('.sheet[role="dialog"] .sheet-title', "Plans"), ...newPlanShown];
  const SHEET_AND_POP = ['.sheet[role="dialog"]', NEW_PLAN_POP];
  add("new-plan/menu", "mesa-templates", { sizes: "both", panes: OUTLINE_CLOSED, dialog: true, clip: true, actions: [viewExpect("timeline"), ...newPlanShown, newPlanRowsAtOnce] });
  add("new-plan/menu/sheet", "mesa-templates", { sizes: "sheet-desk", dialog: SHEET_AND_POP, clip: true, actions: [...newPlanInSheet, newPlanRowsAtOnce] });
  add("new-plan/menu/sheet/android", "mesa-templates-android-pad", { sizes: "ipad-699", dialog: SHEET_AND_POP, clip: true, actions: [...newPlanInSheet, scrollsX(`${NEW_PLAN_POP} .filter-scroll`, false), ...newPlanRowsScrolled] });
  add("new-plan/menu/overlay", "mesa-templates-ios-pad", {
    sizes: "ipad-overlay-open",
    dialog: true,
    clip: true,
    actions: [...overlayOpened, click(".sidebar-new .new-plan", "New plan…"), asked(NEW_PLAN_ROWS)],
  });
  add("template/failed", "mesa-templates-failed", {
    sizes: "both",
    panes: OUTLINE_CLOSED,
    actions: [
      viewExpect("timeline"),
      expect(`${TEMPLATES} .group-title`, "Templates"),
      expect(`${TEMPLATES} .templates-trouble p.bad`, TEMPLATES_UNREAD),
      expect(`${TEMPLATES} .templates-trouble button`, "Try again"),
      expect(`${TEMPLATES} .templates-trouble button`, "Start a new list"),
      expect(`${TEMPLATES} .templates-trouble p`, "The old file is kept."),
      unclipped(`${TEMPLATES} .templates-trouble p`),
      inWindow(`${TEMPLATES} .templates-trouble button`),
      uncovered(`${TEMPLATES} .templates-trouble button`),
      scrollsX(".sidebar", false),
    ],
  });

  const TABLE_DIALOG = '.modal.modal-table[role="dialog"][aria-label="Import a CSV table"]';
  const TABLE_ACTION = "button.button-primary";
  const TABLE_PASTED = [".table-text"];
  const TABLE_ACROSS = [".table-text", ".table-preview"];
  const tableOpened = [viewExpect("timeline"), click('.plan-head button[aria-label="Plan menu"]'), click('.plan-menu [role="menuitem"]', "Import CSV…"), count(TABLE_DIALOG, 1)];
  add("discard/desk", "mesa-table", { sizes: "standard-and-smallest", across: TABLE_PASTED, actions: [...tableOpened, click(".modal-table .table-choose button"), expect(".modal-table .table-file", TABLE_FILE), click(".modal-table .modal-close"), ...discardAsked("Discard this import?", "Keep editing", "Discard")] });
  const tableFile = (scope) => [
    click(`${scope} .table-choose button`, "Choose a file…"),
    expect(`${scope} .table-file`, TABLE_FILE),
    valued(`${scope} .table-map .table-select:first-child select`, "0"),
    count(`${scope} .table-columns .table-select`, 13),
  ];
  const intoRow = (scope, into) => `${scope} .table-into .step-pick-row:has(input[value="${into}"])`;
  const tableRead = (scope) => [
    count(`${scope} .table-preview tbody tr`, 5),
    count(`${scope} .table-preview td.bad`, 2),
    expect(`${scope} .table-problems li`, "Row 6 has no task name and is left out."),
    expect(`${scope} .table-summary`, "5 of 6 rows can be imported."),
  ];
  const tableHit = (scope) => [
    reveal(`${scope} .table-choose`),
    { hit44: [`${scope} .table-choose button`] },
    height(`${scope} .table-columns > .table-map select`, 44, 60),
    reveal(`${scope} .table-further`),
    { hit44: [`${scope} .table-further summary`] },
    reveal(`${scope} .table-into`),
    { hit44: [`${scope} .table-into .step-pick-row`] },
  ];
  const tableFrame = [count(`${TABLE_DIALOG} .modal-close`, 1), inWindow(TABLE_DIALOG), uncovered(`${TABLE_DIALOG} .modal-close`), scrollsX(TABLE_DIALOG, false), scrollsX(`${TABLE_DIALOG} .table-scroll`, false)];
  const tableFoot = [inWindow(`${TABLE_DIALOG} .table-foot`), uncovered(`${TABLE_DIALOG} .modal-actions button`), within_(`${TABLE_DIALOG} .table-foot`, TABLE_DIALOG, 1)];
  add("import-table/empty", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [
      ...tableOpened,
      expect(`${TABLE_DIALOG} h3`, "Import a CSV table"),
      count(`${TABLE_DIALOG} .table-into input:checked`, 0),
      count(`${TABLE_DIALOG} .table-columns`, 0),
      expect(`${TABLE_DIALOG} ${TABLE_ACTION}:disabled`, "Import 0 tasks"),
      ...tableFrame,
      ...tableFoot,
    ],
  });
  add("import-table/filled", "mesa-table", {
    sizes: "desktop-and-compact",
    across: TABLE_PASTED,
    dialog: true,
    actions: [
      ...tableOpened,
      ...tableFile(TABLE_DIALOG),
      expect(`${TABLE_DIALOG} .table-summary`, "Choose where the tasks go."),
      click(intoRow(TABLE_DIALOG, "this"), "This plan, “MESA 1.0”"),
      ...tableRead(TABLE_DIALOG),
      ...tableFrame,
      ...tableFoot,
      reveal(`${TABLE_DIALOG} .table-preview`),
      within_(`${TABLE_DIALOG} .table-preview`, TABLE_DIALOG, 1),
      scrollsX(`${TABLE_DIALOG} .table-preview`, false),
      reveal(`${TABLE_DIALOG} .table-problems`),
      within_(`${TABLE_DIALOG} .table-problems`, TABLE_DIALOG, 1),
      unclipped(`${TABLE_DIALOG} .table-problems li`),
      expect(`${TABLE_DIALOG} ${TABLE_ACTION}:not(:disabled, [aria-disabled="true"])`, "Import 5 tasks"),
    ],
  });
  add("import-table/new-plan", "mesa-table", {
    sizes: "desktop-and-compact",
    across: TABLE_PASTED,
    dialog: true,
    actions: [
      ...tableOpened,
      ...tableFile(TABLE_DIALOG),
      click(intoRow(TABLE_DIALOG, "new"), "A new plan"),
      ...tableRead(TABLE_DIALOG),
      valued(`${TABLE_DIALOG} .sync-field input`, "Observatory tasks"),
      reveal(`${TABLE_DIALOG} .sync-field input`),
      within_(`${TABLE_DIALOG} .sync-field input`, TABLE_DIALOG, 1),
      ...tableFrame,
      ...tableFoot,
      expect(`${TABLE_DIALOG} ${TABLE_ACTION}:not(:disabled, [aria-disabled="true"])`, "Import 5 tasks"),
    ],
  });
  add("import-table/read-only", "share-viewer", {
    net: { ws: "silent" },
    dialog: true,
    actions: [
      ...tableOpened,
      count(`${TABLE_DIALOG} .table-into input[value="this"]:disabled`, 1),
      count(`${TABLE_DIALOG} .table-into input[value="new"]:checked`, 1),
      expect(`${TABLE_DIALOG} .table-blocked`, "You can view this plan. Ask the owner if you need to edit."),
      unclipped(`${TABLE_DIALOG} .table-blocked`),
      count(`${TABLE_DIALOG} .sync-field input`, 1),
      ...tableFrame,
      ...tableFoot,
    ],
  });
  add("import-table/ios-pad", "mesa-table-ios-pad", {
    sizes: "ipad-all",
    across: TABLE_PASTED,
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click('.plan-head button[aria-label="Plan menu"]'),
      asked(PLAN_ROWS),
      chooseNative("Import CSV…"),
      count(TABLE_DIALOG, 1),
      ...tableFile(TABLE_DIALOG),
      click(intoRow(TABLE_DIALOG, "this"), "This plan, “MESA 1.0”"),
      ...tableRead(TABLE_DIALOG),
      ...tableFrame,
      ...tableFoot,
      fontMin(`${TABLE_DIALOG} .table-text`, 16),
      fontMin(`${TABLE_DIALOG} .table-select select`, 16),
      ...tableHit(TABLE_DIALOG),
      hitChrome("dialogHead", "dialogActions"),
      expect(`${TABLE_DIALOG} ${TABLE_ACTION}:not(:disabled, [aria-disabled="true"])`, "Import 5 tasks"),
    ],
  });

  const TABLE_SHEET = '.sheet[role="dialog"]';
  const tablePhone = [
    click(".phone-head button", "Plans"),
    expect(`${TABLE_SHEET} .plans-new button`, "Import CSV…"),
    hitChrome("sheetHead", "planList"),
    click(`${TABLE_SHEET} .plans-new button`, "Import CSV…"),
    expect(`${TABLE_SHEET} .sheet-title`, "Import a CSV table"),
    count(".sheet", 1),
    count(`${TABLE_SHEET} .sheet-close`, 1),
    ...tableFile(TABLE_SHEET),
    click(intoRow(TABLE_SHEET, "this"), "This plan, “MESA 1.0”"),
    ...tableRead(TABLE_SHEET),
    fontMin(`${TABLE_SHEET} .table-text`, 16),
    fontMin(`${TABLE_SHEET} .table-select select`, 16),
    scrollsX(`${TABLE_SHEET} .sheet-body`, false),
    scrollsX(`${TABLE_SHEET} .table-preview`, true),
    ...tableHit(TABLE_SHEET),
    unclipped(`${TABLE_SHEET} .table-problems li`),
    hitChrome("sheetHead"),
    reveal(`${TABLE_SHEET} .table-foot`),
    hitChrome("dialogActions"),
    inWindow(`${TABLE_SHEET} .modal-actions button`),
    uncovered(`${TABLE_SHEET} .modal-actions button`),
    expect(`${TABLE_SHEET} ${TABLE_ACTION}:not(:disabled, [aria-disabled="true"])`, "Import 5 tasks"),
  ];
  add("import-table/ios-phone", "mesa-table-ios-phone", { sizes: "phone", dialog: true, across: TABLE_ACROSS, actions: tablePhone });
  add("import-table/android-phone", "mesa-table-android-phone", { sizes: "android-phones", dialog: true, across: TABLE_ACROSS, actions: tablePhone });

  const androidToo = (sizes, names, o = {}) =>
    names.forEach((name) => {
      const ios = out.find((s) => s.name === name);
      if (ios === undefined || !ios.fixture.includes("-ios-")) throw new Error(`layout-probe: ${name} is no iOS state to repeat on Android`);
      out.push({ ...ios, name: `${name}/android`, fixture: ios.fixture.replace("-ios-", "-android-"), sizes, ...o });
    });
  androidToo("android-phones", [
    "ios44/phone/plans",
    "ios44/phone/item",
    "ios44/phone/item-end",
    "ios44/phone/board",
    "ios44/phone/settings",
    "ios44/phone/plan-sheet",
    "plan-copy/phone",
    "template/phone",
    "ios-fields/phone-item",
    "phone/detent-medium",
    "phone/detent-large",
    "phone-list/row-drag",
    "phone-list/row-moved",
    "phone-list/sorted-refusal",
    "phone-board/step-bar-scrolled",
    "phone-board/no-step",
    "phone-board/folded",
    "phone-board/done-open",
    "phone-board/hidden",
    "phone-board/long-names",
    "phone-board/insert-line",
    "phone-settings/people-edit",
    "phone-settings/person-page",
    "phone-settings/workflow-edit",
    "phone-settings/step-page",
    "phone-settings/step-long-name",
    "links/phone-lists",
    "links/phone-why",
    "links/phone-kinds",
    "links/phone-picker",
    "close/sheet-ios",
  ]);
  androidToo("android-tablet-portrait", [
    "ios44/pad-portrait/plan",
    "ios44/pad-portrait/plans",
    "ios44/pad-portrait/item",
    "ios44/pad-portrait/detail-head",
    "ios44/pad-portrait/head-row/640",
    "detail/pair-ipad-drawer",
    "detail/ipad-form-sheet",
    "ipad-form-sheet/item",
    "ipad-overlay/open",
    "ipad-overlay/hit44",
    "ipad-overlay/closed",
    "ipad-overlay/escape",
    "ipad-toolbar/overlay-open",
    "ipad-toolbar/inspector-over-overlay",
    "close/drawer",
    "filter/bar/ipad",
    "filter/person-popover/ipad",
    "list/heads/ipad",
    "list/heads/ipad/sorted",
    "list/columns-popover/ipad",
    "list/row-drag/ipad",
    "list/sorted-refusal/ipad",
  ]);
  androidToo("android-tablet-landscape", [
    "ios44/pad-landscape/plan",
    "ios44/pad-landscape/shut-panes",
    "ios44/pad-landscape/board-head",
    "ios44/pad-landscape/board-folded",
    "ios44/pad-landscape/head-row/300",
    "ios44/pad-landscape/head-row/360",
    "ios44/pad-landscape/dialog",
    "ios44/pad-landscape/modal-close-scrolled",
    "ios44/pad-landscape/settings",
    "detail/pair-ipad-bar",
    "settings-theme-look/pad-landscape",
    "list/fill-ipad",
  ]);
  androidToo("android-tablet-landscape", ["ios44/pad-landscape/assignees", "ios44/pad-landscape/detail-head"], { panes: panesFor(boardPlace, { closed: ["outline", "list"] }) });
  const MENU_ROW = '[role="menu"] [role^="menuitem"]';
  const touchMenu = (rows) => [htmlMenu(rows), inWindow('[role="menu"]'), inWindow(MENU_ROW), uncovered(MENU_ROW), fontMin(MENU_ROW, 14), { hit44: [MENU_ROW] }];
  const NEVER_SYNCED = [count(".sync-chip", 0), count(SHARED, 0)];
  add("android/phone/platform", "mesa-android-phone", {
    sizes: "android-phones",
    actions: [
      expect('.phone-views [role="tab"][aria-selected="true"]', "Timeline"),
      count('.phone-views [role="tab"]', 3),
      ...stamped("android", "phone"),
      ...NEVER_SYNCED,
      hitChrome("phoneBars", "phoneViews"),
    ],
  });
  add("android/phone/list", "mesa-android-phone", { place: listPlace, sizes: "android-phones", actions: [expect(".phone-list .prow .prow-meta"), hitChrome("phoneBars", "phoneViews"), { hit44: CHROME.phoneList }] });
  add("android/phone/no-plan", "empty-android-phone", {
    place: null,
    sizes: "android-phones",
    dialog: true,
    actions: [expect(".empty-state .first-plan h2", "No plan yet"), inWindow(".empty-state .first-plan"), expect(".phone-head > button:first-child", "Plans"), count(".phone-plan-name", 0), ...NEVER_SYNCED, count(".empty-actions button", 3), height(".empty-actions button", 44, 44), within_(".empty-actions button", ".empty-state", 3), hitChrome("phoneBars"), click(".phone-head button", "Plans"), still(), hitChrome("sheetHead", "planList")],
  });
  add("android/phone/assignees", "mesa-people-android-phone", {
    place: listPlace,
    sizes: "android-phones",
    dialog: true,
    actions: [
      click(".phone-list .prow .prow-name", T2_NAME),
      expect('.sheet [data-detail-item="t2"]'),
      reveal('.sheet [data-detail-field="status"]'),
      count(".sheet .assignees .chip-x", 2),
      height(".sheet .assignees .who-chip", 44, 44),
      hitChrome("assignees"),
    ],
  });
  const typedIn = (selector) => [focus(selector), focusOn(selector), whole(selector)];
  add("android/phone/keyboard-search", "mesa-android-phone", { place: listPlace, sizes: "android-keyboard", actions: typedIn(".plist-top input") });
  add("android/phone/keyboard-item", "mesa-people-android-phone", {
    place: listPlace,
    sizes: "android-keyboard",
    dialog: true,
    actions: [
      click(".phone-list .prow .prow-name", T2_NAME),
      expect('.sheet[data-detent="medium"] [data-detail-item="t2"]'),
      ...["name", "dur"].flatMap((f) => typedIn(`.sheet [data-detail-field="${f}"]`)),
      whole(".sheet-close"),
      hitChrome("sheetHead"),
    ],
  });
  add("android/phone/new-menu", "mesa-android-phone", { sizes: "android-phones", actions: [click(".phone-head button.phone-add", "+"), ...touchMenu(NEW_ROWS), hitChrome("phoneBars")] });
  add("android/phone/card-menu", "mesa-people-android-phone", { place: phoneBoardPlace, sizes: "android-phones", actions: [paged("now"), context(T2), ...touchMenu(CARD_ROWS)] });
  add("android/phone/sort-menu", "mesa-android-phone", {
    place: listPlace,
    sizes: "android-phones",
    actions: [click('.phone-list .plist-top button[data-list="sort"]'), inWindow('[role="menu"]'), uncovered(MENU_ROW), fontMin(MENU_ROW, 14), { hit44: [MENU_ROW] }],
  });
  add("android/phone/move-all-menu", "mesa-steps-android-phone", {
    place: phoneBoardPlace,
    sizes: "android-phones",
    actions: [paged("no-step"), click(`${pageOf("no-step")} button.move-all`), ...touchMenu(["Now", "Review", "QA", "Later", "Done"])],
  });
  add("android/phone/settings-general", "mesa-people-android-phone", {
    sizes: "android-phones",
    dialog: true,
    device: ME_MIRA,
    actions: [
      ...rootOpened(fromPlans),
      count(`${ROOT_SHOWN} button.settings-root-row`, NO_SYNC_LABELS.length + PLAN_LABELS.length),
      none(`${ROOT_SHOWN} .settings-root-name`, "Sync"),
      ...pushPage("General"),
      valued(`${sheetPage("general")} input.settings-device-name`, "Android phone"),
      expect(`${sheetPage("general")} [data-settings-row="general.device"] .settings-hint`, "Shown in History."),
      expect(`${sheetPage("general")} [data-settings-row="general.updates"] .settings-value`, "New versions are on rokass.org."),
      reveal(`${sheetPage("general")} [data-settings-row="general.about"]`),
      ...aboutChecks(sheetPage("general")),
      reveal(`${sheetPage("general")} [data-settings-row="general.me"]`),
      click(`${sheetPage("general")} button.settings-pick[data-pick="me"]`),
      ...touchMenu(ME_ROWS),
    ],
  });
  add("android/phone/settings-fields", "mesa-android-phone", {
    sizes: "android-phones",
    dialog: true,
    actions: [...rootOpened(fromPlans), ...FIELD_PAGES.filter(([, slug]) => slug !== "sync").flatMap(([label, slug]) => [...pushPage(label), fontMin(pageFields(slug), 16), ...backToRoot(slug)])],
  });
  add("android/tablet/portrait", "mesa-android-pad", {
    sizes: "android-tablet-portrait",
    actions: [
      viewExpect("timeline"),
      ...stamped("android", "pad"),
      ...NEVER_SYNCED,
      count(`${TOGGLE}[aria-expanded="false"]`, 1),
      count(".sidebar", 0),
      count(MORE, 1),
      count(".toolbar .seg-zoom", 0),
      none(".toolbar button", "Today"),
      count(SETTINGS_GEAR, 0),
      expect(".toolbar .seg-modes button", "Board"),
      ...oneRowBar,
    ],
  });
  add("android/tablet/landscape", "mesa-android-pad", {
    sizes: "android-tablet-landscape",
    panes: OUTLINE_CLOSED,
    actions: [...fullShell, ...stamped("android", "pad"), ...NEVER_SYNCED, count(MORE, 0), count(".toolbar .seg-zoom", 1), count(".pane-edge", 0), ...oneRowBar],
  });
  add("android/tablet/more-menu", "mesa-android-pad", { sizes: "android-tablet-portrait", actions: [viewExpect("timeline"), click(MORE), ...touchMenu(MORE_ROWS[0][1])] });
  add("android/tablet/more-menu/list", "mesa-android-pad", {
    place: listPlace,
    sizes: "android-tablet-portrait",
    actions: [viewExpect("list"), count(DISPLAY, 0), ...oneRowBar, click(MORE), ...touchMenu(["Search…", "group Group by", "Plan outline ✓", "Step", "Assignee", "None", "Columns…", "Reset columns", "Go to today", "Settings"])],
  });
  add("android/tablet/more-zoom", "mesa-android-pad", {
    sizes: "android-tablet-portrait",
    actions: [viewExpect("timeline"), click(MORE), click(MENU_ROW, "Month"), count('[role="menu"]', 0), click(MORE), expect(`${MENU_ROW}[aria-checked="true"]`, "Month"), count(`${MENU_ROW}[aria-checked="true"]`, 1)],
  });
  add("android/tablet/more-settings", "mesa-android-pad", {
    sizes: "android-tablet-portrait",
    dialog: true,
    actions: [
      viewExpect("timeline"),
      click(MORE),
      click(MENU_ROW, "Settings"),
      count('[role="menu"]', 0),
      ...sectionOn("General"),
      count(`${SETTINGS_MODAL} .settings-nav-item`, NO_SYNC_LABELS.length + PLAN_LABELS.length),
      inWindow(SETTINGS_MODAL),
      centredIn(SETTINGS_MODAL),
      ...navHit(),
    ],
  });
  add("android/tablet/settings-workflow", "mesa-steps-android-pad", {
    sizes: "android-tablet-portrait",
    dialog: true,
    actions: [
      click(MORE),
      click(MENU_ROW, "Settings"),
      click(`${SETTINGS_MODAL} .settings-nav-item`, "Workflow"),
      ...sectionOn("Workflow"),
      count(`${SETTINGS_SHOWN} li.workflow-row`, 5),
      ...["later", "next", "now", STEP_QA, "done"].map((id) => width(`${SETTINGS_SHOWN} li.workflow-row[data-step="${id}"] input.workflow-name`, 200, 600)),
      unclipped(`${SETTINGS_SHOWN} .workflow-count`),
      scrollsX(SETTINGS_SHOWN, false),
      { hit44: [".workflow-row button"] },
    ],
  });
  add("android/tablet/more-search", "mesa-android-pad", {
    sizes: "android-tablet-portrait",
    dialog: true,
    actions: [viewExpect("timeline"), click(MORE), click(MENU_ROW, "Search…"), count('[role="menu"]', 0), expect(`${SEARCH_POP} input[aria-label="Search this plan"]`), count(`${SEARCH_POP} .popover-close`, 1), inWindow(SEARCH_POP)],
  });
  add("android/tablet/new-menu", "mesa-android-pad", { sizes: "android-tablets", actions: [viewExpect("timeline"), click(".toolbar button", "+ New"), ...touchMenu(NEW_ROWS), hitChrome("toolbar")] });
  add("android/tablet/plan-menu", "mesa-android-pad", { sizes: "android-tablets", actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Plan menu"]'), ...touchMenu(PLAN_ROWS)] });
  add("android/tablet/card-menu", "mesa-people-android-pad", { place: boardPlace, sizes: "android-tablets", panes: { closed: ["list", "inspector"] }, actions: [viewExpect("board"), context(T2), ...touchMenu(CARD_ROWS)] });
  add("android/tablet/header-menu", "mesa-steps-android-pad", {
    place: boardPlace,
    sizes: "android-tablet-landscape",
    panes: { closed: ["list", "inspector"] },
    actions: [click('[data-col="next"] .col-head .col-more'), ...touchMenu(STEP_ROWS)],
  });
  add("android/tablet/settings-general", "mesa-people-android-pad", {
    sizes: "android-tablet-landscape",
    dialog: true,
    device: ME_MIRA,
    actions: [
      ...generalOpened,
      valued(`${SETTINGS_SHOWN} input.settings-device-name`, "Android tablet"),
      reveal(`${SETTINGS_SHOWN} input.settings-device-name`),
      hitChrome("dialogHead", "generalRows"),
      reveal(ME_PICK),
      click(ME_PICK),
      ...touchMenu(ME_ROWS),
    ],
  });

  const DE_DATA = [
    "[data-pane-edge-host]",
    ".tl-row .name",
    ".tl-chart .bar",
    ".tl-chart .bar-label",
    ".tl-chart .ms-label",
    ".tl-scale [title]",
    ".tl-off",
    ".tray-chip",
    ".card-name",
    ".card-group",
    ".prow-name",
    ".psec-title",
    ".grp-name",
    ".list tbody td.item .list-name",
    ".list .cell-who",
    ".entry-name",
    ".plan-name-input",
    ".phone-plan-name",
    ".link-head",
    ".link-option",
    ".why-name",
    ".new-plan-row",
    ".who-name",
    ".avatar",
    ".day-name",
    ".table-file",
    ".table-text",
    ".table-preview td",
    ".print-table tbody td:first-child",
    ".print-table tbody td:nth-child(7)",
    ".sync-product",
  ].join(", ");
  const german = (scope = "body", more = [], named = []) => [count('html[lang="de"]', 1), wholeWords(scope, [DE_DATA, ...more].join(", ")), noEnglish(scope, [DE_DATA, ".list tbody td.item", ...more, ...named].join(", "))];
  const addDe = (name, fixture, o) => add(`de/${name}`, fixture, { ...o, language: "de" });
  const DE_LIST_HEADS = [
    ["name", "Name"],
    ["step", "Schritt"],
    ["assignees", "Zuständig"],
    ["start", "Start"],
    ["end", "Ende"],
    ["status", "Status"],
  ];
  const DE_ALL_HEADS = [
    ["name", "Name"],
    ["step", "Schritt"],
    ["status", "Status"],
    ["assignees", "Zuständig"],
    ["start", "Start"],
    ["end", "Ende"],
    ["days", "Tage"],
    ["progress", "Fortschritt"],
    ["late", "Verspätet"],
    ["deps", "Wartet auf"],
    ["blocks", "Blockiert"],
    ["group", "Gruppe"],
    ["kind", "Art"],
    ["note", "Notiz"],
  ];
  const DE_LONG_CELLS = [10, 11, 12, 14].map((n) => `.list tbody td:nth-child(${n})`);
  const TH = (id) => `table.list thead th[data-col="${id}"] .th-sort`;
  const deHeads = (heads) => heads.flatMap(([id, title]) => [reveal(TH(id)), expect(TH(id), title)]);
  const deBar = [oneLine(".toolbar"), expect(".toolbar .seg-modes button", "Liste"), expect(".toolbar button", "+ Neu")];
  const DE_TEMPLATES = '.sidebar section[aria-label="Vorlagen"]';
  addDe("timeline", "mesa-people", { sizes: "de-shell", actions: [viewExpect("timeline"), ...deBar, scaleClear(), badgeClear(), expect(".tl-corner", "AufgabeTage"), ...german()] });
  addDe("board", "mesa-people", { place: boardPlace, sizes: "de-shell", actions: [viewExpect("board"), ...deBar, expect('[data-col="next"] .col-head h2', "ALS NÄCHSTES"), unclipped(".col-head h2"), ...german()] });
  addDe("list", "mesa-people", { place: listPlace, sizes: "de-shell", actions: [viewExpect("list"), ...deBar, ...deHeads(DE_LIST_HEADS), ...german()] });
  [
    ["timeline", null, [scaleClear(), badgeClear()]],
    ["board", boardPlace, [reveal('[data-col="next"] .col-head h2', "ALS NÄCHSTES")]],
    ["list", listPlace, deHeads(DE_LIST_HEADS)],
  ].forEach(([view, place, seen]) => {
    const at = place === null ? {} : { place };
    addDe(`${view}/narrow`, "mesa-people", { ...at, sizes: "narrow", actions: [viewExpect(view), ...seen, inWindow(".toolbar button"), ...german()] });
    addDe(`${view}/ipad`, "mesa-people-ios-pad", { ...at, sizes: "de-shell-ipad", actions: [viewExpect(view), ...seen, oneLine(".toolbar"), hitChrome("toolbar"), ...german()] });
  });
  addDe("list/all-columns", "mesa-people", {
    place: listPlace,
    sizes: "de-shell",
    list: allAuto,
    actions: [viewExpect("list"), count("table.list thead th", 14), ...deHeads(DE_ALL_HEADS), fitLabels("table.list tbody tr[data-lrow] td.end:not(.nil)", "table.list"), ...german("body", DE_LONG_CELLS)],
  });
  ["ipad-11-landscape", "ipad-11-portrait"].forEach((sizes) =>
    addDe(`list/all-columns/${sizes}`, "mesa-people-ios-pad", {
      place: listPlace,
      sizes,
      list: allAuto,
      actions: [viewExpect("list"), count("table.list thead th", 14), ...deHeads(DE_ALL_HEADS), fitLabels("table.list tbody tr[data-lrow] td.end:not(.nil)", "table.list"), ...german("body", DE_LONG_CELLS)],
    }),
  );
  const deHeadsWhole = (ranks) => [viewExpect("list"), count("table.list thead th", 14), count("table.list thead .sort-rank", ranks), wholeWords("table.list thead", null), unclipped("table.list thead .th-sort"), within_("table.list thead .sort-chev", "th", ranks)];
  const deAllAtMinimum = { ...allAuto, v: 2, cols: ALL_COLUMNS.map(([id]) => ({ id, w: LIST_MIN[id] })) };
  [
    ["desk", "mesa-people", "standard"],
    ["ipad", "mesa-people-ios-pad", "ipad-11-landscape"],
  ].forEach(([device, fixture, sizes]) => {
    addDe(`list/heads/sorted/${device}`, fixture, { place: listPlace, sizes, list: { ...allAuto, sort: ["late", "progress"].map((id) => ({ id, dir: "asc" })) }, actions: deHeadsWhole(2) });
    SORT_TRIPLES.forEach((sort, i) => addDe(`list/heads/min-sorted/${device}/${i + 1}`, fixture, { place: listPlace, sizes, list: { ...deAllAtMinimum, sort }, actions: deHeadsWhole(sort.length) }));
  });
  ["desk-toolbar", "ipad-toolbar"].forEach((sizes) =>
    VIEWS.filter(([slug]) => slug !== "timeline-m" && slug !== "timeline-q").forEach(([slug, place]) =>
      addDe(`toolbar/${slug}/${sizes}`, sizes === "desk-toolbar" ? "mesa" : "mesa-ios-pad", { place, sizes, actions: [viewExpect(place.view), ...deBar, ...(sizes === "desk-toolbar" ? [] : [hitChrome("toolbar")]), ...german(".toolbar")] }),
    ),
  );
  addDe("board/virtual-steps", "mesa", {
    place: boardPlace,
    sizes: "standard",
    board: { v: 1, hidden: [], doneOpen: true },
    actions: [
      count(".nnl > section.col", 4),
      ...[["now", "JETZT"], ["next", "ALS NÄCHSTES"], ["later", "SPÄTER"], ["done", "ERLEDIGT"]].map(([key, name]) => expect(`[data-col="${key}"] .col-head h2`, name)),
      unclipped(".col-head h2"),
      expect(".board-line [data-by-dates]", "Die Spalten richten sich nach den Terminen. Bearbeiten Sie einen Schritt oder ziehen Sie eine Karte, um eigene Schritte zu verwenden."),
      ...german(),
    ],
  });
  addDe("board/virtual-steps/phone", "mesa-ios-phone", {
    place: boardPlace,
    sizes: "phones",
    actions: [
      paged("now"),
      ...[["now", "Jetzt"], ["next", "Als Nächstes"], ["later", "Später"], ["done", "Erledigt"]].map(([key, name]) => expect(`${tabOf(key)} .step-tab-name`, name)),
      expect(".phone-board .board-line [data-by-dates]", "Die Seiten richten sich nach den Terminen. Verschieben Sie eine Karte oder fügen Sie eine hinzu, um eigene Schritte zu verwenden."),
      boardHit(PB_HEAD, PB_CARDS),
      ...german(),
    ],
  });
  addDe("board/step-menu", "mesa-steps", { place: boardPlace, sizes: "standard", actions: [...stepMenu("next"), expect('.context-menu [role^="menuitem"]', "Auf diesem Gerät ausblenden"), inWindow(".context-menu"), ...german(".context-menu")] });
  addDe("board/card-menu", "mesa-people", { place: boardPlace, sizes: "standard", actions: [viewExpect("board"), context(T2), expect('.context-menu [role^="menuitem"]', "Duplizieren"), inWindow(".context-menu"), ...german(".context-menu", ["[role=menuitemcheckbox]"])] });
  addDe("board/filtered", "mesa-steps", { place: boardPlace, sizes: "standard-and-smallest", filter: RUNNING, actions: [filterButton("dates", "Läuft diese Woche"), expect(".filter-bar .filter-count", "4 von 22 Aufgaben"), inWindow(".filter-bar .filter-count"), uncovered(".filter-bar button"), ...german()] });

  const DE_NEWER_PLAN = "Dieser Plan enthält Änderungen aus einem neueren WebBoard. Aktualisieren Sie WebBoard, um ihn zu bearbeiten.";
  const DE_ITEM_TITLE = ".slot-panel .detail";
  addDe("panel/plan", "mesa-people", { sizes: "standard-and-smallest", actions: [viewExpect("timeline"), expect(".slot-panel .panel h2", "Plan"), scrollsX(".slot-panel .panel", false), ...german(".slot-panel")] });
  addDe("panel/plan/no-region", "update", { sizes: "standard-and-smallest", actions: [viewExpect("timeline"), expect('.slot-panel [data-summary-row="working-time"] .summary-row-value', "Keine Feiertagsregion · Mo–Fr"), scrollsX(".slot-panel .panel", false), ...german(".slot-panel", [".summary-name"])] });
  addDe("panel/item", "mesa-people", { sizes: "standard-and-smallest", actions: [viewExpect("timeline"), click(".tl-row .name", T2_NAME), expect(".slot-panel .panel .kind", "AUFGABE"), scrollsX(DE_ITEM_TITLE, false), headRows(".slot-panel .detail-head", 1), ...german(".slot-panel .detail > *")] });
  addDe("panel/milestone", "mesa-people", { sizes: "smallest", actions: [viewExpect("timeline"), click(".tl-row .name", MILESTONE), expect(".slot-panel .panel .kind", "MEILENSTEIN"), scrollsX(DE_ITEM_TITLE, false), ...german(".slot-panel")] });
  addDe("panel/item/sheet", "mesa-people-ios-pad", { sizes: "ipad-narrow-min", dialog: true, actions: [viewExpect("timeline"), tap(".tl-row .name", T2_NAME), still(), expect('[role="dialog"] .kind', "AUFGABE"), inWindow('[role="dialog"]'), ...german('[role="dialog"] .detail > *')] });
  addDe("panel/links", "mesa", { sizes: "standard-and-smallest", actions: [...deskLinked, expect(".slot-panel .link-card.holds .link-badge", "bestimmt den Termin"), scrollsX(DE_ITEM_TITLE, false), reveal(".slot-panel .link-card.holds"), ...german(".slot-panel")] });
  addDe("panel/links/sheet", "mesa-people-ios-pad", { sizes: "ipad-narrow-min", dialog: true, actions: [viewExpect("timeline"), tap(".tl-row .name", T2_NAME), still(), reveal('[role="dialog"] .link-add', "+ Blockiert…"), scrollsX('[role="dialog"] .detail', false), ...german('[role="dialog"] .detail > *')] });
  addDe("panel/links/kinds", "mesa", { sizes: "standard-and-smallest", actions: [...deskLinked, ...holderOpen(DESK_ITEM), expect(".slot-panel .kind-card", "NacheinanderDieser Eintrag beginnt nach dem Ende des anderen."), ...german(".slot-panel")] });
  addDe("panel/links/picker", "mesa", { sizes: "standard", dialog: true, actions: [...deskLinked, reveal(".slot-panel .link-add"), click(".slot-panel .link-add", "+ Wartet auf…"), expect(".modal h3", "Wartet auf…"), inWindow(".modal"), ...german(".modal")] });
  addDe("panel/phone/item", "mesa-people-ios-phone", { place: listPlace, sizes: "phones", dialog: true, actions: [...phoneItemSheet, still(), swipe(".sheet .sheet-title", 0, -120), still(), expect(".sheet .kind", "AUFGABE"), hitChrome("sheetHead"), scrollsX(".sheet .detail-body", false), ...german(".sheet .detail > *")] });
  addDe("panel/phone/links", "mesa-ios-phone", { place: listPlace, sizes: "phones", dialog: true, actions: [...phoneLinked, ...holderOpen(PHONE_ITEM), reveal(`${PHONE_ITEM} .kind-card[data-kind="SF"]`), hitChrome("linkEdit"), ...german(".sheet")] });

  const DE_SECTIONS = {
    general: "Allgemein",
    sync: "Synchronisierung",
    files: "Import und Export",
    overview: "Übersicht",
    people: "Personen",
    workflow: "Arbeitsablauf",
    "working-time": "Arbeitszeit",
    defaults: "Standardwerte",
    baselines: "Basispläne",
    danger: "Plan löschen",
  };
  const DE_WIDE_TITLES = ["sync", "files"];
  const DE_GEAR = '.toolbar button[aria-label="Einstellungen"]';
  const DE_SHEET = '.sheet[role="dialog"][aria-label="Einstellungen"]';
  const DE_ROOT = `${DE_SHEET} .settings-root:not([hidden])`;
  const dePage = (slug) => `${DE_SHEET} section.settings-page[data-section="${slug}"]:not([hidden])`;
  const DE_OWN_WORDS = ['[data-general="language"]', ".day-origin"];
  const deSettings = (slug) => [click(DE_GEAR), click(`${SETTINGS_MODAL} .settings-nav-item`, DE_SECTIONS[slug]), ...sectionOn(DE_SECTIONS[slug]), ...modalFrame(780, 580)];
  const dePhoneRoot = [click(PLANS_FIRST, "Pläne"), click(".plans-sheet button.plans-settings-row", "Einstellungen…"), expect(`${DE_SHEET} .sheet-title`, "Einstellungen"), count(DE_ROOT, 1)];
  const dePhoneSection = (slug) => [...dePhoneRoot, click(`${DE_ROOT} button.settings-root-row .settings-root-name`, DE_SECTIONS[slug]), expect(`${DE_SHEET} .sheet-title`, DE_SECTIONS[slug]), count(dePage(slug), 1)];
  Object.keys(DE_SECTIONS).forEach((slug) => {
    addDe(`settings/${slug}/desk`, "mesa-steps", { sizes: "standard-and-smallest", dialog: true, actions: [...deSettings(slug), scrollsX(SETTINGS_SHOWN, false), ...german(SETTINGS_MODAL, DE_OWN_WORDS)] });
    if (slug !== "sync") addDe(`settings/${slug}/ipad`, "mesa-steps-ios-pad", { sizes: "ipad-11-landscape", dialog: true, actions: [...deSettings(slug), scrollsX(SETTINGS_SHOWN, false), ...german(SETTINGS_MODAL, DE_OWN_WORDS)] });
    addDe(`settings/${slug}/phone`, slug === "sync" ? "mesa" : "mesa-steps-ios-phone", { sizes: "phones", dialog: true, actions: [...dePhoneSection(slug), ...(DE_WIDE_TITLES.includes(slug) ? [] : [centredAcross(`${DE_SHEET} .sheet-title`, `${DE_SHEET} .sheet-head`)]), ...(slug === "sync" ? [] : [hitChrome("sheetHead", "sheetBar")]), scrollsX(dePage(slug), false), ...german(DE_SHEET, DE_OWN_WORDS)] });
  });
  addDe("settings/root/phone", "mesa-ios-phone", { sizes: "phones", dialog: true, actions: [...dePhoneRoot, hitChrome("settingsRoot"), ...german(DE_SHEET)] });
  const DE_LANGUAGE_HINT = "WebBoard lädt neu, um die Sprache zu wechseln. «Rückgängig» beginnt danach leer. Namen in Ihren Plänen bleiben, wie sie sind. Die Seite «Farbschema» und einige Schaltflächen sind auf Englisch.";
  const deLanguage = (scope) => [expect(`${scope} [data-settings-row="general.language"] .settings-label`, "Sprache"), expect(`${scope} [data-settings-row="general.language"] .settings-hint`, DE_LANGUAGE_HINT), unclipped(`${scope} [data-settings-row="general.language"] .settings-hint`)];
  addDe("settings/language/desk", "mesa", {
    sizes: "desktop-and-compact",
    dialog: true,
    actions: [...deSettings("general"), ...deLanguage(SETTINGS_SHOWN), expect(`${SETTINGS_SHOWN} [data-general="language"] [role="radio"][aria-checked="true"]`, "Deutsch"), inWindow(`${SETTINGS_SHOWN} [data-general="language"]`), unclipped(`${SETTINGS_SHOWN} [data-general="language"]`), within_(`${SETTINGS_SHOWN} [data-general="language"]`, `${SETTINGS_SHOWN} [data-settings-row="general.language"]`, 1)],
  });
  addDe("settings/language/phone", "mesa-ios-phone", {
    sizes: "phones",
    dialog: true,
    actions: [
      ...dePhoneSection("general"),
      ...deLanguage(dePage("general")),
      height(`${dePage("general")} button.settings-pick[data-pick="language"]`, 44, 60),
      click(`${dePage("general")} button.settings-pick[data-pick="language"]`),
      askedExactly([[0, ["English", "Deutsch ✓"]]]),
    ],
  });
  addDe("settings/baselines/none", "mesa", { sizes: "display-desk", dialog: true, actions: [...deSettings("baselines"), expect(`${SETTINGS_SHOWN} .baselines-none h3`, "Noch kein Basisplan"), unclipped(`${SETTINGS_SHOWN} .baselines-none p`), ...german(`${SETTINGS_SHOWN} .baselines-none`)] });
  addDe("settings/defaults/gone", "mesa-defaults", { sizes: "smallest", dialog: true, actions: [...deSettings("defaults"), expect(`${SETTINGS_SHOWN} p.defaults-line`), ...german(SETTINGS_MODAL)] });
  addDe("settings/people/filled", "mesa-people", { sizes: "smallest", dialog: true, actions: [...deSettings("people"), count(`${SETTINGS_SHOWN} li.people-row`, 3), ...german(SETTINGS_MODAL)] });
  addDe("settings/store/desk", "store-offer", { sizes: "smallest", dialog: true, actions: [...deSettings("sync"), count(`${SETTINGS_SHOWN} button.sync-product`, 4), inWindow(SETTINGS_MODAL), ...german(SETTINGS_MODAL)] });
  addDe("shortcuts", "mesa", { sizes: "desktop-and-compact", dialog: true, actions: [...shortcutList("Tastaturkurzbefehle", "Navigieren"), ...german(".modal")] });
  addDe("settings/claim/desk", "store-offer", {
    sizes: "smallest",
    dialog: true,
    actions: [...deSettings("sync"), click(`${SETTINGS_SHOWN} button.sync-have-code`), reveal(`${SETTINGS_SHOWN} .sync-store button`, "Dieses Gerät verbinden"), inWindow(SETTINGS_MODAL), ...german(SETTINGS_MODAL)],
  });
  addDe("settings/store/phone", "store-offer-ios-phone", { sizes: "phones", dialog: true, actions: [...dePhoneSection("sync"), count(`${dePage("sync")} button.sync-product`, 4), hitChrome("sheetHead", "store"), ...german(DE_SHEET)] });
  const DE_OTHER_DEVICE = `${dePage("sync")} li.sync-device:nth-child(2) .sync-device-name`;
  addDe("settings/subscribed/phone", "store-subscribed-ios-phone", { sizes: "phones", dialog: true, net: { ws: "sync" }, actions: [...dePhoneSection("sync"), count(`${dePage("sync")} li.sync-device`, 2), expect(DE_OTHER_DEVICE, "Mac"), width(DE_OTHER_DEVICE, 20, 300), hitChrome("sheetHead", "store"), ...german(DE_SHEET)] });
  addDe("settings/claim/phone", "store-offer-ios-phone", { sizes: "phones", dialog: true, actions: [...dePhoneSection("sync"), click(`${dePage("sync")} button.sync-have-code`), reveal(`${dePage("sync")} .sync-store button`, "Dieses Gerät verbinden"), height(`${dePage("sync")} .sync-store input`, 44, 60), hitChrome("sheetHead", "store"), ...german(DE_SHEET)] });

  const wholeDialog = [inWindow(`${D} .modal-actions button`), uncovered(`${D} .modal-actions button`), uncovered(`${D} .modal-close`), wholeWords(`${D} .modal-actions`, null)];
  const DE_REVIEW = '[role="dialog"][aria-label="Änderungen prüfen"]';
  const deDayOff = (scope) => [reveal(`${scope} .seg-days`), click(`${scope} .seg-days button:nth-child(5)`), reveal(`${scope} .cal-inline-actions`), click(`${scope} .cal-inline-actions button`, "Änderungen prüfen…"), still()];
  addDe("dialogs/calendar", "mesa", {
    sizes: "standard-and-smallest",
    dialog: false,
    actions: [...deSettings("working-time"), ...deDayOff(SETTINGS_SHOWN), expect(`${DE_REVIEW} h3`, "Änderungen prüfen"), inWindow(DE_REVIEW), inWindow(`${DE_REVIEW} .modal-actions button`), uncovered(`${DE_REVIEW} .modal-actions button`), uncovered(`${DE_REVIEW} .modal-close`), ...german(DE_REVIEW)],
  });
  addDe("dialogs/calendar/phone", "mesa-ios-phone", {
    sizes: "phones",
    actions: [...dePhoneSection("working-time"), ...deDayOff(dePage("working-time")), expect('.sheet[aria-label="Änderungen prüfen"] .sheet-title', "Änderungen prüfen"), inWindow('.sheet[aria-label="Änderungen prüfen"] .modal-actions button'), uncovered('.sheet[aria-label="Änderungen prüfen"] .sheet-close'), ...german('.sheet[aria-label="Änderungen prüfen"]')],
  });
  addDe("panel/plan/closures", "mesa", {
    sizes: "standard-and-smallest",
    actions: [
      ...deSettings("working-time"),
      reveal(`${SETTINGS_SHOWN} .closure-add`),
      fill(`${SETTINGS_SHOWN} .closure-add input[type="text"]`, "Summer break"),
      fill(`${SETTINGS_SHOWN} .closure-add input[aria-label="Erster Tag"]`, "2027-08-02"),
      fill(`${SETTINGS_SHOWN} .closure-add input[aria-label="Letzter Tag"]`, "2027-08-06"),
      click(`${SETTINGS_SHOWN} .closure-add button`, "Hinzufügen"),
      count(`${SETTINGS_SHOWN} .closure-row`, 1),
      click(`${SETTINGS_SHOWN} .cal-inline-actions button`, "Änderungen prüfen…"),
      still(),
      click(`${DE_REVIEW} .modal-actions .button-primary`, "Anwenden"),
      still(),
      click(`${SETTINGS_MODAL} .modal-close`),
      still(),
      expect('.slot-panel [data-summary-row="working-time"] .summary-row-value', "CH-ZH · Mo–Fr · Betriebsferien: 1"),
      ...german(".slot-panel .summary-rows"),
    ],
  });
  addDe("dialogs/delete-step", "mesa-steps", {
    place: boardPlace,
    sizes: "standard-and-smallest",
    dialog: true,
    actions: [...stepMenu(STEP_QA), menuRow("Löschen…"), expect(`${D} h3`, "1 Eintrag aus «QA» verschieben nach…"), count(`${D} .step-pick-row`, 4), expect(`${D} .pick-note`, "schliesst sie ab"), expect(`${D} .modal-actions .button-danger`, "Löschen und verschieben"), ...wholeDialog, ...german(D, [".step-pick-name"])],
  });
  addDe("dialogs/delete-step/phone", "mesa-steps-ios-phone", {
    sizes: "phones",
    actions: [
      ...dePhoneSection("workflow"),
      click(`${dePage("workflow")} li.ios-row[data-step="${STEP_QA}"] button.ios-row-main`),
      still(),
      ...german(DE_SHEET, [".sheet-title"]),
      click(`${DE_SHEET} button.settings-detail-danger`, "Schritt löschen"),
      still(),
      expect(".sheet .modal-actions .button-danger", "Löschen und verschieben"),
      inWindow(".sheet .modal-actions button"),
      uncovered(".sheet .modal-actions button"),
      ...german(".sheet:has(.modal-actions)", [".step-pick-name"]),
    ],
  });
  ["standard", "narrow"].forEach((sizes) => {
    addDe(`dialogs/share-start/${sizes}`, "sync-space", { net: { ws: "sync" }, sizes, dialog: true, actions: [viewExpect("timeline"), click(".plan-head .share-role-button", "TEILEN…"), expect(`${D} button`, "Diesen Plan teilen"), uncovered(`${D} .modal-close`), inWindow(D), ...german(D)] });
    addDe(`dialogs/share/${sizes}`, "share-owner", {
      ...owned,
      sizes,
      dialog: true,
      actions: [viewExpect("timeline"), click(".plan-head .share-role-button", "GETEILT · 3"), expect(`${D} button`, "+ Person einladen"), expect(`${D} button`, "Teilen beenden"), uncovered(`${D} .modal-close`), inWindow(D), ...german(`${D} > *`, ["h3", ".share-name", ".share-devices"], [".share-person-actions select", ".share-invites .share-person-actions"])],
    });
    addDe(`dialogs/share-invite/${sizes}`, "share-owner", { ...owned, sizes, dialog: true, actions: [viewExpect("timeline"), click(".plan-head .share-role-button"), click(`${D} button`, "+ Person einladen"), count(`${D} .share-invite-fields .sync-field`, 2), inWindow(D), ...german(`${D} > *`, ["h3", ".share-person"])] });
  });
  addDe("dialogs/revert", "mesa", {
    sizes: "standard-and-smallest",
    dialog: true,
    actions: [click(HISTORY_ROW), click(".slot-panel .history button", "Zurücknehmen"), expect(`${D} h3`, "Aktion zurücknehmen"), ...wholeDialog, ...german(D)],
  });
  addDe("dialogs/revert/phone", "mesa-ios-phone", {
    sizes: "phones",
    dialog: true,
    actions: [click(".phone-head button.phone-more"), reveal(".sheet .history"), click(".sheet .history button", "Zurücknehmen"), still(), expect(".sheet .sheet-title", "Aktion zurücknehmen"), inWindow(".sheet .modal-actions button"), uncovered(".sheet .sheet-close"), hitChrome("dialogActions"), ...german(".sheet:has(.modal-actions)")],
  });

  addDe("dialogs/bring-back/phone", "mesa-ios-phone", {
    sizes: "phones",
    dialog: true,
    actions: [
      click(".phone-head button.phone-more"),
      reveal(".sheet .history"),
      click(".sheet .history button", "Zurücknehmen"),
      still(),
      click(".sheet .modal-actions .button-primary", "Anwenden"),
      still(),
      reveal(".sheet .history"),
      click(".sheet .history button", "Wieder übernehmen"),
      still(),
      expect(".sheet .sheet-title", "Wieder übernehmen"),
      inWindow(".sheet .modal-actions button"),
      uncovered(".sheet .sheet-close"),
      hitChrome("dialogActions"),
      ...german(".sheet:has(.modal-actions)"),
    ],
  });
  addDe("dialogs/choices", "choices", {
    sizes: "standard-and-smallest",
    dialog: true,
    actions: [
      expect(".plan-head .chip-amber", "3 offene Entscheidungen · Wählen…"),
      wholeWords(".plan-head", ".plan-name-input"),
      click(".plan-head button.chip-amber", "1 zurückgehalten"),
      count(`${D} .choice-col`, 3),
      inWindow(D),
      uncovered(`${D} .modal-close`),
      ...german(D, ["details:not([open]) > :not(summary)"]),
    ],
  });
  addDe("dialogs/update-preview", "update", {
    sizes: "standard-and-smallest",
    dialog: true,
    actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Optionen des Plans"]'), click('.plan-head [role="menuitem"]', "Aus Datei aktualisieren…"), count(".update-rows li", 5), expect(`${D} p.update-warn`, "«Rückgängig» bringt alles zurück ausser ersetzten Notizen."), ...wholeDialog, ...german(D, [".update-rows li"])],
  });

  addDe("notice/unreadable", "unreadable", { sizes: "standard-and-smallest", actions: [expect(".plan-head .forward-lock", DE_NEWER_PLAN), ...german(".plan-head")] });
  addDe("notice/unreadable/phone", "unreadable-ios-phone", { sizes: "phones", actions: [expect(".phone-status .status-strip .status-text", DE_NEWER_PLAN), inWindow(".phone-status"), hitChrome("phoneBars", "phoneStatus"), ...german()] });
  ["standard", "narrow"].forEach((sizes) => {
    addDe(`notice/lapsed/${sizes}`, "share-lapsed", { ...lapse, sizes, clip: [...lapse.clip, ".share-banner"], actions: [viewExpect("timeline"), expect(".share-banner", "Das Abo der Besitzerin oder des Besitzers ist abgelaufen, deshalb wird dieser Plan nicht synchronisiert. Ihre Änderungen bleiben auf diesem Computer und werden gesendet, sobald die Synchronisierung weitergeht."), expect(".toolbar button.sync-chip", "Abo der Besitzer/in abgelaufen"), wholeWords(".toolbar", null), ...german(".toolbar, .share-banner")] });
    addDe(`notice/access-ended/${sizes}`, "share-removed", { sizes, clip: shareClip, actions: [viewExpect("timeline"), count(".share-banner button", 2), inWindow(".share-banner button"), ...german(".share-banner")] });
  });
  addDe("notice/removed/phone", "phone-removed-banner-ios", { sizes: "phones", actions: [count(".removed-banner button", 3), inWindow(".removed-banner button"), ...german(".removed-banner")] });
  [
    ["available", "WebBoard 1.0.1 ist verfügbar", []],
    ["check-failed", `Die Suche nach Aktualisierungen ist fehlgeschlagen: ${UPDATE_CHECK_FAILED}.`, []],
    ["downloading", "1.0.1 wird geladen… 50 %", [click(".sidebar .update-line button", "Installieren und neu starten")]],
  ].forEach(([state, text, before]) =>
    addDe(`notice/update-${state}`, `update-${state}`, {
      sizes: "standard-and-smallest",
      panes: OUTLINE_CLOSED,
      logs: state === "check-failed" ? [UPDATE_CHECK_FAILED] : [],
      actions: [viewExpect("timeline"), ...before, expect(".sidebar .update-line .update-status", text), inWindow(".sidebar .update-line"), state === "check-failed" ? height(".sidebar .update-line .update-status", 50, 64) : unclipped(".sidebar .update-line .update-status"), count('html[lang="de"]', 1), wholeWords(".sidebar .update-line", state === "check-failed" ? ".update-status" : null)],
    }),
  );

  addDe("history", "mesa", { sizes: "standard-and-smallest", actions: [click(HISTORY_ROW), reveal(`${H} h2`, "Verlauf"), expect(".slot-panel .history li button", "Zurücknehmen"), scrollsX(`${H} .history`, false), inWindow(".slot-panel .history li:first-child button"), ...german(".slot-panel")] });
  addDe("history/shared", "share-history", { ...historyAt("standard", { net: { ws: "sync" }, actions: [] }), actions: [viewExpect("timeline"), click(HISTORY_ROW), reveal(`${H} h2`, "Verlauf"), expect(`${PILLS} button`, "Alle"), scrollsX(`${H} .history`, false), scrollsX(PILLS, false), ...german(".slot-panel", [".history-who button:not(:first-child)", ".who"])] });
  addDe("history/phone", "mesa-ios-phone", { sizes: "phones", dialog: true, actions: [click(".phone-head button.phone-more"), expect(".sheet .sheet-title", "Plan"), expect(".plan-sheet h2", "Verlauf"), scrollsX(".sheet .history", false), hitChrome("sheetHead"), ...german(".sheet")] });

  const dePhone = [expect(PLANS_FIRST, "Pläne"), hitChrome("phoneBars")];
  addDe("phone/tabs", "mesa-android-phone", { sizes: "phones", actions: [...dePhone, ...["Timeline", "Board", "Liste"].map((title) => expect('.phone-views [role="tab"]', title)), oneLine(".phone-views"), oneLine(".phone-filter"), hitChrome("phoneViews"), ...german()] });
  addDe("phone/timeline", "mesa-ios-phone", { sizes: "phones", actions: [...dePhone, expect(".tl-canvas"), badgeClear(), scaleClear(), ...german()] });
  addDe("phone/list", "mesa-people-ios-phone", { place: listPlace, sizes: "phones", actions: [...dePhone, expect('.phone-filter [data-filter="open"]', "Filter"), expect(PHONE_SELECT, "Auswählen"), partsInLine(".phone-filter"), height(".phone-list .prow", 56, 56), hitChrome("phoneList"), ...german("body", [".prow-lead"])] });
  addDe("phone/board", "mesa-steps-ios-phone", { place: boardPlace, sizes: "phones", actions: [...dePhone, expect(`${tabOf("no-step")} .step-tab-name`, "Ohne Schritt"), expect(".phone-board .step-bar .step-tab"), boardHit(PB_CARDS), ...german()] });
  addDe("phone/plans", "mesa-templates-ios-phone", { sizes: "phones", dialog: true, actions: [click(PLANS_FIRST, "Pläne"), expect('.sheet[role="dialog"] .sheet-title', "Pläne"), still(), hitChrome("sheetHead", "planList"), ...german(".sheet")] });
  addDe("phone/plan-sheet", "mesa-ios-phone", { sizes: "phones", dialog: true, actions: [click(".phone-head button.phone-more"), still(), expect(".plan-sheet button", "Plan exportieren…"), ...german(".sheet")] });
  addDe("phone/empty", "mesa-android-phone", { sizes: "android-phones-and-small", actions: [...dePhone, ...german(".phone-head, .phone-filter, .phone-views")] });

  [["list", '[data-lrow="t2"] .list-name'], ["timeline", '.tl-row[data-row="t2"] .name']].forEach(([view, on]) =>
    addDe(`${view}/task-menu`, "mesa-people", { place: { view, zoom: "W" }, sizes: "standard", actions: [viewExpect(view), context(on), expect('.context-menu [role^="menuitem"]', "Duplizieren"), inWindow(".context-menu"), ...german(".context-menu", ["[role=menuitemcheckbox]", ".context-menu-heading"])] }),
  );
  addDe("list/add", "mesa-people", {
    place: listPlace,
    sizes: "standard-and-smallest",
    list: byHand,
    actions: [
      viewExpect("list"),
      height("table.list tr.add-row", 34, 34),
      fill(ADD_IN("outline:g1"), "Balance the mirror cell"),
      key("Enter", "Enter"),
      expect(`${NOTICE} [role="status"]`, "Aufgabe «Balance the mirror cell» hinzugefügt."),
      expect(`${NOTICE} .list-notice-undo`, "Rückgängig"),
      inWindow(NOTICE),
      uncovered(`${NOTICE} button`),
      ...german(".list-body, .list-notice"),
    ],
  });
  addDe("list/add/phone", "mesa-ios-phone", {
    place: listPlace,
    sizes: "phones",
    list: byHand,
    actions: [
      count(".padd input", 5),
      fill(PADD_IN, "Balance the mirror cell"),
      key("Enter", "Enter"),
      expect(`${PHONE_NOTICE} [role="status"]`, "Aufgabe «Balance the mirror cell» hinzugefügt."),
      inWindow(PHONE_NOTICE),
      uncovered(`${PHONE_NOTICE} button`),
      ...german(".phone-list, .phone-filter", [".prow-lead"]),
    ],
  });
  [["list", 'tr.grp[data-group-row^="outline:"] .grp-name'], ["timeline", ".tl-row.group .name"]].forEach(([view, on]) =>
    addDe(`${view}/group-menu`, "mesa-people", { place: { view, zoom: "W" }, sizes: "smallest", actions: [viewExpect(view), context(on), expect('.context-menu [role="menuitem"]', "Neue Aufgabe in dieser Gruppe"), inWindow(".context-menu"), ...german(".context-menu", [".context-menu-heading"])] }),
  );
  addDe("list/head-menu", "mesa", { place: listPlace, sizes: "smallest", actions: [viewExpect("list"), context(TH("start")), expect('.context-menu [role^="menuitem"]', "Aufsteigend sortieren"), inWindow(".context-menu"), ...german(".context-menu")] });
  addDe("list/columns", "mesa", { place: listPlace, sizes: "smallest", dialog: true, actions: [viewExpect("list"), click(".list-body .cols-gutter .cols-btn"), expect(".cols-pop .cols-reset", "Spalten zurücksetzen"), inWindow(".popover.cols-pop"), ...german(".cols-pop")] });
  addDe("list/sorted-refusal", "mesa", {
    place: listPlace,
    sizes: "smallest",
    list: byStart,
    actions: [viewExpect("list"), rowDrag("m1", ROW("t2"), "mouse"), release(), expect(".sorted-note .sorted-note-arrange", "Von Hand anordnen"), inWindow(".sorted-note"), uncovered(".sorted-note button"), ...german(".sorted-note, .list-status")],
  });

  const DE_ONE_FILTER = filterOf({ only: "open" });
  const deFilterButtons = [filterButton("person", "Person: alle"), filterButton("step", "Schritt: alle"), filterButton("dates", "Alle Termine"), filterButton("more", "Mehr: Offen")];
  const deFilterOn = [...deFilterButtons, expect('.filter-bar [data-filter="clear"]', "Zurücksetzen"), expect('.filter-bar [data-filter="save"]', "Als Ansicht speichern…"), inWindow(".filter-bar .filter-count"), uncovered(".filter-bar button")];
  addDe("filter/bar/desk", "mesa", { place: listPlace, sizes: "standard-and-smallest", filter: DE_ONE_FILTER, actions: [viewExpect("list"), ...deFilterOn, ...german(".filter-bar, .list-status")] });
  addDe("filter/bar/linux", "mesa-linux", { place: listPlace, sizes: "panes-1024", filter: DE_ONE_FILTER, actions: [viewExpect("list"), ...deFilterOn, ...german(".filter-bar, .list-status")] });
  addDe("filter/bar/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", filter: DE_ONE_FILTER, actions: [viewExpect("list"), ...deFilterOn, { hit44: [".filter-bar button"] }, ...german(".filter-bar, .list-status")] });
  addDe("filter/bar/timeline", "mesa", { sizes: "standard-and-smallest", filter: RUNNING, actions: [viewExpect("timeline"), filterButton("dates", "Läuft diese Woche"), inWindow(".filter-bar .filter-count"), uncovered(".filter-bar button"), ...german()] });
  addDe("filter/more-popover", "mesa", { place: listPlace, sizes: "smallest", dialog: true, actions: [...filterPop("more", "Mehr", 13), ...german(".filter-pop", [".filter-part:last-of-type .filter-row"])] });
  addDe("filter/dates-popover", "mesa", { place: listPlace, sizes: "smallest", dialog: true, actions: [...filterPop("dates", "Termine", 4), ...german(".filter-pop")] });
  addDe("filter/views-bar", "mesa", { place: listPlace, sizes: "standard-and-smallest", views: TWO_VIEWS, filter: OPEN_CHANGED, actions: [viewExpect("list"), expect(".views-bar .filter-title", "Ansichten"), expect(VIEW_SHOWN, "Open work (geändert)"), oneLine(".views-bar"), click('.views-bar button[aria-label="Optionen der Ansicht"]'), inWindow(".context-menu.headed"), ...german(".views-bar, .filter-bar, .context-menu", [".view-name", ".context-menu-heading"])] });
  addDe("filter/none-fits", "mesa", { place: listPlace, sizes: "smallest", filter: NOTHING, actions: [expect(".none-fits p", "Keine Aufgabe passt zu diesem Filter. Wählen Sie «Zurücksetzen», um alle Aufgaben zu sehen."), inWindow(".none-fits"), ...german(".none-fits, .filter-bar")] });
  const deFilterRow = [expect(".phone-filter .phone-filter-name", "Alle Aufgaben (geändert)"), expect(".phone-filter .filter-count", "20 von 22 Aufgaben"), width(".phone-filter .view-name", 60, 300), partsInLine(".phone-filter-name"), inWindow(".phone-filter > *"), { hit44: [".phone-filter button"] }, wholeWords(".phone-filter", null)];
  [
    ["timeline", null],
    ["board", boardPlace],
    ["list", listPlace],
  ].forEach(([view, place]) =>
    addDe(`filter/row/phone/${view}`, "mesa-people-ios-phone", { ...(place === null ? {} : { place }), sizes: "phones", filter: DE_ONE_FILTER, actions: [...deFilterRow, ...german("body", [".prow-lead"])] }),
  );
  addDe("filter/row/phone/landscape", "mesa-people-ios-phone", { place: listPlace, sizes: "phone-landscape", filter: DE_ONE_FILTER, actions: [...deFilterRow, partsInLine(".phone-filter")] });
  addDe("filter/sheet/phone", "mesa-people-ios-phone", {
    place: listPlace,
    sizes: "phones",
    dialog: true,
    filter: DE_ONE_FILTER,
    actions: [
      expect('.phone-filter [data-filter="open"]', "Filter · 1"),
      ...deFilterRow,
      click('.phone-filter [data-filter="open"]'),
      still(),
      expect('.sheet[role="dialog"] .sheet-title', "Filter"),
      ...["Ansichten", "Person", "Schritt", "Termine", "Anzeigen", "Art", "Gruppe"].map((title) => expect(".filter-sheet legend", title)),
      ...sheetRowsHit(7),
      reveal('.filter-sheet [data-filter="clear"]'),
      { hit44: ['.filter-sheet [data-filter="clear"]', '.filter-sheet [data-filter="save"]'] },
      ...german(".sheet", [".filter-part:nth-of-type(7) .filter-row"]),
    ],
  });

  const deSelbar = (n) => [expect(".selbar .selbar-count", `${n} gewählt`), ...["Schritt", "Zuweisen", "Termine", "Gruppe", "Löschen"].map((text) => expect(".selbar button", text)), inWindow(".selbar"), inWindow(".selbar button"), uncovered(".selbar button"), ...german(".selbar")];
  const deSelPlaced = [within_(".selbar", ".view", 1), centredAcross(".selbar", ".view")];
  addDe("select/bar/desk", "mesa", { place: listPlace, sizes: "standard-and-smallest", actions: [...picks("t2", "t3", "t4"), oneLine(".selbar"), ...deSelPlaced, ...deSelbar(3)] });
  addDe("select/bar/compact", "mesa", { place: listPlace, sizes: "sheet-desk", actions: [...picks("t2", "t3", "t4"), ...deSelPlaced, ...deSelbar(3)] });
  addDe("select/bar/ipad", "mesa-ios-pad", { place: listPlace, sizes: "ipad-11-portrait", actions: [...picks("t2", "t3", "t4"), ...deSelPlaced, { hit44: [".selbar button", ".filter-bar [data-select-mode]"] }, ...deSelbar(3)] });
  addDe("select/bar/ipad-narrow", "mesa-ios-pad", { place: listPlace, sizes: "ipad-narrow-min", actions: [...picks("t2", "t3", "t4"), ...deSelPlaced, { hit44: [".selbar button"] }, ...deSelbar(3)] });
  addDe("select/bar/timeline", "mesa", { sizes: "smallest", actions: [viewExpect("timeline"), ...["t2", "t3"].map((id) => click(LINE_MARK(id))), endsAbove(".selbar", ".tray"), ...deSelPlaced, ...deSelbar(2)] });
  addDe("select/mode", "mesa", { place: listPlace, sizes: "smallest", actions: [viewExpect("list"), click(".filter-bar [data-select-mode]", "Auswählen"), expect(".filter-bar [data-select-mode]", "Auswahl beenden"), inWindow(".filter-bar button"), uncovered(".filter-bar button"), ...german(".filter-bar, .list-status")] });
  addDe("select/row-menu", "mesa-people", { place: listPlace, sizes: "smallest", actions: [...picks("t2", "t3"), context(ROW_NAME("t2")), expect(".context-menu-heading", "2 Aufgaben"), inWindow(".context-menu"), ...german(".context-menu", ["[role=menuitemcheckbox]"])] });
  addDe("select/dates-menu", "mesa", { place: listPlace, sizes: "smallest", actions: [...picks("t2", "t3"), click(BULK("dates")), ...bulkMenu("Um Arbeitstage verschieben", ["1 Woche nach vorne", "1 Tag nach vorne", "1 Tag nach hinten", "1 Woche nach hinten", "2 Wochen nach hinten"]), uncovered(BULK_ROW), ...german(".context-menu")] });
  const dePhonePicked = [click(PHONE_SELECT, "Auswählen"), expect(PHONE_SELECT, "Auswahl beenden"), oneLine(".phone-filter"), click(PROW("t2")), click(PROW("t3"))];
  addDe("select/bar/phone", "mesa-ios-phone", { place: listPlace, sizes: "phones", list: byHand, actions: [...dePhonePicked, endsAbove(".phone-main", ".selbar"), { hit44: [".selbar button", ".phone-filter button"] }, wholeWords(".phone-filter", null), ...deSelbar(2)] });
  addDe("select/bar/phone/android", "mesa-android-phone", { place: listPlace, sizes: "phones", list: byHand, actions: [...dePhonePicked, endsAbove(".selbar", ".phone-views"), { hit44: [".selbar button", ".phone-filter button"] }, ...deSelbar(2)] });
  addDe("select/bar/phone/landscape", "mesa-ios-phone", { place: listPlace, sizes: "phone-landscape", list: byHand, actions: [...dePhonePicked.slice(0, 2), click(PROW("t2")), click(PROW("t3")), oneLine(".phone .selbar"), { hit44: [".selbar button"] }, ...deSelbar(2)] });

  const ASK_DE = ["Änderungen am Farbschema verwerfen?", "Weiter bearbeiten", "Verwerfen"];
  const DE_HEX = "input.theme-hex";
  addDe("discard/phone", "mesa-android-phone", { sizes: "android-phones", actions: [...dePhoneRoot, click(`${DE_ROOT} button.settings-root-row .settings-root-name`, "Farbschema"), fill(DE_HEX, "#222222"), click(`${DE_SHEET} .sheet-head button.sheet-close`), ...discardAsked(...ASK_DE), { hit44: [".discard-ask button"] }, ...german(".discard-ask")] });

  const deTableOpened = [viewExpect("timeline"), click('.plan-head button[aria-label="Optionen des Plans"]'), click('.plan-menu [role="menuitem"]', "CSV importieren…"), count(".modal-table", 1), expect(".modal-table h3", "CSV-Tabelle importieren")];
  addDe("discard/desk", "mesa-table", { sizes: "standard-and-smallest", across: TABLE_PASTED, actions: [...deTableOpened, click(".modal-table .table-choose button"), expect(".modal-table .table-file", TABLE_FILE), click(".modal-table .modal-close"), ...discardAsked("Diesen Import verwerfen?", "Weiter bearbeiten", "Verwerfen"), ...german(".discard-ask")] });
  const deTableFile = (scope) => [click(`${scope} .table-choose button`, "Datei wählen…"), expect(`${scope} .table-file`, TABLE_FILE), click(`${scope} .table-into .step-pick-row:has(input[value="this"])`, "Dieser Plan, «MESA 1.0»")];
  const deTableRead = (scope) => [expect(`${scope} .table-problems li`, "Zeile 6 hat keinen Namen für die Aufgabe und wird ausgelassen."), expect(`${scope} .table-summary`, "5 von 6 Zeilen können importiert werden."), expect(`${scope} button.button-primary`, "5 Aufgaben importieren")];
  const DE_TABLE_WORDS = [".table-problems li", ".table-columns select"];
  const deTableDesk = [inWindow(".modal-table"), uncovered(".modal-table .modal-close"), scrollsX(".modal-table .table-scroll", false), inWindow(".modal-table .table-foot"), uncovered(".modal-table .modal-actions button")];
  addDe("import-table/mapping", "mesa-table", { sizes: "standard-and-smallest", across: TABLE_PASTED, dialog: true, actions: [...deTableOpened, ...deTableFile(".modal-table"), ...deTableDesk, reveal(".modal-table .table-columns"), ...german(".modal-table", DE_TABLE_WORDS)] });
  addDe("import-table/preview", "mesa-table", { sizes: "standard-and-smallest", across: TABLE_PASTED, dialog: true, actions: [...deTableOpened, ...deTableFile(".modal-table"), ...deTableRead(".modal-table"), ...deTableDesk, reveal(".modal-table .table-preview"), scrollsX(".modal-table .table-preview", false), ...german(".modal-table", DE_TABLE_WORDS)] });
  addDe("import-table/ipad", "mesa-table-ios-pad", { sizes: "ipad-11-portrait", across: TABLE_PASTED, dialog: true, actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Optionen des Plans"]'), chooseNative("CSV importieren…"), ...deTableFile(".modal-table"), ...deTableRead(".modal-table"), ...deTableDesk, hitChrome("dialogHead", "dialogActions"), ...german(".modal-table", DE_TABLE_WORDS)] });
  addDe("import-table/phone", "mesa-table-ios-phone", {
    sizes: "phones",
    dialog: true,
    across: TABLE_ACROSS,
    actions: [
      click(PLANS_FIRST, "Pläne"),
      click(".plans-new button", "CSV importieren…"),
      expect(".sheet .sheet-title", "CSV-Tabelle importieren"),
      ...deTableFile(".sheet"),
      ...deTableRead(".sheet"),
      scrollsX(".sheet .sheet-body", false),
      reveal(".sheet .table-foot"),
      hitChrome("dialogActions"),
      inWindow(".sheet .modal-actions button"),
      ...german(".sheet", DE_TABLE_WORDS),
    ],
  });

  addDe("new-plan/menu", "mesa-templates", { sizes: "both", panes: OUTLINE_CLOSED, dialog: true, actions: [viewExpect("timeline"), click(".sidebar-new .new-plan", "Neuer Plan…"), expect(".popover.filter-pop .filter-pop-title", "Neuer Plan"), expect(".new-plan-row", "Leerer Plan"), expect(".new-plan-row", `Aus Vorlage: ${TEMPLATE_NAMES[0]}`), expect(".new-plan-row", "Aus diesem Plan: MESA 1.0"), unclipped(".new-plan-row"), inWindow(".popover.filter-pop"), wholeWords(".popover.filter-pop", null)] });
  const deTemplateUsed = [viewExpect("timeline"), click(`${DE_TEMPLATES} .entry-open`, TEMPLATE_NAMES[0]), expect(".modal h3", `Neuer Plan aus «${TEMPLATE_NAMES[0]}»`)];
  addDe("new-plan/from-template", "mesa-templates", { sizes: "both", panes: OUTLINE_CLOSED, dialog: true, actions: [...deTemplateUsed, count(".modal .copy-range", 1), expect(".modal .modal-actions button.button-primary", "Erstellen"), ...wholeDialog, ...german(".modal", ["h3"])] });
  addDe("new-plan/save-template", "mesa", { sizes: "smallest", dialog: true, actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Optionen des Plans"]'), ...german(".plan-menu"), click('.plan-menu [role="menuitem"]', "Als Vorlage speichern…"), expect(".modal h3", "Als Vorlage speichern"), ...wholeDialog, ...german(".modal")] });
  addDe("plan-copy", "mesa-people", { sizes: "standard-and-smallest", dialog: true, actions: [viewExpect("timeline"), click('.plan-head button[aria-label="Optionen des Plans"]'), click('.plan-menu [role="menuitem"]', "Plan duplizieren…"), expect(".modal h3", "Plan duplizieren"), count(".modal .copy-take input", 3), count(".modal .copy-range", 1), expect(".modal .modal-actions button.button-primary", "Duplizieren"), scrollsX(".modal", false), ...wholeDialog, ...german(".modal")] });
  addDe("plan-copy/phone", "mesa-ios-phone", { sizes: "phones", dialog: true, actions: [click(".phone-head button.phone-more"), click(".plan-sheet .actions button", "Plan duplizieren…"), still(), expect(".sheet .sheet-title", "Plan duplizieren"), scrollsX(".sheet", false), reveal(".sheet .modal-actions"), hitChrome("sheetHead", "dialogActions"), ...german(".sheet")] });

  const deChip = (text) => [expect(".toolbar button.sync-chip", text), whole(".toolbar .sync-chip"), wholeWords(".toolbar", null), oneLine(".toolbar")];
  const deLongChip = (text) => [count(`.toolbar button.sync-chip[title*="${text}"]`, 1), oneLine(".toolbar"), wholeWords(".toolbar", ".sync-chip")];
  addDe("sync-chip/local", "mesa", { sizes: "desk-toolbar", actions: [viewExpect("timeline"), ...deChip("Nur lokal")] });
  addDe("sync-chip/synced", "sync-space", { sizes: "desk-toolbar", net: { ws: "sync" }, actions: [viewExpect("timeline"), ...deChip("Synchronisiert")] });
  addDe("sync-chip/syncing", "sync-space", { sizes: "desk-toolbar", net: { ws: "silent" }, actions: [viewExpect("timeline"), ...deChip("Sync läuft")] });
  addDe("sync-chip/offline", "sync-space", { sizes: "desktop", net: { ws: "silent", online: false }, actions: [viewExpect("timeline"), ...deLongChip("Offline – 1 Änderung ausstehend")] });
  addDe("sync-chip/fault", "share-beside-own", { net: { ws: "sync" }, sizes: "desktop", panes: { closed: ["list", "inspector"] }, actions: [viewExpect("timeline"), expect(".toolbar button.sync-chip.chip-magenta", "Beim Teilen gibt es ein Problem"), oneLine(".toolbar"), wholeWords(".toolbar", ".sync-chip")] });
  addDe("sync-chip/ipad", "sync-removed-ios-pad", { sizes: "ipad-toolbar", actions: [viewExpect("timeline"), oneLine(".toolbar"), ...german(".toolbar")] });
  addDe("print", "mesa-print", {
    sizes: "standard",
    shotMedia: "print",
    filter: filterOf({ when: "now" }),
    actions: [
      viewExpect("timeline"),
      key("p", "KeyP", 4),
      click(".modal-print .button-primary"),
      count(".modal-print", 0),
      count("body > .print-sheet", 1),
      media("print"),
      expect(".print-sheet .print-sub", "Filter: Termine Läuft diese Woche · 4 von 22 Aufgaben"),
      expect(".print-sheet th", "Eintrag"),
      ...german(".print-sheet", ["tbody td:first-child", "tr.print-group"]),
      media("screen"),
      style("body > .print-sheet", "display", "none"),
    ],
  });
  addDe("print/dialog", "mesa", { sizes: "desktop-and-compact", dialog: true, actions: [...printAsked("Plan drucken", 16), ...german(".modal-print", ["tbody td:first-child", "tr.print-group"])] });
  addDe("palette", "mesa", { sizes: "standard-and-smallest", dialog: true, actions: [key("k", "KeyK", 4), expect('.palette[role="dialog"]'), expect(".palette-item .grp", "Bearbeiten"), inWindow(".palette"), wholeWords(".palette", null), ...german(".palette")] });
  addDe("palette/item", "mesa", { sizes: "standard-and-smallest", dialog: true, actions: [key("k", "KeyK", 4), fill(".palette input", "Dome set"), expect(".palette-item .grp", "Wechseln zu"), expect(".palette-item .palette-label", "Dome set"), wholeWords(".palette", null), ...german(".palette", [".palette-label"])] });
  addDe("phone/first-plan", "empty-ios-phone", { place: null, sizes: "phone-tabbar", actions: [expect(".empty-state .first-plan h2", "Noch kein Plan"), unclipped(".empty-state .first-plan p"), ...german(".first-plan"), reveal(".empty-state button", "Synchronisierung einrichten"), inWindow(".empty-state .empty-actions button:last-child")] });
  addDe("empty", "empty", { place: null, sizes: "both", actions: [expect(".empty-state .first-plan h2", "Noch kein Plan"), expect(".empty-state button", "Neuer Plan"), inWindow(".empty-state button"), ...german()] });


  const names = new Set();
  out.forEach((s) => {
    if (names.has(s.name)) throw new Error(`layout-probe: two states are named ${s.name}`);
    names.add(s.name);
    if (s.language !== "en" && s.language !== "de") throw new Error(`layout-probe: state ${s.name} names no known language: ${s.language}`);
    const last = s.actions[s.actions.length - 1];
    if (last === undefined || (last.expect === undefined && last.count === undefined && last.loaded === undefined && last.shown === undefined && last.width === undefined && last.height === undefined && last.style === undefined && last.valued === undefined && last.ellipsed === undefined && last.unclipped === undefined && last.noOverhang === undefined && last.within === undefined && last.fitLabels === undefined && last.weekStart === undefined && last.monthCut === undefined && last.scaleClear === undefined && last.badgeClear === undefined && last.centred === undefined && last.nearCentre === undefined && last.edgeAt === undefined && last.oneLine === undefined && last.headRows === undefined && last.spare === undefined && last.hit44 === undefined && last.fontMin === undefined && last.kept === undefined && last.meets === undefined && last.centreOn === undefined && last.trailsIn === undefined && last.centredIn === undefined && last.centredAcross === undefined && last.corner === undefined && last.inWindow === undefined && last.uncovered === undefined && last.whole === undefined && last.nativeMenu === undefined && last.alerted === undefined && last.aligned === undefined && last.paged === undefined && last.tabBar === undefined && last.insetBy === undefined && last.placed === undefined && last.scrolledTo === undefined && last.stripClear === undefined && last.widths === undefined && last.scrollsX === undefined && last.movedBy === undefined && last.widest === undefined && last.shareOf === undefined && last.endsBefore === undefined && last.endsAbove === undefined && last.wholeWords === undefined && last.noEnglish === undefined)) {
      throw new Error(`layout-probe: state ${s.name} does not end with an expect`);
    }
  });
  return out;
}

const namesOf = (vs) => vs.map(nameOf);
const SIZES = {
  desktop: namesOf(DESKTOP),
  dialog: namesOf([LANDSCAPE[0], ...PORTRAIT]),
  both: namesOf([...DESKTOP, LANDSCAPE[0]]),
  smallest: ["1180x760"],
  standard: ["1440x920"],
  widest: ["1920x1080"],
  "above-break-and-standard": namesOf([...BREAK_EDGE, ...ABOVE_BREAK, DESKTOP[1]]),
  "above-break-and-wide": namesOf([...BREAK_EDGE, ...ABOVE_BREAK, DESKTOP[1], DESKTOP[2]]),
  "standard-and-smallest": namesOf([DESKTOP[1], DESKTOP[0]]),
  "fullscreen-mac": namesOf([DESKTOP[2], ...BREAK_EDGE, ...ABOVE_BREAK, DESKTOP[1], DESKTOP[0]]),
  phone: namesOf(PHONE),
  portrait: namesOf(PORTRAIT),
  landscape: namesOf(LANDSCAPE),
  "ipad-pro": ["1366x1024"],
  narrow: namesOf(NARROW),
  "touch-wide": namesOf([...PORTRAIT, ...LANDSCAPE, ...NARROW]),
  timeline: namesOf([...DESKTOP, ...PORTRAIT, ...LANDSCAPE, ...NARROW]),
  "sheet-desk": namesOf(SHEET_DESK),
  "compact-all": namesOf([...PORTRAIT, ...SHEET_DESK]),
  "desktop-and-compact": namesOf([...DESKTOP, ...COMPACT_DESK]),
  "full-all": namesOf([...DESKTOP, ...BREAK_EDGE, ...ABOVE_BREAK, ...LANDSCAPE]),
  "full-480": namesOf([...DESKTOP.slice(1), ...BREAK_EDGE, ...ABOVE_BREAK, LANDSCAPE[1]]),
  "full-1180": namesOf([DESKTOP[0], LANDSCAPE[0]]),
  "ipad-11-portrait": namesOf([IPAD_11[0]]),
  "ipad-11-landscape": namesOf([IPAD_11[1]]),
  "phone-landscape": namesOf(PHONE_LANDSCAPE),
  "phone-tabbar": namesOf([...PHONE, ...PHONE_LANDSCAPE]),
  "ipad-699": namesOf([IPAD_WINDOWS[1]]),
  "ipad-1179": namesOf([IPAD_WINDOWS[2]]),
  "ipad-overlay": namesOf([IPAD_WINDOWS[0], IPAD_11[0], IPAD_WINDOWS[2], IPAD_OWNER[0]]),
  "ipad-overlay-open": namesOf([IPAD_WINDOWS[0], IPAD_11[0], IPAD_OWNER[0]]),
  "ipad-more-open": namesOf([IPAD_WINDOWS[0], IPAD_11[0]]),
  "ipad-owner-portrait": namesOf([IPAD_OWNER[0]]),
  "ipad-column": namesOf([LANDSCAPE[0], IPAD_WINDOWS[3], IPAD_11[1], IPAD_OWNER[1]]),
  "ipad-portraits": namesOf([IPAD_11[0], IPAD_OWNER[0]]),
  "ipad-landscapes": namesOf([IPAD_11[1], IPAD_OWNER[1]]),
  "ipad-owner-landscape": namesOf([IPAD_OWNER[1]]),
  "ipad-all": namesOf([IPAD_WINDOWS[1], IPAD_WINDOWS[0], IPAD_11[0], IPAD_WINDOWS[2], LANDSCAPE[0], IPAD_WINDOWS[3], IPAD_11[1]]),
  "ipad-roomy-min": namesOf([IPAD_TIERS[4]]),
  "ipad-medium-min": namesOf([IPAD_TIERS[2]]),
  "ipad-narrow-min": namesOf([IPAD_TIERS[0]]),
  "ipad-roomy": namesOf([IPAD_TIERS[4], IPAD_OWNER[0], IPAD_WINDOWS[2]]),
  "ipad-medium": namesOf([IPAD_TIERS[2], IPAD_TIERS[3]]),
  "ipad-narrow": namesOf([IPAD_TIERS[0], IPAD_WINDOWS[1], IPAD_WINDOWS[0], IPAD_TIERS[1], IPAD_11[0]]),
  "android-phones": namesOf(ANDROID_PHONES),
  "android-keyboard": namesOf(ANDROID_KEYBOARD),
  "android-phones-and-small": namesOf([...ANDROID_PHONES, ...ANDROID_SMALL]),
  "android-landscape": namesOf(ANDROID_LANDSCAPE),
  "android-split": namesOf(ANDROID_SPLIT),
  "android-tablet-portrait": namesOf([ANDROID_TABLETS[0]]),
  "android-tablet-landscape": namesOf([ANDROID_TABLETS[1]]),
  "android-tablets": namesOf(ANDROID_TABLETS),
  "mac-834": namesOf(MAC_834),
  "standard-only": ["1440x920"],
  "display-desk": ["1180x760", "1920x1080"],
  "ipad-medium-and-narrow": namesOf([IPAD_TIERS[2], IPAD_TIERS[3], IPAD_TIERS[0], IPAD_TIERS[1], IPAD_11[0]]),
  "search-glass-desk": ["1024x700", "1100x760", "1180x760"],
  "search-glass-ipad": namesOf([IPAD_TIERS[4], IPAD_OWNER[0]]),
  "search-in-more": namesOf([IPAD_TIERS[3], IPAD_TIERS[2], IPAD_11[0], IPAD_TIERS[0]]),
  "panes-1024": ["1024x700"],
  "panes-1100": ["1100x760"],
  "panes-1180": ["1180x760"],
  "panes-1280": ["1280x800"],
  "panes-1440": ["1440x920"],
  "panes-1440-and-smallest": ["1440x920", "1180x760"],
  "ipad-700": namesOf([IPAD_WINDOWS[0]]),
  "mac-compact": namesOf([...PORTRAIT, ...SHEET_DESK]),
  "desk-toolbar": namesOf([...DESKTOP, ...BREAK_EDGE, ...ABOVE_BREAK, ...COMPACT_DESK]),
  "de-shell": namesOf([DESKTOP[1], DESKTOP[0], COMPACT_DESK[0]]),
  "de-shell-ipad": namesOf([IPAD_11[0], IPAD_TIERS[0]]),
  phones: namesOf([...PHONE, ANDROID_PHONES[1]]),
  "ipad-toolbar": namesOf([...PORTRAIT, ...LANDSCAPE, ...IPAD_11, ...IPAD_WINDOWS, ...IPAD_TIERS, ...IPAD_OWNER]),
};

const sizesOf = (s) => {
  const sizes = SIZES[s.sizes];
  if (sizes === undefined) throw new Error(`layout-probe: state ${s.name} names no known sizes: ${s.sizes}`);
  return sizes;
};

const SHIM = String.raw`
(function () {
  var P = window.__PROBE__;
  Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze(P.fixture.platform), enumerable: true });
  localStorage.clear();
  localStorage.setItem("webboard.language", JSON.stringify({ v: 1, at: P.language }));
  if (P.place !== null) localStorage.setItem("webboard.place", JSON.stringify(P.place));
  if (P.theme !== null) localStorage.setItem("webboard.theme", JSON.stringify(P.theme));
  if (P.panes !== null) localStorage.setItem("webboard.panes", JSON.stringify(P.panes));
  if (P.board !== null) localStorage.setItem("webboard.board.planMesa001", JSON.stringify(P.board));
  if (P.list !== null) localStorage.setItem("webboard.list.planMesa001", JSON.stringify(P.list));
  if (P.filter !== null) localStorage.setItem("webboard.filter.planMesa001", JSON.stringify(P.filter));
  if (P.views !== null) localStorage.setItem("webboard.views.planMesa001", typeof P.views === "string" ? P.views : JSON.stringify(P.views));
  if (P.device !== null) localStorage.setItem("webboard.device", JSON.stringify(P.device));
  window.__PROBE_MISSING__ = [];
  window.__PROBE_TICKETS__ = {};
  window.__PROBE_MENUS__ = [];
  window.__PROBE_ALERTS__ = [];
  window.__PROBE_TABBAR__ = [];
  window.__PROBE_LISTENERS__ = {};
  var RealDate = Date;
  var pin = new RealDate(2026, 10, 9, 9, 0, 0, 0).getTime();
  var started = performance.now();
  function now() {
    return pin + Math.floor(performance.now() - started);
  }
  function PinnedDate() {
    if (new.target === undefined) return new RealDate(now()).toString();
    return Reflect.construct(RealDate, arguments.length === 0 ? [now()] : Array.prototype.slice.call(arguments), new.target);
  }
  Object.setPrototypeOf(PinnedDate, RealDate);
  PinnedDate.prototype = RealDate.prototype;
  PinnedDate.now = now;
  window.Date = PinnedDate;
  function bytes(b64) {
    var raw = atob(b64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  var docs = {};
  Object.keys(P.fixture.docs).forEach(function (id) {
    docs[id] = bytes(P.fixture.docs[id]);
  });
  var newDoc = P.fixture.newDoc === null ? null : bytes(P.fixture.newDoc);
  var newDocServed = null;
  function isPlanId(id) {
    return typeof id === "string" && /^[A-Za-z0-9_-]{11}$/.test(id) && id.indexOf("ix-") !== 0;
  }
  var ipc = P.fixture.ipc;
  var onceAsked = {};
  function missing(cmd, why) {
    window.__PROBE_MISSING__.push(cmd + ": " + why);
    return Promise.reject({ code: "probe.missing", message: "The layout probe has no answer for " + cmd + " (" + why + ")" });
  }
  function answer(cmd, args) {
    if (cmd === "plugin:event|listen") {
      var heard = window.__PROBE_LISTENERS__[args.event] || [];
      heard.push(args.handler);
      window.__PROBE_LISTENERS__[args.event] = heard;
    }
    if (cmd === "menu_show") window.__PROBE_MENUS__.push(JSON.parse(JSON.stringify(args.menu)));
    if (cmd === "alert_ask") window.__PROBE_ALERTS__.push(JSON.parse(JSON.stringify(args.ask)));
    if (cmd === "tabbar_install" || cmd === "tabbar_set") window.__PROBE_TABBAR__.push({ cmd: cmd, args: JSON.parse(JSON.stringify(args)) });
    if (cmd === "sync_ticket") {
      var ticketDoc = String(args ? args.doc : undefined);
      var asked = (window.__PROBE_TICKETS__[ticketDoc] || 0) + 1;
      window.__PROBE_TICKETS__[ticketDoc] = asked;
      if (asked > 1) window.__PROBE_MISSING__.push("sync_ticket: ticket " + asked + " for " + ticketDoc + ", where a state asks for one per doc");
    }
    if (cmd === "store_load") {
      var doc = args && args.doc;
      if (doc in docs) return Promise.resolve(docs[doc].slice().buffer);
      if (newDoc === null || newDocServed !== null || !isPlanId(doc)) return missing(cmd, "doc " + doc);
      newDocServed = doc;
      return Promise.resolve(newDoc.slice().buffer);
    }
    if (!(cmd in ipc)) return missing(cmd, "no fixture");
    var a = ipc[cmd];
    if (a !== null && typeof a === "object" && typeof a.__bytes === "string") return Promise.resolve(bytes(a.__bytes).buffer);
    if (a !== null && typeof a === "object" && "__once" in a) {
      a = cmd in onceAsked ? a.__then : a.__once;
      onceAsked[cmd] = true;
    }
    if (a !== null && typeof a === "object" && "__reject" in a) return Promise.reject(a.__reject);
    if (a !== null && typeof a === "object" && typeof a.__channel === "string") {
      var channel = args ? args[a.__channel] : undefined;
      if (channel === undefined || channel === null || typeof channel.id !== "number") return missing(cmd, "no channel in " + a.__channel);
      a.messages.forEach(function (m, i) {
        window["_" + channel.id]({ index: i, message: JSON.parse(JSON.stringify(m)) });
      });
      return new Promise(function () {});
    }
    if (a !== null && typeof a === "object" && !Array.isArray(a) && typeof a.__byArg === "string") {
      var k = String(args ? args[a.__byArg] : undefined);
      if (!(k in a.map)) return missing(cmd, a.__byArg + " " + k);
      var hit = a.map[k];
      if (hit !== null && typeof hit === "object" && "__reject" in hit) return Promise.reject(JSON.parse(JSON.stringify(hit.__reject)));
      return Promise.resolve(JSON.parse(JSON.stringify(hit)));
    }
    return Promise.resolve(JSON.parse(JSON.stringify(a)));
  }
  var SYNCED = [0, 1, 2, 0, 0];
  var lapsedOnce = false;
  class ProbeSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = String(url);
      this.readyState = 0;
      this.binaryType = "blob";
      if (P.net.ws === "none") {
        window.__PROBE_MISSING__.push("WebSocket: the state opened " + this.url + " but allows no socket");
        return;
      }
      setTimeout(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
      }, 0);
    }
    send(data) {
      var b = new Uint8Array(data);
      if ((P.net.ws !== "sync" && P.net.ws !== "lapse") || b[0] !== 0 || b[1] !== 0) return;
      setTimeout(() => {
        if (this.readyState === 1) this.dispatchEvent(new MessageEvent("message", { data: new Uint8Array(SYNCED).buffer }));
        if (P.net.ws !== "lapse" || lapsedOnce || !this.url.includes("/s-")) return;
        lapsedOnce = true;
        this.close(4402);
      }, 0);
    }
    close(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(new CloseEvent("close", { code: code === undefined ? 1000 : code, reason: "" }));
    }
  }
  [["CONNECTING", 0], ["OPEN", 1], ["CLOSING", 2], ["CLOSED", 3]].forEach(function (c) {
    ProbeSocket[c[0]] = c[1];
    ProbeSocket.prototype[c[0]] = c[1];
  });
  window.WebSocket = ProbeSocket;
  if (!P.net.online) Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: function () { return false; } });
  var nextId = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    plugins: {},
    transformCallback: function (cb) {
      var id = nextId++;
      window["_" + id] = cb;
      return id;
    },
    unregisterCallback: function (id) {
      delete window["_" + id];
    },
    invoke: function (cmd, args) {
      return answer(cmd, args);
    },
  };
})();
`;

export const MEASURE = String.raw`
(function () {
  var EPS = 1;
  var P = window.__PROBE__;
  if (typeof P.dialog !== "boolean" && !Array.isArray(P.dialog)) throw new Error("__PROBE__ carries no dialog flag");
  if (!Array.isArray(P.across)) throw new Error("__PROBE__ carries no list of areas that scroll sideways");
  if (!Array.isArray(P.floats)) throw new Error("__PROBE__ carries no list of fields that lie over their neighbours");
  var se = document.scrollingElement || document.documentElement;
  var vw = window.innerWidth;
  var vh = window.innerHeight;
  var wasTop = se.scrollTop;
  var wasLeft = se.scrollLeft;
  se.scrollTop = 0;
  se.scrollLeft = 0;

  function css(el, prop) {
    return el === null ? null : getComputedStyle(el).getPropertyValue(prop);
  }
  function sel(el) {
    if (el === document.documentElement) return "html";
    if (el === document.body) return "body";
    var s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    var cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean) : [];
    if (cls.length) s += "." + cls.slice(0, 3).join(".");
    return s;
  }
  function path(el) {
    var parts = [];
    for (var n = el; n && n.nodeType === 1 && parts.length < 6; n = n.parentElement) parts.unshift(sel(n));
    return parts.join(" > ");
  }
  function clips(el, axis) {
    var o = getComputedStyle(el)["overflow" + axis];
    return o === "auto" || o === "scroll" || o === "hidden" || o === "clip";
  }
  function scrolls(el, axis) {
    var o = getComputedStyle(el)["overflow" + axis];
    return o === "auto" || o === "scroll";
  }

  var all = Array.prototype.slice.call(document.querySelectorAll("*"));
  function scope() {
    return document.querySelector(".app");
  }
  var scopeFound = scope() !== null;

  function offenders() {
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK") continue;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      var overBottom = r.bottom > vh + EPS;
      var overRight = r.right > vw + EPS;
      if (!overBottom && !overRight) continue;
      var held = false;
      for (var a = el.parentElement; a !== null; a = a.parentElement) {
        var ar = a.getBoundingClientRect();
        if (overBottom && clips(a, "Y") && ar.bottom <= vh + EPS) held = true;
        if (overRight && clips(a, "X") && ar.right <= vw + EPS) held = true;
        if (held) break;
      }
      if (!held) out.push({ el: el, rect: r, overBottom: overBottom, overRight: overRight });
    }
    var top = out.filter(function (o) {
      return !out.some(function (p) {
        return p.el !== o.el && p.el.contains(o.el);
      });
    });
    return top.slice(0, 12).map(function (o) {
      return {
        path: path(o.el),
        bottom: Math.round(o.rect.bottom),
        right: Math.round(o.rect.right),
        over: (o.overBottom ? "bottom " + Math.round(o.rect.bottom - vh) + "px" : "") +
          (o.overBottom && o.overRight ? " / " : "") +
          (o.overRight ? "right " + Math.round(o.rect.right - vw) + "px" : ""),
        position: getComputedStyle(o.el).position,
      };
    });
  }

  function tallest() {
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.bottom < se.scrollHeight - 2) continue;
      var clippedBy = null;
      for (var a = el.parentElement; a !== null && a !== document.documentElement; a = a.parentElement) {
        if (clips(a, "Y") && a.getBoundingClientRect().bottom < r.bottom - 1) {
          clippedBy = sel(a);
          break;
        }
      }
      out.push({ path: path(el), bottom: Math.round(r.bottom), height: Math.round(r.height), position: getComputedStyle(el).position, clippedBy: clippedBy });
    }
    return out.filter(function (o) {
      return !out.some(function (p) {
        return p.path !== o.path && o.path.indexOf(p.path + " > ") === 0;
      });
    }).slice(0, 8);
  }

  function escapees() {
    var app = scope();
    if (app === null) return [];
    var out = [];
    var boxes = app.querySelectorAll("*");
    for (var i = 0; i < boxes.length; i++) {
      var el = boxes[i];
      var pos = getComputedStyle(el).position;
      if (pos !== "absolute") continue;
      var cb = null;
      for (var a = el.parentElement; a !== null && a !== document.documentElement; a = a.parentElement) {
        var s = getComputedStyle(a);
        var established = s.position !== "static" || s.transform !== "none" || s.perspective !== "none" ||
          s.filter !== "none" || s.willChange.indexOf("transform") !== -1 ||
          s.contain.indexOf("paint") !== -1 || s.contain.indexOf("layout") !== -1;
        if (established) { cb = a; break; }
      }
      if (cb !== null) continue;
      var r = el.getBoundingClientRect();
      out.push({ path: path(el), position: pos, bottom: Math.round(r.bottom), right: Math.round(r.right) });
    }
    var seen = {};
    var uniq = [];
    out.forEach(function (o) {
      var k = o.path.split(" > ").pop();
      if (seen[k] !== undefined) {
        seen[k].count += 1;
        seen[k].lowest = Math.max(seen[k].lowest, o.bottom);
        seen[k].furthest = Math.max(seen[k].furthest, o.right);
        return;
      }
      seen[k] = { path: o.path, position: o.position, count: 1, lowest: o.bottom, furthest: o.right };
      uniq.push(seen[k]);
    });
    return uniq;
  }

  function scrollableHidden() {
    var watch = [document.documentElement, document.body, document.getElementById("root"),
                 document.querySelector(".app"), document.querySelector(".app-body")];
    var out = [];
    for (var i = 0; i < watch.length; i++) {
      var el = watch[i];
      if (el === null) continue;
      var topWas = el.scrollTop, leftWas = el.scrollLeft;
      el.scrollTop = 9999; el.scrollLeft = 9999;
      var gotTop = el.scrollTop, gotLeft = el.scrollLeft;
      el.scrollTop = topWas; el.scrollLeft = leftWas;
      if (gotTop !== 0 || gotLeft !== 0) {
        out.push({ path: sel(el), scrollTop: Math.round(gotTop), scrollLeft: Math.round(gotLeft),
                   scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
      }
    }
    return out;
  }

  function furthest(el, across) {
    var box = el.getBoundingClientRect();
    var best = null;
    var reach = across ? box.right : box.bottom;
    Array.prototype.forEach.call(el.querySelectorAll("*"), function (kid) {
      var r = kid.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      for (var a = kid.parentElement; a !== null && a !== el; a = a.parentElement) {
        if (clips(a, across ? "X" : "Y")) return;
      }
      var edge = across ? r.right : r.bottom;
      if (edge > reach + EPS && (best === null || edge > best.edge + EPS)) best = { path: path(kid), edge: Math.round(edge) };
    });
    return best;
  }

  function clipped() {
    var app = scope();
    if (app === null) return [];
    var out = [];
    var boxes = [app].concat(Array.prototype.slice.call(app.querySelectorAll("*")));
    for (var i = 0; i < boxes.length; i++) {
      var el = boxes[i];
      var s = getComputedStyle(el);
      var hidY = s.overflowY === "hidden" || s.overflowY === "clip";
      var hidX = s.overflowX === "hidden" || s.overflowX === "clip";
      if (!hidY && !hidX) continue;
      if (s.textOverflow === "ellipsis") continue;
      if (s.webkitLineClamp !== "none" && s.webkitLineClamp !== "") continue;
      if (el.clientHeight <= 1 && el.clientWidth <= 1) continue;
      var byY = hidY ? el.scrollHeight - el.clientHeight : 0;
      var byX = hidX ? el.scrollWidth - el.clientWidth : 0;
      if (byY <= EPS && byX <= EPS) continue;
      out.push({ path: path(el), byY: byY, byX: byX, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
                 scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, culprit: furthest(el, byX > EPS) });
    }
    return out.filter(function (o) {
      return !out.some(function (p) {
        return p.path !== o.path && o.path.indexOf(p.path) === 0;
      });
    }).slice(0, 12);
  }

  function rendered(el) {
    if (typeof el.checkVisibility === "function" &&
        !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) {
      return false;
    }
    var r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }
  function lastRendered(el) {
    for (var i = el.children.length - 1; i >= 0; i--) {
      var kid = el.children[i];
      if (!rendered(kid) || getComputedStyle(kid).position === "fixed") continue;
      return lastRendered(kid) || kid;
    }
    return null;
  }

  function panes() {
    var app = scope();
    if (app === null) return [];
    var out = [];
    var boxes = Array.prototype.slice.call(app.querySelectorAll("*"));
    for (var i = 0; i < boxes.length; i++) {
      var el = boxes[i];
      var overflows = (scrolls(el, "Y") && el.scrollHeight - el.clientHeight > EPS) ||
                      (scrolls(el, "X") && el.scrollWidth - el.clientWidth > EPS);
      if (!overflows) continue;
      var last = lastRendered(el);
      if (last === null) continue;
      var held = [];
      for (var a = last; a !== null; a = a.parentElement) {
        if (a === el || scrolls(a, "Y") || scrolls(a, "X")) held.push({ el: a, top: a.scrollTop, left: a.scrollLeft, down: a === el || scrolls(a, "Y"), along: a === el || scrolls(a, "X") });
        if (a === el) break;
      }
      held.forEach(function (h) {
        if (h.down) h.el.scrollTop = h.el.scrollHeight;
        if (h.along) h.el.scrollLeft = h.el.scrollWidth;
      });
      var pr = el.getBoundingClientRect();
      var lr = last.getBoundingClientRect();
      var reached = lr.bottom <= pr.bottom + 4 && lr.right <= pr.right + 4;
      held.forEach(function (h) { h.el.scrollTop = h.top; h.el.scrollLeft = h.left; });
      out.push({ path: sel(el), reached: reached, overflowBy: Math.round(el.scrollHeight - el.clientHeight),
                 last: path(last), lastPosition: getComputedStyle(last).position,
                 lastBottom: Math.round(lr.bottom), paneBottom: Math.round(pr.bottom),
                 shortBy: Math.round(Math.max(lr.bottom - pr.bottom, lr.right - pr.right)) });
    }
    return out;
  }

  var HUGE = 1e7;
  var inkOf = new Map();
  var rectOf = new Map();
  var extentOf = new Map();
  var flowKidsOf = new Map();

  function one(v) {
    return Math.round(v * 10) / 10;
  }
  function meet(a, b) {
    return { top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
             left: Math.max(a.left, b.left), right: Math.min(a.right, b.right) };
  }
  function real(r) {
    return r !== null && r.bottom - r.top > 0 && r.right - r.left > 0;
  }
  function scrollport(el) {
    var s = getComputedStyle(el);
    var cy = s.overflowY !== "visible";
    var cx = s.overflowX !== "visible";
    if (!cy && !cx) return null;
    var r = el.getBoundingClientRect();
    return {
      top: cy ? r.top + (parseFloat(s.borderTopWidth) || 0) : -HUGE,
      bottom: cy ? r.bottom - (parseFloat(s.borderBottomWidth) || 0) : HUGE,
      left: cx ? r.left + (parseFloat(s.borderLeftWidth) || 0) : -HUGE,
      right: cx ? r.right - (parseFloat(s.borderRightWidth) || 0) : HUGE,
    };
  }
  function boxKids(el) {
    var out = [];
    if (el instanceof SVGElement) return out;
    for (var i = 0; i < el.children.length; i++) {
      var kid = el.children[i];
      var display = getComputedStyle(kid).display;
      if (display === "none" || display === "table-column-group" || display === "table-column") continue;
      if (display === "contents") {
        out = out.concat(boxKids(kid));
        continue;
      }
      if (!rendered(kid)) continue;
      out.push(kid);
    }
    return out;
  }
  function solid(el) {
    return el.getClientRects().length === 1;
  }
  function outOfFlow(el) {
    var p = getComputedStyle(el).position;
    return p === "absolute" || p === "fixed" || p === "sticky";
  }
  function walk(el, clip) {
    var r = el.getBoundingClientRect();
    rectOf.set(el, r);
    var ink = r.width > 0 && r.height > 0 ? meet({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }, clip) : null;
    if (!real(ink)) ink = null;
    inkOf.set(el, ink);
    var port = scrollport(el);
    var inner = port === null ? clip : meet(clip, port);
    var kids = boxKids(el);
    var flow = [];
    var extent = ink;
    for (var i = 0; i < kids.length; i++) {
      walk(kids[i], inner);
      if (outOfFlow(kids[i])) continue;
      flow.push(kids[i]);
      var kx = extentOf.get(kids[i]);
      if (kx === null) continue;
      extent = extent === null ? kx : {
        top: Math.min(extent.top, kx.top), bottom: Math.max(extent.bottom, kx.bottom),
        left: Math.min(extent.left, kx.left), right: Math.max(extent.right, kx.right),
      };
    }
    flowKidsOf.set(el, flow);
    extentOf.set(el, extent);
  }
  function crosses(x, y) {
    if (x === null || y === null || x === undefined || y === undefined) return null;
    var oy = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
    var ox = Math.min(x.right, y.right) - Math.max(x.left, y.left);
    return oy > EPS && ox > EPS ? { y: oy, x: ox } : null;
  }
  var floated = [];
  function paintsOver(a, b) {
    var reach = crosses(extentOf.get(a), inkOf.get(b));
    if (reach === null) return null;
    var culprits = [];
    (function descend(el) {
      var hit = crosses(inkOf.get(el), inkOf.get(b));
      if (hit !== null && solid(el)) {
        var declared = P.floats.filter(function (s) { return el.matches(s); });
        if (declared.length > 0) floated.push.apply(floated, declared);
        else culprits.push({ el: el, hit: hit });
        return;
      }
      var kids = flowKidsOf.get(el) || [];
      for (var i = 0; i < kids.length; i++) descend(kids[i]);
    })(a);
    if (culprits.length === 0) return null;
    var abox = rectOf.get(a);
    return {
      a: path(a), b: path(b), overY: one(reach.y), overX: one(reach.x),
      by: culprits.slice(0, 3).map(function (c) {
        var raw = rectOf.get(c.el);
        return { path: path(c.el), covers: one(c.hit.y), bottom: one(raw.bottom), spill: one(raw.bottom - abox.bottom) };
      }),
    };
  }
  function overpaints() {
    var out = [];
    flowKidsOf.forEach(function (kids, parent) {
      if (kids.length < 2) return;
      for (var i = 0; i < kids.length; i++) {
        for (var j = i + 1; j < kids.length; j++) {
          if (!solid(kids[i]) || !solid(kids[j])) continue;
          var hit = paintsOver(kids[i], kids[j]) || paintsOver(kids[j], kids[i]);
          if (hit === null) continue;
          out.push(Object.assign({ parent: path(parent) }, hit));
        }
      }
    });
    return out.slice(0, 12);
  }

  var POPUPS = ".overlay, .popover, .context-menu, .popover-scrim, .plan-menu-list, .plan-overlay-layer, .inspector-overlay-layer, .selbar, html[data-selbar] .toasts";
  var ON_TOP = [".tl-head", ".tl-corner", "table.list th", ".col-head"];
  function scrolledUnder(el, front) {
    var wrap = el.closest(".list-wrap");
    if (wrap !== null && el.closest("tbody") !== null && front !== null && front.closest(".toasts") !== null) return true;
    if (wrap === null || front === null || front.closest(".list-wrap") !== wrap) return false;
    if (el.closest("tbody") !== null && front.closest("thead") !== null) return wrap.scrollTop > 0;
    var pinned = front.closest("table.list th");
    return el.matches("table.list th") && pinned !== null && pinned !== el && pinned.cellIndex === 0 && getComputedStyle(pinned).left === "0px" && wrap.scrollLeft > 0;
  }
  function coveredUp() {
    var out = [];
    var targets = all.filter(function (el) {
      return getComputedStyle(el).position === "sticky" || ON_TOP.some(function (s) { return el.matches(s); });
    });
    for (var t = 0; t < targets.length; t++) {
      var el = targets[t];
      var ink = inkOf.get(el);
      if (ink === null || ink === undefined) continue;
      var x = (ink.left + ink.right) / 2;
      var y = (ink.top + ink.bottom) / 2;
      if (x < 0 || y < 0 || Math.round(x) >= vw || Math.round(y) >= vh) continue;
      var hits = document.elementsFromPoint(x, y).filter(function (h) {
        if (!h.matches(".outline-strip")) return true;
        var sb = h.getBoundingClientRect();
        return x >= sb.left && x < sb.right && y >= sb.top && y < sb.bottom;
      });
      var front = hits.length > 0 ? hits[0] : null;
      if (front !== null && (front === el || el.contains(front))) continue;
      if (scrolledUnder(el, front)) continue;
      if (front !== null && el.matches("table.list th") && front.matches("table.list th > .th-edge") && front.parentElement === el.previousElementSibling) {
        var bandEnd = front.getBoundingClientRect().right;
        if (ink.right <= bandEnd + 0.5) continue;
        var past = document.elementFromPoint((bandEnd + ink.right) / 2, y);
        if (past !== null && (past === el || el.contains(past))) continue;
      }
      var solid = hits.filter(function (h) { return h.closest("[data-pane-divider]") === null; })[0];
      if (solid !== undefined && solid !== el && solid.closest(".tl-corner") !== null && el.closest(".tl-scale") !== null) continue;
      var popup = front === null ? null : front.closest(POPUPS);
      if (popup !== null && !popup.contains(el)) continue;
      var edgeOf = front !== null && front.matches("table.list th > .th-edge") ? front.getBoundingClientRect() : null;
      var own = el.getBoundingClientRect();
      out.push({ path: path(el), at: one(x) + "," + one(y), on: front === null ? "nothing at all" : path(front),
                 sizes: edgeOf === null ? null : "th " + one(own.left) + "-" + one(own.right) + ", ink " + one(ink.left) + "-" + one(ink.right) + ", edge " + one(edgeOf.left) + "-" + one(edgeOf.right) + ", edge col " + front.getAttribute("data-col") + ", th col " + el.getAttribute("data-col"),
                 stack: hits.slice(0, 4).map(sel) });
    }
    return out;
  }

  function lines(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var tops = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) {
      if (r.width < 1) return;
      var top = Math.round(r.top);
      if (tops.every(function (t) { return Math.abs(t - top) > 2; })) tops.push(top);
    });
    return tops.length;
  }
  function linesShown(el) {
    var bottom = el.getBoundingClientRect().bottom;
    var range = document.createRange();
    range.selectNodeContents(el);
    var tops = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) {
      if (r.width < 1 || r.bottom > bottom + 2) return;
      var top = Math.round(r.top);
      if (tops.every(function (t) { return Math.abs(t - top) > 2; })) tops.push(top);
    });
    return tops.length;
  }
  function ownText(el) {
    return Array.prototype.filter.call(el.childNodes, function (n) { return n.nodeType === 3; })
      .map(function (n) { return n.textContent; }).join("").trim();
  }
  function blockOf(el) {
    for (var n = el; n !== null; n = n.parentElement) {
      if (getComputedStyle(n).display !== "inline") return n;
    }
    return document.documentElement;
  }
  function names() {
    var long = P.clip;
    if (long.length === 0) return { checked: 0, faults: [], missing: [] };
    var shows = function (t) {
      return long.some(function (n) { return t === n || t === "◆ " + n; });
    };
    var hits = all.filter(function (el) {
      return rendered(el) && shows(ownText(el));
    });
    var faults = [];
    hits.forEach(function (el) {
      var n = lines(el);
      var es = getComputedStyle(el);
      var clamp = parseInt(es.webkitLineClamp, 10);
      if (clamp > 0) {
        var shown = linesShown(el);
        if (es.overflowY !== "hidden") faults.push(path(el) + " clamps to " + clamp + " lines but does not hide the rest");
        else if (shown > clamp) faults.push(path(el) + " shows " + shown + " lines of the name, over its clamp of " + clamp);
        return;
      }
      if (n > 1) {
        faults.push(path(el) + " wraps the name onto " + n + " lines");
        return;
      }
      var box = blockOf(el);
      if (box.scrollWidth <= box.clientWidth + EPS) return;
      var s = getComputedStyle(box);
      var cut = (s.overflowX === "hidden" || s.overflowX === "clip") && s.textOverflow === "ellipsis";
      if (!cut) faults.push(path(box) + " overflows by " + (box.scrollWidth - box.clientWidth) + "px without an ellipsis");
    });
    var missing = P.clipIn.filter(function (s) {
      return !hits.some(function (el) { return el.matches(s); });
    });
    return { checked: hits.length, faults: faults.slice(0, 12), missing: missing };
  }

  function inside(r, box) {
    return r.left >= box.left - EPS && r.right <= box.right + EPS;
  }
  function dialogs() {
    var found = Array.prototype.slice.call(document.querySelectorAll('[role="dialog"]')).filter(rendered);
    if (!Array.isArray(P.dialog)) {
      if (found.length !== 1) return { count: found.length, faults: P.dialog ? [found.length + ' elements have role="dialog", not one'] : [] };
      return { count: 1, faults: dialogFaults(found[0]) };
    }
    var unlike = P.dialog.filter(function (s) { return found.filter(function (d) { return d.matches(s); }).length !== 1; });
    if (unlike.length > 0 || found.length !== P.dialog.length) {
      return { count: found.length, faults: [found.length + ' elements have role="dialog" (' + found.map(sel).join(", ") + "), not one each of " + P.dialog.join(" and ")] };
    }
    return { count: found.length, faults: Array.prototype.concat.apply([], found.map(dialogFaults)) };
  }
  function dialogFaults(d) {
    var box = d.getBoundingClientRect();
    var faults = [];
    var across = [];
    if (box.left < -EPS || box.top < -EPS || box.right > vw + EPS || box.bottom > vh + EPS) {
      faults.push(path(d) + " lies outside the viewport (" + Math.round(box.left) + "," + Math.round(box.top) + " to " +
        Math.round(box.right) + "," + Math.round(box.bottom) + ")");
    }
    if (d.scrollWidth > d.clientWidth + EPS) faults.push(path(d) + " overflows horizontally by " + (d.scrollWidth - d.clientWidth) + "px");
    var overX = function (el) {
      if (!el.matches(".popover-close") || getComputedStyle(el, "::before").position !== "absolute") return el.scrollWidth - el.clientWidth;
      var range = document.createRange();
      range.selectNodeContents(el);
      var own = el.getBoundingClientRect();
      return Math.max(0, Math.round(range.getBoundingClientRect().right - (own.left + el.clientLeft + el.clientWidth)));
    };
    Array.prototype.forEach.call(d.querySelectorAll("*"), function (el) {
      if (!rendered(el) || overX(el) <= EPS) return;
      var s = getComputedStyle(el);
      if (s.textOverflow === "ellipsis" || s.display === "inline") return;
      if (P.across.some(function (a) { return el.matches(a); }) && scrolls(el, "X") && inside(el.getBoundingClientRect(), box)) {
        across.push(el);
        return;
      }
      faults.push(path(el) + " overflows horizontally by " + overX(el) + "px inside the dialog");
    });
    P.across.forEach(function (a) {
      if (!across.some(function (el) { return el.matches(a); })) faults.push("no " + a + " scrolls sideways inside " + sel(d) + ", though the state declares it");
    });
    Array.prototype.forEach.call(d.querySelectorAll("button"), function (b) {
      if (!rendered(b)) return;
      var r = b.getBoundingClientRect();
      var scroller = d;
      for (var a = b.parentElement; a !== null && a !== d; a = a.parentElement) {
        if (scrolls(a, "Y")) { scroller = a; break; }
      }
      var sr = scroller.getBoundingClientRect();
      var top = sr.top - scroller.scrollTop;
      var bottom = top + Math.max(scroller.scrollHeight, sr.height);
      if (!inside(r, box) || r.top < top - EPS || r.bottom > bottom + EPS) {
        faults.push(path(b) + " (" + JSON.stringify(b.textContent.trim().slice(0, 30)) + ") lies outside the dialog's box");
      }
    });
    return faults.slice(0, 12);
  }

  function textLines(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var tops = [];
    for (var n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      if (n.textContent.trim() === "") continue;
      var range = document.createRange();
      range.selectNodeContents(n);
      Array.prototype.forEach.call(range.getClientRects(), function (r) {
        if (r.width < 1) return;
        var top = Math.round(r.top);
        if (tops.every(function (t) { return Math.abs(t - top) > 2; })) tops.push(top);
      });
    }
    return tops.length;
  }
  function controlLines(el) {
    if (!el.classList.contains("seg-zoom")) return textLines(el);
    var kids = Array.prototype.slice.call(el.children).filter(rendered);
    var box = el.getBoundingClientRect();
    var mid = (box.top + box.bottom) / 2;
    var offRow = kids.some(function (k) { var kr = k.getBoundingClientRect(); return kr.top > mid || kr.bottom < mid; });
    return Math.max.apply(null, kids.map(textLines)) + (offRow ? 1 : 0);
  }
  function toolbarControls() {
    var bar = document.querySelector(".toolbar");
    if (bar === null) return { found: false, controls: [], overlaps: [] };
    var picked = Array.prototype.slice.call(bar.querySelectorAll("button, .seg, .brand-mark, .wordmark")).filter(rendered);
    var tops = picked.filter(function (el) {
      return !picked.some(function (other) { return other !== el && other.contains(el); });
    });
    var controls = tops.map(function (el) {
      var r = el.getBoundingClientRect();
      return { name: sel(el) + " " + JSON.stringify(el.textContent.trim().slice(0, 30)), lines: controlLines(el), box: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } };
    });
    var overlaps = [];
    for (var i = 0; i < controls.length; i++) {
      for (var j = i + 1; j < controls.length; j++) {
        var hit = crosses(controls[i].box, controls[j].box);
        if (hit !== null) overlaps.push({ a: controls[i].name, b: controls[j].name, x: one(hit.x), y: one(hit.y) });
      }
    }
    return {
      found: true,
      controls: controls.map(function (c) {
        return { name: c.name, lines: c.lines, left: one(c.box.left), right: one(c.box.right), top: one(c.box.top), bottom: one(c.box.bottom) };
      }),
      overlaps: overlaps,
    };
  }

  walk(document.documentElement, { top: -HUGE, bottom: HUGE, left: -HUGE, right: HUGE });
  var overpainting = overpaints();
  var coverings = coveredUp();

  function chain() {
    var list = ["html", "body", "#root", ".app", ".app-body", ".sidebar", ".main", ".plan-head", ".view", ".slot",
                ".tl-scroll", ".nnl", ".list-wrap", ".tray", ".slot-panel", ".panel", '[role="dialog"]'];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i] === "html" ? document.documentElement : list[i] === "body" ? document.body : document.querySelector(list[i]);
      if (el === null) continue;
      var s = getComputedStyle(el);
      var r = el.getBoundingClientRect();
      out.push({ name: list[i], client: el.clientHeight, scroll: el.scrollHeight, top: one(r.top), bottom: one(r.bottom), left: one(r.left), right: one(r.right),
                 css: s.height + " min " + s.minHeight + " w " + s.width + " minw " + s.minWidth + " flex " + s.flex + " overflow " + s.overflow + " display " + s.display });
    }
    return out;
  }

  var root = document.getElementById("root");
  var app = document.querySelector(".app");
  return {
    chain: chain(),
    form: document.documentElement.getAttribute("data-form"),
    stamp: { os: document.documentElement.getAttribute("data-os"), idiom: document.documentElement.getAttribute("data-idiom"), want: P.fixture.platform },
    lang: { is: document.documentElement.lang, want: P.language },
    scope: { name: ".app", found: scopeFound },
    fonts: P.fonts.map(function (f) {
      var faces = [];
      document.fonts.forEach(function (face) {
        if (face.family.replace(/^["']|["']$/g, "") === f[0]) faces.push(face.status);
      });
      return { family: f[0], faces: faces.length, loaded: faces.indexOf("loaded") !== -1 && document.fonts.check(f[1]) };
    }),
    doc: { scrollHeight: se.scrollHeight, innerHeight: vh, scrollWidth: se.scrollWidth, innerWidth: vw,
           overY: se.scrollHeight - vh, overX: se.scrollWidth - vw,
           alreadyScrolledTo: { top: Math.round(wasTop), left: Math.round(wasLeft) } },
    overflow: {
      html: css(document.documentElement, "overflow"),
      body: css(document.body, "overflow"),
      "#root": root === null ? null : css(root, "overflow"),
      ".app": app === null ? null : css(app, "overflow"),
    },
    offenders: offenders(),
    escapees: escapees(),
    tallest: se.scrollHeight > vh + EPS ? tallest() : [],
    scrollableHidden: scrollableHidden(),
    clipped: clipped(),
    panes: panes(),
    overpaints: overpainting,
    idleFloats: P.floats.filter(function (s) { return floated.indexOf(s) === -1; }),
    covered: coverings,
    toolbar: toolbarControls(),
    names: names(),
    dialogs: dialogs(),
    text: (app === null ? "" : app.textContent.trim()).length,
    missing: window.__PROBE_MISSING__.slice(),
    alerts: window.__PROBE_ALERTS__.map(function (ask) { return ask.title; }),
    tickets: Object.assign({}, window.__PROBE_TICKETS__),
  };
})()
`;

export const ACT = String.raw`
window.__probeAct = function (a) {
  function matching(selector, text) {
    var nodes = Array.prototype.slice.call(document.querySelectorAll(selector));
    if (text === undefined) return { nodes: nodes, hit: nodes[0] };
    return { nodes: nodes, hit: nodes.filter(function (n) { return n.textContent.trim() === text; })[0] };
  }
  function missed(selector, text, nodes) {
    return "no " + selector + (text === undefined ? "" : " reading " + JSON.stringify(text)) +
      " (have: " + nodes.slice(0, 6).map(function (n) { return JSON.stringify(n.textContent.trim().slice(0, 40)); }).join(" | ") + ")";
  }
  function holdersOf(el) {
    var held = [];
    var onWindow = getComputedStyle(el).position === "fixed";
    for (var up = el.parentElement; up !== null && up !== document.documentElement; up = up.parentElement) {
      var s = getComputedStyle(up);
      if (onWindow && [s.transform, s.filter, s.backdropFilter, s.perspective, s.contain].every(function (v) { return v === "none"; })) continue;
      onWindow = s.position === "fixed";
      held.push(up);
    }
    return held;
  }
  if (a.click !== undefined) {
    var c = matching(a.click[0], a.click[1]);
    if (c.hit === undefined) return { fail: missed(a.click[0], a.click[1], c.nodes) };
    c.hit.click();
    return { ok: true };
  }
  if (a.tap !== undefined) {
    var t = matching(a.tap[0], a.tap[1]);
    if (t.hit === undefined) return { fail: missed(a.tap[0], a.tap[1], t.nodes) };
    t.hit.scrollIntoView({ block: "nearest", inline: "nearest" });
    var r = t.hit.getBoundingClientRect();
    var x = Math.min(r.left + 6, r.right - 1);
    var y = (r.top + r.bottom) / 2;
    var front = document.elementFromPoint(x, y);
    if (front === null || !(front === t.hit || t.hit.contains(front))) {
      return { fail: a.tap[0] + " " + JSON.stringify(a.tap[1]) + " is covered at " + Math.round(x) + "," + Math.round(y) +
        " by " + (front === null ? "nothing" : front.tagName.toLowerCase() + "." + String(front.className)) };
    }
    return { at: [x, y] };
  }
  if (a.clickWith !== undefined) {
    var cw = matching(a.clickWith[0]);
    if (cw.hit === undefined) return { fail: missed(a.clickWith[0], undefined, cw.nodes) };
    cw.hit.scrollIntoView({ block: "nearest", inline: "nearest" });
    var cwr = cw.hit.getBoundingClientRect();
    var cwx = Math.min(cwr.left + 6, cwr.right - 1);
    var cwy = (cwr.top + cwr.bottom) / 2;
    var cwFront = document.elementFromPoint(cwx, cwy);
    if (cwFront === null || !(cwFront === cw.hit || cw.hit.contains(cwFront))) {
      return { fail: a.clickWith[0] + " is covered at " + Math.round(cwx) + "," + Math.round(cwy) +
        " by " + (cwFront === null ? "nothing" : cwFront.tagName.toLowerCase() + "." + String(cwFront.className)) };
    }
    return { at: [cwx, cwy], modifiers: a.clickWith[1] };
  }
  if (a.context !== undefined) {
    var cx = matching(a.context[0], a.context[1]);
    if (cx.hit === undefined) return { fail: missed(a.context[0], a.context[1], cx.nodes) };
    cx.hit.scrollIntoView({ block: "nearest", inline: "nearest" });
    var cr = cx.hit.getBoundingClientRect();
    var cxx = Math.min(cr.left + 6, cr.right - 1);
    var cxy = (cr.top + cr.bottom) / 2;
    var cfront = document.elementFromPoint(cxx, cxy);
    if (cfront === null || !(cfront === cx.hit || cx.hit.contains(cfront))) {
      return { fail: a.context[0] + " " + JSON.stringify(a.context[1]) + " is covered at " + Math.round(cxx) + "," + Math.round(cxy) +
        " by " + (cfront === null ? "nothing" : cfront.tagName.toLowerCase() + "." + String(cfront.className)) };
    }
    return { context: [cxx, cxy] };
  }
  if (a.doubleClick !== undefined || a.nativeDoubleClick !== undefined || a.doubleTap !== undefined) {
    var dd = a.doubleClick !== undefined ? a.doubleClick : a.nativeDoubleClick !== undefined ? a.nativeDoubleClick : a.doubleTap;
    var dm = matching(dd[0], dd[1] === null ? undefined : dd[1]);
    if (dm.hit === undefined) return { fail: missed(dd[0], dd[1] === null ? undefined : dd[1], dm.nodes) };
    dm.hit.scrollIntoView({ block: "nearest", inline: "nearest" });
    var dr = dm.hit.getBoundingClientRect();
    var ddx = Math.min(dr.left + 6, dr.right - 1);
    var ddy = (dr.top + dr.bottom) / 2;
    var dfront = document.elementFromPoint(ddx, ddy);
    if (dfront === null || !(dfront === dm.hit || dm.hit.contains(dfront))) {
      return { fail: dd[0] + " " + JSON.stringify(dd[1]) + " is covered at " + Math.round(ddx) + "," + Math.round(ddy) +
        " by " + (dfront === null ? "nothing" : dfront.tagName.toLowerCase() + "." + String(dfront.className)) };
    }
    if (a.nativeDoubleClick !== undefined) return { nativeDouble: [ddx, ddy] };
    return a.doubleClick !== undefined ? { doubleClick: [ddx, ddy, dd[2]] } : { doubleTap: [ddx, ddy] };
  }
  if (a.hold !== undefined) {
    var hm = matching(a.hold[0]);
    if (hm.hit === undefined) return { fail: missed(a.hold[0], undefined, hm.nodes) };
    var hr = hm.hit.getBoundingClientRect();
    var hx = (hr.left + hr.right) / 2;
    var hy = (hr.top + hr.bottom) / 2;
    var hfront = document.elementFromPoint(hx, hy);
    if (hfront === null || !(hfront === hm.hit || hm.hit.contains(hfront))) {
      return { fail: a.hold[0] + " is covered at " + Math.round(hx) + "," + Math.round(hy) + " by " + (hfront === null ? "nothing" : hfront.tagName.toLowerCase() + "." + String(hfront.className)) };
    }
    return { hold: [hx, hy, a.hold[1]] };
  }
  if (a.swipe !== undefined) {
    var sw = matching(a.swipe[0]);
    if (sw.hit === undefined) return { fail: missed(a.swipe[0], undefined, sw.nodes) };
    var sr = sw.hit.getBoundingClientRect();
    var sx = sr.left + Math.min(6, sr.width / 2);
    var sy = (sr.top + sr.bottom) / 2;
    var sfront = document.elementFromPoint(sx, sy);
    if (sfront !== sw.hit) {
      return { fail: a.swipe[0] + " is covered at " + Math.round(sx) + "," + Math.round(sy) + " by " + (sfront === null ? "nothing" : sfront.tagName.toLowerCase() + "." + String(sfront.className)) };
    }
    return { swipe: [sx, sy, a.swipe[1], a.swipe[2]] };
  }
  if (a.reveal !== undefined) {
    var v = matching(a.reveal[0], a.reveal[1]);
    if (v.hit === undefined) return { fail: missed(a.reveal[0], a.reveal[1], v.nodes) };
    v.hit.scrollIntoView({ block: "start" });
    return { ok: true };
  }
  if (a.raise !== undefined) {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error(a.raise), message: "Uncaught Error: " + a.raise }));
    return { ok: true };
  }
  if (a.hit44 !== undefined) {
    var HIT_MIN = 44;
    function nameOf(node) {
      var tag = node.tagName.toLowerCase();
      if (node.classList.length > 0) return tag + "." + node.classList[0];
      if (node.id !== "") return tag + "#" + node.id;
      return tag;
    }
    function sameBox(p, q) {
      return p.left === q.left && p.top === q.top && p.right === q.right && p.bottom === q.bottom;
    }
    function clippedByAncestors(box, el) {
      var out = { box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, by: null };
      holdersOf(el).filter(function (up) { return up !== document.body; }).forEach(function (up) {
        var next = clipped(out.box, up);
        if (out.by === null && !sameBox(next, out.box)) out.by = up;
        out.box = next;
      });
      return out;
    }
    function translationOf(s, what) {
      var bad = null;
      var shift = { tx: 0, ty: 0 };
      if (s.transform !== "none") {
        var m = /^matrix\(([^)]*)\)$/.exec(s.transform);
        if (m === null) {
          bad = s.transform;
        } else {
          var n = m[1].split(",").map(function (part) { return parseFloat(part); });
          if (n.length !== 6 || !n.every(isFinite)) throw new Error("hit44: " + what + " has a transform that cannot be read: " + s.transform);
          if (n[0] === 1 && n[1] === 0 && n[2] === 0 && n[3] === 1) shift = { tx: n[4], ty: n[5] };
          else bad = s.transform;
        }
      }
      if (bad === null && s.scale !== "none") bad = "scale: " + s.scale;
      if (bad === null && s.rotate !== "none") bad = "rotate: " + s.rotate;
      if (bad === null && s.zoom !== undefined && s.zoom !== "1" && s.zoom !== "normal") bad = "zoom: " + s.zoom;
      return bad === null ? shift : { bad: bad };
    }
    function requireTranslationChain(el) {
      for (var node = el; node !== null; node = node.parentElement) {
        var t = translationOf(getComputedStyle(node), nameOf(node));
        if (t.bad !== undefined) throw new Error("hit44: " + nameOf(node) + " has a transform (" + t.bad + ") that changes the size of " + el.tagName.toLowerCase() + "'s pseudo-elements; their computed boxes do not show it");
        if (node === document.documentElement) return;
      }
    }
    var targets = [];
    var unmatched = [];
    a.hit44.forEach(function (selector) {
      var found = Array.prototype.slice.call(document.querySelectorAll(selector)).filter(function (el) {
        return el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
      }).map(function (el) {
        var raw = el.getBoundingClientRect();
        var c = clippedByAncestors(raw, el);
        return { el: el, raw: raw, box: c.box, by: c.by };
      }).filter(function (t) {
        if (t.by === null) return true;
        if (a.whole === true) return false;
        return t.box.right > t.box.left && t.box.bottom > t.box.top;
      });
      if (found.length === 0) unmatched.push(selector);
      found.forEach(function (t) {
        targets.push({ selector: selector, el: t.el, raw: t.raw, box: t.box, by: t.by });
      });
    });
    if (unmatched.length > 0) return { fail: "no visible element matches " + unmatched.join(", ") + ", so no hit area was measured" };
    function paddingBox(node) {
      var r = node.getBoundingClientRect();
      var s = getComputedStyle(node);
      return {
        left: r.left + parseFloat(s.borderLeftWidth),
        top: r.top + parseFloat(s.borderTopWidth),
        right: r.right - parseFloat(s.borderRightWidth),
        bottom: r.bottom - parseFloat(s.borderBottomWidth),
      };
    }
    function clips(node) {
      var s = getComputedStyle(node);
      return { x: s.overflowX !== "visible", y: s.overflowY !== "visible" };
    }
    function clipped(box, node) {
      var c = clips(node);
      if (!c.x && !c.y) return box;
      var p = paddingBox(node);
      return {
        left: c.x ? Math.max(box.left, p.left) : box.left,
        top: c.y ? Math.max(box.top, p.top) : box.top,
        right: c.x ? Math.min(box.right, p.right) : box.right,
        bottom: c.y ? Math.min(box.bottom, p.bottom) : box.bottom,
      };
    }
    function candidates(t) {
      var el = t.el;
      var box = t.box;
      var list = [box];
      var own = getComputedStyle(el);
      if (own.position === "static") return list;
      var originX = t.raw.left + parseFloat(own.borderLeftWidth);
      var originY = t.raw.top + parseFloat(own.borderTopWidth);
      var chainChecked = false;
      ["::before", "::after"].forEach(function (which) {
        var ps = getComputedStyle(el, which);
        if (ps.content === "none" || ps.content === "normal" || ps.display === "none" || ps.position !== "absolute" || ps.pointerEvents === "none" || ps.visibility !== "visible") return;
        var tag = el.tagName.toLowerCase();
        var shift = translationOf(ps, which + " of " + tag);
        if (shift.bad !== undefined) throw new Error("hit44: " + which + " of " + tag + " has a transform (" + shift.bad + "), which its computed box does not show");
        if (!chainChecked) {
          requireTranslationChain(el);
          chainChecked = true;
        }
        var outer = ps.boxSizing === "border-box" ? 0 : parseFloat(ps.paddingLeft) + parseFloat(ps.paddingRight) + parseFloat(ps.borderLeftWidth) + parseFloat(ps.borderRightWidth);
        var outerY = ps.boxSizing === "border-box" ? 0 : parseFloat(ps.paddingTop) + parseFloat(ps.paddingBottom) + parseFloat(ps.borderTopWidth) + parseFloat(ps.borderBottomWidth);
        var left = originX + parseFloat(ps.left) + parseFloat(ps.marginLeft) + shift.tx;
        var top = originY + parseFloat(ps.top) + parseFloat(ps.marginTop) + shift.ty;
        var w = parseFloat(ps.width) + outer;
        var h = parseFloat(ps.height) + outerY;
        if (![left, top, w, h].every(isFinite)) throw new Error("hit44: " + which + " of " + tag + " has no resolved box: left " + ps.left + " top " + ps.top + " width " + ps.width + " height " + ps.height);
        var pb = clippedByAncestors(clipped({ left: left, top: top, right: left + w, bottom: top + h }, el), el).box;
        if (pb.right <= pb.left || pb.bottom <= pb.top) return;
        if (pb.left > box.right || pb.right < box.left || pb.top > box.bottom || pb.bottom < box.top) return;
        list.push(pb);
      });
      return list;
    }
    function measure(r) {
      return { w: Math.round((r.right - r.left) * 10) / 10, h: Math.round((r.bottom - r.top) * 10) / 10 };
    }
    function fits(s) {
      return s.w >= HIT_MIN - 0.01 && s.h >= HIT_MIN - 0.01;
    }
    function labelOf(t) {
      var label = t.el.textContent.trim() || t.el.getAttribute("aria-label") || "";
      return t.selector + " " + JSON.stringify(label.slice(0, 40));
    }
    function listed(items, line) {
      return items.slice(0, 6).map(line).join("; ") + (items.length > 6 ? "; and " + (items.length - 6) + " more" : "");
    }
    var chosen = targets.map(function (t) {
      var boxes = candidates(t);
      var passing = boxes.filter(function (r) { return fits(measure(r)); })[0];
      var best = boxes.reduce(function (p, q) {
        var mp = measure(p);
        var mq = measure(q);
        return mq.w * mq.h > mp.w * mp.h ? q : p;
      });
      var area = boxes.reduce(function (p, q) {
        return { left: Math.min(p.left, q.left), top: Math.min(p.top, q.top), right: Math.max(p.right, q.right), bottom: Math.max(p.bottom, q.bottom) };
      });
      return { t: t, rect: passing === undefined ? best : passing, area: area, fits: passing !== undefined };
    });
    var small = chosen.filter(function (c) { return !c.fits; }).map(function (c) {
      var m = measure(c.rect);
      return { t: c.t, w: m.w, h: m.h };
    });
    if (small.length > 0) {
      return { fail: listed(small, function (m) {
        var note = m.t.by === null ? "" : " (clipped by " + nameOf(m.t.by) + ")";
        return labelOf(m.t) + " has a hit area of " + m.w + "x" + m.h + " px, under " + HIT_MIN + "x" + HIT_MIN + note;
      }) };
    }
    var overlaps = [];
    chosen.forEach(function (p, i) {
      chosen.slice(i + 1).forEach(function (q) {
        if (p.t.el.contains(q.t.el) || q.t.el.contains(p.t.el)) return;
        var ox = Math.min(p.area.right, q.area.right) - Math.max(p.area.left, q.area.left);
        var oy = Math.min(p.area.bottom, q.area.bottom) - Math.max(p.area.top, q.area.top);
        if (ox > 0.5 && oy > 0.5) overlaps.push({ p: p.t, q: q.t, w: Math.round(ox * 10) / 10, h: Math.round(oy * 10) / 10 });
      });
    });
    if (overlaps.length > 0) {
      return { fail: listed(overlaps, function (o) {
        return labelOf(o.p) + " and " + labelOf(o.q) + " have hit areas that overlap by " + o.w + "x" + o.h + " px";
      }) };
    }
    return { ok: true };
  }
  function lastMenu() {
    var sent = window.__PROBE_MENUS__;
    return sent.length === 0 ? null : sent[sent.length - 1];
  }
  function menuLines(menu) {
    var out = [];
    menu.sections.forEach(function (s) {
      if (s.title !== null) out.push("group " + s.title);
      s.rows.forEach(function (r) {
        out.push(r.checked ? r.title + " ✓" : r.title);
      });
    });
    return out;
  }
  if (a.htmlMenu !== undefined) {
    var hmOpen = Array.prototype.slice.call(document.querySelectorAll('[role="menu"]')).filter(onScreen);
    if (hmOpen.length !== 1) return { fail: hmOpen.length + " HTML menus are open, not one with " + JSON.stringify(a.htmlMenu) };
    var hmLines = Array.prototype.map.call(hmOpen[0].querySelectorAll('[role="group"][aria-label], [role^="menuitem"]'), function (el) {
      if (el.getAttribute("role") === "group") return "group " + el.getAttribute("aria-label");
      return el.getAttribute("aria-checked") === "true" ? el.textContent.trim() + " ✓" : el.textContent.trim();
    });
    if (JSON.stringify(hmLines) !== JSON.stringify(a.htmlMenu)) return { fail: "the HTML menu shows " + JSON.stringify(hmLines) + ", not exactly " + JSON.stringify(a.htmlMenu) };
    return { ok: true };
  }
  if (a.alerted !== undefined) {
    var alertsSent = window.__PROBE_ALERTS__;
    if (!Array.isArray(alertsSent)) return { fail: "the probe recorded no alert_ask list" };
    var alertLines = alertsSent.map(function (x) { return [x.title, x.message]; });
    if (JSON.stringify(alertLines) !== JSON.stringify(a.alerted)) return { fail: "alert_ask sent " + JSON.stringify(alertLines) + ", not exactly " + JSON.stringify(a.alerted) };
    return { ok: true };
  }
  if (a.nativeMenu !== undefined) {
    var nm = lastMenu();
    if (nm === null) return { fail: "no menu_show was sent, so no native menu asked for " + JSON.stringify(a.nativeMenu) };
    var nmLines = menuLines(nm);
    if (a.byWidth !== undefined) {
      var nmWant = a.byWidth.filter(function (e) { return window.innerWidth >= e[0]; }).map(function (e) { return e[1]; }).pop();
      if (nmWant === undefined) return { fail: "no expected native menu for the width " + window.innerWidth };
      if (JSON.stringify(nmLines) !== JSON.stringify(nmWant)) return { fail: "menu_show sent " + JSON.stringify(nmLines) + " at width " + window.innerWidth + ", not exactly " + JSON.stringify(nmWant) };
    }
    var nmAt = 0;
    var nmMissing = a.nativeMenu.filter(function (want) {
      var at = nmLines.indexOf(want, nmAt);
      if (at < 0) return true;
      nmAt = at + 1;
      return false;
    });
    if (nmMissing.length > 0) return { fail: "menu_show sent " + JSON.stringify(nmLines) + ", without " + JSON.stringify(nmMissing) + " in order" };
    var nmLists = document.querySelectorAll(".plan-menu-list").length;
    if (nmLists > 0) return { fail: "a native menu was asked for, but the page also renders " + nmLists + " HTML .plan-menu-list" };
    var an = nm.anchor;
    if (!(an.width > 0 && an.height > 0 && an.x >= -0.5 && an.y >= -0.5 && an.x + an.width <= window.innerWidth + 0.5 && an.y + an.height <= window.innerHeight + 0.5)) {
      return { fail: "the native menu's anchor " + JSON.stringify(an) + " is not a box inside the " + window.innerWidth + "x" + window.innerHeight + " window" };
    }
    return { ok: true };
  }
  function emitTo(name, payload) {
    var heard = window.__PROBE_LISTENERS__ && window.__PROBE_LISTENERS__[name];
    if (!heard || heard.length === 0) return { fail: "the page listens to no " + name + " event" };
    heard.forEach(function (handler) {
      window["_" + handler]({ event: name, id: 0, payload: payload });
    });
    return { ok: true };
  }
  if (a.tabBar !== undefined) {
    var tbSent = window.__PROBE_TABBAR__;
    if (!Array.isArray(tbSent)) return { fail: "the probe recorded no tabbar_* list" };
    var tbInstalls = tbSent.filter(function (c) { return c.cmd === "tabbar_install"; });
    if (tbInstalls.length !== 1) return { fail: "tabbar_install was sent " + tbInstalls.length + " times, not once" };
    var tbTabs = JSON.stringify(tbInstalls[0].args.bar.tabs);
    if (tbTabs !== JSON.stringify(${JSON.stringify(PHONE_TABS)})) return { fail: "tabbar_install sent the tabs " + tbTabs + ", not exactly " + JSON.stringify(${JSON.stringify(PHONE_TABS)}) };
    var tbLast = tbSent[tbSent.length - 1];
    var tbState = tbLast.cmd === "tabbar_install" ? tbLast.args.bar.state : tbLast.args.state;
    if (tbState.selected !== a.tabBar.selected || tbState.hidden !== a.tabBar.hidden) {
      return { fail: "the last tab bar state sent is " + JSON.stringify(tbState) + " (" + tbLast.cmd + "), not selected " + a.tabBar.selected + " and hidden " + a.tabBar.hidden };
    }
    if (tbState.tint !== a.tabBar.tint) return { fail: "the tab bar tint " + JSON.stringify(tbState.tint) + " is not the theme's cyan " + a.tabBar.tint };
    if (a.tabBar.install !== null) {
      var tbAsked = tbInstalls[0].args.bar.state;
      var tbWant = a.tabBar.install;
      var tbExact = Object.keys(tbAsked).length === 3 && tbAsked.selected === tbWant.selected && tbAsked.hidden === tbWant.hidden && tbAsked.tint === tbWant.tint;
      if (!tbExact) return { fail: "tabbar_install asked " + JSON.stringify(tbAsked) + ", not exactly " + JSON.stringify(tbWant) };
    }
    return { ok: true };
  }
  if (a.pickTab !== undefined) return emitTo("tabbar-picked", { id: a.pickTab[0], again: a.pickTab[1] });
  if (a.barGeometry !== undefined) return emitTo("tabbar-geometry", { height: a.barGeometry });
  if (a.insetBy !== undefined) {
    var inApp = document.querySelector(".app.phone");
    var inMain = document.querySelector(".phone-main");
    if (inApp === null || inMain === null) return { fail: "no .app.phone and .phone-main to measure the tab bar inset on" };
    var inPad = getComputedStyle(inApp).paddingBottom;
    if (inPad !== a.insetBy + "px") return { fail: ".app.phone has padding-bottom " + inPad + ", not " + a.insetBy + "px" };
    var inBottom = inMain.getBoundingClientRect().bottom;
    if (inBottom > window.innerHeight - a.insetBy + 0.5) return { fail: ".phone-main ends at " + Math.round(inBottom * 10) / 10 + " px, under the " + a.insetBy + " px tab bar of the " + window.innerHeight + " px window" };
    return { ok: true };
  }
  if (a.placed !== undefined) {
    var plRaw = localStorage.getItem("webboard.place");
    if (plRaw === null) return { fail: "no webboard.place was written" };
    var plView = JSON.parse(plRaw).view;
    if (plView !== a.placed) return { fail: "webboard.place holds the view " + JSON.stringify(plView) + ", not " + JSON.stringify(a.placed) };
    return { ok: true };
  }
  if (a.stripClear !== undefined) {
    var scStrip = document.querySelector(".outline-strip");
    var scScroll = document.querySelector(".tl-scroll");
    if (scStrip === null || scScroll === null) return { fail: "no .outline-strip and .tl-scroll to check the strip's clearance on" };
    var scWas = scScroll.scrollLeft;
    var scMax = scScroll.scrollWidth - scScroll.clientWidth;
    if (scMax <= 0) return { fail: ".tl-scroll does not scroll horizontally, so nothing passes under the strip to check" };
    var scOut = [];
    var scFrame = function () { return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); }); };
    var scName = function (el) { return el.tagName.toLowerCase() + (typeof el.className === "string" && el.className !== "" ? "." + el.className.trim().split(/\s+/).join(".") : ""); };
    return [["the middle", Math.round(scMax / 2)], ["the far end", scMax]].reduce(function (p, at) {
      return p.then(function () {
        scScroll.scrollLeft = at[1];
        return scFrame().then(function () {
          var s = scStrip.getBoundingClientRect();
          var c = scScroll.getBoundingClientRect();
          if (c.left < s.right - 0.5) scOut.push("at " + at[0] + " the scroller starts at " + tenth(c.left) + " px, inside the strip that ends at " + tenth(s.right) + " px");
          var x = (s.left + s.right) / 2;
          var under = Array.from({ length: 24 }, function (_, i) { return s.top + ((i + 0.5) * s.height) / 24; })
            .map(function (y) { return [y, document.elementsFromPoint(x, y).filter(function (h) { return scScroll.contains(h); })[0]]; })
            .filter(function (hit) { return hit[1] !== undefined; });
          if (under.length > 0) scOut.push("at " + at[0] + " " + under.length + " of 24 points down the strip's centre hit the scroller, first " + scName(under[0][1]) + " at y " + Math.round(under[0][0]));
        });
      });
    }, Promise.resolve()).then(function () {
      scScroll.scrollLeft = scWas;
      return scFrame().then(function () { return scOut.length === 0 ? { ok: true } : { fail: scOut.join("; ") }; });
    });
  }
  if (a.scrolledTo !== undefined) {
    var stEl = document.querySelector(a.scrolledTo[0]);
    if (stEl === null) return { fail: "no " + a.scrolledTo[0] + " to read the scroll of" };
    if (a.scrolledTo[1] === "down") {
      if (stEl.scrollTop > 0) return { ok: true };
      return { fail: a.scrolledTo[0] + " is at scrollTop " + stEl.scrollTop + ", not scrolled down" };
    }
    if (a.scrolledTo[1] !== "top") throw new Error("scrolledTo: no place " + a.scrolledTo[1]);
    var stBegun = performance.now();
    return new Promise(function (resolve) {
      (function poll() {
        if (stEl.scrollTop <= 0.5) return resolve({ ok: true });
        if (performance.now() - stBegun < ${LOAD_MS}) return setTimeout(poll, 25);
        resolve({ fail: a.scrolledTo[0] + " is still at scrollTop " + stEl.scrollTop + " after " + ${LOAD_MS} + " ms, not back at the top" });
      })();
    });
  }
  if (a.choose !== undefined) {
    var cm = lastMenu();
    if (cm === null) return { fail: "no menu_show was sent to choose " + JSON.stringify(a.choose) + " from" };
    var cmRow = cm.sections.reduce(function (found, s) {
      return found !== null ? found : s.rows.filter(function (r) { return r.title === a.choose; })[0] || null;
    }, null);
    if (cmRow === null) return { fail: "the native menu has no row " + JSON.stringify(a.choose) + " (has " + JSON.stringify(menuLines(cm)) + ")" };
    var cmHeard = window.__PROBE_LISTENERS__;
    if (!cmHeard["menu-ended"] || !cmHeard["menu-chosen"]) return { fail: "the page listens to no menu-ended or menu-chosen event" };
    [["menu-ended", { token: cm.token }], ["menu-chosen", { token: cm.token, id: cmRow.id }]].forEach(function (ev) {
      cmHeard[ev[0]].forEach(function (handler) {
        window["_" + handler]({ event: ev[0], id: 0, payload: ev[1] });
      });
    });
    return { ok: true };
  }
  if (a.expect !== undefined) {
    var e = matching(a.expect[0], a.expect[1]);
    if (e.hit === undefined) return { fail: missed(a.expect[0], a.expect[1], e.nodes) };
    return { ok: true };
  }
  if (a.none !== undefined) {
    var z = matching(a.none[0], a.none[1]);
    if (z.hit !== undefined) return { fail: a.none[0] + " " + JSON.stringify(a.none[1]) + " is there and should not be" };
    return { ok: true };
  }
  if (a.count !== undefined) {
    var n = document.querySelectorAll(a.count[0]).length;
    if (n !== a.count[1]) return { fail: a.count[0] + " matches " + n + " elements, not " + a.count[1] };
    return { ok: true };
  }
  if (a.atMost !== undefined) {
    var many = document.querySelectorAll(a.atMost[0]).length;
    if (many < 1 || many > a.atMost[1]) return { fail: a.atMost[0] + " matches " + many + " elements, not 1 to " + a.atMost[1] };
    return { ok: true };
  }
  function onScreen(el) {
    var r = el.getBoundingClientRect();
    return (r.width > 0 || r.height > 0) && getComputedStyle(el).visibility !== "hidden";
  }
  if (a.shown !== undefined) {
    var seen = Array.prototype.slice.call(document.querySelectorAll(a.shown[0])).filter(onScreen).length;
    if (seen !== a.shown[1]) return { fail: a.shown[0] + " shows " + seen + " elements on screen, not " + a.shown[1] };
    return { ok: true };
  }
  if (a.chart !== undefined) {
    var chartScroll = document.querySelector(".tl-scroll");
    var chartGrid = document.querySelector(".tl-grid");
    if (chartScroll === null || chartGrid === null) return { fail: "no .tl-scroll and .tl-grid to measure the chart between" };
    var chartW = chartScroll.getBoundingClientRect().width - chartGrid.getBoundingClientRect().width;
    if (chartW < a.chart - 0.5) return { fail: "the chart beside the outline is " + Math.round(chartW * 10) / 10 + " px wide, under " + a.chart };
    return { ok: true };
  }
  if (a.aligned !== undefined) {
    var alRows = Array.prototype.slice.call(document.querySelectorAll(".tl-row[data-row]"));
    var alLines = Array.prototype.slice.call(document.querySelectorAll(".tl-rowline"));
    if (alRows.length === 0) return { fail: "no .tl-row to align with the chart" };
    if (alRows.length !== alLines.length) return { fail: alRows.length + " .tl-row against " + alLines.length + " .tl-rowline" };
    if (a.aligned !== true && a.aligned !== "chart") throw new Error("aligned: no mode " + JSON.stringify(a.aligned));
    var alGrid = a.aligned === true;
    var alChecked = 0;
    for (var ai = 0; ai < alRows.length; ai++) {
      var alId = alRows[ai].getAttribute("data-row");
      var alRow = alRows[ai].getBoundingClientRect();
      var alLine = alLines[ai].getBoundingClientRect();
      if (alGrid && Math.abs(alRow.top - alLine.top) > 0.5) return { fail: "row " + alId + " has its top at " + Math.round(alRow.top * 10) / 10 + " px, its chart row at " + Math.round(alLine.top * 10) / 10 + " px" };
      var alMarks = Array.prototype.slice.call(document.querySelectorAll('[data-bar="' + alId + '"], [data-gbar="' + alId + '"], [data-group-label="' + alId + '"]'));
      for (var am = 0; am < alMarks.length; am++) {
        var alBox = alMarks[am].getBoundingClientRect();
        if (alBox.top < alLine.top - 0.5 || alBox.bottom > alLine.bottom + 0.5) {
          var alWhat = alMarks[am].hasAttribute("data-bar") ? "bar" : alMarks[am].hasAttribute("data-gbar") ? "group bar" : "group label";
          return { fail: "the " + alWhat + " of row " + alId + " spans " + Math.round(alBox.top * 10) / 10 + ".." + Math.round(alBox.bottom * 10) / 10 + " px, outside its chart row " + Math.round(alLine.top * 10) / 10 + ".." + Math.round(alLine.bottom * 10) / 10 };
        }
      }
      if (alMarks.length > 0) alChecked++;
    }
    if (alChecked === 0) return { fail: "none of the " + alRows.length + " rows has a bar to align" };
    return { ok: true };
  }
  if (a.width !== undefined) {
    var wide = Array.prototype.slice.call(document.querySelectorAll(a.width[0])).filter(onScreen)[0];
    if (wide === undefined) return { fail: "no " + a.width[0] + " on screen to measure" };
    var ww = wide.getBoundingClientRect().width;
    if (ww < a.width[1] - 0.5 || ww > a.width[2] + 0.5) return { fail: a.width[0] + " is " + Math.round(ww * 10) / 10 + " px wide, not " + a.width[1] + ".." + a.width[2] };
    return { ok: true };
  }
  if (a.height !== undefined) {
    var high = Array.prototype.slice.call(document.querySelectorAll(a.height[0])).filter(onScreen)[0];
    if (high === undefined) return { fail: "no " + a.height[0] + " on screen to measure" };
    var hh = high.getBoundingClientRect().height;
    if (hh < a.height[1] - 0.5 || hh > a.height[2] + 0.5) return { fail: a.height[0] + " is " + Math.round(hh * 10) / 10 + " px high, not " + a.height[1] + ".." + a.height[2] };
    return { ok: true };
  }
  if (a.peopleKeepHeight !== undefined) {
    var keepCards = Array.prototype.slice.call(document.querySelectorAll(a.peopleKeepHeight[0])).filter(onScreen);
    if (keepCards.length < a.peopleKeepHeight[1]) return { fail: "only " + keepCards.length + " " + a.peopleKeepHeight[0] + " on screen, not " + a.peopleKeepHeight[1] };
    for (var kc = 0; kc < keepCards.length; kc++) {
      var keepPeople = keepCards[kc].querySelector(".card-people");
      if (keepPeople === null) return { fail: a.peopleKeepHeight[0] + " #" + kc + " has no .card-people" };
      var keepWith = keepCards[kc].getBoundingClientRect().height;
      var keepDisplay = keepPeople.style.display;
      keepPeople.style.display = "none";
      var keepWithout = keepCards[kc].getBoundingClientRect().height;
      keepPeople.style.display = keepDisplay;
      if (Math.abs(keepWith - keepWithout) > 0.5) return { fail: "card " + keepCards[kc].getAttribute("data-card") + " is " + tenth(keepWith) + " px high with its avatars and " + tenth(keepWithout) + " px without them" };
    }
    return { ok: true };
  }
  if (a.heightShare !== undefined) {
    var tall = Array.prototype.slice.call(document.querySelectorAll(a.heightShare[0])).filter(onScreen)[0];
    if (tall === undefined) return { fail: "no " + a.heightShare[0] + " on screen to measure" };
    var share = (tall.getBoundingClientRect().height / window.innerHeight) * 100;
    if (share < a.heightShare[1] || share > a.heightShare[2]) return { fail: a.heightShare[0] + " is " + Math.round(share * 10) / 10 + " % of the window's height, not " + a.heightShare[1] + ".." + a.heightShare[2] + " %" };
    return { ok: true };
  }
  function cardRects() {
    return Array.prototype.slice.call(document.querySelectorAll("[data-card]")).map(function (el) {
      var r = el.getBoundingClientRect();
      return [el.getAttribute("data-card"), r.left, r.top, r.width, r.height].join(" ");
    });
  }
  if (a.dragAim !== undefined) {
    var dragged = document.querySelector(a.dragAim[0]);
    var onto = document.querySelector(a.dragAim[1]);
    if (dragged === null || onto === null) return { fail: "no " + (dragged === null ? a.dragAim[0] : a.dragAim[1]) + " to drag" };
    onto.scrollIntoView({ block: "nearest", inline: "nearest" });
    window.__probeCards = cardRects();
    var ontoRect = onto.getBoundingClientRect();
    var carried = new DataTransfer();
    var aimed = { bubbles: true, cancelable: true, dataTransfer: carried, clientX: (ontoRect.left + ontoRect.right) / 2, clientY: ontoRect.top + ontoRect.height / 4 };
    dragged.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: carried }));
    onto.dispatchEvent(new DragEvent("dragover", aimed));
    return { ok: true };
  }
  if (a.cardHold !== undefined) {
    var heldCard = document.querySelector(a.cardHold[0]);
    var heldOnto = document.querySelector(a.cardHold[1]);
    if (heldCard === null || heldOnto === null) return { fail: "no " + (heldCard === null ? a.cardHold[0] : a.cardHold[1]) + " to hold and drag" };
    window.__probeCards = cardRects();
    var heldRect = heldCard.getBoundingClientRect();
    var landRect = heldOnto.getBoundingClientRect();
    var touchAt = function (type, y) {
      heldCard.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 77, button: type === "pointermove" ? -1 : 0, clientX: (heldRect.left + heldRect.right) / 2, clientY: y }));
    };
    touchAt("pointerdown", (heldRect.top + heldRect.bottom) / 2);
    var HOLD_MS = 3000;
    var heldFrom = performance.now();
    return new Promise(function (resolve) {
      function lifted() {
        if (heldCard.classList.contains("lifted")) {
          touchAt("pointermove", landRect.top + landRect.height / 4);
          resolve({ ok: true });
          return;
        }
        if (performance.now() - heldFrom > HOLD_MS) {
          resolve({ fail: a.cardHold[0] + " did not lift within " + HOLD_MS + " ms of a hold" });
          return;
        }
        requestAnimationFrame(lifted);
      }
      lifted();
    });
  }
  function rowRects() {
    return Array.prototype.slice.call(document.querySelectorAll("[data-lrow]")).map(function (el) {
      var r = el.getBoundingClientRect();
      return [el.getAttribute("data-lrow"), r.left, r.top, r.width, r.height].join(" ");
    });
  }
  if (a.rowDrag !== undefined) {
    var gripAt = document.querySelector(a.rowDrag[0] + " .row-grip");
    var rowOnto = document.querySelector(a.rowDrag[1]);
    if (gripAt === null || rowOnto === null) return { fail: "no " + (gripAt === null ? a.rowDrag[0] + " .row-grip" : a.rowDrag[1]) + " to drag" };
    var gripRect = gripAt.getBoundingClientRect();
    var ontoRow = rowOnto.getBoundingClientRect();
    var gripX = (gripRect.left + gripRect.right) / 2;
    var gripY = (gripRect.top + gripRect.bottom) / 2;
    var gripFront = document.elementFromPoint(gripX, gripY);
    if (gripFront === null || !gripAt.contains(gripFront)) return { fail: "the handle of " + a.rowDrag[0] + " is covered at " + Math.round(gripX) + "," + Math.round(gripY) };
    window.__probeRows = rowRects();
    return { rowDrag: { from: [gripX, gripY], to: [gripX, ontoRow.top + ontoRow.height / 4], by: a.rowDrag[2] } };
  }
  if (a.rowLifted !== undefined) {
    var ROW_HOLD_MS = 3000;
    var rowFrom = performance.now();
    return new Promise(function (resolve) {
      function rowUp() {
        if (document.querySelector(".row-lifted") !== null) resolve({ ok: true });
        else if (performance.now() - rowFrom > ROW_HOLD_MS) resolve({ fail: "no row lifted within " + ROW_HOLD_MS + " ms" });
        else requestAnimationFrame(rowUp);
      }
      rowUp();
    });
  }
  if (a.rowsStill !== undefined) {
    if (window.__probeRows === undefined) return { fail: "rowsStill: no rowDrag came before" };
    var movedRows = rowRects().filter(function (now, n) { return now !== window.__probeRows[n]; });
    return movedRows.length === 0 ? { ok: true } : { fail: movedRows.length + " rows moved while a row is dragged: " + movedRows.slice(0, 4).join(" | ") };
  }
  if (a.centreOnEdge !== undefined) {
    var edgeLine = document.querySelector(a.centreOnEdge[0]);
    var edgeRow = document.querySelector(a.centreOnEdge[1]);
    if (edgeLine === null || edgeRow === null) return { fail: "no " + (edgeLine === null ? a.centreOnEdge[0] : a.centreOnEdge[1]) + " to compare" };
    var edgeRect = edgeLine.getBoundingClientRect();
    var edgeOff = (edgeRect.top + edgeRect.bottom) / 2 - edgeRow.getBoundingClientRect().top;
    return Math.abs(edgeOff) <= 0.5 ? { ok: true } : { fail: a.centreOnEdge[0] + " has its centre " + Math.round(edgeOff * 10) / 10 + " px from the top edge of " + a.centreOnEdge[1] };
  }
  if (a.cardsStill !== undefined) {
    if (window.__probeCards === undefined) return { fail: "cardsStill: no dragAim or cardHold came before" };
    var movedCards = cardRects().filter(function (now, n) { return now !== window.__probeCards[n]; });
    return movedCards.length === 0 ? { ok: true } : { fail: movedCards.length + " cards moved while the insertion line shows: " + movedCards.slice(0, 4).join(" | ") };
  }
  if (a.relabel !== undefined) {
    var relabelled = document.querySelectorAll(a.relabel[0]);
    if (relabelled.length !== 1) return { fail: a.relabel[0] + " matches " + relabelled.length + " elements, not 1 to relabel" };
    relabelled[0].textContent = a.relabel[1];
    return { ok: true };
  }
  if (a.fill !== undefined) {
    var field = document.querySelector(a.fill[0]);
    if (!(field instanceof HTMLInputElement)) return { fail: "no " + a.fill[0] + " input to fill" };
    var setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (setValue === undefined || setValue.set === undefined) throw new Error("fill: HTMLInputElement has no value setter");
    field.focus();
    setValue.set.call(field, a.fill[1]);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    if (field.value !== a.fill[1]) return { fail: a.fill[0] + " holds " + JSON.stringify(field.value) + " after filling " + JSON.stringify(a.fill[1]) };
    return { ok: true };
  }
  if (a.paste !== undefined) {
    var pasteInto = document.querySelector(a.paste[0]);
    if (!(pasteInto instanceof HTMLInputElement)) return { fail: "no " + a.paste[0] + " input to paste into" };
    pasteInto.focus();
    var clip = new DataTransfer();
    clip.setData("text/plain", a.paste[1]);
    if (pasteInto.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clip, bubbles: true, cancelable: true }))) return { fail: a.paste[0] + " left the pasted text to the browser, which pastes nothing for a made-up event" };
    return { ok: true };
  }
  if (a.focus !== undefined) {
    var focused = document.querySelector(a.focus);
    if (!(focused instanceof HTMLElement)) return { fail: "no " + a.focus + " to focus" };
    focused.focus();
    if (document.activeElement !== focused) return { fail: a.focus + " did not take focus" };
    return { ok: true };
  }
  if (a.focusOn !== undefined) {
    var holder = document.activeElement;
    if (!(holder instanceof Element) || !holder.matches(a.focusOn)) return { fail: "focus is on " + (holder instanceof Element ? holder.outerHTML.slice(0, 120) : "nothing") + ", not " + a.focusOn };
    return { ok: true };
  }
  if (a.edgeAt !== undefined) {
    var edged = Array.prototype.slice.call(document.querySelectorAll(a.edgeAt[0])).filter(onScreen)[0];
    if (edged === undefined) return { fail: "no " + a.edgeAt[0] + " on screen to measure" };
    var edgeWant = a.edgeAt[2] === "window" ? window.innerWidth : a.edgeAt[2];
    var edgeGot = edged.getBoundingClientRect()[a.edgeAt[1]];
    if (typeof edgeGot !== "number") return { fail: "a box has no " + a.edgeAt[1] + " edge" };
    if (Math.abs(edgeGot - edgeWant) > 0.5) return { fail: a.edgeAt[0] + " has its " + a.edgeAt[1] + " edge at " + Math.round(edgeGot * 10) / 10 + " px, not " + edgeWant };
    return { ok: true };
  }
  function firstShown(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector)).filter(onScreen)[0];
  }
  function boxOf(el) {
    var r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  function tenth(n) {
    return Math.round(n * 10) / 10;
  }
  if (a.still !== undefined) {
    var ending = document.getAnimations().filter(function (an) { return an.effect === null || an.effect.getComputedTiming().iterations !== Infinity; });
    return Promise.all(ending.map(function (an) { return an.finished.catch(function () { return null; }); })).then(function () {
      return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(function () { r({ ok: true }); }); }); });
    });
  }
  if (a.paged !== undefined) {
    var pagerEl = firstShown(".board-pages");
    var stepBar = firstShown(".step-bar");
    if (pagerEl === undefined || stepBar === undefined) return { fail: "no " + (pagerEl === undefined ? ".board-pages" : ".step-bar") + " on screen to page" };
    var pagedKey = a.paged[0];
    var pageEl = pagerEl.querySelector('.board-page[data-page="' + pagedKey + '"]');
    var pageTab = stepBar.querySelector('.step-tab[data-page="' + pagedKey + '"]');
    if (pageEl === null || pageTab === null) return { fail: "no " + (pageEl === null ? "page" : "tab") + " " + JSON.stringify(pagedKey) + " on the Board" };
    var PAGED_MS = 3000;
    var STEADY_FRAMES = 6;
    var pagedFrom = performance.now();
    return new Promise(function (resolve) {
      var lastAt = [pagerEl.scrollLeft, stepBar.scrollLeft];
      var steady = 0;
      function judgePaged() {
        var pr = pagerEl.getBoundingClientRect();
        var gr = pageEl.getBoundingClientRect();
        if (Math.abs(gr.left - pr.left) > 1) return { fail: "the pager sits at scrollLeft " + tenth(pagerEl.scrollLeft) + ", " + tenth(gr.left - pr.left) + " px from page " + JSON.stringify(pagedKey) };
        if (pageTab.getAttribute("aria-selected") !== "true") return { fail: "the tab of page " + JSON.stringify(pagedKey) + " is not selected" };
        var br = stepBar.getBoundingClientRect();
        var tr = pageTab.getBoundingClientRect();
        if (tr.left < br.left - 0.5 || tr.right > br.right + 0.5) return { fail: "the tab of page " + JSON.stringify(pagedKey) + " spans " + tenth(tr.left) + ".." + tenth(tr.right) + ", not wholly inside .step-bar " + tenth(br.left) + ".." + tenth(br.right) };
        if (a.paged[1] && stepBar.scrollLeft <= 0) return { fail: ".step-bar did not move: scrollLeft " + stepBar.scrollLeft };
        return { ok: true };
      }
      function frame() {
        var now = [pagerEl.scrollLeft, stepBar.scrollLeft];
        steady = now[0] === lastAt[0] && now[1] === lastAt[1] ? steady + 1 : 0;
        lastAt = now;
        if (steady >= STEADY_FRAMES) return resolve(judgePaged());
        if (performance.now() - pagedFrom > PAGED_MS) return resolve({ fail: "the pager or .step-bar was still scrolling after " + PAGED_MS + " ms" });
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  }
  if (a.keep !== undefined) {
    var keepEl = firstShown(a.keep);
    if (keepEl === undefined) return { fail: "no " + a.keep + " on screen to keep" };
    window.__probeKept = window.__probeKept || {};
    window.__probeKept[a.keep] = boxOf(keepEl);
    return { ok: true };
  }
  if (a.kept !== undefined) {
    var keptWas = (window.__probeKept || {})[a.kept];
    if (keptWas === undefined) return { fail: a.kept + " was never kept" };
    var keptEl = firstShown(a.kept);
    if (keptEl === undefined) return { fail: "no " + a.kept + " on screen to compare" };
    var keptNow = boxOf(keptEl);
    var keptMoved = ["left", "top", "right", "bottom"].filter(function (k) { return Math.abs(keptNow[k] - keptWas[k]) > 0.5; });
    if (keptMoved.length > 0) return { fail: a.kept + " moved: " + keptMoved.map(function (k) { return k + " " + tenth(keptWas[k]) + " -> " + tenth(keptNow[k]); }).join(", ") };
    return { ok: true };
  }
  if (a.meets !== undefined) {
    var meetA = firstShown(a.meets[0]);
    var meetB = firstShown(a.meets[2]);
    if (meetA === undefined || meetB === undefined) return { fail: "no " + (meetA === undefined ? a.meets[0] : a.meets[2]) + " on screen to measure" };
    var meetGot = meetA.getBoundingClientRect()[a.meets[1]];
    var meetWant = meetB.getBoundingClientRect()[a.meets[3]];
    if (Math.abs(meetGot - meetWant) > 0.5) return { fail: a.meets[0] + " has its " + a.meets[1] + " edge at " + tenth(meetGot) + " px, not at " + a.meets[2] + "'s " + a.meets[3] + " edge, " + tenth(meetWant) + " px" };
    return { ok: true };
  }
  if (a.trailsIn !== undefined) {
    var trEl = firstShown(a.trailsIn[0]);
    if (trEl === undefined) return { fail: "no " + a.trailsIn[0] + " on screen to measure" };
    var trBox = trEl.parentElement === null ? null : trEl.parentElement.closest(a.trailsIn[1]);
    if (trBox === null) return { fail: a.trailsIn[0] + " is not inside a " + a.trailsIn[1] };
    var trBefore = a.trailsIn[3] === null ? null : firstShown(a.trailsIn[3]);
    if (trBefore === undefined) return { fail: "no " + a.trailsIn[3] + " on screen to measure" };
    var trCss = getComputedStyle(trBox);
    var trWant = trBox.getBoundingClientRect().right - parseFloat(trCss.borderRightWidth) - parseFloat(trCss.paddingRight) - a.trailsIn[2];
    var trR = trEl.getBoundingClientRect();
    if (Math.abs(trR.right - trWant) > 1) return { fail: a.trailsIn[0] + " has its right edge at " + tenth(trR.right) + " px, not at its " + a.trailsIn[1] + "'s content edge less " + a.trailsIn[2] + " px, " + tenth(trWant) + " px" };
    if (trBefore === null) return { ok: true };
    var trPrev = trBefore.getBoundingClientRect().right;
    if (trR.left - trPrev <= 0.5) return { fail: a.trailsIn[0] + " touches " + a.trailsIn[3] + ": its left edge at " + tenth(trR.left) + " px, " + a.trailsIn[3] + "'s right edge at " + tenth(trPrev) + " px" };
    return { ok: true };
  }
  if (a.movedBy !== undefined) {
    var mbWas = (window.__probeKept || {})[a.movedBy[0]];
    if (mbWas === undefined) return { fail: a.movedBy[0] + " was never kept" };
    var mbEl = firstShown(a.movedBy[0]);
    if (mbEl === undefined) return { fail: "no " + a.movedBy[0] + " on screen to compare" };
    var mbNow = boxOf(mbEl)[a.movedBy[1]];
    if (typeof mbNow !== "number") return { fail: "a box has no " + a.movedBy[1] + " edge" };
    var mbBy = mbNow - mbWas[a.movedBy[1]];
    if (Math.abs(mbBy - a.movedBy[2]) > 0.5) return { fail: a.movedBy[0] + " has its " + a.movedBy[1] + " edge " + tenth(mbBy) + " px from where it was kept, not " + a.movedBy[2] + " px" };
    return { ok: true };
  }
  if (a.shareOf !== undefined) {
    var soEl = firstShown(a.shareOf[0]);
    if (soEl === undefined) return { fail: "no " + a.shareOf[0] + " on screen to measure" };
    var soBox = firstShown(a.shareOf[1]);
    if (soBox === undefined) return { fail: "no " + a.shareOf[1] + " on screen to measure" };
    var soW = soEl.getBoundingClientRect().width;
    var soWant = (soBox.clientWidth * a.shareOf[2]) / a.shareOf[3];
    if (Math.abs(soW - soWant) > 1) return { fail: a.shareOf[0] + " is " + tenth(soW) + " px wide, not within 1 px of " + a.shareOf[2] + "/" + a.shareOf[3] + " of " + a.shareOf[1] + "'s " + soBox.clientWidth + " px, " + tenth(soWant) + " px" };
    return { ok: true };
  }
  if (a.endsAbove !== undefined) {
    var eaEl = firstShown(a.endsAbove[0]);
    var eaOther = firstShown(a.endsAbove[1]);
    if (eaEl === undefined || eaOther === undefined) return { fail: "no " + (eaEl === undefined ? a.endsAbove[0] : a.endsAbove[1]) + " on screen to measure" };
    var eaBottom = eaEl.getBoundingClientRect().bottom;
    var eaTop = eaOther.getBoundingClientRect().top;
    if (eaBottom > eaTop + 0.5) return { fail: a.endsAbove[0] + " ends at " + tenth(eaBottom) + " px, under the top of " + a.endsAbove[1] + ", " + tenth(eaTop) + " px" };
    return { ok: true };
  }
  if (a.endsBefore !== undefined) {
    var ebEl = firstShown(a.endsBefore[0]);
    if (ebEl === undefined) return { fail: "no " + a.endsBefore[0] + " on screen to measure" };
    var ebBox = ebEl.parentElement === null ? null : ebEl.parentElement.closest(a.endsBefore[1]);
    if (ebBox === null) return { fail: a.endsBefore[0] + " is not inside a " + a.endsBefore[1] };
    var ebCss = getComputedStyle(ebBox);
    var ebEdge = ebBox.getBoundingClientRect().right - parseFloat(ebCss.borderRightWidth) - parseFloat(ebCss.paddingRight);
    var ebRight = ebEl.getBoundingClientRect().right;
    if (ebEdge - ebRight < a.endsBefore[2] - 0.5) return { fail: a.endsBefore[0] + " has its right edge at " + tenth(ebRight) + " px, not at least " + a.endsBefore[2] + " px before its " + a.endsBefore[1] + "'s content edge, " + tenth(ebEdge) + " px" };
    return { ok: true };
  }
  if (a.widest !== undefined) {
    var wdEl = firstShown(a.widest[1]);
    if (wdEl === undefined) return { fail: "no " + a.widest[1] + " on screen to measure" };
    var wdW = wdEl.getBoundingClientRect().width;
    var wdOver = Array.prototype.slice.call(document.querySelectorAll(a.widest[0])).filter(onScreen).map(function (el) { return el.getBoundingClientRect().width; }).filter(function (w) { return w > wdW + 0.5; })[0];
    if (wdOver !== undefined) return { fail: a.widest[1] + " is " + tenth(wdW) + " px wide, narrower than a " + a.widest[0] + " of " + tenth(wdOver) + " px" };
    return { ok: true };
  }
  if (a.widths !== undefined) {
    var wsAll = Array.prototype.slice.call(document.querySelectorAll(a.widths[0])).filter(onScreen).map(function (el) { return el.getBoundingClientRect().width; });
    if (wsAll.length === 0) return { fail: "no " + a.widths[0] + " on screen to measure" };
    var wsOut = wsAll.filter(function (w) { return w < a.widths[1] - 0.5 || (a.widths[2] !== null && w > a.widths[2] + 0.5); })[0];
    if (wsOut !== undefined) return { fail: a.widths[0] + " is " + tenth(wsOut) + " px wide, not " + a.widths[1] + ".." + (a.widths[2] === null ? "" : a.widths[2]) + " px" };
    var wsLo = Math.min.apply(null, wsAll);
    var wsHi = Math.max.apply(null, wsAll);
    if (wsHi - wsLo > 1) return { fail: a.widths[0] + " are " + tenth(wsLo) + ".." + tenth(wsHi) + " px wide, more than 1 px apart" };
    return { ok: true };
  }
  if (a.eachWidth !== undefined) {
    var ewEls = Array.prototype.slice.call(document.querySelectorAll(a.eachWidth[0])).filter(onScreen);
    if (ewEls.length === 0) return { fail: "no " + a.eachWidth[0] + " on screen to measure" };
    var ewOut = ewEls.filter(function (el) { var w = el.getBoundingClientRect().width; return w < a.eachWidth[1] - 0.5 || w > a.eachWidth[2] + 0.5; });
    if (ewOut.length > 0) return { fail: ewOut.length + " of " + ewEls.length + " " + a.eachWidth[0] + " are not " + a.eachWidth[1] + ".." + a.eachWidth[2] + " px wide, first " + tenth(ewOut[0].getBoundingClientRect().width) + " px" };
    return { ok: true };
  }
  if (a.scrollsX !== undefined) {
    var sxEl = firstShown(a.scrollsX[0]);
    if (sxEl === undefined) return { fail: "no " + a.scrollsX[0] + " on screen to measure" };
    var sxSaid = sxEl.scrollWidth + " of " + sxEl.clientWidth + " px";
    if (a.scrollsX[1] && sxEl.scrollWidth <= sxEl.clientWidth) return { fail: a.scrollsX[0] + " does not scroll sideways: " + sxSaid };
    if (!a.scrollsX[1] && sxEl.scrollWidth !== sxEl.clientWidth) return { fail: a.scrollsX[0] + " scrolls sideways: " + sxSaid };
    return { ok: true };
  }
  if (a.centreOn !== undefined) {
    if (a.centreOn[2] !== "x" && a.centreOn[2] !== "y") throw new Error("centreOn: no axis " + a.centreOn[2]);
    var onA = firstShown(a.centreOn[0]);
    var onB = firstShown(a.centreOn[1]);
    if (onA === undefined || onB === undefined) return { fail: "no " + (onA === undefined ? a.centreOn[0] : a.centreOn[1]) + " on screen to measure" };
    var onRa = onA.getBoundingClientRect();
    var onRb = onB.getBoundingClientRect();
    var onMid = function (r) { return a.centreOn[2] === "x" ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2; };
    var onOff = onMid(onRa) - onMid(onRb);
    if (Math.abs(onOff) > 0.5) return { fail: a.centreOn[0] + " has its " + a.centreOn[2] + " centre " + tenth(onOff) + " px from " + a.centreOn[1] + "'s" };
    return { ok: true };
  }
  if (a.corner !== undefined) {
    var kEl = firstShown(a.corner[0]);
    if (kEl === undefined) return { fail: "no " + a.corner[0] + " on screen to measure" };
    var kHolder = kEl.closest(a.corner[1]);
    if (kHolder === null) return { fail: a.corner[0] + " is not inside a " + a.corner[1] };
    if (a.corner[2] !== "top-leading" && a.corner[2] !== "top-trailing") throw new Error("corner: no corner " + a.corner[2]);
    var kr = boxOf(kEl);
    var kb = boxOf(kHolder);
    if (kr.left < kb.left - 0.5 || kr.top < kb.top - 0.5 || kr.right > kb.right + 0.5 || kr.bottom > kb.bottom + 0.5) return { fail: a.corner[0] + " runs out of its " + a.corner[1] };
    var kLeading = a.corner[2] === "top-leading";
    var kSide = kLeading ? kr.left - kb.left : kb.right - kr.right;
    var kTop = kr.top - kb.top;
    if (kSide > a.corner[3] + 0.5 || kTop > a.corner[3] + 0.5) return { fail: a.corner[0] + " sits " + tenth(kSide) + " px from the " + (kLeading ? "leading" : "trailing") + " side and " + tenth(kTop) + " px from the top of its " + a.corner[1] + ", more than " + a.corner[3] };
    return { ok: true };
  }
  if (a.centredIn !== undefined) {
    var cEl = firstShown(a.centredIn);
    if (cEl === undefined) return { fail: "no " + a.centredIn + " on screen to measure" };
    var cb = boxOf(cEl);
    var offX = (cb.left + cb.right) / 2 - window.innerWidth / 2;
    var offY = (cb.top + cb.bottom) / 2 - window.innerHeight / 2;
    if (Math.abs(offX) > 1 || Math.abs(offY) > 1) return { fail: a.centredIn + " sits " + tenth(offX) + " px across and " + tenth(offY) + " px down from the window's centre" };
    if (cb.left < -0.5 || cb.top < -0.5 || cb.right > window.innerWidth + 0.5 || cb.bottom > window.innerHeight + 0.5) return { fail: a.centredIn + " runs out of the window" };
    return { ok: true };
  }
  if (a.centredAcross !== undefined) {
    var acEl = firstShown(a.centredAcross[0]);
    if (acEl === undefined) return { fail: "no " + a.centredAcross[0] + " on screen to measure" };
    var acBox = acEl.parentElement === null ? null : acEl.parentElement.closest(a.centredAcross[1]);
    if (acBox === null) return { fail: a.centredAcross[0] + " is not inside a " + a.centredAcross[1] };
    var acIn = acEl.getBoundingClientRect();
    var acOut = acBox.getBoundingClientRect();
    var acOff = (acIn.left + acIn.right) / 2 - (acOut.left + acOut.right) / 2;
    if (Math.abs(acOff) > 1) return { fail: a.centredAcross[0] + " sits " + tenth(acOff) + " px across from the centre of its " + a.centredAcross[1] };
    return { ok: true };
  }
  if (a.inWindow !== undefined) {
    var winEls = Array.prototype.slice.call(document.querySelectorAll(a.inWindow)).filter(onScreen);
    if (winEls.length === 0) return { fail: "no " + a.inWindow + " on screen to measure" };
    var winBad = [];
    winEls.forEach(function (el) {
      var raw = boxOf(el);
      var label = JSON.stringify((el.getAttribute("aria-label") || el.textContent.trim()).slice(0, 30));
      if (raw.left < -0.5 || raw.top < -0.5 || raw.right > window.innerWidth + 0.5 || raw.bottom > window.innerHeight + 0.5) {
        winBad.push(label + " lies at " + tenth(raw.left) + "," + tenth(raw.top) + " to " + tenth(raw.right) + "," + tenth(raw.bottom) + ", outside the window");
        return;
      }
      var holders = holdersOf(el);
      for (var hi = 0; hi < holders.length; hi++) {
        var up = holders[hi];
        var us = getComputedStyle(up);
        if (us.overflowX === "visible" && us.overflowY === "visible") continue;
        var ub = up.getBoundingClientRect();
        var inX = us.overflowX === "visible" || (raw.left >= ub.left + parseFloat(us.borderLeftWidth) - 0.5 && raw.right <= ub.right - parseFloat(us.borderRightWidth) + 0.5);
        var inY = us.overflowY === "visible" || (raw.top >= ub.top + parseFloat(us.borderTopWidth) - 0.5 && raw.bottom <= ub.bottom - parseFloat(us.borderBottomWidth) + 0.5);
        if (!inX || !inY) {
          winBad.push(label + " is clipped by " + up.tagName.toLowerCase() + (up.classList.length > 0 ? "." + up.classList[0] : ""));
          return;
        }
      }
    });
    if (winBad.length > 0) return { fail: a.inWindow + ": " + winBad.slice(0, 6).join("; ") };
    return { ok: true };
  }
  if (a.whole !== undefined) {
    var wholeEls = Array.prototype.slice.call(document.querySelectorAll(a.whole)).filter(onScreen);
    if (wholeEls.length === 0) return { fail: "no " + a.whole + " on screen to hit" };
    var wholeBad = [];
    wholeEls.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var points = [
        ["centre", (r.left + r.right) / 2, (r.top + r.bottom) / 2],
        ["top-left", r.left + 2, r.top + 2],
        ["top-right", r.right - 2, r.top + 2],
        ["bottom-left", r.left + 2, r.bottom - 2],
        ["bottom-right", r.right - 2, r.bottom - 2],
      ];
      points.forEach(function (p) {
        var front = document.elementFromPoint(p[1], p[2]);
        if (front !== null && (front === el || el.contains(front))) return;
        wholeBad.push(JSON.stringify((el.getAttribute("aria-label") || el.textContent.trim()).slice(0, 20)) + " " + p[0] + " at " + tenth(p[1]) + "," + tenth(p[2]) + " hits " + (front === null ? "nothing" : front.tagName.toLowerCase() + (front.classList.length > 0 ? "." + front.classList[0] : "")));
      });
    });
    if (wholeBad.length > 0) return { fail: a.whole + " is not whole under the pointer: " + wholeBad.slice(0, 6).join("; ") };
    return { ok: true };
  }
  if (a.uncovered !== undefined) {
    var covEls =Array.prototype.slice.call(document.querySelectorAll(a.uncovered)).filter(onScreen);
    if (covEls.length === 0) return { fail: "no " + a.uncovered + " on screen to check" };
    var covBad = covEls.filter(function (el) {
      var r = el.getBoundingClientRect();
      var front = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return front === null || !(front === el || el.contains(front));
    });
    if (covBad.length > 0) return { fail: covBad.length + " of " + covEls.length + " " + a.uncovered + " are covered at their centre: " + covBad.slice(0, 6).map(function (el) { return JSON.stringify((el.getAttribute("aria-label") || el.textContent.trim()).slice(0, 20)); }).join(", ") };
    return { ok: true };
  }
  if (a.spare !== undefined) {
    var spareBar = document.querySelector(a.spare[0]);
    if (spareBar === null || !onScreen(spareBar)) return { fail: "no " + a.spare[0] + " on screen" };
    var spareCss = getComputedStyle(spareBar);
    var spareItems = [];
    (function flat(el) {
      Array.prototype.forEach.call(el.children, function (kid) {
        var ks = getComputedStyle(kid);
        if (ks.display === "contents") flat(kid);
        else if (ks.display !== "none" && ks.position !== "absolute" && ks.position !== "fixed" && !kid.classList.contains("toolbar-spacer")) spareItems.push(kid);
      });
    })(spareBar);
    var spareUsed = spareItems.reduce(function (sum, el) {
      var ks = getComputedStyle(el);
      return sum + el.getBoundingClientRect().width + parseFloat(ks.marginLeft) + parseFloat(ks.marginRight);
    }, 0);
    var spareCut = Array.prototype.reduce.call(spareBar.querySelectorAll(".sync-chip-text"), function (sum, el) { return sum + el.scrollWidth - el.clientWidth; }, 0);
    var spareGaps = parseFloat(spareCss.columnGap) * Math.max(spareItems.length - 1, 0);
    var spareRoom = spareBar.clientWidth - parseFloat(spareCss.paddingLeft) - parseFloat(spareCss.paddingRight);
    var spareLeft = Math.round((spareRoom - spareUsed - spareCut - spareGaps) * 10) / 10;
    if (spareLeft < a.spare[1]) return { fail: a.spare[0] + " has " + spareLeft + " px to spare, under " + a.spare[1] + " (room " + Math.round(spareRoom) + ", content " + Math.round(spareUsed + spareCut + spareGaps) + ")" };
    if (a.spare[2] !== null && spareLeft >= a.spare[2]) return { fail: a.spare[0] + " has " + spareLeft + " px to spare, " + a.spare[2] + " or more: a narrower boundary would fit (room " + Math.round(spareRoom) + ", content " + Math.round(spareUsed + spareCut + spareGaps) + ")" };
    return { ok: true };
  }
  if (a.headRows !== undefined) {
    var rowHead = Array.prototype.slice.call(document.querySelectorAll(a.headRows[0])).filter(onScreen)[0];
    if (rowHead === undefined) return { fail: "no " + a.headRows[0] + " on screen to lay out" };
    var rowKind = rowHead.querySelector(":scope > .kind");
    var rowStepper = rowHead.querySelector(":scope > .detail-stepper");
    var rowPos = rowStepper === null ? null : rowStepper.querySelector(".detail-pos");
    if (rowKind === null || rowStepper === null || rowPos === null) return { fail: a.headRows[0] + " has no kind, stepper or counter" };
    var rowRest = Array.prototype.slice.call(rowHead.querySelectorAll(":scope > button"));
    var rowName = function (el) { return el.tagName.toLowerCase() + "." + el.classList[0]; };
    var rowWas = rowPos.textContent;
    var rowSaid = JSON.stringify(a.headRows[2]);
    rowPos.textContent = a.headRows[2];
    try {
      var rowBox = rowHead.getBoundingClientRect();
      var rowAll = [rowKind, rowStepper].concat(rowRest);
      var rowOut = rowAll.filter(function (el) { var b = el.getBoundingClientRect(); return b.left < rowBox.left - 0.5 || b.right > rowBox.right + 0.5; });
      if (rowOut.length > 0) return { fail: a.headRows[0] + " spills " + rowOut.map(rowName).join(", ") + " out of its " + Math.round(rowBox.width) + " px with " + rowSaid };
      if (rowPos.scrollWidth > rowPos.clientWidth) return { fail: a.headRows[0] + " clips its counter " + rowSaid + " to " + rowPos.clientWidth + " px" };
      var rowMid = function (el) { var b = el.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
      var rowStep = rowStepper.getBoundingClientRect();
      if (a.headRows[1] === 1) {
        var rowOff = rowAll.filter(function (el) { return Math.abs(rowMid(el) - rowMid(rowStepper)) > 1; });
        if (rowOff.length > 0) return { fail: a.headRows[0] + " runs onto more than one row with " + rowSaid + ": " + rowOff.map(rowName).join(", ") + " sit off the stepper's row" };
        return { ok: true };
      }
      var rowSplit = rowRest.length > 0 && Math.abs(rowMid(rowKind) - rowMid(rowStepper)) <= 1 && rowRest.every(function (el) { return el.getBoundingClientRect().top >= rowStep.bottom - 0.5 && Math.abs(rowMid(el) - rowMid(rowRest[0])) <= 1; });
      if (!rowSplit) return { fail: a.headRows[0] + " is not split into kind and stepper over " + rowRest.map(rowName).join(", ") + " with " + rowSaid };
      return { ok: true };
    } finally {
      rowPos.textContent = rowWas;
    }
  }
  if (a.oneLine !== undefined) {
    var lineBar = document.querySelector(a.oneLine);
    if (lineBar === null || !onScreen(lineBar)) return { fail: "no " + a.oneLine + " on screen" };
    var lineCtls = Array.prototype.slice.call(a.parts === true ? lineBar.children : lineBar.querySelectorAll("button, .seg, .brand-mark, .wordmark")).filter(onScreen);
    var lineTop = lineCtls.filter(function (el) { return !lineCtls.some(function (other) { return other !== el && other.contains(el); }); });
    if (lineTop.length < 2) return { fail: a.oneLine + " shows " + lineTop.length + (a.parts === true ? " parts" : " controls") + ", too few to tell a row" };
    var mids = lineTop.map(function (el) { var r0 = el.getBoundingClientRect(); return (r0.top + r0.bottom) / 2; });
    var off = lineTop.filter(function (el, i) { return Math.abs(mids[i] - mids[0]) > 1; });
    if (off.length > 0) return { fail: a.oneLine + " runs onto more than one row: " + off.map(function (el) { return JSON.stringify((el.getAttribute("aria-label") || el.textContent.trim()).slice(0, 20)); }).join(", ") + " sit off the first " + (a.parts === true ? "part" : "control") + "'s line" };
    var lineBox = lineBar.getBoundingClientRect();
    var lineScrolls = a.scrolls === true && /^(auto|scroll)$/.test(getComputedStyle(lineBar).overflowX) && lineBar.scrollWidth > lineBar.clientWidth;
    if (lineScrolls && (lineBox.left < -0.5 || lineBox.right > window.innerWidth + 0.5)) return { fail: a.oneLine + " scrolls sideways but runs out of the window" };
    var lineFrom = lineScrolls ? lineBox.left + lineBar.clientLeft - lineBar.scrollLeft : lineBox.left;
    var lineTo = lineScrolls ? lineFrom + lineBar.scrollWidth : lineBox.right;
    var lineOut = lineTop.filter(function (el) { var r0 = el.getBoundingClientRect(); return r0.left < lineFrom - 0.5 || r0.right > lineTo + 0.5; });
    if (lineOut.length > 0) return { fail: lineOut.length + " controls spill out of " + a.oneLine };
    return { ok: true };
  }
  if (a.centred !== undefined || a.nearCentre !== undefined) {
    var tabSel = a.centred !== undefined ? a.centred : a.nearCentre;
    var bar = document.querySelector(".toolbar");
    if (bar === null) return { fail: "no .toolbar to measure " + tabSel + " in" };
    var tabsEl = bar.querySelector(tabSel);
    if (tabsEl === null || !onScreen(tabsEl)) return { fail: "no " + tabSel + " on screen in the toolbar" };
    var pickedCtl = Array.prototype.slice.call(bar.querySelectorAll("button, .seg, .brand-mark, .wordmark, .search-field")).filter(onScreen);
    var ctls = pickedCtl.filter(function (el) { return !pickedCtl.some(function (other) { return other !== el && other.contains(el); }); });
    var at = ctls.indexOf(tabsEl);
    var prevEl = ctls[at - 1];
    var nextEl = ctls[at + 1];
    if (prevEl === undefined || nextEl === undefined) return { fail: tabSel + " has no toolbar control on both sides to measure against" };
    var t = tabsEl.getBoundingClientRect();
    var prevR = prevEl.getBoundingClientRect();
    var nextR = nextEl.getBoundingClientRect();
    var mid = window.innerWidth / 2;
    var c = (t.left + t.right) / 2;
    var free = (prevR.right + nextR.left) / 2;
    var gap = parseFloat(getComputedStyle(bar).columnGap);
    var r1 = function (x) { return Math.round(x * 10) / 10; };
    var where = tabSel + " centre is " + r1(c - mid) + " px from the window centre (today's free-space centre " + r1(free - mid) + ", " + r1(t.left - prevR.right) + " px after " + JSON.stringify(prevEl.textContent.trim().slice(0, 20)) + ", " + r1(nextR.left - t.right) + " px before " + JSON.stringify(nextEl.textContent.trim().slice(0, 20)) + ")";
    if (Math.abs(c - mid) <= 1) return { ok: true };
    if (a.centred !== undefined) return { fail: where };
    if (c < Math.min(free, mid) - 0.5 || c > Math.max(free, mid) + 0.5) return { fail: where + ": outside the range from the free-space centre to the window centre" };
    if (t.left - prevR.right < gap - 0.5 || nextR.left - t.right < gap - 0.5) return { fail: where + ": closer to a neighbour than the toolbar gap of " + gap + " px" };
    var towardEnd = c < mid;
    var room = towardEnd ? nextR.left - t.right : t.left - prevR.right;
    if (room > gap + 1) return { fail: where + ": the tabs stop short of the window centre with " + r1(room) + " px free toward it, gap " + gap + " px" };
    var side = towardEnd ? ctls.slice(at) : ctls.slice(0, at + 1).reverse();
    var setMargin = function (el, prop) {
      var m = el.computedStyleMap().get(prop);
      if (m instanceof CSSUnitValue) {
        if (m.unit !== "px") throw new Error("probe: " + prop + " of " + el.className + " computes to " + m.toString() + ", not px");
        return m.value;
      }
      if (m instanceof CSSKeywordValue && m.value === "auto") return 0;
      throw new Error("probe: " + prop + " of " + el.className + " computes to " + String(m));
    };
    var loose = side.slice(1).map(function (el, i) {
      var leftEl = towardEnd ? side[i] : el;
      var rightEl = towardEnd ? el : side[i];
      var a1 = leftEl.getBoundingClientRect();
      var b1 = rightEl.getBoundingClientRect();
      return { el: el, space: b1.left - a1.right - setMargin(leftEl, "margin-right") - setMargin(rightEl, "margin-left") };
    }).filter(function (s1) { return s1.space > gap + 1; });
    if (loose.length > 0) return { fail: where + ": the side that pushes the tabs is not packed, " + r1(loose[0].space) + " px before " + JSON.stringify(loose[0].el.textContent.trim().slice(0, 20)) };
    var outer = side[side.length - 1];
    var group = outer.closest(".toolbar-group");
    if (group === null) return { fail: where + ": " + JSON.stringify(outer.textContent.trim().slice(0, 20)) + " sits in no .toolbar-group" };
    var gcss = getComputedStyle(group);
    var gr = group.getBoundingClientRect();
    var bcss = getComputedStyle(bar);
    var br = bar.getBoundingClientRect();
    var or = outer.getBoundingClientRect();
    var slack = towardEnd
      ? br.right - parseFloat(bcss.paddingRight) - or.right
      : gr.left - (br.left + parseFloat(bcss.paddingLeft)) + or.left - (gr.left + parseFloat(gcss.paddingLeft));
    var outerName = JSON.stringify((outer.getAttribute("aria-label") || outer.textContent.trim()).slice(0, 20));
    if (slack > 1) return { fail: where + ": the side that pushes the tabs leaves " + r1(slack) + " px between " + outerName + " and the toolbar's edge" };
    if ((towardEnd ? or.right - br.right : br.left - or.left) > 0.5) return { fail: where + ": " + outerName + " spills past the toolbar's edge" };
    return { ok: true };
  }
  if (a.oneRow !== undefined) {
    var tabsIn = Array.prototype.slice.call(document.querySelectorAll(a.oneRow[0])).filter(onScreen);
    if (tabsIn.length !== a.oneRow[1]) return { fail: a.oneRow[0] + " shows " + tabsIn.length + " elements on screen, not " + a.oneRow[1] };
    var rowEl = tabsIn[0].parentElement;
    var rowBox = rowEl.getBoundingClientRect();
    var tabBoxes = tabsIn.map(function (el) { return el.getBoundingClientRect(); });
    var first = tabBoxes[0];
    var wrapped = tabsIn.filter(function (el, i) { return Math.abs(tabBoxes[i].top - first.top) > 0.5 || Math.abs(tabBoxes[i].height - first.height) > 0.5; });
    if (wrapped.length > 0) return { fail: a.oneRow[0] + " wraps: " + wrapped.map(function (el) { return JSON.stringify(el.textContent); }).join(", ") + " sits off the first row" };
    var twoLine = tabsIn.filter(function (el) {
      var range = document.createRange();
      range.selectNodeContents(el);
      var tops = Array.prototype.slice.call(range.getClientRects()).filter(function (rc) { return rc.width >= 1; }).map(function (rc) { return Math.round(rc.top); });
      return tops.some(function (t) { return Math.abs(t - tops[0]) > 2; });
    });
    if (twoLine.length > 0) return { fail: twoLine.length + " " + a.oneRow[0] + " break their label onto two lines, first " + JSON.stringify(twoLine[0].textContent) };
    var crossing = tabBoxes.slice(1).filter(function (bx, i) { return bx.left < tabBoxes[i].right - 0.5; });
    if (crossing.length > 0) return { fail: crossing.length + " " + a.oneRow[0] + " overlap the one before them" };
    var outsideRow = tabBoxes.filter(function (bx) { return bx.left < rowBox.left - 0.5 || bx.right > rowBox.right + 0.5; });
    if (outsideRow.length > 0 || rowEl.scrollWidth > rowEl.clientWidth + 0.5) return { fail: a.oneRow[0] + " runs out of its row (" + rowEl.scrollWidth + " of " + rowEl.clientWidth + " px)" };
    return { ok: true };
  }
  if (a.valued !== undefined) {
    var fields = Array.prototype.slice.call(document.querySelectorAll(a.valued[0]));
    if (!fields.some(function (f) { return f.value === a.valued[1]; })) {
      return { fail: "no " + a.valued[0] + " holding " + JSON.stringify(a.valued[1]) + " (have: " + fields.slice(0, 6).map(function (f) { return JSON.stringify(String(f.value).slice(0, 40)); }).join(" | ") + ")" };
    }
    return { ok: true };
  }
  if (a.fitLabels !== undefined && a.fitLabels !== true) {
    var labelled = Array.prototype.slice.call(document.querySelectorAll(a.fitLabels[0])).filter(onScreen);
    if (labelled.length === 0) return { fail: "no " + a.fitLabels[0] + " on screen to check its dates fit" };
    var cutLabels = labelled.filter(function (el) { return el.scrollWidth > el.clientWidth + 0.5; });
    if (cutLabels.length > 0) return { fail: cutLabels.length + " " + a.fitLabels[0] + " cut their text, first " + JSON.stringify(cutLabels[0].textContent) + " (" + cutLabels[0].scrollWidth + " > " + cutLabels[0].clientWidth + " px)" };
    var spilled = labelled.filter(function (el) {
      var holder = el.closest(a.fitLabels[1]);
      if (holder === null) return true;
      var r = el.getBoundingClientRect();
      var b = holder.getBoundingClientRect();
      return r.left < b.left - 0.5 || r.right > b.right + 0.5;
    });
    if (spilled.length > 0) return { fail: spilled.length + " " + a.fitLabels[0] + " spill past their " + a.fitLabels[1] + ", first " + JSON.stringify(spilled[0].textContent) };
    return { ok: true };
  }
  if (a.weekStart !== undefined) {
    var weekTicks = Array.prototype.slice.call(document.querySelectorAll(".tl-scale .tl-tick[data-day]"));
    if (weekTicks.length < 3) return { fail: "the scale shows " + weekTicks.length + " week ticks, not at least 3" };
    var offDay = weekTicks.filter(function (t) { return new Date(t.getAttribute("data-day") + "T00:00:00Z").getUTCDay() !== a.weekStart; });
    if (offDay.length > 0) return { fail: offDay.length + " week ticks start on another day, first " + offDay[0].getAttribute("data-day") };
    var scaleBox = document.querySelector(".tl-scale").getBoundingClientRect();
    var firstTick = weekTicks[0].getBoundingClientRect();
    if (Math.abs(firstTick.left - scaleBox.left) > 0.5) return { fail: "the first week tick sits " + (firstTick.left - scaleBox.left) + " px into the scale, so the Timeline does not start on the week's first day" };
    return { ok: true };
  }
  if (a.fitLabels !== undefined) {
    var pairs = Array.prototype.slice.call(document.querySelectorAll(".tl-chart .bar[data-bar]")).map(function (bar) {
      var label = bar.nextElementSibling;
      return { bar: bar, label: label !== null && label.classList.contains("bar-label") ? label : null };
    });
    var unpaired = pairs.filter(function (pr) { return pr.label === null; });
    if (unpaired.length > 0) return { fail: unpaired.length + " task bars have no .bar-label after them" };
    var narrowOnes = pairs.filter(function (pr) { return pr.bar.offsetWidth < pr.label.offsetWidth; });
    var wideOnes = pairs.filter(function (pr) { return pr.bar.offsetWidth >= pr.label.offsetWidth; });
    if (narrowOnes.length === 0) return { fail: "the Fit zoom shows no task bar narrower than its label, so the rule is not tested" };
    var visible = function (el) { return getComputedStyle(el).visibility !== "hidden"; };
    var shownNarrow = narrowOnes.filter(function (pr) { return visible(pr.label); });
    var hiddenWide = wideOnes.filter(function (pr) { return !visible(pr.label); });
    if (shownNarrow.length > 0) return { fail: shownNarrow.length + " task bars narrower than their label still show it, first " + shownNarrow[0].bar.getAttribute("data-bar") + " (" + shownNarrow[0].bar.offsetWidth + " < " + shownNarrow[0].label.offsetWidth + " px)" };
    if (hiddenWide.length > 0) return { fail: hiddenWide.length + " task bars as wide as their label hide it, first " + hiddenWide[0].bar.getAttribute("data-bar") };
    return { ok: true };
  }
  if (a.within !== undefined) {
    var inner = Array.prototype.slice.call(document.querySelectorAll(a.within[0]));
    if (inner.length !== a.within[2]) return { fail: a.within[0] + " matches " + inner.length + " elements, not " + a.within[2] };
    var outside = inner.filter(function (el) {
      var box = el.closest(a.within[1]);
      if (box === null) return true;
      var r = el.getBoundingClientRect();
      var b = box.getBoundingClientRect();
      return r.width === 0 || r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5;
    });
    if (outside.length > 0) return { fail: outside.length + " " + a.within[0] + " are empty or not inside their " + a.within[1] + ": " + outside.map(function (el) { return JSON.stringify(el.textContent); }).join(", ") };
    return { ok: true };
  }
  if (a.scaleClear !== undefined) {
    var scaleTicks = Array.prototype.slice.call(document.querySelectorAll(".tl-scale .tl-tick"));
    var monthTexts = Array.prototype.slice.call(document.querySelectorAll(".tl-scale .tl-month-text"));
    if (scaleTicks.length === 0 || monthTexts.length < 3) return { fail: "the scale shows " + scaleTicks.length + " ticks and " + monthTexts.length + " months, too few to check it is clear" };
    var cutTicks = scaleTicks.filter(function (t) { return t.textContent !== "" && t.scrollWidth > t.clientWidth; });
    if (cutTicks.length > 0) return { fail: cutTicks.length + " scale ticks cut their text, first " + JSON.stringify(cutTicks[0].textContent) + " (" + cutTicks[0].scrollWidth + " > " + cutTicks[0].clientWidth + " px)" };
    var innerCut = monthTexts.slice(1, -1).filter(function (m) { return m.scrollWidth > m.clientWidth; });
    if (innerCut.length > 0) return { fail: innerCut.length + " month labels between the first and the last are cut, first " + JSON.stringify(innerCut[0].textContent) + " (" + innerCut[0].scrollWidth + " > " + innerCut[0].clientWidth + " px)" };
    var monthBoxes = monthTexts.map(function (m) { return m.getBoundingClientRect(); });
    var overlapping = monthBoxes.slice(1).filter(function (bx, i) { return bx.left < monthBoxes[i].right - 0.5; });
    if (overlapping.length > 0) return { fail: overlapping.length + " month labels overlap the one before them" };
    return { ok: true };
  }
  if (a.badgeClear !== undefined) {
    var badge = document.querySelector(".tl-scale .tl-today-label");
    var axisTicks = Array.prototype.slice.call(document.querySelectorAll(".tl-scale .tl-tick"));
    if (badge === null || axisTicks.length === 0) return { fail: "no .tl-today-label and .tl-tick to check the badge covers no label" };
    var badgeBox = badge.getBoundingClientRect();
    var badgeScale = badgeBox.width / badge.offsetWidth;
    var axisTexts = axisTicks.filter(function (t) { return t.textContent !== ""; }).map(function (t) {
      var range = document.createRange();
      range.selectNodeContents(t);
      var tr = range.getBoundingClientRect();
      var tickBox = t.getBoundingClientRect();
      var right = Math.min(tr.right, tickBox.right);
      return { text: t.textContent, clear: getComputedStyle(t).color === "rgba(0, 0, 0, 0)", gap: Math.max(tr.left - badgeBox.right, badgeBox.left - right) / badgeScale };
    });
    var covered = axisTexts.filter(function (t) { return !t.clear && t.gap < 0; });
    if (covered.length > 0) return { fail: "the TODAY badge covers part of " + covered.length + " axis labels, first " + JSON.stringify(covered[0].text) + " by " + tenth(-covered[0].gap) + " px" };
    var lost = axisTexts.filter(function (t) { return t.clear && t.gap > 3; });
    if (lost.length > 0) return { fail: lost.length + " axis labels are hidden away from the TODAY badge, first " + JSON.stringify(lost[0].text) + " at " + tenth(lost[0].gap) + " px" };
    if (badge.scrollWidth > badge.clientWidth) return { fail: "the TODAY badge cuts its text (" + badge.scrollWidth + " > " + badge.clientWidth + " px)" };
    return { ok: true };
  }
  if (a.monthCut !== undefined) {
    var cutMonths = Array.prototype.slice.call(document.querySelectorAll(".tl-month-text")).filter(function (m) { return m.scrollWidth > m.clientWidth; });
    if (cutMonths.length === 0) return { fail: "no .tl-month-text is narrower than its text, so the month ellipsis is not tested" };
    var plainCut = cutMonths.filter(function (m) { return getComputedStyle(m).textOverflow !== "ellipsis"; });
    if (plainCut.length > 0) return { fail: plainCut.length + " cut month labels end without an ellipsis, first " + JSON.stringify(plainCut[0].textContent) };
    return { ok: true };
  }
  if (a.unclipped !== undefined) {
    var whole = Array.prototype.slice.call(document.querySelectorAll(a.unclipped)).filter(onScreen);
    if (whole.length === 0) return { fail: "no " + a.unclipped + " on screen to check for clipping" };
    var clipped = whole.filter(function (el) { return el.scrollWidth > el.clientWidth; });
    if (clipped.length > 0) return { fail: clipped.length + " of " + whole.length + " " + a.unclipped + " are clipped: " + clipped.slice(0, 6).map(function (el) { return JSON.stringify(el.textContent.trim()) + " " + el.scrollWidth + " of " + el.clientWidth + " px"; }).join(", ") };
    return { ok: true };
  }
  if (a.noOverhang !== undefined) {
    var hangBox = document.querySelector(a.noOverhang[0]);
    var hangIn = document.querySelector(a.noOverhang[1]);
    if (hangBox === null || hangIn === null) return { fail: "no " + (hangBox === null ? a.noOverhang[0] : a.noOverhang[1]) + " to measure an overhang on" };
    var hangReach = Math.ceil(hangIn.getBoundingClientRect().width);
    if (hangReach <= hangBox.clientWidth) return { fail: a.noOverhang[1] + " fits " + a.noOverhang[0] + " (" + hangReach + " of " + hangBox.clientWidth + " px), so an overhang is not tested" };
    if (hangBox.scrollWidth - hangReach !== a.noOverhang[2]) return { fail: a.noOverhang[0] + " scrolls " + hangBox.scrollWidth + " px wide, " + (hangBox.scrollWidth - hangReach) + " px past " + a.noOverhang[1] + " (" + hangReach + " px), where " + a.noOverhang[2] + " is allowed" };
    return { ok: true };
  }
  if (a.ellipsed !== undefined) {
    var cut = document.querySelector(a.ellipsed);
    if (cut === null) return { fail: "no " + a.ellipsed + " to check for an ellipsis" };
    var overflowCss = getComputedStyle(cut).textOverflow;
    if (cut.scrollWidth <= cut.clientWidth) return { fail: a.ellipsed + " fits (" + cut.scrollWidth + " of " + cut.clientWidth + " px), so its ellipsis is not tested" };
    if (overflowCss !== "ellipsis") return { fail: a.ellipsed + " overflows with text-overflow: " + overflowCss + ", not ellipsis" };
    return { ok: true };
  }
  if (a.fontMin !== undefined) {
    var typed = Array.prototype.slice.call(document.querySelectorAll(a.fontMin[0])).filter(function (el) {
      return el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
    });
    if (typed.length === 0) return { fail: "no visible " + a.fontMin[0] + " to read a font size from" };
    var tiny = typed.map(function (el) {
      return { el: el, px: parseFloat(getComputedStyle(el).fontSize) };
    }).filter(function (f) { return !(f.px >= a.fontMin[1]); });
    if (tiny.length > 0) {
      return { fail: tiny.map(function (f) {
        var label = f.el.getAttribute("aria-label") || f.el.getAttribute("name") || f.el.getAttribute("type") || "";
        return f.el.tagName.toLowerCase() + " " + JSON.stringify(label) + " renders at " + f.px + " px, under " + a.fontMin[1];
      }).join("; ") };
    }
    return { ok: true };
  }
  if (a.style !== undefined) {
    var styled = document.querySelector(a.style[0]);
    if (styled === null) return { fail: "no " + a.style[0] + " to read " + a.style[1] + " from" };
    var pseudo = a.style[3] === undefined ? null : a.style[3];
    if (pseudo !== null && !/^::(before|after|-webkit-scrollbar(-button)?)$/.test(pseudo)) throw new Error("style: no pseudo-element " + pseudo);
    var got = getComputedStyle(styled, pseudo).getPropertyValue(a.style[1]);
    var named = a.style[0] + (pseudo === null ? "" : pseudo);
    if (got !== a.style[2]) return { fail: named + " has " + a.style[1] + ": " + JSON.stringify(got) + ", not " + JSON.stringify(a.style[2]) };
    return { ok: true };
  }
  if (a.loaded !== undefined) {
    var begun = performance.now();
    return new Promise(function (resolve) {
      (function poll() {
        var img = document.querySelector(a.loaded);
        if (img !== null && img.complete && img.naturalWidth > 0) return resolve({ ok: true });
        if (img !== null && img.complete) return resolve({ fail: a.loaded + " " + JSON.stringify(img.getAttribute("src")) + " is broken: complete with naturalWidth 0" });
        if (performance.now() - begun < ${LOAD_MS}) return setTimeout(poll, 25);
        resolve({
          fail: a.loaded + (img === null ? " never appeared" :
            " " + JSON.stringify(img.getAttribute("src")) + " did not load in " + ${LOAD_MS} + " ms: still not complete"),
        });
      })();
    });
  }
  if (a.today !== undefined) {
    var line = document.querySelector(".tl-today");
    var pane = document.querySelector(".tl-scroll");
    var column = document.querySelector(".tl-grid");
    if (line === null || pane === null || column === null) return { fail: "no .tl-today, .tl-scroll and .tl-grid to place today against" };
    var lr = line.getBoundingClientRect();
    var from = column.getBoundingClientRect().right;
    var to = pane.getBoundingClientRect().left + pane.clientWidth;
    if (lr.left < from || lr.right > to) {
      return { fail: "today line at " + Math.round(lr.left) + ".." + Math.round(lr.right) + " is outside the visible chart " + Math.round(from) + ".." + Math.round(to) +
        " (scrollLeft " + Math.round(pane.scrollLeft) + ", pane " + pane.clientWidth + " px)" };
    }
    return { ok: true };
  }
  if (a.edges !== undefined) {
    var sp = document.querySelector(".tl-scroll");
    var gr = document.querySelector(".tl-grid");
    var corner = document.querySelector(".tl-corner");
    var pill = document.querySelector(".tl-today-label");
    var monthBoxes = Array.prototype.slice.call(document.querySelectorAll(".tl-month"));
    if (sp === null || gr === null || corner === null || pill === null || monthBoxes.length === 0) return { fail: "no .tl-scroll, .tl-grid, .tl-corner, .tl-today-label and .tl-month to check the edges with" };
    var was = sp.scrollLeft;
    var gw = gr.getBoundingClientRect().width;
    var widest = monthBoxes.reduce(function (m, b) { return b.offsetWidth > m.offsetWidth ? b : m; });
    sp.scrollLeft = widest.offsetLeft + 200;
    var label = widest.querySelector(".tl-month-text");
    if (label === null) { sp.scrollLeft = was; return { fail: "the month box has no .tl-month-text" }; }
    var lr2 = label.getBoundingClientRect();
    var want = gr.getBoundingClientRect().right + 8;
    var fronts = document.elementFromPoint((lr2.left + lr2.right) / 2, (lr2.top + lr2.bottom) / 2);
    var stuck = Math.abs(lr2.left - want) <= 2 && fronts !== null && (fronts === label || label.contains(fronts));
    sp.scrollLeft = pill.offsetLeft + gw / 2;
    var pr = pill.getBoundingClientRect();
    pill.style.pointerEvents = "auto";
    var over = document.elementFromPoint((pr.left + pr.right) / 2, (pr.top + pr.bottom) / 2);
    pill.style.pointerEvents = "";
    var under = over !== null && corner.contains(over);
    var fade = getComputedStyle(gr, "::after");
    sp.scrollLeft = was;
    if (!stuck) return { fail: "the month label sits at " + Math.round(lr2.left) + " px, not " + Math.round(want) + " px, or is covered" };
    if (!under) return { fail: "the TODAY pill paints over the pinned corner: " + (over === null ? "nothing" : over.tagName.toLowerCase() + "." + String(over.className)) + " is in front" };
    if (parseFloat(fade.left) < gr.clientWidth + 1) return { fail: "the chart's left fade starts at " + fade.left + ", on the task column's " + gr.clientWidth + " px border, not past it" };
    if (fade.width !== "28px" || fade.pointerEvents !== "none" || fade.backgroundImage.indexOf("linear-gradient") === -1) {
      return { fail: "the chart's left fade is " + fade.width + ", pointer-events " + fade.pointerEvents + ", " + fade.backgroundImage };
    }
    return { ok: true };
  }
  if (a.nubs !== undefined) {
    if (!matchMedia("(pointer: coarse)").matches) return { fail: "(pointer: coarse) does not match here" };
    var on = document.querySelector(".bar.selected .nub");
    var off = document.querySelector(".bar:not(.selected) .nub");
    if (on === null || off === null) return { fail: "no selected and unselected bar with a .nub" };
    var offEvents = getComputedStyle(off).pointerEvents;
    if (offEvents !== "none") return { fail: "an unselected bar's .nub has pointer-events: " + offEvents + ", not none" };
    var onEvents = getComputedStyle(on).pointerEvents;
    if (onEvents === "none") return { fail: "the selected bar's .nub has pointer-events: none" };
    on.scrollIntoView({ block: "nearest", inline: "nearest" });
    var nb = on.getBoundingClientRect();
    var cx = Math.round((nb.left + nb.right) / 2);
    var cy = (nb.top + nb.bottom) / 2;
    var span = Array.from({ length: 2 * a.nubs + 1 }, function (_, i) { return cx - a.nubs + i; });
    var wide = span.filter(function (x) { return document.elementFromPoint(x, cy) === on; }).length;
    if (wide < 44) return { fail: "the selected bar's .nub takes touches across " + wide + " px at its centre line, under 44" };
    return { ok: true };
  }
  function readable(what, scope, skip) {
    var scopes = Array.prototype.slice.call(document.querySelectorAll(scope)).filter(onScreen);
    var kept = function (el) {
      if (!onScreen(el) || (skip !== null && el.closest(skip) !== null)) return false;
      return !holdersOf(el).concat(el).some(function (up) { return getComputedStyle(up).overflowX === "hidden" && up.clientWidth <= 1; });
    };
    var texts = [];
    var fields = [];
    scopes.forEach(function (top) {
      var walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
      for (var node = walk.nextNode(); node !== null; node = walk.nextNode()) {
        var holder = node.parentElement;
        if (node.data.trim() !== "" && holder.closest("script, style, option") === null && kept(holder)) texts.push({ node: node, el: holder });
      }
      [top].concat(Array.prototype.slice.call(top.querySelectorAll("*"))).filter(kept).forEach(function (el) { fields.push(el); });
    });
    return texts.length === 0 ? { fail: "no " + what + " on screen in " + scope } : { texts: texts, els: fields };
  }
  if (a.wholeWords !== undefined) {
    var ww = readable("word", a.wholeWords[0], a.wholeWords[1]);
    if (ww.fail !== undefined) return { fail: ww.fail + " to check" };
    var wwBad = [];
    var wwBox = function (el) {
      var b = el.getBoundingClientRect();
      var k = el.offsetWidth === 0 ? 1 : b.width / el.offsetWidth;
      var s = getComputedStyle(el);
      var gap = s.textOverflow === "ellipsis" && s.direction === "ltr" ? parseFloat(s.paddingRight) : 0;
      return { left: b.left + el.clientLeft * k, top: b.top + el.clientTop * k, right: b.left + (el.clientLeft + el.clientWidth - gap) * k, bottom: b.top + (el.clientTop + el.clientHeight) * k };
    };
    ww.texts.forEach(function (t) {
      var across = [];
      var down = [];
      var goX = true;
      var goY = true;
      [t.el].concat(holdersOf(t.el)).filter(function (up) { return up !== document.body && getComputedStyle(up).display !== "inline"; }).forEach(function (up) {
        var s = getComputedStyle(up);
        if (/auto|scroll/.test(s.overflowX)) goX = false;
        if (/auto|scroll/.test(s.overflowY)) goY = false;
        if (goX && s.overflowX !== "visible") across.push(wwBox(up));
        if (goY && s.overflowY !== "visible") down.push(wwBox(up));
      });
      Array.from(t.node.data.matchAll(/[^\s\u00ad\u200b\u2013\u2014\/·-]+/g)).forEach(function (m) {
        var range = document.createRange();
        range.setStart(t.node, m.index);
        range.setEnd(t.node, m.index + m[0].length);
        var rects = Array.prototype.slice.call(range.getClientRects()).filter(function (r) { return r.width > 0; });
        if (rects.length === 0) return;
        var lines = new Set(rects.map(function (r) { return Math.round(r.top); })).size;
        if (lines > 1) wwBad.push(JSON.stringify(m[0]) + " broken over " + lines + " lines");
        var past = Math.max.apply(null, rects.flatMap(function (r) {
          var slack = (r.bottom - r.top) / 4;
          return across.flatMap(function (b) { return [r.right - b.right, b.left - r.left]; }).concat(down.flatMap(function (b) { return [r.bottom - slack - b.bottom, b.top - r.top - slack]; }), 0);
        }));
        if (past > 1) wwBad.push(JSON.stringify(m[0]) + " cut by " + Math.ceil(past) + " px");
      });
    });
    ww.els.filter(function (el) { return "placeholder" in el && el.placeholder !== "" && el.value === ""; }).forEach(function (el) {
      var s = getComputedStyle(el);
      var pen = document.createElement("canvas").getContext("2d");
      pen.font = s.fontStyle + " " + s.fontWeight + " " + s.fontSize + " " + s.fontFamily;
      if (s.letterSpacing !== "normal") pen.letterSpacing = s.letterSpacing;
      var room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      var past = el.tagName === "TEXTAREA" ? 0 : pen.measureText(el.placeholder).width - room;
      if (past > 1) wwBad.push("placeholder " + JSON.stringify(el.placeholder) + " cut by " + Math.ceil(past) + " px");
    });
    return wwBad.length === 0 ? { ok: true } : { fail: "words cut or broken in " + a.wholeWords[0] + ": " + Array.from(new Set(wwBad)).slice(0, 12).join(", ") };
  }
  if (a.noEnglish !== undefined) {
    var ne = readable("text", a.noEnglish[0], a.noEnglish[1]);
    if (ne.fail !== undefined) return { fail: ne.fail + " to read" };
    var ENGLISH = /\b(the|and|of|to|this|with|is|are|add|back|cancel|choose|clear|close|date|dates|day|days|delete|done|edit|for|from|go|group|hide|item|items|late|list|month|more|move|new|no|open|remove|rename|save|search|select|selected|settings|share|show|step|steps|task|tasks|today|undo|view|views|week|working|you|your)\b/i;
    var said = function (text) { return ENGLISH.test(text.replace(/«[^»]*»|Open Government Licence v3\.0/g, "")); };
    var neBad = ne.texts.map(function (t) { return t.node.data.trim(); }).filter(said).map(function (text) { return JSON.stringify(text.slice(0, 60)); });
    ne.els.forEach(function (el) {
      ["aria-label", "title", "placeholder", "alt"].forEach(function (name) {
        var text = el.getAttribute(name);
        if (text !== null && said(text)) neBad.push(name + " " + JSON.stringify(text.slice(0, 60)));
      });
    });
    return neBad.length === 0 ? { ok: true } : { fail: "English in " + a.noEnglish[0] + ": " + Array.from(new Set(neBad)).slice(0, 12).join(", ") };
  }
  return { fail: "unknown action " + JSON.stringify(a) };
};
`;

class NotMeasured extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tailOf = (text) => (text.length > 4000 ? `…${text.slice(-4000)}` : text);

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.waiting = new Map();
    this.listeners = new Set();
    this.failure = null;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === undefined) {
        this.listeners.forEach((cb) => cb(msg));
        return;
      }
      const pending = this.waiting.get(msg.id);
      if (pending === undefined) return;
      this.waiting.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) pending.reject(new Error(`${pending.method}: ${msg.error.message} (${JSON.stringify(msg.error.data ?? null)})`));
      else pending.resolve(msg.result);
    });
  }

  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", () => reject(new Error(`cannot open ${url}`)), { once: true });
    });
    return new Cdp(ws);
  }

  watch(onLost) {
    this.ws.addEventListener("close", () => onLost("the devtools socket closed"));
    this.ws.addEventListener("error", () => onLost("the devtools socket failed"));
  }

  fail(error) {
    if (this.failure === null) this.failure = error;
    const pending = [...this.waiting.values()];
    this.waiting.clear();
    pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(this.failure);
    });
  }

  send(method, params = {}, sessionId) {
    if (this.failure !== null) return Promise.reject(this.failure);
    const id = this.next++;
    const payload = { id, method, params };
    if (sessionId !== undefined) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`devtools gave no answer to ${method} within ${SEND_TIMEOUT_MS / 1000} s`));
      }, SEND_TIMEOUT_MS);
      this.waiting.set(id, { method, resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (e) {
        clearTimeout(timer);
        this.waiting.delete(id);
        throw e;
      }
    });
  }

  on(cb) {
    this.listeners.add(cb);
  }

  close() {
    this.ws.close();
  }
}

async function exists(file) {
  return stat(file).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
}

async function revisions(base) {
  if (!(await exists(base))) return [];
  const names = await readdir(base);
  return names.filter((n) => n.startsWith("chromium_headless_shell-")).sort().reverse();
}

export async function findShell() {
  for (const base of SHELL_CANDIDATES) {
    for (const rev of await revisions(base)) {
      for (const dir of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64", "chrome-headless-shell-linux64"]) {
        const bin = join(base, rev, dir, "chrome-headless-shell");
        if (await exists(bin)) return bin;
      }
    }
  }
  throw new NotMeasured(`no chrome-headless-shell under ${SHELL_CANDIDATES.join(" or ")}; install Playwright's chromium-headless-shell first`);
}

function freshTraffic() {
  return { notFound: [], pageErrors: [], unknownState: null, crash: null };
}

function serve(indexHtml, traffic) {
  const handle = async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const name = url.searchParams.get("state") ?? "";
      const body = indexHtml(name);
      if (body === null) {
        traffic.current.unknownState = name;
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(`unknown probe state ${name}`);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(body), "cache-control": "no-store" });
      res.end(body);
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch (e) {
      if (!(e instanceof URIError)) throw e;
      traffic.current.pageErrors.push(`the page requested ${url.pathname}, which is not a valid encoded path (${e.message})`);
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("bad path");
      return;
    }
    const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
    const file = join(DIST, rel);
    if (!file.startsWith(DIST) || !(await exists(file))) {
      traffic.current.notFound.push(url.pathname);
      res.writeHead(404).end("not found");
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  };
  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (traffic.current.crash === null) traffic.current.crash = e;
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const exitOf = (child) => `code ${child.exitCode}, signal ${child.signalCode}`;
const exited = (child) => child.exitCode !== null || child.signalCode !== null;

export async function devtoolsUrl(child, profile, stderrOf, startError) {
  const file = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + DEVTOOLS_MS;
  while (Date.now() < deadline) {
    const failed = startError();
    if (failed !== null) throw new NotMeasured(`chrome-headless-shell did not start: ${failed.message}`);
    if (exited(child)) throw new NotMeasured(`chrome-headless-shell exited (${exitOf(child)}) before devtools came up; its stderr:\n${tailOf(stderrOf())}`);
    if (await exists(file)) {
      const [port, path] = (await readFile(file, "utf8")).split("\n");
      if (/^\d+$/.test(port ?? "") && (path ?? "").startsWith("/devtools/browser/")) return `ws://127.0.0.1:${port}${path}`;
    }
    await sleep(100);
  }
  throw new NotMeasured(`chrome-headless-shell wrote no ${file} within ${DEVTOOLS_MS / 1000} s; its stderr:\n${tailOf(stderrOf())}`);
}

export async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, sessionId);
  if (exceptionDetails !== undefined) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

async function settle(cdp, sessionId) {
  const expr = String.raw`(async function () {
    await document.fonts.ready;
    var begun = performance.now();
    var ready = false;
    while (!ready && performance.now() - begun < ${READY_MS}) {
      ready = document.querySelector(".app") !== null &&
        (document.querySelector(".plan-head") !== null || document.querySelector(".empty-state") !== null ||
          document.querySelector(".phone-head") !== null || document.querySelector(".start-failed") !== null);
      if (!ready) await new Promise(function (r) { setTimeout(r, 25); });
    }
    if (!ready) return { ready: false, quiet: false };
    var last = performance.now();
    var watch = new MutationObserver(function () { last = performance.now(); });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    var start = performance.now();
    var quiet = false;
    while (!quiet && performance.now() - start < ${QUIET_MS}) {
      await new Promise(function (r) { setTimeout(r, 30); });
      quiet = performance.now() - last >= 150;
    }
    watch.disconnect();
    await document.fonts.ready;
    await new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); });
    return { ready: true, quiet: quiet };
  })()`;
  return evaluate(cdp, sessionId, expr, true);
}

const unsettled = (s) =>
  !s.ready
    ? `app never rendered .app and .plan-head/.empty-state/.phone-head/.start-failed within ${READY_MS / 1000} s`
    : !s.quiet
      ? `DOM still changing after ${QUIET_MS / 1000} s`
      : null;

async function press(cdp, sessionId, k) {
  const base = { key: k.key, code: k.code, modifiers: k.modifiers, windowsVirtualKeyCode: k.key.toUpperCase().charCodeAt(0) };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base }, sessionId);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sessionId);
}

async function pointer(cdp, sessionId, [x, y], modifiers = 0) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, modifiers }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, modifiers }, sessionId);
}

async function rightClick(cdp, sessionId, [x, y]) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 }, sessionId);
}

const PAIR_GAP_MS = 120;

async function mouseDouble(cdp, sessionId, [x, y, dx]) {
  await pointer(cdp, sessionId, [x, y]);
  await sleep(PAIR_GAP_MS);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }, sessionId);
  if (dx !== 0) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + dx, y, button: "left", buttons: 1 }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y, button: "left", buttons: 0, clickCount: 1 }, sessionId);
}

async function nativeDouble(cdp, sessionId, [x, y]) {
  await pointer(cdp, sessionId, [x, y]);
  await sleep(PAIR_GAP_MS);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 2 }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 2 }, sessionId);
}

async function touchDouble(cdp, sessionId, [x, y]) {
  const once = async () => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] }, sessionId);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, sessionId);
  };
  await once();
  await sleep(PAIR_GAP_MS);
  await once();
}

async function touchSwipe(cdp, sessionId, [x, y, dx, dy]) {
  const at = (f) => [{ x: x + dx * f, y: y + dy * f, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) }, sessionId);
  for (const f of [0.25, 0.5, 0.75, 1]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(f) }, sessionId);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, sessionId);
}

const describeAction = (a) => JSON.stringify(a);

async function mouseHold(cdp, sessionId, [x, y, dx]) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }, sessionId);
  for (const step of [1, 2, 3, 4]) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (dx * step) / 4, y, button: "left", buttons: 1 }, sessionId);
  return [x + dx, y];
}

async function rowDragged(cdp, sessionId, { from, to, by }) {
  if (by !== "mouse" && by !== "touch") throw new Error(`rowDrag: no pointer ${JSON.stringify(by)}`);
  const at = (f) => ({ x: from[0] + (to[0] - from[0]) * f, y: from[1] + (to[1] - from[1]) * f });
  const steps = [0.25, 0.5, 0.75, 1];
  if (by === "mouse") {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(0) }, sessionId);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(0), button: "left", buttons: 1, clickCount: 1 }, sessionId);
    for (const f of steps) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(f), button: "left", buttons: 1 }, sessionId);
    return evaluate(cdp, sessionId, `window.__probeAct({ rowLifted: true })`, true);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at(0), id: 1 }] }, sessionId);
  const lifted = await evaluate(cdp, sessionId, `window.__probeAct({ rowLifted: true })`, true);
  if (lifted.fail !== undefined) return lifted;
  for (const f of steps) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...at(f), id: 1 }] }, sessionId);
  return lifted;
}

async function letGo(cdp, sessionId, held) {
  if (held.touch) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, sessionId);
  else await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: held.at[0], y: held.at[1], button: "left", buttons: 0, clickCount: 1 }, sessionId);
}

async function runState(cdp, sessionId, origin, state, errors, traffic) {
  errors.length = 0;
  traffic.current = freshTraffic();
  const seen = () => [...errors, ...traffic.current.pageErrors];
  const unreached = (why) => ({ unreached: why, errors: seen() });
  const checked = () => {
    if (traffic.current.crash !== null) throw traffic.current.crash;
  };
  await cdp.send("Emulation.setEmulatedMedia", { media: "", features: [] }, sessionId);
  if (traffic.held !== null) await letGo(cdp, sessionId, traffic.held);
  traffic.held = null;
  const nav = await cdp.send("Page.navigate", { url: `${origin}/?state=${encodeURIComponent(state.name)}` }, sessionId);
  checked();
  if (typeof nav.errorText === "string" && nav.errorText !== "") return unreached(`navigation to ${state.name} failed: ${nav.errorText}`);
  if (traffic.current.unknownState !== null) return unreached(`the probe server knows no state ${traffic.current.unknownState} (404 unknown probe state)`);
  const first = unsettled(await settle(cdp, sessionId));
  checked();
  if (first !== null) return unreached(first);
  await evaluate(cdp, sessionId, ACT);
  for (const action of state.actions) {
    if (action.key !== undefined) {
      await press(cdp, sessionId, action.key);
    } else if (action.release !== undefined) {
      if (traffic.held === null) return unreached("release: no pointer is held");
      await letGo(cdp, sessionId, traffic.held);
      traffic.held = null;
    } else if (action.media !== undefined) {
      await cdp.send("Emulation.setEmulatedMedia", { media: action.media }, sessionId);
    } else if (action.contrastMore !== undefined) {
      await cdp.send("Emulation.setEmulatedMedia", { media: "", features: [{ name: "prefers-contrast", value: "more" }] }, sessionId);
    } else {
      const got = await evaluate(cdp, sessionId, `window.__probeAct(${JSON.stringify(action)})`, true);
      if (got.fail !== undefined) return unreached(`${describeAction(action)}: ${got.fail}`);
      if (got.at !== undefined) await pointer(cdp, sessionId, got.at, got.modifiers);
      if (got.context !== undefined) await rightClick(cdp, sessionId, got.context);
      if (got.swipe !== undefined) await touchSwipe(cdp, sessionId, got.swipe);
      if (got.doubleClick !== undefined) await mouseDouble(cdp, sessionId, got.doubleClick);
      if (got.nativeDouble !== undefined) await nativeDouble(cdp, sessionId, got.nativeDouble);
      if (got.doubleTap !== undefined) await touchDouble(cdp, sessionId, got.doubleTap);
      if (got.hold !== undefined) traffic.held = { at: await mouseHold(cdp, sessionId, got.hold), touch: false };
      if (got.rowDrag !== undefined) {
        traffic.held = { at: got.rowDrag.to, touch: got.rowDrag.by === "touch" };
        const lifted = await rowDragged(cdp, sessionId, got.rowDrag);
        if (lifted.fail !== undefined) return unreached(`${describeAction(action)}: ${lifted.fail}`);
      }
    }
    const after = unsettled(await settle(cdp, sessionId));
    checked();
    if (after !== null) return unreached(`after ${describeAction(action)}: ${after}`);
  }
  const reading = await evaluate(cdp, sessionId, MEASURE);
  checked();
  return { reading, errors: seen(), notFound: [...traffic.current.notFound] };
}

function judge(state, viewport, r, errors, notFound, form) {
  const problems = [];
  if (r.form !== form) problems.push(`html[data-form] is ${JSON.stringify(r.form)}, not ${JSON.stringify(form)}`);
  if (r.stamp.os !== r.stamp.want.os) problems.push(`html[data-os] is ${JSON.stringify(r.stamp.os)}, not the fixture's ${JSON.stringify(r.stamp.want.os)}`);
  if (r.stamp.idiom !== r.stamp.want.idiom) problems.push(`html[data-idiom] is ${JSON.stringify(r.stamp.idiom)}, not the fixture's ${JSON.stringify(r.stamp.want.idiom)}`);
  if (r.lang.is !== r.lang.want) problems.push(`html[lang] is ${JSON.stringify(r.lang.is)}, not ${JSON.stringify(r.lang.want)}`);
  if (r.doc.overY > 1) problems.push(`document scrolls ${r.doc.overY}px vertically`);
  if (r.doc.overX > 1) problems.push(`document scrolls ${r.doc.overX}px horizontally`);
  if (r.doc.alreadyScrolledTo.top !== 0 || r.doc.alreadyScrolledTo.left !== 0) {
    problems.push(`the document was already scrolled to ${r.doc.alreadyScrolledTo.left},${r.doc.alreadyScrolledTo.top}`);
  }
  Object.entries(r.overflow).forEach(([name, value]) => {
    if (value !== "hidden") problems.push(`${name} computes overflow: ${value}, not hidden`);
  });
  r.scrollableHidden.forEach((s) => problems.push(`${s.path} accepted scrollTop=${s.scrollTop} scrollLeft=${s.scrollLeft}`));
  r.escapees.forEach((e) => problems.push(`${e.count}x ${e.path} is position: absolute with no positioned ancestor, so it escapes .app's clip`));
  r.clipped.forEach((c) => problems.push(`${c.path} clips ${c.byY}px down and ${c.byX}px across of its own content with no scroller${c.culprit === null ? "" : `, furthest is ${c.culprit.path} at ${c.culprit.edge}`}`));
  r.panes
    .filter((p) => !p.reached)
    .forEach((p) =>
      problems.push(`${p.path} scrolled to the end and its last element is still ${p.shortBy}px past the pane (pane bottom ${p.paneBottom}, element bottom ${p.lastBottom}, [${p.lastPosition}] ${p.last})`),
    );
  r.overpaints.forEach((o) => {
    const by = o.by.map((b) => `${b.path} (bottom ${b.bottom}, ${b.spill}px past its box, ${b.covers}px onto it)`).join("; ");
    problems.push(`${o.a} paints ${o.overY}x${o.overX}px over ${o.b}, both children of ${o.parent} — by ${by}`);
  });
  r.idleFloats.forEach((s) => problems.push(`no ${s} lies over its neighbour, though the state declares it`));
  r.covered.forEach((c) => problems.push(`${c.path} is not the topmost thing at its own centre (${c.at}): ${c.on} is, over ${c.stack.join(" / ")}${c.sizes === null ? "" : ` (${c.sizes})`}`));
  if (state.opens && TOOLBAR.includes(viewport)) {
    if (!r.toolbar.found) problems.push("this viewport renders no .toolbar, so nothing was checked for overlap");
    if (r.toolbar.found && r.toolbar.controls.length < 2) problems.push(`the toolbar shows ${r.toolbar.controls.length} control, so nothing was checked for overlap`);
    r.toolbar.overlaps.forEach((o) => problems.push(`toolbar controls overlap by ${o.x}x${o.y}px: ${o.a} and ${o.b}`));
    r.toolbar.controls.filter((c) => c.lines > 1).forEach((c) => problems.push(`toolbar control ${c.name} wraps onto ${c.lines} lines`));
  }
  if (state.clip.length > 0) {
    if (r.names.checked === 0) problems.push("no element shows one of the long names");
    r.names.faults.forEach((f) => problems.push(f));
    r.names.missing.forEach((s) => problems.push(`no ${s} shows one of the long names`));
  }
  if (state.dialog !== false) {
    r.dialogs.faults.forEach((f) => problems.push(f));
  }
  const unloaded = r.fonts.filter((f) => !f.loaded && (state.opens || f.family !== "IBM Plex Mono")).map((f) => `${f.family} (${f.faces} faces)`);
  if (unloaded.length > 0) problems.push(`fonts not loaded: ${unloaded.join(", ")}`);
  notFound.forEach((p) => problems.push(`dist has no ${p}: the page asked for it and got 404`));
  const { missing, unexpected } = logFaults(state.logs, errors);
  missing.forEach((l) => problems.push(`the page did not log the error this state expects: ${l}`));
  unexpected.forEach((e) => problems.push(`the page reported an error: ${e}`));
  return { ok: problems.length === 0, problems };
}

function report(name, viewport, verdict, r) {
  process.stdout.write(`\n${verdict.ok ? "ok  " : "FAIL"} ${name} @ ${viewport}\n`);
  process.stdout.write(`     doc ${r.doc.scrollHeight}/${r.doc.innerHeight}h ${r.doc.scrollWidth}/${r.doc.innerWidth}w   fonts ${r.fonts.map((f) => `${f.family}=${f.loaded}`).join(" ")}\n`);
  process.stdout.write(`     ${Object.entries(r.overflow).map(([k, v]) => `${k} ${v}`).join(" | ")}\n`);
  verdict.problems.forEach((p) => process.stdout.write(`     ! ${p}\n`));
  r.offenders.forEach((o) => process.stdout.write(`     > past the edge by ${o.over}  [${o.position}]  ${o.path}\n`));
  r.tallest.forEach((t) => process.stdout.write(`     = bottom ${t.bottom} (h ${t.height}) [${t.position}]  ${t.path}${t.clippedBy === null ? "" : ` — but clipped by ${t.clippedBy}`}\n`));
  if (r.names.checked > 0) process.stdout.write(`     long names checked: ${r.names.checked}\n`);
  if (!verdict.ok) {
    r.chain.forEach((c) =>
      process.stdout.write(`     . ${c.name.padEnd(18)} client ${String(c.client).padStart(5)} scroll ${String(c.scroll).padStart(5)} box ${String(c.top).padStart(7)}..${String(c.bottom).padEnd(7)} x ${String(c.left).padStart(7)}..${String(c.right).padEnd(7)}  ${c.css}\n`),
    );
  }
}

function reportUnreached(name, viewport, why, errors) {
  process.stdout.write(`\nUNREACHED ${name} @ ${viewport}\n     ! ${why}\n`);
  errors.forEach((e) => process.stdout.write(`     page error: ${e}\n`));
}

function printTable(rows) {
  const names = [...new Set(rows.map((r) => r.state))];
  const views = [...new Set(rows.map((r) => r.viewport))];
  const width = Math.max(...names.map((n) => n.length));
  process.stdout.write(`\n${"state".padEnd(width)}  ${views.map((v) => v.padStart(11)).join("")}\n`);
  names.forEach((name) => {
    const cells = views.map((v) => {
      const row = rows.find((r) => r.state === name && r.viewport === v);
      if (row === undefined) return "-".padStart(11);
      if (row.unreached !== undefined) return "UNREACHED".padStart(11);
      return (row.ok ? "ok" : "FAIL").padStart(11);
    });
    process.stdout.write(`${name.padEnd(width)}  ${cells.join("")}\n`);
  });
}

const base64 = (bytes) => Buffer.from(bytes).toString("base64");

const STACK_FRAME = /^ {4}at \S/;

const isRefusedReconnect = (line, error) => {
  const [first, ...rest] = error.split("\n");
  return first === line && rest.every((l) => STACK_FRAME.test(l));
};

export function logFaults(logs, errors) {
  const matches = (l, e) => {
    if (typeof l === "string") return l === e;
    return l.thrown === undefined ? isRefusedReconnect(l.refusedReconnect, e) : e.split("\n", 1)[0].endsWith(`: ${l.thrown}`);
  };
  const once = logs.filter((l) => typeof l !== "string");
  const extra = once.flatMap((l) => errors.filter((e) => matches(l, e)).slice(1));
  return {
    missing: logs.filter((l) => !errors.some((e) => matches(l, e))).map((l) => (typeof l === "string" ? l : (l.thrown ?? l.refusedReconnect))),
    unexpected: [...errors.filter((e) => !logs.some((l) => matches(l, e))), ...extra],
  };
}

export function unexpectedAlerts(state, alerts) {
  if (alerts.length === 0 || state.actions.some((a) => a.alerted !== undefined)) return null;
  return `the app asked alert_ask ${JSON.stringify(alerts)}, and the state asserts no alert`;
}

export async function stopChild(child) {
  if (child.pid === undefined || exited(child)) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

function waitExit(child, ms) {
  if (exited(child)) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function onFailure(work, cleanup) {
  try {
    return await work();
  } catch (e) {
    await cleanup().catch((c) => process.stderr.write(`layout-probe: cleanup failed too: ${c instanceof Error ? c.stack : String(c)}\n`));
    throw e;
  }
}

async function guarded(work, cleanup) {
  const result = await onFailure(work, cleanup);
  await cleanup();
  return result;
}

async function measureAll(cdp, origin, picked, oneSize, verbose, shotDir, traffic) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const errors = [];
  cdp.on((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Europe/Zurich" }, sessionId);
  await cdp.send("Emulation.setLocaleOverride", { locale: "en-GB" }, sessionId);

  const sizes = VIEWPORTS.filter((v) => oneSize === null || nameOf(v) === oneSize);
  if (sizes.length === 0) throw new NotMeasured(`--viewport ${oneSize} is none of the probe's sizes`);
  const rows = [];
  for (const size of sizes) {
    const [w, h] = size.size;
    const [sw, sh] = size.screen;
    const blank = await cdp.send("Page.navigate", { url: "about:blank" }, sessionId);
    if (typeof blank.errorText === "string" && blank.errorText !== "") throw new Error(`layout-probe: could not clear the page before ${nameOf(size)}: ${blank.errorText}`);
    const metricsAt = (zoom) =>
      cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { ...zoomedSize(w, h, zoom), deviceScaleFactor: zoom, mobile: size.touch, screenWidth: sw, screenHeight: sh },
        sessionId,
      );
    await metricsAt(1);
    let zoomNow = 1;
    await cdp.send("Emulation.setTouchEmulationEnabled", size.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }, sessionId);
    for (const state of picked.filter((s) => sizesOf(s).includes(nameOf(size)))) {
      const viewport = nameOf(size);
      if (state.zoom !== zoomNow) {
        await metricsAt(state.zoom);
        zoomNow = state.zoom;
      }
      const run = await runState(cdp, sessionId, origin, state, errors, traffic);
      if (run.unreached !== undefined) {
        rows.push({ state: state.name, viewport, ok: false, unreached: run.unreached, errors: run.errors });
        reportUnreached(state.name, viewport, run.unreached, run.errors);
        continue;
      }
      const r = run.reading;
      const tickets = Object.entries(r.tickets);
      if (tickets.length > 0) process.stdout.write(`tickets ${state.name} @ ${viewport}: ${tickets.map(([doc, n]) => `${doc} ${n}`).join(", ")}\n`);
      const alertWhy = unexpectedAlerts(state, r.alerts);
      const why =!r.scope.found
        ? `measures 3-8 are scoped to ${r.scope.name}, and the page has none`
        : r.missing.length > 0
          ? `the app asked for what no fixture answers: ${r.missing.join(", ")}`
          : alertWhy !== null
            ? alertWhy
            : r.text === 0
            ? "the app painted no text"
            : null;
      if (why !== null) {
        rows.push({ state: state.name, viewport, ok: false, unreached: why, errors: run.errors, reading: r });
        reportUnreached(state.name, viewport, why, run.errors);
        continue;
      }
      const verdict = judge(state, size, r, run.errors, run.notFound, state.opens ? formAt(size, state.zoom) : null);
      rows.push({ state: state.name, viewport, ...verdict, reading: r });
      if (verbose || !verdict.ok) report(state.name, viewport, verdict, r);
      if (shotDir !== null) {
        if (state.shotMedia !== null) await cdp.send("Emulation.setEmulatedMedia", { media: state.shotMedia }, sessionId);
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
        if (state.shotMedia !== null) await cdp.send("Emulation.setEmulatedMedia", { media: "" }, sessionId);
        const file = join(shotDir, `${state.name.replace(/\//g, "-")}-${viewport}.png`);
        await writeFile(file, Buffer.from(data, "base64"));
        process.stdout.write(`shot: ${file}\n`);
      }
    }
  }
  return rows;
}

export function partOf(list, part) {
  if (part === null) return list;
  const [, k, n] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(part) ?? [];
  if (k === undefined || Number(k) > Number(n)) throw new NotMeasured(`--part ${part} is not k/n with k from 1 to n`);
  return list.filter((_, i) => i % Number(n) === Number(k) - 1);
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const at = argv.indexOf(name);
    if (at === -1) return null;
    const v = argv[at + 1];
    if (v === undefined) throw new NotMeasured(`${name} needs a value`);
    return v;
  };
  const only = flag("--only");
  const part = flag("--part");
  const jsonOut = flag("--json");
  const shotDir = flag("--shot");
  const oneSize = flag("--viewport");
  const verbose = argv.includes("--verbose");

  if (!(await exists(join(DIST, "index.html")))) throw new NotMeasured(`nothing to measure, no index.html under ${DIST}; run npm run build first`);

  const template = await readFile(join(DIST, "index.html"), "utf8");
  if (!template.includes("<head>")) throw new Error("layout-probe: dist/index.html has no <head> to put the shim in");
  const matching = states().filter((s) => only === null || s.name.includes(only));
  if (matching.length === 0) throw new NotMeasured(`--only ${only} matched no state`);
  const picked = partOf(matching, part);
  if (picked.length === 0) throw new NotMeasured(`--part ${part} holds none of the ${matching.length} states`);
  const homeless = picked.filter((s) => !VIEWPORTS.some((v) => sizesOf(s).includes(nameOf(v))));
  if (homeless.length > 0) {
    homeless.forEach((s) => process.stdout.write(`layout-probe: FAILED, state ${s.name} has no viewport: its sizes "${s.sizes}" name ${sizesOf(s).join(", ")}, none of them a probe viewport\n`));
    return 1;
  }
  if (shotDir !== null) await mkdir(shotDir, { recursive: true });
  const built = buildFixtures();
  const zoomed = picked.map((s) => {
    const f = built[s.fixture];
    if (f === undefined) throw new Error(`layout-probe: no fixture ${s.fixture}`);
    return { ...s, zoom: zoomOn(s.device, f.platform) };
  });
  const fixtures = new Map(
    [...new Set(picked.map((s) => s.fixture))].map((name) => {
      const f = built[name];
      if (f === undefined) throw new Error(`layout-probe: no fixture ${name}`);
      return [name, { docs: Object.fromEntries(Object.entries(f.docs).map(([id, b]) => [id, base64(b)])), platform: f.platform, ipc: f.ipc, newDoc: f.newDoc === undefined ? null : base64(f.newDoc) }];
    }),
  );

  const indexHtml = (name) => {
    const state = picked.find((s) => s.name === name);
    if (state === undefined) return null;
    const payload = JSON.stringify({
      language: state.language,
      place: state.place,
      theme: state.theme,
      panes: state.panes,
      board: state.board,
      list: state.list,
      filter: state.filter,
      views: state.views,
      device: state.device,
      fixture: fixtures.get(state.fixture),
      clip: state.clip,
      clipIn: state.clipIn,
      dialog: state.dialog,
      across: state.across,
      floats: state.floats,
      net: state.net,
      fonts: FONTS,
    }).replace(/</g, "\\u003c");
    return template.replace("<head>", `<head>\n    <script>window.__PROBE__ = ${payload};</script>\n    <script>${SHIM}</script>`);
  };
  const bin = await findShell();
  const profile = await mkdtemp(join(tmpdir(), "webboard-layout-probe-"));
  const traffic = { current: freshTraffic(), held: null };
  const server = await onFailure(() => serve(indexHtml, traffic), () => rm(profile, { recursive: true, force: true }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const closeServer = () => {
    server.closeAllConnections();
    return new Promise((resolve, reject) => server.close((e) => (e === undefined ? resolve() : reject(e))));
  };
  const child = await onFailure(
    async () =>
      spawn(
        bin,
        ["--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "--hide-scrollbars=false", "--force-device-scale-factor=1", "--disable-lcd-text", "about:blank"],
        { stdio: ["ignore", "ignore", "pipe"] },
      ),
    async () => {
      await closeServer();
      await rm(profile, { recursive: true, force: true });
    },
  );
  let stderr = "";
  let startError = null;
  child.once("error", (e) => {
    startError = e;
  });
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });
  const cleanup = async () => {
    await closeServer();
    await stopChild(child);
    await rm(profile, { recursive: true, force: true });
  };

  const rows = await guarded(async () => {
    const url = await devtoolsUrl(child, profile, () => stderr, () => startError);
    const cdp = await Cdp.open(url);
    const lost = (what) => cdp.fail(new Error(`${what} (chrome-headless-shell ${exited(child) ? exitOf(child) : "still running"}); its stderr:\n${tailOf(stderr)}`));
    child.once("exit", () => lost("chrome-headless-shell exited mid-run"));
    cdp.watch((what) => waitExit(child, 1000).then(() => lost(what)));
    const measured = await measureAll(cdp, origin, zoomed, oneSize, verbose, shotDir, traffic);
    cdp.close();
    return measured;
  }, cleanup);

  if (rows.length === 0) throw new NotMeasured(`no picked state runs at --viewport ${oneSize}`);
  printTable(rows);
  if (jsonOut !== null) {
    await writeFile(jsonOut, JSON.stringify(rows, null, 1));
    process.stdout.write(`\nwritten: ${jsonOut}\n`);
  }
  const unreached = rows.filter((r) => r.unreached !== undefined);
  const failed = rows.filter((r) => r.unreached === undefined && !r.ok);
  if (failed.length > 0) {
    process.stdout.write(`\nlayout-probe: FAILED, ${failed.length} of ${rows.length} state runs broke the layout:\n`);
    failed.slice(0, 20).forEach((r) => process.stdout.write(`  ${r.state} @ ${r.viewport}: ${r.problems[0]}\n`));
  }
  if (unreached.length > 0) {
    process.stdout.write(`\nlayout-probe: NOT MEASURED, ${unreached.length} state run(s) never reached their state:\n`);
    unreached.slice(0, 20).forEach((r) => process.stdout.write(`  ${r.state} @ ${r.viewport}: ${r.unreached}\n`));
  }
  if (failed.length > 0) return 1;
  if (unreached.length > 0) return 2;
  process.stdout.write(`\nlayout-probe: PASS, ${rows.length} state runs over ${new Set(rows.map((r) => r.state)).size} states, every one contained.\n`);
  return 0;
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      if (e instanceof NotMeasured) {
        process.stderr.write(`layout-probe: not measured: ${e.message}\n`);
        process.exit(2);
      }
      process.stderr.write(`layout-probe: crashed: ${e instanceof Error ? e.stack : String(e)}\n`);
      process.exit(3);
    },
  );
}
