import type { PlanId } from "../../domain/model";
import type { PlanListing, Registry } from "../../store/registry";
import { failureShown } from "./sidebarAttention";

export function EntryFailure(p: { registry: Registry; listing: PlanListing; selected: PlanId | null }) {
  const l = p.listing;
  const failures = p.registry.failures();
  const failure = failures.get(l.id);
  if (failure === undefined || !failureShown(l, failures, p.selected)) return null;
  return (
    <>
      <p className="entry-bad">{failure.message}</p>
      {l.loaded && (
        <div className="entry-actions entry-retry">
          <button type="button" className="button-small" onClick={() => void p.registry.retryPlan(l.id)}>
            Try again
          </button>
        </div>
      )}
    </>
  );
}
