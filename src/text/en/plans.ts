import { years as yearList } from "../plural";
import type { Widen } from "../widen";
import { quoted as q, undotted } from "./words";

export interface Erased {
  name: string | null;
  elsewhere: { device: string | null } | null;
  unsynced: boolean;
  unread: string | null;
}

const from = (device: string | null): string => device ?? "another device";

const deleted = (e: Erased): string => `${e.name === null ? "A plan" : q(e.name)} was deleted forever${e.elsewhere === null ? "" : ` on ${from(e.elsewhere.device)}`}`;

const lost = (e: Erased): string => (e.unsynced ? ", including changes that had not synced" : "");

const unread = (e: Erased): string => (e.unread === null ? "" : ` WebBoard could not read it to check for changes that had not synced: ${undotted(e.unread)}.`);

export const plans = {
  readOnly: "This device was removed from the space; its plans are read-only.",
  newer: "This plan has changes from a newer WebBoard. Update to edit.",
  settled: "This choice was settled meanwhile.",
  repaired: "The last change before WebBoard stopped was cut off while saving and was not kept.",
  listRepaired: "The last change to the plan list before WebBoard closed was not saved.",
  notTrashed: "Move the plan to the Trash first.",
  notDamaged: "Nothing was loaded again: it is no longer damaged on this device.",
  alreadyGone: "This plan was already deleted forever.",
  beingPurged: "This plan is already being deleted.",
  connect: "Connect to the space to delete this plan forever.",
  moveReadOnly: "This device was removed from the space. Join again to move plans there.",
  incomplete: "This plan has not arrived yet; it opens once it syncs.",
  unreadSpace: "The plan list of a space on this device could not be read, so WebBoard cannot tell whether this plan belongs to it.",
  unreadEarlier: "WebBoard cannot tell whether this plan is one of the plans from an earlier version, so this version does not delete it.",
  earlier: "This plan is one of the plans from an earlier version, so this version cannot move it to the Trash, restore it or delete it.",
  unreadChange: (device: string | null, why: string): string => `A change from ${from(device)} could not be read: ${why}. Update WebBoard on this device.`,
  unreadListChange: (device: string | null, why: string): string => `A change to the plan list from ${from(device)} could not be read: ${why}. Update WebBoard on this device.`,
  unreadSharing: (plan: string): string => `The plan list holds a sharing entry for plan ${plan} that could not be read. Update WebBoard on this device.`,
  erased: (e: Erased, kept: string | null): string => `${deleted(e)}. It is erased from this device too${lost(e)}.${kept === null ? "" : ` ${kept}`}${unread(e)}`,
  notClosed: (e: Erased, why: string): string =>
    `${deleted(e)}${lost(e)}, but it could not be closed on this device, so its files were not removed: ${undotted(why)}. Restart WebBoard to try again.${unread(e)}`,
  filesKept: (e: Erased, why: string): string => `${deleted(e)}${lost(e)}, but its files on this device could not be removed: ${undotted(why)}. Restart WebBoard to try again.${unread(e)}`,
  moveUnfinished: (name: string, why: string): string => `Could not finish moving ${name} to the space: ${why}`,
  movedPart: (moved: number, all: number, name: string, why: string): string => `Moved ${moved} of ${all} plans to the space. ${name}: ${why}`,
  list: {
    title: "Plans",
    trash: "Trash",
    loading: "Loading…",
    name: "Plan name",
    toTrash: "Move to Trash",
    restore: "Restore",
    deleteForever: "Delete forever",
    toSpace: "Move to space",
    movedToSpace: (n: number): string => (n === 1 ? "Moved to the space" : `Moved ${n} plans to the space`),
  },
  file: { import: "Import plan…", importing: "Importing…", export: "Export plan…" },
  create: {
    button: "New plan…",
    creating: "Creating…",
    title: "New plan",
    empty: "Empty plan",
    fromTemplate: (name: string): string => `From template: ${name}`,
    fromPlan: (name: string): string => `From this plan: ${name}`,
  },
  copy: {
    menu: "Duplicate plan…",
    emptyPlan: "This plan is empty",
    title: "Duplicate plan",
    name: "Name",
    start: "Starts on",
    takeAlong: "Take along",
    people: "People and who is assigned",
    notes: "Notes",
    progress: "Progress (steps stay as they are)",
    notCopied: "History, baselines, Trash and sharing are not copied.",
    confirm: "Duplicate",
    noDates: "This plan has no dates, so there is no start to choose.",
    openChoices: "This plan has open choices. The copy takes the version shown now.",
    range: (from: string, to: string): string => `The new plan runs from ${from} to ${to}. Task lengths in working days stay the same.`,
    loading: (years: readonly number[]): string => `Loading holidays for ${years.join(", ")}…`,
    yearsFailed: (years: readonly number[], why: string): string => `Holidays for ${yearList("en", years)} could not be loaded: ${why} The dates are worked out without them.`,
    made: (name: string): string => `Plan ${q(name)} created.`,
    closed: (name: string): string => `${q(name)} is no longer open, so nothing was copied.`,
  },
  templates: {
    heading: "Templates",
    menu: "Template menu",
    saveMenu: "Save as template…",
    saveTitle: "Save as template",
    saveConfirm: "Save",
    name: "Name",
    keeps:
      "A template keeps groups, tasks, lengths, order, links and notes. It leaves out people, progress and real dates; you pick a start date when you use it. It is kept on this device and is not in “Back up…”.",
    use: "New plan from this template",
    useConfirm: "Create",
    noDates: "This template has no dates, so there is no start to choose.",
    gone: "The template was deleted, so no plan was created.",
    rename: "Rename…",
    renameTitle: "Rename template",
    renameConfirm: "Rename",
    remove: "Delete template",
    startNew: "Start a new list",
    fileKept: "The old file is kept.",
    useTitle: (name: string): string => `New plan from ${q(name)}`,
    useCommand: (name: string): string => `New plan from ${q(name)}…`,
    menuOf: (name: string): string => `Template menu for ${name}`,
    made: (plan: string): string => `Plan ${q(plan)} created from the template.`,
    saved: (name: string): string => `Template ${q(name)} saved.`,
    deleted: (name: string): string => `Template ${q(name)} deleted. No plan was changed.`,
    planClosed: (name: string): string => `${q(name)} is no longer open, so no template was saved.`,
  },
  several: {
    loading: (n: number, plan: string, first: string): string => `${n} failures while loading ${plan}; the first: ${first}`,
    purging: (n: number, plan: string, first: string): string => `${n} failures while purging ${plan}; the first: ${first}`,
    retrying: (n: number, first: string): string => `${n} plan-list retries failed; the first: ${first}`,
    saving: (n: number, first: string): string => `${n} documents failed to save; the first: ${first}`,
    closing: (n: number, first: string): string => `${n} documents failed to close; the first: ${first}`,
  },
  template: {
    newer: "These templates were saved by a newer WebBoard. Update to use them.",
    unread: (why: string): string => `Templates could not be read: ${why}`,
    foreign: (why: string): string => `templates.json does not hold WebBoard templates: ${why}.`,
    unreadable: (name: string, why: string): string => `${q(name)} cannot be read: ${why}`,
    gone: "This template was already deleted.",
    listed: (name: string): string => `${q(name)} is already in the list of templates.`,
  },
} as const;

export type PlansText = Widen<typeof plans>;
