import { T } from "../../text";
import { names as german } from "../../text/de/names";
import { names as english } from "../../text/en/names";
import { MAX_VALUES, MAX_VIEW_NAME, MAX_VIEWS, type FilterField, type Only, type Others, type When } from "./filter";

export const {
  title: FILTER,
  unreadable: FILTER_UNREADABLE,
  printNoneFits: PRINT_NONE_FITS,
  printed: printedFilter,
  button: filterButton,
  clear: CLEAR,
  person: PERSON,
  step: STEP,
  dates: DATES,
  more: MORE,
  show: SHOW,
  all: ALL,
  personIs: personButton,
  stepIs: stepButton,
  moreIs: moreButton,
  chosen: chosenText,
  removedStep: REMOVED_STEP,
  removedGroup: REMOVED_GROUP,
  removedValue: REMOVED_VALUE,
  tasks: tasksText,
  noneFits: NONE_FITS,
  onlyUndatedFit: ONLY_UNDATED_FIT,
  noMatch: noMatchText,
  noMatchInFilter: noMatchInFilterText,
  kept: keptText,
} = T.filter;

export const shortTasksText = T.search.count;

export const VALUE_LIMIT = T.filter.valueLimit(MAX_VALUES);

export const MORE_TITLES: Readonly<Record<Extract<FilterField, "kind" | "group">, string>> = { kind: T.filter.kind, group: T.filter.group };

export const WHEN_LABELS: Readonly<Record<When, string>> = T.filter.when;

export const ONLY_LABELS: Readonly<Record<Only, string>> = T.filter.only;

export const ONLY_HINTS: Readonly<Record<Only, string | null>> = { any: null, ...T.filter.hint, done: null, mine: null };

export const { title: OTHER_TASKS, label: OTHERS_IN_TIMELINE, lead: OTHERS_ARE } = T.filter.others;

export const OTHERS_ENDINGS: Readonly<Record<Others, string>> = T.filter.others.ending;

export const OTHERS_LABELS: Readonly<Record<Others, string>> = T.filter.others.choice;

export const { newView: NEW_VIEW, allTasks: ALL_TASKS } = T.names;

export const RESERVED_NAMES: readonly string[] = [english.allTasks, german.allTasks];

export const VIEWS = T.common.views;

export const VIEW_MENU_GLYPH = "⋯";

export const CHOSEN = "✓";

export const {
  changed: CHANGED,
  menu: VIEW_MENU,
  saveAs: SAVE_AS_VIEW,
  saveTitle: SAVE_VIEW_TITLE,
  name: VIEW_NAME,
  keeps: VIEW_KEEPS,
  save: SAVE,
  saveChanges: SAVE_CHANGES,
  undoChanges: UNDO_CHANGES,
  delete: DELETE_VIEW,
  saved: viewSaved,
  deleted: viewDeleted,
  gone: viewGone,
  enterName: ENTER_NAME,
  nameReserved,
  nameTaken,
} = T.filter.view;

export const NAME_TOO_LONG = T.filter.view.nameTooLong(MAX_VIEW_NAME);

export const VIEW_LIMIT = T.filter.view.limit(MAX_VIEWS);

export const { unreadable: VIEWS_UNREADABLE, newer: VIEWS_NEWER, startOver: START_OVER, startOverAsk: START_OVER_ASK, delete: DELETE, copyFailed } = T.filter.views;
