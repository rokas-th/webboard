export type CodeKind = "pair" | "link" | "invite";

const KINDS: ReadonlyMap<number, CodeKind> = new Map([
  [8, "pair"],
  [10, "link"],
  [12, "invite"],
]);

export const codeKind = (typed: string): CodeKind | null => {
  const code = typed.replace(/[-\s]/g, "");
  return /^[A-Za-z0-9]*$/.test(code) ? (KINDS.get(code.length) ?? null) : null;
};
