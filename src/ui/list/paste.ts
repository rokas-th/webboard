export const MAX_PASTE = 200;

export type Pasted = { k: "plain" } | { k: "one"; text: string; caret: number } | { k: "many"; names: readonly string[] } | { k: "tooMany"; count: number };

const BREAK = /\r\n|\r|\n/;

const BULLET = /^[-*•](\s+|$)/;

export function pasted(clip: string, draft: string, from: number, to: number): Pasted {
  if (!BREAK.test(clip)) return { k: "plain" };
  const lines = clip
    .split(BREAK)
    .map((line) => line.trim().replace(BULLET, ""))
    .filter((line) => line !== "");
  const before = draft.slice(0, from);
  const after = draft.slice(to);
  if (lines.length > MAX_PASTE) return { k: "tooMany", count: lines.length };
  if (lines.length < 2) {
    const head = before + lines.join("");
    return { k: "one", text: head + after, caret: head.length };
  }
  const last = lines.length - 1;
  return { k: "many", names: lines.map((line, i) => (i === 0 ? before + line : i === last ? line + after : line)) };
}
