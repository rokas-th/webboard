import type { PlacedField } from "../../actions/table";
import type { Field } from "../../import/table/columns";
import { T } from "../../text";

const { field, head, ...dialog } = T.import.dialog;

export const TABLE_TEXT = { ...dialog, presetName: T.names.importedTable, noCell: "—" };

export const TABLE_FIELDS: readonly (readonly [Field, string])[] = [
  ["name", field.name],
  ["group", field.group],
  ["start", field.start],
  ["end", field.end],
  ["days", field.days],
  ["who", field.who],
  ["step", field.step],
];

export const TABLE_MORE_FIELDS: readonly (readonly [Field, string])[] = [
  ["progress", field.progress],
  ["status", field.status],
  ["links", field.links],
  ["kind", field.kind],
  ["note", field.note],
];

export const TABLE_HEADS: readonly (readonly [PlacedField, string])[] = [
  ["name", head.name],
  ["group", head.group],
  ["step", head.step],
  ["who", head.who],
  ["start", head.start],
  ["days", head.days],
];
