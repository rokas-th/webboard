import { normalizeName } from "../../actions/names";
import type { IsoDate } from "../../domain/dates";
import { guessColumns, type Field, type Picks } from "./columns";
import { columnName, rowProblem, tableProblem } from "./problems";
import type { Table, TableLine } from "./text";
import { fitsBothOrders, progressReader, readDate, readDays, type DateOrder } from "./values";

export type BadCell = "start" | "days";

export interface ReadRow {
  n: number;
  name: string;
  group: readonly string[];
  kind: "task" | "milestone";
  start: IsoDate | null;
  end: IsoDate | null;
  days: number | null;
  who: string;
  step: string;
  status: string;
  progress: number | null;
  links: string;
  note: string;
  bad: ReadonlySet<BadCell>;
}

export interface Problem {
  n: number | null;
  text: string;
}

export interface ReadTable {
  rows: readonly ReadRow[];
  problems: readonly Problem[];
}

export const GROUP_SEPARATOR = " › ";

type SaidKind = "milestone" | "task" | "nothing" | "unknown";

const KINDS: ReadonlyMap<string, SaidKind> = new Map([
  ["milestone", "milestone"],
  ["meilenstein", "milestone"],
  ["task", "task"],
  ["aufgabe", "task"],
  ["vorgang", "task"],
  ["", "nothing"],
]);

const cellIn = (line: TableLine, picks: Picks, field: Field): string => {
  const at = picks[field];
  return at === undefined ? "" : (line.cells[at] ?? "");
};

const columnOf = (table: Table, picks: Picks, field: Field): string[] => (picks[field] === undefined ? [] : table.lines.map((l) => cellIn(l, picks, field)));

export function dateCells(table: Table, picks: Picks): readonly string[] {
  return [...columnOf(table, picks, "start"), ...columnOf(table, picks, "end")];
}

export const groupPath = (cell: string): string[] => cell.split(GROUP_SEPARATOR).filter((part) => part.trim() !== "").map(normalizeName);

interface Dates {
  start: IsoDate | null;
  end: IsoDate | null;
  days: number | null;
  bad: readonly BadCell[];
  texts: readonly string[];
}

interface DateInput {
  n: number;
  name: string;
  startCell: string;
  endCell: string;
  daysCell: string;
  order: DateOrder;
}

const milestoneDates = (x: DateInput): Dates => {
  const start = readDate(x.startCell, x.order);
  const badStart = x.startCell !== "" && start === null;
  const end = readDate(x.endCell, x.order);
  const badEnd = x.startCell === "" && x.endCell !== "" && end === null;
  return {
    start: start ?? (badStart ? null : end),
    end: null,
    days: null,
    bad: badStart || badEnd ? ["start"] : [],
    texts: badStart ? [rowProblem.start(x.n, x.name, x.startCell)] : badEnd ? [rowProblem.milestoneEnd(x.n, x.name, x.endCell)] : [],
  };
};

const taskDates = (x: DateInput): Dates => {
  const start = readDate(x.startCell, x.order);
  const badStart = x.startCell !== "" && start === null;
  const startTexts = badStart ? [rowProblem.start(x.n, x.name, x.startCell)] : [];
  const startBad: readonly BadCell[] = badStart ? ["start"] : [];
  const end = readDate(x.endCell, x.order);
  if (start !== null && end !== null) {
    if (end < start) return { start, end: null, days: null, bad: ["days"], texts: [rowProblem.endFirst(x.n, x.name)] };
    return { start, end, days: null, bad: [], texts: [] };
  }
  const read = readDays(x.daysCell);
  const days = read === 0 ? null : read;
  const badEnd = x.endCell !== "" && end === null;
  const badDays = x.daysCell !== "" && days === null;
  return {
    start,
    end: null,
    days,
    bad: [...startBad, ...(badDays || (badEnd && days === null) ? (["days"] as const) : [])],
    texts: [
      ...startTexts,
      ...(badEnd ? [days === null ? rowProblem.end(x.n, x.name, x.endCell) : rowProblem.endWithDays(x.n, x.name, x.endCell, days)] : []),
      ...(end !== null && x.startCell === "" ? [rowProblem.endAlone(x.n, x.name)] : []),
      ...(badDays ? [rowProblem.days(x.n, x.name, x.daysCell)] : []),
    ],
  };
};

export function readRows(table: Table, picks: Picks, order: DateOrder): ReadTable {
  if (picks.name === undefined) return { rows: [], problems: [] };
  const progressOf = progressReader(columnOf(table, picks, "progress"));
  const read = table.lines.map((line): { row: ReadRow | null; texts: readonly string[] } => {
    const cell = (field: Field): string => cellIn(line, picks, field);
    const { n } = line;
    if (cell("name") === "") return { row: null, texts: [rowProblem.noName(n)] };
    const name = normalizeName(cell("name"));
    const said = KINDS.get(cell("kind").toLowerCase()) ?? "unknown";
    const kind = said === "milestone" || (said === "nothing" && readDays(cell("days")) === 0) ? "milestone" : "task";
    const input: DateInput = { n, name, startCell: cell("start"), endCell: cell("end"), daysCell: cell("days"), order };
    const dates = kind === "milestone" ? milestoneDates(input) : taskDates(input);
    const progress = progressOf(cell("progress"));
    return {
      row: {
        n,
        name,
        group: groupPath(cell("group")),
        kind,
        start: dates.start,
        end: dates.end,
        days: dates.days,
        who: cell("who"),
        step: cell("step"),
        status: cell("status"),
        progress,
        links: cell("links"),
        note: cell("note"),
        bad: new Set(dates.bad),
      },
      texts: [
        ...(said === "unknown" ? [rowProblem.kind(n, name, cell("kind"))] : []),
        ...dates.texts,
        ...(cell("progress") !== "" && progress === null ? [rowProblem.progress(n, name, cell("progress"))] : []),
        ...(line.cells.slice(table.head.length).some((c) => c !== "") ? [rowProblem.extraCells(n, name)] : []),
      ],
    };
  });
  const picked = new Set(Object.values(picks));
  const unread = table.head.flatMap((_, at) => (!picked.has(at) && table.lines.some((l) => (l.cells[at] ?? "") !== "") ? [columnName(table.head, at)] : []));
  const general = [
    ...(guessColumns(table.head).name === undefined ? [tableProblem.headings(table.headRow)] : []),
    ...(fitsBothOrders(dateCells(table, picks)) ? [tableProblem.bothOrders(order)] : []),
    ...(unread.length === 0 ? [] : [tableProblem.unread(unread)]),
  ];
  return {
    rows: read.flatMap(({ row }) => (row === null ? [] : [row])),
    problems: [
      ...read.flatMap(({ texts }, i) => texts.map((text): Problem => ({ n: table.lines[i].n, text }))),
      ...general.map((text): Problem => ({ n: null, text })),
    ],
  };
}
