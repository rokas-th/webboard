import { T } from "../../text";

const { head } = T.people;

export const UNKNOWN_INITIALS = "?";

export const moreText = (n: number): string => `+${n}`;

export const {
  assign: ASSIGN,
  assignees: ASSIGNEES,
  unassigned: UNASSIGNED,
  assignMore: ASSIGN_MORE,
  addInSettings: ADD_PEOPLE_IN_SETTINGS,
  assigneesAre: assigneesLabel,
  assignTo: assignToLabel,
  unassign: unassignLabel,
  people: PEOPLE,
  empty: PEOPLE_EMPTY,
  foot: PEOPLE_FOOT,
  add: ADD_PERSON,
  addRow: ADD_PERSON_ROW,
  listFoot: PEOPLE_LIST_FOOT,
  editFoot: PEOPLE_EDIT_FOOT,
  personTitle: PERSON_TITLE,
  personGone: PERSON_GONE,
  newPlaceholder: NEW_PERSON_PLACEHOLDER,
  newLabel: NEW_PERSON_LABEL,
  removeRow: REMOVE_ROW,
  removePerson: REMOVE_PERSON,
  remove: REMOVE,
  giveTo: GIVE_TO_GROUP,
  sameName: sameNameText,
  reorder: personReorderLabel,
  colourOf: personColourLabel,
  nameOf: personNameLabel,
  initialsOf: personInitialsLabel,
  removeOf: removePersonLabel,
  removeEmpty: removeEmptyText,
  removeHeld: removeHeldText,
  trashedOfThem,
  thisIsMe: THIS_IS_ME,
  meGone: meGoneText,
  mineNeedsMe: MINE_NEEDS_ME,
  chooseMe: CHOOSE_ME,
  mine: mineTitle,
} = T.people;

export const PEOPLE_HEAD: readonly string[] = ["", "", head.name, head.initials, head.items, ""];
