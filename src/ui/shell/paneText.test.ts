import { expect, it } from "vitest";
import { paneTitle } from "../../design/ui/paneTitle";
import { inspectorTitle, planListTitle } from "./paneText";

const EITHER = [true, false] as const;

it("titles the toolbar's pane buttons in English like the buttons on the pane edges", () => {
  EITHER.forEach((open) =>
    EITHER.forEach((command) => {
      expect(inspectorTitle(open, command)).toBe(paneTitle("inspector", open, command, false));
      EITHER.forEach((attention) => expect(planListTitle(open, command, attention)).toBe(paneTitle("list", open, command, attention)));
    }),
  );
});
