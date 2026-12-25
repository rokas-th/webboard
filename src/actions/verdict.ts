export type SkipReason = "group" | "milestoneStatus" | "assigneesFull" | "noDates" | "selfParent";

export type Verdict<T> = { k: "changed"; change: T } | { k: "unchanged" } | { k: "refused"; reason: SkipReason; why: Error };

export const changedTo = <T>(change: T): Verdict<T> => ({ k: "changed", change });

export const UNCHANGED: Verdict<never> = { k: "unchanged" };

export const refusedFor = (reason: SkipReason, why: Error): Verdict<never> => ({ k: "refused", reason, why });

export const changeOf = <T>(v: Verdict<T>): readonly T[] => {
  if (v.k === "refused") throw v.why;
  return v.k === "changed" ? [v.change] : [];
};
