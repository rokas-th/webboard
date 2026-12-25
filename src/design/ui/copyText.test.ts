import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./copyText";

const DENIED = new Error("fixture: write permission denied");

function withClipboard(writeText: ((text: string) => Promise<void>) | null): void {
  vi.stubGlobal("navigator", { ...navigator, clipboard: writeText === null ? undefined : { writeText } });
}

function withCommand(answers: () => boolean): void {
  Object.defineProperty(document, "execCommand", { configurable: true, value: answers });
}

/** What a copy of the page puts into the clipboard at this moment. */
function taken(): string {
  let text = getSelection()?.toString() ?? "";
  const copy = new Event("copy", { bubbles: true, cancelable: true });
  Object.defineProperty(copy, "clipboardData", { value: { setData: (_type: string, data: string) => void (text = data) } });
  document.dispatchEvent(copy);
  return text;
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "execCommand");
  document.body.replaceChildren();
  getSelection()?.removeAllRanges();
});

describe("copying a text", () => {
  it("asks the clipboard alone while it takes the text", async () => {
    const written: string[] = [];
    withClipboard(async (text) => void written.push(text));
    const command = vi.fn(() => true);
    withCommand(command);
    await copyText("cd /w && ls");
    expect(written).toEqual(["cd /w && ls"]);
    expect(command).not.toHaveBeenCalled();
  });

  it.each([
    ["refuses", () => Promise.reject(DENIED)],
    ["is missing", null],
  ])("copies a selection of exactly this text where the clipboard %s, and leaves the page as it was", async (_case, writeText) => {
    withClipboard(writeText);
    const log = document.createElement("pre");
    log.textContent = "line one";
    document.body.append(log);
    getSelection()?.selectAllChildren(log);
    const copied: string[] = [];
    withCommand(() => {
      expect(getSelection()?.toString()).toBe("two  spaces\n\tand a tab");
      copied.push(taken());
      return true;
    });
    await copyText("two  spaces\n\tand a tab");
    expect(copied).toEqual(["two  spaces\n\tand a tab"]);
    expect(document.body.innerHTML).toBe("<pre>line one</pre>");
    expect(getSelection()?.toString()).toBe("line one");
    expect(taken()).toBe("line one");
  });

  it.each([true, false])("gives a field its own caret back, so typing goes on (copied: %s)", async (copied) => {
    withClipboard(() => Promise.reject(DENIED));
    const field = document.createElement("input");
    field.value = "0007";
    document.body.append(field);
    field.focus();
    field.setSelectionRange(1, 3, "backward");
    const caret = vi.spyOn(field, "setSelectionRange");
    withCommand(() => copied);
    await copyText("line one").catch(() => undefined);
    expect(caret.mock.calls).toEqual([[1, 3, "backward"]]);
    expect(document.activeElement).toBe(field);
  });

  it("says what the clipboard said when the selection is refused too, or cannot be copied at all", async () => {
    withClipboard(() => Promise.reject(DENIED));
    await expect(copyText("x")).rejects.toBe(DENIED);
    withCommand(() => false);
    await expect(copyText("x")).rejects.toBe(DENIED);
    expect(document.body.innerHTML).toBe("");
  });
});
