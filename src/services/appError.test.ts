import { describe, expect, it } from "vitest";
import { AppError, WordedError } from "./appError";

describe("WordedError", () => {
  it("is an AppError whose message is its own sentence", () => {
    const inner = new AppError("store.io", "write: disk full");
    const e = new WordedError("store.io", { text: "“Mesa” could not be saved.", detail: "write: disk full" }, inner);
    expect(e).toBeInstanceOf(AppError);
    expect([e.name, e.code, e.message, e.said, e.cause]).toEqual(["AppError", "store.io", "“Mesa” could not be saved.", { text: "“Mesa” could not be saved.", detail: "write: disk full" }, inner]);
  });
});
