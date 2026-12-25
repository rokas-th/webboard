import { expect, it } from "vitest";
import { BLANK_FILTER } from "./filter";
import type { SavedView } from "./store";
import { withView } from "./views";

const view = (name: string): SavedView => ({ id: "v1", name, tab: "list", filter: BLANK_FILTER });

it.each([
  ["all tasks", "All tasks"],
  ["ALLE AUFGABEN", "Alle Aufgaben"],
])("keeps the name of the view without a filter free in both languages: %s", (typed, kept) => {
  expect(() => withView([], view(typed))).toThrow(`“${kept}” is always there. Choose another name.`);
});
