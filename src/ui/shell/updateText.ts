import type { AddedItem, FieldChange } from "../../actions/update";

export const addedText = (item: AddedItem): string => (item.back ? `Brought back from the Trash: ${item.name}` : `Added: ${item.name}`);

export const fieldText = (name: string, f: FieldChange): string => `${name} — ${f.field}: ${f.plan} → ${f.file}`;
