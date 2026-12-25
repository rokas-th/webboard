import { describe, expect, it } from "vitest";
import { HeldRefused, nothingToChange, Refused } from "./intents";

describe("Refused", () => {
  it("says by its kind why it refused", () => {
    expect([nothingToChange().kind, new Refused("Settled.", "settled").kind, new Refused("No.").kind, new HeldRefused("Held.", "c1").kind]).toEqual(["nothing", "settled", "other", "other"]);
    expect([nothingToChange().message, nothingToChange().name, nothingToChange() instanceof Refused]).toEqual(["Nothing to change.", "Refused", true]);
  });
});
