import type { EarlierPlans } from "../../store/registry";

const REST = "stored on this device but cannot be opened in this version. Nothing was deleted.";

export function earlierText(e: EarlierPlans): string {
  if (e.count === null) return `Plans from an earlier version are ${REST}`;
  if (e.count === 1) return `1 plan from an earlier version is ${REST}`;
  return `${e.count} plans from an earlier version are ${REST}`;
}
