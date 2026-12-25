import type { Widen } from "../widen";

const mineUntil = "Mine shows nothing until you choose again.";

export const people = {
  assign: "Assign",
  assignees: "Assignees",
  unassigned: "Unassigned",
  assignMore: "Assign…",
  addInSettings: "Add people in Settings…",
  assigneesAre: (names: readonly string[]): string => `Assignees: ${names.join(", ")}`,
  assignTo: (name: string): string => `Assign to ${name}`,
  unassign: (name: string): string => `Unassign ${name}`,
  people: "People",
  head: { name: "Name", initials: "Initials", items: "Items" },
  empty: "No people yet. Add someone to assign tasks and milestones.",
  foot: "Order here is the order of avatars on cards. Up to 8 people per item.",
  add: "+ Add person",
  addRow: "Add person",
  listFoot: "Tap Edit to reorder or remove people.",
  editFoot: "Drag a handle to reorder, tap the red minus to remove. Tap Done when finished.",
  personTitle: "Person",
  personGone: "This person is no longer in this plan.",
  newPlaceholder: "Name",
  newLabel: "Name of the new person",
  removeRow: "Remove…",
  removePerson: "Remove person",
  remove: "Remove",
  giveTo: "Give the items to",
  sameName: (name: string): string => `More than one person is named “${name}”. Rename one.`,
  reorder: (name: string): string => `Reorder ${name}`,
  colourOf: (name: string): string => `Colour of ${name}`,
  nameOf: (name: string): string => `Name of ${name}`,
  initialsOf: (name: string): string => `Initials of ${name}`,
  removeOf: (name: string): string => `Remove ${name}`,
  removeEmpty: (name: string): string => `Remove “${name}” from this plan? No item is assigned to them.`,
  removeHeld: (name: string, n: number): string => `“${name}” is assigned to ${n === 1 ? "1 item" : `${n} items`}. Give them to…`,
  trashedOfThem: (n: number): string => `${n} of them ${n === 1 ? "is" : "are"} in the Trash.`,
  thisIsMe: "This is me",
  meGone: (name: string | null): string =>
    name === null ? `The person chosen as you is not in this plan’s people. ${mineUntil}` : `“${name}” was removed from this plan’s people. ${mineUntil}`,
  mineNeedsMe: "Mine needs “This is me”. Choose who you are in Settings › General.",
  chooseMe: "Choose…",
  mine: (name: string): string => `Open items assigned to ${name} (This is me)`,
} as const;

export type PeopleText = Widen<typeof people>;
