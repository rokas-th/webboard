const MINUS = "−";

export const count = (n: number, one: string, many: string): string => `${n < 0 ? MINUS : ""}${Math.abs(n)} ${Math.abs(n) === 1 ? one : many}`;

export const quoted = (name: string): string => `“${name}”`;

export const items = (n: number): string => count(n, "item", "items");

export const tasks = (n: number): string => count(n, "task", "tasks");

export const workingDays = (n: number): string => count(n, "working day", "working days");

export const changes = (n: number): string => count(n, "change", "changes");

export const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export const undotted = (text: string): string => text.replace(/\.$/, "");
