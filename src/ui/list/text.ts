import { T } from "../../text";
import type { StatusLabel } from "./groups";
import type { GroupBy } from "./prefs";

export const {
  prefsUnreadable: LIST_PREFS_UNREADABLE,
  sortLimit: SORT_LIMIT,
  sortTitle: SORT_TITLE,
  sortWay: sortDirText,
  sortRank: sortRankText,
  noStep: NO_STEP,
  notInGroup: NOT_IN_A_GROUP,
  groupBy: GROUP_BY,
  groupButton: GROUP_PREFIX,
  byHand: BY_HAND,
  arrangeByHand: ARRANGE_BY_HAND,
  sorted: sortedText,
  sortedKey: sortedKeyText,
  sortedRefusal,
  moved: movedSay,
  inGroup: inGroupSay,
  inStep: inStepSay,
  assigned: assignedSay,
  unassigned: unassignedSay,
  into: intoText,
  notShown: notShownText,
  addTask: ADD_TASK,
  addTaskTo: addTaskLabel,
  tooManyLines: tooManyLinesText,
  groupLost: groupLostText,
  stepLost: stepLostText,
  personLost: personLostText,
  savedHidden: savedHiddenText,
  savedHiddenMany: savedHiddenManyText,
  cell: cellLabel,
  editor: editorLabel,
  oldStays: oldStaysText,
  goneUnsaved: goneUnsavedText,
  changedUnsaved: changedUnsavedText,
  items: itemsText,
  lateBy: lateText,
  progress: progressText,
  resize: resizeLabel,
  columns: COLUMNS_TITLE,
  move: moveLabel,
  handle: handleTitle,
  pinned: PINNED,
  sortAndGroup: SORT_AND_GROUP,
  sortBy: SORT_BY,
  noDates: NO_DATES,
  span: spanText,
  record: recordText,
} = T.list;

export const {
  title: COLUMN_MENU,
  ascending: SORT_ASCENDING,
  descending: SORT_DESCENDING,
  second: ADD_SECOND_KEY,
  third: ADD_THIRD_KEY,
  unsort: REMOVE_FROM_SORT,
  hide: HIDE_COLUMN,
  fit: SIZE_TO_FIT,
  auto: AUTO_WIDTH,
  columns: COLUMNS_MORE,
  reset: RESET_COLUMNS,
} = T.list.menu;

export const { task: TASK, milestone: MILESTONE } = T.list.kind;

export const CLOSE = T.common.close;

export const GROUP_LABELS: Readonly<Record<GroupBy, string>> = T.list.grouping;

export const STATUS_TEXT: Readonly<Record<StatusLabel, string>> = T.list.status;

export const SORT_UP = "▲";

export const SORT_DOWN = "▼";

export const PULL_CARET = "▾";

export const META_SEP = " · ";
