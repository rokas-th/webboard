import type { Registry } from "../../store/registry";
import { earlierText } from "./earlier";

export function EarlierLine(p: { registry: Registry }) {
  const earlier = p.registry.earlierPlans();
  if (earlier === null) return null;
  return (
    <div className="local-line">
      <p>{earlierText(earlier)}</p>
    </div>
  );
}
