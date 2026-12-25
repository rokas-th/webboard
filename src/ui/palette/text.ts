import { OTHER, T } from "../../text";
import { ASSIGN } from "../people/text";
import type { CommandGroup } from "./commands";

export const PALETTE_TEXT = T.palette;

export const GROUP_TEXT: Readonly<Record<CommandGroup, string>> = { ...T.palette.group, assign: ASSIGN };

export const OTHER_GROUP_TEXT: Readonly<Record<CommandGroup, string>> = { ...OTHER.palette.group, assign: OTHER.people.assign };
