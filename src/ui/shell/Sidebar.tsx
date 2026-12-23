import { useRef } from "react";
import type { PlanId } from "../../domain/model";
import { isGuestCopy, type PlanListing, type Registry } from "../../store/registry";
import { useSyncState } from "../../sync/SyncProvider";
import { inFlight } from "../common/inFlight";
import { EarlierLine } from "./EarlierLine";
import { EntryTag, LocalLine } from "./LocalLine";
import { canMoveToSpace } from "./moving";
import { useRowHandOver } from "./rowHandOver";
import { failureShown } from "./sidebarAttention";
import { UpdateLine, useUpdates } from "./UpdateLine";

export const PLAN_LIST_ID = "plan-list";

export const INSPECTOR_ID = "inspector";

export function NewPlanButton(p: { creating: boolean; onNew(): void }) {
  return (
    <button type="button" className="button-primary new-plan" {...inFlight(p.creating, p.onNew)}>
      {p.creating ? <span className="dim">Creating…</span> : "New plan"}
    </button>
  );
}

export function ExampleButton(p: { creating: boolean; onExample(): void }) {
  return (
    <button type="button" {...inFlight(p.creating, p.onExample)}>
      Show an example plan
    </button>
  );
}

interface SidebarProps {
  registry: Registry;
  plans: readonly PlanListing[];
  selected: PlanId | null;
  creating: boolean;
  onNew(): void;
  onSelect(id: PlanId): void;
  onTrash(id: PlanId): void;
  onRestore(id: PlanId): void;
  onPurge(id: PlanId): void;
  asking?: boolean;
  confirming: boolean;
  onMove(id: PlanId): void;
  onMoveAll(ids: readonly PlanId[]): void;
}

export function Sidebar(p: SidebarProps) {
  const { state } = useSyncState();
  const updates = useUpdates();
  const failures = p.registry.failures();
  const readOnly = p.registry.spaceReadOnly();
  const canMove = canMoveToSpace(p.registry, state);
  const movable = (l: PlanListing): boolean => l.space === null && l.share === undefined && canMove;
  const locked = (l: PlanListing): boolean => isGuestCopy(l) || (l.space !== null && readOnly);
  const live = p.plans.filter((l) => !l.trashed);
  const trashed = p.plans.filter((l) => l.trashed);
  const nav = useRef<HTMLElement>(null);
  const leave = useRowHandOver(
    nav,
    live.map((l) => l.id),
    trashed.map((l) => l.id),
    p.confirming,
    (id, control) => p.registry.plans().some((l) => l.id === id && l.trashed === (control !== "trash")),
  );
  return (
    <nav ref={nav} id={PLAN_LIST_ID} className="sidebar" aria-label="Plans">
      <div className="sidebar-new">
        <NewPlanButton creating={p.creating} onNew={p.onNew} />
      </div>
      <div className="group-title">Plans</div>
      <ul className="entries">
        {live.map((l) => {
          const failure = failures.get(l.id);
          const shown = failure !== undefined && failureShown(l, failures, p.selected);
          return (
            <li key={l.id} className={l.id === p.selected ? "entry active" : "entry"} data-plan={l.id}>
              <button type="button" className="entry-open" aria-current={l.id === p.selected ? "page" : undefined} onClick={() => p.onSelect(l.id)}>
                <span className="entry-name">{l.name ?? "Loading…"}</span>
                <EntryTag listing={l} shown={canMove} />
              </button>
              {shown && <p className="entry-bad">{failure.message}</p>}
              {shown && l.loaded && (
                <div className="entry-actions entry-retry">
                  <button type="button" className="button-small" onClick={() => void p.registry.retryPlan(l.id)}>
                    Try again
                  </button>
                </div>
              )}
              <div className="entry-actions entry-more">
                {movable(l) && (
                  <button type="button" className="button-small" onClick={() => p.onMove(l.id)}>
                    Move to space
                  </button>
                )}
                <button type="button" className="button-small" data-control="trash" disabled={locked(l)} onClick={(e) => leave(e.currentTarget, l.id, "trash", () => p.onTrash(l.id))}>
                  Move to Trash
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <LocalLine plans={p.plans} shown={canMove} onMoveAll={p.onMoveAll} />
      <EarlierLine registry={p.registry} />
      {trashed.length > 0 && (
        <section aria-label="Trash">
          <div className="group-title">Trash</div>
          <ul className="entries">
            {trashed.map((l) => (
              <li key={l.id} className="entry" data-plan={l.id}>
                <span className="entry-name">{l.name ?? "Loading…"}</span>
                <div className="entry-actions">
                  <button
                    type="button"
                    className="button-small"
                    data-control="restore"
                    disabled={locked(l) || p.asking === true}
                    onClick={(e) => leave(e.currentTarget, l.id, "restore", () => p.onRestore(l.id))}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="button-small button-danger entry-more"
                    data-control="purge"
                    disabled={locked(l) || p.asking === true}
                    onClick={(e) => leave(e.currentTarget, l.id, "purge", () => p.onPurge(l.id))}
                  >
                    Delete forever
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {updates !== null && <UpdateLine updates={updates} />}
    </nav>
  );
}
