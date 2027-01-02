import type { Registry } from "../../store/registry";
import { T } from "../../text";

const noPlanYet = (r: Registry): boolean => r.indexError() === null && r.indexUnreadable().length === 0 && r.earlierPlans() === null && !r.plans().some((l) => !l.trashed);

export function FirstPlan(p: { registry: Registry }) {
  if (!noPlanYet(p.registry)) return null;
  return (
    <div className="first-plan">
      <h2>{T.shell.firstPlan.title}</h2>
      <p>{T.shell.firstPlan.what}</p>
    </div>
  );
}
