import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../services/ipc";
import { toast } from "../../design/ui/Toast";
import { printNow } from "./print";
import { DEFAULT_PRINT, type PrintOptions } from "./options";
import { startPrint } from "./start";

const PORTRAIT: PrintOptions = { ...DEFAULT_PRINT, orientation: "portrait" };

vi.mock("./print", () => ({ printNow: vi.fn(async () => undefined) }));
vi.mock("../../design/ui/Toast", () => ({ toast: vi.fn() }));

afterEach(() => {
  vi.mocked(toast).mockClear();
  vi.mocked(printNow).mockReset();
});

describe("startPrint (product-8)", () => {
  it("shows the sheet before it prints and leaves it shown once printing has started", async () => {
    const seen: (PrintOptions | null)[] = [];
    let on: PrintOptions | null = null;
    vi.mocked(printNow).mockImplementation(async () => {
      seen.push(on);
    });
    await startPrint("macos", PORTRAIT, (next) => {
      on = next;
    });
    expect([seen, on]).toEqual([[PORTRAIT], PORTRAIT]);
    expect(vi.mocked(printNow).mock.calls).toEqual([["macos", "portrait"]]);
  });

  it("hides the sheet and resolves on a refusal", async () => {
    const set = vi.fn<(options: PrintOptions | null) => void>();
    vi.mocked(printNow).mockRejectedValueOnce(new AppError("print.failed", "Could not open the print dialog: no window."));
    await startPrint("macos", PORTRAIT, set);
    expect(set.mock.calls).toEqual([[PORTRAIT], [null]]);
    expect(vi.mocked(toast).mock.calls).toEqual([["Could not open the print dialog: no window.", "bad"]]);
  });

  it("hides the sheet and rejects on any other failure", async () => {
    const set = vi.fn<(options: PrintOptions | null) => void>();
    vi.mocked(printNow).mockRejectedValueOnce(new Error("Print is not offered on iOS"));
    await expect(startPrint("ios", PORTRAIT, set)).rejects.toThrow("Print is not offered on iOS");
    expect(set.mock.calls).toEqual([[PORTRAIT], [null]]);
    expect(toast).not.toHaveBeenCalled();
  });
});
