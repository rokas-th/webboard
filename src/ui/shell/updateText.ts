import type { AddedItem, FieldChange } from "../../actions/update";
import { T } from "../../text";

export const addedText = (item: AddedItem): string => (item.back ? T.shell.update.back(item.name) : T.shell.update.added(item.name));

export const fieldText = (name: string, f: FieldChange): string => T.shell.update.field(name, f.field, f.plan, f.file);
