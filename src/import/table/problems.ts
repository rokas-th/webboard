import { T } from "../../text";

export const { orders: DATE_ORDERS, file: tableError, row: rowProblem, table: tableProblem, milestone: MILESTONE_DAYS } = T.import;

export const IMPORTED_GROUP = T.names.importedGroup;

export const columnName = (head: readonly string[], at: number): string => (head[at] === "" ? T.import.column(at + 1) : head[at]);
