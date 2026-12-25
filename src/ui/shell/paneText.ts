import { T } from "../../text";

const { toolbar } = T.shell;
const { ctrl, alt } = T.common.key;

export const planListTitle = (open: boolean, command: boolean, attention: boolean): string => toolbar.planListTitle(open, command ? "⌘B" : `${ctrl} B`, attention);

export const inspectorTitle = (open: boolean, command: boolean): string => toolbar.inspectorTitle(open, command ? "⌥⌘I" : `${ctrl} ${alt} I`);
