import { afterEach, expect, it } from "vitest";
import { dropPlanPrefs } from "./planPrefs";

afterEach(() => window.localStorage.clear());

it("drops what this device kept for the deleted plan and nothing of another one", () => {
  const kinds = ["filter", "views", "list", "board"];
  kinds.forEach((k) => ["P", "Q"].forEach((plan) => window.localStorage.setItem(`webboard.${k}.${plan}`, "x")));
  window.localStorage.setItem("webboard.place", "x");
  dropPlanPrefs(window.localStorage, "P");
  expect(Object.keys(window.localStorage).sort()).toEqual(["webboard.board.Q", "webboard.filter.Q", "webboard.list.Q", "webboard.place", "webboard.views.Q"]);
});
