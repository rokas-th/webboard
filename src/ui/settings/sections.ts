import { isTouchOs, type Platform, type Updates } from "../../platform";
import { OTHER, T, type Text } from "../../text";
import { textSizesOn } from "../device";
import type { SettingsSection } from "../state";
import { PANE_ORDER } from "../sync/SyncPanes";

export interface RowSpec {
  id: string;
  label: string;
  anchor: boolean;
  terms: readonly string[];
}

const { row: ROW, section: TITLES } = T.settings;

export const DEFAULTS_LABELS = ROW.defaults;

export const GENERAL_LABELS = ROW.general;

export const LOOK_LABELS = ROW.look;

export const FILES_LABELS = ROW.files;

export interface SectionSpec {
  id: SettingsSection;
  title: string;
  plan: boolean;
  terms: readonly string[];
  rows: readonly RowSpec[];
}

export interface SectionMatch {
  section: SectionSpec;
  rows: readonly RowSpec[];
  byTitle: boolean;
}

const PLAN_SECTIONS: readonly SettingsSection[] = ["overview", "people", "workflow", "working-time", "defaults", "baselines", "danger"];

const UPDATES_ROW = "updates";

const STORE_UPDATES: Readonly<Record<Updates, string | null>> = {
  self: null,
  store: null,
  ...T.settings.updatesFrom,
};

export const storeUpdatesLine = (platform: Platform): string | null => STORE_UPDATES[platform.updates];

const row = (id: string, label: string, anchor = true, terms: readonly string[] = []): RowSpec => ({ id, label, anchor, terms });

const sectionsIn = ({ settings: { row: names, section: titles }, sync: { pane } }: Text): readonly SectionSpec[] => {
  const section = (id: SettingsSection, rows: readonly RowSpec[]): SectionSpec => ({ id, title: titles[id], plan: PLAN_SECTIONS.includes(id), terms: [], rows });
  return [
    section("general", [
      row("language", names.general.language, true, ["language", "sprache", "deutsch", "german", "english"]),
      row("tab", names.general.tab, true, ["launch", "start"]),
      row("week", names.general.week, true, ["monday", "sunday", "montag", "sonntag"]),
      row("dates", names.general.dates, true, ["iso", "date", "datum"]),
      row("me", names.general.me, true, ["mine", "me", "person", "meine"]),
      row("device", names.general.device, true, ["device", "rename", "gerät", "umbenennen"]),
      row(UPDATES_ROW, names.general.updates),
      row("about", names.general.about),
    ]),
    section("theme", [
      row("themes", names.theme.themes, false),
      row("follow", names.theme.follow, false),
      row("colours", names.theme.colours, false),
      row("import", names.theme.import, false),
      row("readability", names.theme.readability, false),
      row("save", names.theme.save, false),
      row("density", names.look.density),
      row("text-size", names.look["text-size"]),
      row("glow", names.look.glow),
    ]),
    section("sync", [row("status", names.sync.status), ...PANE_ORDER.map((id) => row(id, pane[id]))]),
    section("files", [
      row("import", names.files.import),
      row("table", names.files.table, true, ["csv", "excel", "spreadsheet", "tabelle"]),
      row("export", names.files.export),
      row("ics", names.files.ics, true, ["ics", "calendar", "milestones", "kalender", "meilensteine"]),
      row("backup", names.files.backup, true, ["backup", "zip", "archive", "sicherung", "archiv"]),
    ]),
    section("overview", [row("name", names.overview.name)]),
    section("people", [row("people", names.people.people), row("add", names.people.add)]),
    section("workflow", [row("steps", names.workflow.steps), row("add", names.workflow.add), row("new-items", names.workflow.newItems)]),
    section("working-time", [row("region", names.workingTime.region), row("days", names.workingTime.days), row("closures", names.workingTime.closures), row("days-off", names.workingTime.daysOff)]),
    section("defaults", [
      row("duration", names.defaults.duration),
      row("dated", names.defaults.dated, true, ["dated", "undated"]),
      row("assignee", names.defaults.assignee),
      row("group", names.defaults.group, true, ["group", "gruppe"]),
      row("step", names.defaults.step),
    ]),
    section("baselines", [row("baselines", names.baselines.baselines)]),
    section("danger", [row("trash", names.danger.trash), row("delete", names.danger.delete)]),
  ];
};

const inOther = sectionsIn(OTHER);

const otherName = (name: string): readonly string[] => [name.toLowerCase()];

export const SETTINGS_SECTIONS: readonly SectionSpec[] = sectionsIn(T).map((s, i) => ({
  ...s,
  terms: otherName(inOther[i].title),
  rows: s.rows.map((r, n) => ({ ...r, terms: [...r.terms, ...otherName(inOther[i].rows[n].label)] })),
}));

export const isPlanSection = (id: SettingsSection): boolean => PLAN_SECTIONS.includes(id);

export const sectionTitle = (id: SettingsSection): string => TITLES[id];

export const cappedLookRows = (platform: Platform): readonly string[] => [...(isTouchOs(platform.os) ? ["density"] : []), ...(textSizesOn(platform).length < 2 ? ["text-size"] : [])];

const droppedRows = (id: SettingsSection, hasUpdates: boolean, platform: Platform, hasSyncTabs: boolean): readonly string[] =>
  id === "general" ? (hasUpdates || storeUpdatesLine(platform) !== null ? [] : [UPDATES_ROW]) : id === "theme" ? cappedLookRows(platform) : id === "sync" && !hasSyncTabs ? PANE_ORDER : [];

export function shownSections(hasPlan: boolean, hasUpdates: boolean, platform: Platform, hasSyncTabs = true): readonly SectionSpec[] {
  return SETTINGS_SECTIONS.filter((s) => (hasPlan || !s.plan) && (s.id !== "sync" || platform.sync === "offered")).map((s) => {
    const dropped = droppedRows(s.id, hasUpdates, platform, hasSyncTabs);
    return dropped.length === 0 ? s : { ...s, rows: s.rows.filter((r) => !dropped.includes(r.id)) };
  });
}

export function filterSections(list: readonly SectionSpec[], query: string): SectionMatch[] {
  const q = query.trim().toLowerCase();
  if (q === "") return list.map((s) => ({ section: s, rows: [], byTitle: false }));
  return list
    .map((s) => ({ section: s, rows: s.rows.filter((r) => r.label.toLowerCase().includes(q) || r.terms.some((t) => t.includes(q))), byTitle: [s.title.toLowerCase(), ...s.terms].some((t) => t.includes(q)) }))
    .filter((m) => m.byTitle || m.rows.length > 0);
}
