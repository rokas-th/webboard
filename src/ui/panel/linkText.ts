import type { Day } from "../../domain/dates";
import type { ItemId, LinkType } from "../../domain/model";
import type { StartReason } from "../../domain/schedule";
import { T } from "../../text";
import type { LinkedKind, LinkSide } from "../../text/en/panel";

const { why } = T.panel.links;

export type { LinkedKind, LinkSide as Side };

export const LINK_TYPES: readonly LinkType[] = ["FS", "SS", "FF", "SF"];

export const {
  heading: HEADING,
  add: ADD_LINK,
  pickerTitle: PICKER_TITLE,
  pickerField: PICKER_FIELD,
  pickerPlaceholder: PICKER_PLACEHOLDER,
  pickerNone: PICKER_NONE,
  pickerMore: moreText,
  alreadyLinked: ALREADY_LINKED,
  empty: emptyText,
  kindGroup: KIND_GROUP,
  kind: KIND_TITLE,
  sentence: linkSentence,
  thenWait: THEN_WAIT,
  waitUnit,
  waitField: WAIT_FIELD,
  waitLess: WAIT_LESS,
  waitMore: WAIT_MORE,
  edit: editLabel,
  remove: removeLabel,
  holds: HOLDS,
  leavesRoom: LEAVES_ROOM,
  waitingDays: WAITING_DAYS,
  room: roomText,
  needs: needsText,
  notCounted: NOT_COUNTED,
} = T.panel.links;

export const { heading: WHY_HEADING, picture: PICTURE_LABEL, nothingCounts: nothingCountsText } = why;

export interface WhyNames {
  kind: LinkedKind;
  name(id: ItemId): string;
  day(d: Day): string;
}

export function whyText(r: StartReason, o: WhyNames): string {
  if (r.kind === "held") {
    const [first, ...rest] = r.holders;
    if (first === undefined) throw new Error("whyText: a held date without a link that holds it");
    const { link } = first;
    return why.held({ start: o.day(r.start), from: o.name(link.from), type: link.type, counted: o.day(first.counted), lag: link.lag, others: rest.map((b) => o.name(b.link.from)) });
  }
  if (r.required === null) return why.free(o.kind);
  if (r.kind === "early") return why.early(o.day(r.start), o.day(r.required));
  return why.later(o.day(r.start), o.day(r.required), Math.min(...r.bounds.map((b) => b.room)));
}
