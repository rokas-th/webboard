import type { Registry } from "../../store/registry";
import { T } from "../../text";

export function FirstPlan(p: { registry: Registry }) {
  if (p.registry.plans().some((l) => !l.trashed)) return null;
  return (
    <div className="first-plan">
      <h2>{T.shell.firstPlan.title}</h2>
      <p>{T.shell.firstPlan.what}</p>
    </div>
  );
}
