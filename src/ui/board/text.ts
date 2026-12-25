import type { StepColour } from "../../domain/model";
import { T } from "../../text";

export const {
  byDates: BY_DATES,
  byDatesPhone: BY_DATES_PHONE,
  stepsBar: STEPS_BAR,
  noStepTab: NO_STEP_TAB,
  expand: EXPAND,
  show: SHOW,
  folded: foldedText,
  hiddenPage: hiddenPageText,
  leftHere: leftHereText,
  stepTab: stepTabLabel,
  nothingHere: NOTHING_HERE,
  clearSearch: CLEAR_SEARCH,
  nothingMatches: nothingMatchesText,
  noFitHere: NO_FIT_HERE,
  filtered: filteredText,
  dropToFinish: DROP_TO_FINISH,
  noOpenStep: NO_OPEN_STEP,
  noStep: NO_STEP,
  noStepLine: NO_STEP_LINE,
  moveAll: MOVE_ALL,
  hideLimit: HIDE_LIMIT,
  foldLimit: FOLD_LIMIT,
  prefsUnreadable: PREFS_UNREADABLE,
  prefsRecord,
  late: LATE,
  unscheduled: UNSCHEDULED,
  hiddenDone: hiddenDoneText,
  soon: soonText,
  overLimit,
  overLimitInAll,
  doneStrip: doneStripLabel,
  hiddenStrip: hiddenStripLabel,
  add: addLabel,
  more: moreLabel,
  collapse: collapseLabel,
  stepMenu: STEP_MENU,
  rename: RENAME,
  colourRow: COLOUR_ROW,
  limitRow: LIMIT_ROW,
  completesRow: COMPLETES_ROW,
  insertLeft: INSERT_LEFT,
  insertRight: INSERT_RIGHT,
  collapseRow: COLLAPSE_ROW,
  hideRow: HIDE_ROW,
  deleteRow: DELETE_ROW,
  nameOf: renameLabel,
  colourTitle,
  limitTitle,
  limitNote: LIMIT_NOTE,
  limitInput: LIMIT_INPUT,
  limitNone: LIMIT_NONE,
  clear: CLEAR,
  apply: APPLY,
  cardMenu: CARD_MENU,
  open: OPEN_ROW,
  moveTo: MOVE_TO,
  moveUp: MOVE_UP,
  moveDown: MOVE_DOWN,
  duplicate: DUPLICATE_ROW,
  selectionGone: SELECTION_GONE,
  groupNoStep: GROUP_NO_STEP,
  noStepNumber,
  draft: draftLabel,
  draftPlaceholder: DRAFT_PLACEHOLDER,
  deleteStep: DELETE_STEP,
  delete: DELETE,
  deleteAndMove: DELETE_AND_MOVE,
  moveItemsTo: MOVE_TO_GROUP,
  marksDone: MARKS_DONE,
  deleteEmpty: deleteEmptyText,
  moveItems: moveItemsTitle,
  hiddenOfThem,
  sameName: sameNameText,
  openInCompleting: openInCompletingText,
} = T.board;

const { head } = T.board.workflow;

export const {
  noCompleting: WORKFLOW_NO_COMPLETING,
  completesGroup: COMPLETES_GROUP,
  addStep: ADD_STEP,
  addStepRow: ADD_STEP_ROW,
  listFoot: WORKFLOW_LIST_FOOT,
  editFoot: WORKFLOW_EDIT_FOOT,
  completesFlag: COMPLETES_FLAG,
  stepTitle: STEP_TITLE,
  stepGone: STEP_GONE,
  deleteStep: deleteStepLabel,
  reorder: reorderLabel,
  limitOf: workflowLimitLabel,
  completes: completesLabel,
  newItems: newItemsText,
  newItemsByDates,
  newItemsDefault,
} = T.board.workflow;

export const COMPLETES_COLUMN = head.completes;

export const WORKFLOW_HEAD: readonly string[] = ["", "", head.name, head.items, head.limit, COMPLETES_COLUMN, ""];

export const countText = (n: number, limit: number | null): string => (limit === null ? `${n}` : `${n}/${limit}`);

export const emptyColumnText = (items: number, fits: number, completing: boolean, query: string): string => {
  if (items === 0) return completing ? DROP_TO_FINISH : NOTHING_HERE;
  return fits === 0 ? NO_FIT_HERE : nothingMatchesText(query);
};

export const colourName = (c: StepColour): string => T.board.colour[c];

export const completesTwiceText = (names: readonly string[]): string => {
  const [first] = names;
  if (first === undefined) throw new Error("Board: a completesTwice problem names no step");
  return T.board.completesTwice(names, first);
};

export const newStepName = (taken: readonly string[]): string => {
  const keys = new Set(taken.map((n) => n.toLowerCase()));
  const free = (n: string): boolean => !keys.has(n.toLowerCase());
  if (free(T.names.newStep)) return T.names.newStep;
  const n = Array.from({ length: taken.length + 1 }, (_, i) => i + 2).find((i) => free(T.names.newStepNumber(i)));
  if (n === undefined) throw new Error("Board: no free name for a new step");
  return T.names.newStepNumber(n);
};
