import type { PlacedField } from "../../actions/table";
import type { Field } from "../../import/table/columns";
import { yearsText } from "./copyText";

const count = (n: number): string => (n === 1 ? "1 task" : `${n} tasks`);

export const TABLE_TEXT = {
  menu: "Import CSV…",
  title: "Import a CSV table",
  choose: "Choose a file…",
  paste: "or paste rows from a spreadsheet:",
  text: "Table text",
  columns: "Which column holds what? WebBoard has guessed from the headings.",
  dates: "Dates like 03/05/2027 mean",
  more: "More columns",
  notThere: "(not in the table)",
  into: "Import into",
  newPlan: "A new plan",
  planName: "Plan name",
  presetName: "Imported table",
  noCell: "—",
  check: "Please check:",
  chooseName: "Choose the column with the task names.",
  chooseInto: "Choose where the tasks go.",
  loading: "Loading holidays…",
  changed: "The plan changed; check the list again.",
  discardTitle: "Discard this import?",
  discardMessage: "Nothing has been imported yet.",
  thisPlan: (name: string): string => `This plan, “${name}”`,
  guessedEncoding: (file: string): string => `“${file}” is not Unicode text, so it was read as Windows-1252. Check the accented letters.`,
  missing: (years: readonly number[]): string => `Holidays for ${yearsText(years)} could not be loaded. The days are counted without them.`,
  lacking: (years: readonly number[]): string => `The plan has no holidays for ${yearsText(years)}. The days are counted without them.`,
  closed: (name: string): string => `“${name}” is no longer open.`,
  others: (n: number): string => `and ${n} more`,
  ready: (n: number, of: number): string => `${n} of ${of} rows can be imported.`,
  confirm: (n: number): string => `Import ${count(n)}`,
} as const;

export const TABLE_FIELDS: readonly (readonly [Field, string])[] = [
  ["name", "Task name"],
  ["group", "Group"],
  ["start", "Start"],
  ["end", "End"],
  ["days", "Days"],
  ["who", "Person"],
  ["step", "Step"],
];

export const TABLE_MORE_FIELDS: readonly (readonly [Field, string])[] = [
  ["progress", "Progress"],
  ["status", "Status"],
  ["links", "Depends on"],
  ["kind", "Kind"],
  ["note", "Note"],
];

export const TABLE_HEADS: readonly (readonly [PlacedField, string])[] = [
  ["name", "Task"],
  ["group", "Group"],
  ["step", "Step"],
  ["who", "Person"],
  ["start", "Start"],
  ["days", "Days"],
];
