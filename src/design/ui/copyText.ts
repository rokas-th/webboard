/** Puts the reader's selection back. A caret in a field is no range of the page, so the field itself takes it back. */
const selectionHeld = (selection: Selection): (() => void) => {
  const field = document.activeElement;
  if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.selectionStart !== null) {
    const { selectionStart, selectionEnd, selectionDirection } = field;
    return () => field.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
  }
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  return () => {
    selection.removeAllRanges();
    ranges.forEach((range) => selection.addRange(range));
  };
};

const copiedAsSelection = (text: string): boolean => {
  const selection = getSelection();
  if (selection === null || typeof document.execCommand !== "function") return false;
  const putBack = selectionHeld(selection);
  const line = document.createElement("span");
  line.textContent = text;
  line.style.cssText = "position: fixed; top: 0; opacity: 0; white-space: pre; -webkit-user-select: text; user-select: text;";
  const exactly = (e: ClipboardEvent): void => {
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
  };
  document.body.append(line);
  document.addEventListener("copy", exactly);
  try {
    selection.selectAllChildren(line);
    return document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", exactly);
    line.remove();
    putBack();
  }
};

/** An older Android WebView refuses `navigator.clipboard` and still copies a selection while the tap counts. Throws what `navigator.clipboard` said when neither copied. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    if (!copiedAsSelection(text)) throw e;
  }
}
