import { describe, expect, it } from "vitest";
import { AppError } from "../../services/ipc";
import { failureActions, guestFailureActions } from "./failure";

const corrupt = new AppError("store.corrupt", "Bad record in seg-0.log.");

describe("guestFailureActions", () => {
  const share = { id: "s-shareAAAAAA", kind: "guest", role: "viewer" } as const;

  it("offers a reload only while the share is live, and always the removal, never the Trash", () => {
    expect(guestFailureActions(corrupt, { ...share, state: "live" })).toEqual({ action: "reload", remove: true });
    (["removed", "device-removed", "ended", "unknown"] as const).forEach((state) => expect(guestFailureActions(corrupt, { ...share, state })).toEqual({ action: null, remove: true }));
    expect(guestFailureActions(new AppError("store.locked", "m"), { ...share, state: "live" })).toEqual({ action: "retry", remove: false });
  });
});

describe("failureActions", () => {
  it("offers Try again for every code but store.corrupt", () => {
    expect(failureActions(new AppError("store.locked", "Locked by another process."), "S1", true)).toEqual({ action: "retry", filesStay: false });
  });

  it("offers Move to Trash for a corrupt local-only plan, whose files stay", () => {
    expect(failureActions(corrupt, null, false)).toEqual({ action: "trash", filesStay: true });
  });

  it("offers Load again from the server for a corrupt space plan", () => {
    expect(failureActions(corrupt, "S1", false)).toEqual({ action: "reload", filesStay: false });
  });

  it("offers nothing for a corrupt space plan while the space is read-only, whose files stay", () => {
    expect(failureActions(corrupt, "S1", true)).toEqual({ action: null, filesStay: true });
  });
});
