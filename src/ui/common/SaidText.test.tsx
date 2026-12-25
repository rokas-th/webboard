import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError, WordedError, worded } from "../../services/appError";
import { SaidText } from "./SaidText";
import { detailsOf } from "./errorText";
import { toastError } from "./toastError";

const toast = vi.hoisted(() => vi.fn());
vi.mock("../../design/ui/Toast", () => ({ toast }));

afterEach(() => {
  cleanup();
  toast.mockClear();
});

const TWO = { text: "Der Speicher ist voll.", detail: "Disk full." };

describe("an error on screen", () => {
  it("shows the original below the sentence", () => {
    render(
      <p role="alert">
        <SaidText of={TWO} />
      </p>,
    );
    expect(screen.getByRole("alert").innerHTML).toBe('Der Speicher ist voll.<span class="said-detail">Disk full.</span>');
  });

  it("is only its sentence when there is no original", () => {
    render(
      <p role="alert">
        <SaidText of={{ text: "Disk full.", detail: null }} />
      </p>,
    );
    expect(screen.getByRole("alert").innerHTML).toBe("Disk full.");
  });

  it("puts the original into the details of a toast", () => {
    toastError(new WordedError("store.io", TWO));
    toastError(new WordedError("store.io", TWO), "stack");
    toastError(new AppError("store.io", "Disk full."));
    expect(toast.mock.calls).toEqual([
      ["Der Speicher ist voll.", "bad", "Disk full."],
      ["Der Speicher ist voll.", "bad", "stack"],
      ["Disk full.", "bad"],
    ]);
  });

  it("keeps the original in the details of a sentence of its own", () => {
    expect(detailsOf(new WordedError("store.io", TWO)).endsWith("\nDisk full.")).toBe(true);
    expect(detailsOf(worded("store.io", "Kept.")).endsWith("\nDisk full.")).toBe(false);
  });
});
