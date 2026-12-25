import type { GanttCounts, GanttTrimmed } from "../../import/gantt";
import type { DateOrder } from "../../import/table/values";
import { years as yearList } from "../plural";
import type { Widen } from "../widen";
import { count, quoted as q, tasks } from "./words";

const grouped = (n: number): string => n.toLocaleString("en-US");

const list = (names: readonly string[]): string => names.join(", ");

const orders: Readonly<Record<DateOrder, string>> = { dmy: "day.month.year", mdy: "month/day/year" };

const trimNote = "once spaces at the start or end are removed";

const spelled = (spellings: readonly string[] | null): string => (spellings === null ? "" : ` ${trimNote} (${list(spellings)})`);

const linked = (from: string, to: string, link: string | null): string => `the link ${from} → ${to}${link === null ? "" : ` (${link})`}`;

export const importing = {
  orders,
  milestone: "Milestone",
  column: (n: number): string => `Column ${n}`,
  dialog: {
    menu: "Import CSV…",
    title: "Import a CSV table",
    choose: "Choose a file…",
    paste: "or paste rows from a spreadsheet:",
    text: "Table text",
    columns: "Which column holds what? WebBoard has guessed from the headings.",
    dates: "Dates like 03/05/2027 mean",
    more: "More columns",
    notThere: "(not in the table)",
    into: "Import into",
    newPlan: "A new plan",
    planName: "Plan name",
    check: "Please check:",
    chooseName: "Choose the column with the task names.",
    chooseInto: "Choose where the tasks go.",
    loading: "Loading holidays…",
    changed: "The plan changed; check the list again.",
    discardTitle: "Discard this import?",
    discardMessage: "Nothing has been imported yet.",
    thisPlan: (name: string): string => `This plan, ${q(name)}`,
    guessedEncoding: (file: string): string => `${q(file)} is not Unicode text, so it was read as Windows-1252. Check the accented letters.`,
    missing: (years: readonly number[]): string => `Holidays for ${yearList("en", years)} could not be loaded. The days are counted without them.`,
    lacking: (years: readonly number[]): string => `The plan has no holidays for ${yearList("en", years)}. The days are counted without them.`,
    closed: (name: string): string => `${q(name)} is no longer open.`,
    others: (n: number): string => `and ${n} more`,
    ready: (n: number, of: number): string => `${n} of ${of} rows can be imported.`,
    confirm: (n: number): string => `Import ${tasks(n)}`,
    field: {
      name: "Task name",
      group: "Group",
      start: "Start",
      end: "End",
      days: "Days",
      who: "Person",
      step: "Step",
      progress: "Progress",
      status: "Status",
      links: "Depends on",
      kind: "Kind",
      note: "Note",
    },
    head: { name: "Task", group: "Group", step: "Step", who: "Person", start: "Start", days: "Days" },
  },
  file: {
    notText: (file: string): string => `“${file}” is not a text table. In a spreadsheet, save it as CSV first.`,
    tooLarge: "This table is larger than 2 MB. Split it into smaller tables.",
    tooManyRows: (n: number, most: number): string => `This table has ${grouped(n)} rows. WebBoard imports up to ${grouped(most)} at once; split it into smaller tables.`,
    openQuote: (n: number): string => `The quote opened in row ${n} is never closed, so the table cannot be read.`,
  },
  row: {
    noName: (n: number): string => `Row ${n} has no task name and is left out.`,
    start: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the start "${cell}" is not a date, so the task has no dates.`,
    end: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the end "${cell}" is not a date, so the task gets 1 day.`,
    milestoneEnd: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the end "${cell}" is not a date, so the milestone has no date.`,
    endWithDays: (n: number, name: string, cell: string, days: number): string =>
      days === 1
        ? `Row ${n}, "${name}": the end "${cell}" is not a date, so the 1 day in the table counts.`
        : `Row ${n}, "${name}": the end "${cell}" is not a date, so the ${days} days in the table count.`,
    endFirst: (n: number, name: string): string => `Row ${n}, "${name}": the end is before the start, so the task gets 1 day.`,
    endAlone: (n: number, name: string): string => `Row ${n}, "${name}": there is an end but no start, so the task has no dates.`,
    dayOff: (n: number, name: string, from: string, to: string): string => `Row ${n}, "${name}": the start ${from} is a day off, so it moves to ${to}.`,
    outOfRange: (n: number, name: string, start: string): string => `Row ${n}, "${name}": no working day follows the start ${start} before the year 2200, so the task has no dates.`,
    days: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the days "${cell}" are not a whole number from 1 to 3650, so the task gets 1 day.`,
    tooLong: (n: number, name: string): string => `Row ${n}, "${name}": from start to end is more than 3650 working days, so the task gets 1 day.`,
    progress: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the progress "${cell}" is not a number from 0 to 100 and is left out.`,
    kind: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the kind "${cell}" is not known, so it becomes a task.`,
    extraCells: (n: number, name: string): string => `Row ${n}, "${name}": the row has more cells than there are headings; the extra ones are left out.`,
    groupDeep: (n: number, name: string, levels: number, most: number): string =>
      `Row ${n}, "${name}": the group has ${grouped(levels)} levels, but WebBoard imports up to ${grouped(most)}, so the group is left out.`,
    linkUnknown: (n: number, name: string, to: string): string => `Row ${n}, "${name}": no task is called "${to}", so that dependency is left out.`,
    linkSeveral: (n: number, name: string, to: string, count: number): string => `Row ${n}, "${name}": ${count} tasks are called "${to}", so that dependency is left out.`,
    linkLoop: (n: number, name: string, to: string): string => `Row ${n}, "${name}": the dependency on "${to}" would make a loop and is left out.`,
    linkUnusable: (n: number, name: string, to: string): string => `Row ${n}, "${name}": the dependency on "${to}" cannot be used and is left out.`,
    tooManyPeople: (n: number, name: string): string => `Row ${n}, "${name}": more than 8 people; only the first 8 are assigned.`,
    onePerson: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": “${cell}” is read as one person. Put a semicolon between several people.`,
    personLong: (n: number, name: string, person: string): string => `Row ${n}, "${name}": the name "${person}" is longer than 64 characters and is left out.`,
    personRemoved: (n: number, name: string, person: string): string => `Row ${n}, "${name}": "${person}" was removed from the exported plan and is not assigned.`,
    milestoneWaits: (n: number, name: string, cell: string): string =>
      `Row ${n}, "${name}": a milestone that waits on tasks is done when they are, so "${cell}" is not taken over.`,
  },
  table: {
    headings: (n: number): string => `Row ${n} is read as the headings and is not imported.`,
    bothOrders: (order: DateOrder): string => `Every date here fits both day.month and month/day. WebBoard reads them as ${orders[order]}.`,
    unread: (names: readonly string[]): string => (names.length === 1 ? `Not read: the column ${names[0]}.` : `Not read: the columns ${list(names)}.`),
    missingSteps: (names: readonly string[], step: string): string =>
      names.length === 1 ? `The step ${names[0]} is not in this plan. Its tasks go to "${step}".` : `The steps ${list(names)} are not in this plan. Their tasks go to "${step}".`,
    missingStepsOpen: (names: readonly string[]): string =>
      names.length === 1 ? `The step ${names[0]} is not in this plan. Its tasks count as not started.` : `The steps ${list(names)} are not in this plan. Their tasks count as not started.`,
    missingStepsRead: (names: readonly string[]): string =>
      names.length === 1
        ? `The step ${names[0]} is not in this plan. The status of its tasks comes from the other columns.`
        : `The steps ${list(names)} are not in this plan. The status of their tasks comes from the other columns.`,
    unknownStatus: (names: readonly string[]): string =>
      `${names.length === 1 ? `The status word ${names[0]} is` : `The status words ${list(names)} are`} not known. The step and the progress of these tasks decide; without them they count as not started.`,
    sameGroups: (path: string, count: number): string => `This plan has ${count} groups called "${path}". The tasks go into the first one.`,
    newPeopleHere: (names: readonly string[]): string =>
      names.length === 1 ? `New in this plan: ${names[0]}. This person is added.` : `New in this plan: ${list(names)}. They are added as people.`,
    newPeople: (names: readonly string[]): string => `People added: ${list(names)}.`,
  },
  gantt: {
    at: (where: string, why: string): string => `${where}: ${why}`,
    file: "The .gantt file",
    fileName: "file name",
    planName: "The plan name",
    planNameField: "plan name",
    task: (id: number): string => `Task ${id}`,
    namedTask: (id: number, name: string): string => `Task ${id} ${name}`,
    subtask: (i: number, parent: number): string => `the subtasks[${i}] of Task ${parent}`,
    entry: (id: string): string => `data entry ${id}`,
    info: (where: string): string => `${where} info`,
    inZone: (where: string, zone: string): string => `${where} in ${zone}`,
    timeIn: (zone: string): string => `The time in ${zone}`,
    nothing: "nothing",
    notUtf8: (why: string): string => `The .gantt file is not UTF-8 text: ${why}`,
    notJson: (why: string): string => `The .gantt file is not JSON: ${why}`,
    topField: (field: string): string => `The .gantt file has an unknown top-level field ${field}`,
    advancedField: (field: string): string => `The .gantt file has an unknown field advanced.${field}`,
    noTasks: "The .gantt file has no tasks in data",
    noLeaves: "The .gantt file has no task or milestone",
    refused: (why: readonly string[]): string => `WebBoard refuses the plan: ${why.join("; ")}`,
    idTwice: (id: number): string => `TaskID ${id} appears twice`,
    lacks: (where: string, part: string): string => `${where} has no ${part}`,
    notInstant: (where: string, shown: string): string => `${where} is not a UTC instant like 2026-09-01T06:00:00.000Z: ${shown}`,
    notTime: (where: string, shown: string): string => `${where} is not a real date and time: ${shown}`,
    offset: (shown: string, zone: string, want: number): string => `advanced.timezoneOffset is ${shown}, but ${zone}'s standard-time offset is ${want}`,
    idRenamed: (id: string, names: readonly string[]): string => `The .gantt file gives resourceId ${id} the names ${names.join(" and ")}`,
    nameShared: (name: string, ids: readonly string[], trimmed: boolean): string => `The .gantt file has two resources named ${name} ${trimmed ? `${trimNote} ` : ""}(${list(ids)})`,
    peopleClash: (one: string, other: string, spellings: readonly string[] | null): string =>
      `The .gantt file names resources ${one} and ${other}${spelled(spellings)}, which WebBoard would show as one person`,
    why: {
      notObject: (shown: string): string => `is not an object: ${shown}`,
      notList: (field: string, shown: string): string => `${field} is not a list: ${shown}`,
      notText: (field: string, shown: string): string => `${field} is not text: ${shown}`,
      notWhole: (field: string, min: number, max: number | null, shown: string): string =>
        `${field} is not a whole number ${max === null ? `of at least ${min}` : `from ${min} to ${max}`}: ${shown}`,
      notName: (field: string, why: string): string => `${field} cannot be a WebBoard name (${why})`,
      notPersonName: (field: string, why: string): string => `${field} cannot be a WebBoard person name (${why})`,
      notId: (field: string, shown: string): string => `${field} is not text or a number: ${shown}`,
      blank: (field: string): string => `${field} is blank`,
      unknownField: (field: string): string => `unknown field ${field}`,
      notZone: (shown: string): string => `is not an IANA time zone: ${shown}`,
      noCharacter: (entity: string): string => `holds an entity that is no character: ${entity}`,
      unknownEntity: (entity: string): string => `holds an entity it cannot decode: ${entity}`,
      comment: "holds a comment (<!--); the converter keeps no hidden text",
      strayBracket: (shown: string): string => `holds a < that starts no allow-listed tag: ${shown}`,
      unknownTag: (tag: string, known: readonly string[]): string => `holds the tag ${tag}, which the converter does not read (it reads ${list(known)})`,
      unknownAttribute: (attribute: string, tag: string, known: readonly string[]): string => `holds the attribute ${attribute} in ${tag}; only ${known.join(" and ")} are allowed`,
      stampNoDate: (stamp: string): string => `its date stamp ${stamp} is not a calendar date`,
      stampOutside: (stamp: string, first: string, last: string): string => `its date stamp ${stamp} is not a date from ${first} to ${last}`,
      startOutside: (start: string, first: string, last: string): string => `StartDate ${start} is not a date from ${first} to ${last}`,
      durationUnit: (shown: string): string => `DurationUnit is ${shown}, not "day"`,
      predecessor: (entry: string): string => `Predecessor entry ${entry} is not <TaskID><type>[+|-<n> days]`,
      predecessorType: (entry: string, type: string, known: readonly string[]): string => `Predecessor entry ${entry} has link type ${type}, not one of ${list(known)}`,
      predecessorUnit: (entry: string, unit: string): string => `Predecessor entry ${entry} has lag unit ${unit}, not day or days`,
      predecessorLag: (entry: string, lag: string): string => `Predecessor entry ${entry} has lag ${lag}, not a whole number of days`,
      predecessorFar: (entry: string, most: number): string => `Predecessor entry ${entry} has a lag beyond ${most} working days either way`,
      predecessorUnknown: (id: number): string => `Predecessor names unknown TaskID ${id}`,
      predecessorSelf: "Predecessor names the task itself",
      predecessorGroup: (id: number): string => `Predecessor names TaskID ${id}, a group (it has subtasks), and WebBoard cannot link a group`,
      predecessorTwice: (id: number): string => `Predecessor names TaskID ${id} twice`,
      groupLinked: "is a group (it has subtasks), and WebBoard cannot link a group, but it has a Predecessor",
      personTwice: (name: string, spellings: readonly string[] | null): string => `resources names ${name} twice${spelled(spellings)}`,
      peopleMost: (n: number, most: number): string => `has ${n} resources; WebBoard assigns at most ${most} people to an item`,
      noDays: (shown: string): string => `is not a non-empty list of day names: ${shown}`,
      unknownDay: (shown: string): string => `names a day it cannot read: ${shown}`,
      dayTwice: (shown: string): string => `names ${shown} twice`,
      projectBound: (shown: string): string => `is set (${shown}); WebBoard has no project date bounds to put it in`,
      holidays: (shown: string): string => `is not empty (${shown}); the converter maps no holidays`,
    },
    differs: {
      dates: "WebBoard would show different dates than the .gantt file:",
      statuses: "WebBoard would show a different status than the .gantt file:",
      states: "WebBoard would show the plan in conflict or held:",
      unscheduled: (task: string, start: string, end: string): string => `${task}: source ${start} → ${end}, WebBoard leaves it unscheduled`,
      moved: (task: string, start: string, end: string, shownStart: string, shownEnd: string): string => `${task}: source ${start} → ${end}, WebBoard ${shownStart} → ${shownEnd}`,
      status: (task: string, given: string, shown: string | null): string => `${task}: the .gantt file gives ${given}, WebBoard derives ${shown ?? "no status"}`,
      held: (task: string): string => `${task} is held by an open choice`,
      choices: (n: number, kinds: readonly string[]): string => `WebBoard opens ${count(n, "choice", "choices")}: ${list(kinds)}`,
      dayOff: (task: string, from: string): string => `${task} starts on a day off and shows from ${from}`,
      loop: (from: string, to: string, link: string | null): string => `${linked(from, to, link)} is part of a loop`,
      early: (from: string, to: string, link: string | null, need: string): string => `${linked(from, to, link)} needs ${to} to start on ${need} or later`,
    },
    dropped: {
      colour: (n: number): string => `color on ${count(n, "item", "items")}`,
      groupDates: (n: number): string => `group dates, duration and progress on ${count(n, "group", "groups")} (WebBoard derives group spans)`,
      groupPeople: (groups: readonly { name: string; people: readonly string[] }[]): string =>
        `resources on ${count(groups.length, "group", "groups")} (WebBoard assigns people to tasks and milestones only): ${groups.map((g) => `${g.name} has ${list(g.people)}`).join("; ")}`,
      ids: (n: number): string => `resources[].resourceId on ${count(n, "resource", "resources")}`,
      units: (n: number): string => `resources[].unit on ${count(n, "resource", "resources")}`,
      list: (n: number, idle: readonly string[]): string =>
        `the top-level resources list (${count(n, "entry", "entries")}${idle.length === 0 ? "" : `; on no task or milestone: ${list(idle)}`})`,
      display: (settings: readonly string[]): string => `advanced display settings: ${list(settings)}`,
      conflictOption: (shown: string): string => `dependencyConflict ${shown} (a scheduling option of the source tool; WebBoard keeps its own link rules)`,
    },
    counts: (c: GanttCounts): string =>
      list([
        count(c.groups, "group", "groups"),
        count(c.tasks, "task", "tasks"),
        count(c.milestones, "milestone", "milestones"),
        count(c.links, "link", "links"),
        count(c.notes, "note", "notes"),
        ...(c.people > 0 ? [count(c.people, "person", "people"), count(c.assignments, "assignment", "assignments")] : []),
      ]),
    trimmed: (t: GanttTrimmed): string =>
      [...(t.items === 0 ? [] : [count(t.items, "item name", "item names")]), ...(t.people === 0 ? [] : [count(t.people, "person name", "person names")])].join(" and "),
  },
} as const;

export type ImportText = Widen<typeof importing>;
