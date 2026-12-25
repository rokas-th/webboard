import { useRef } from "react";
import { PLAN_LIST_ID } from "../../design/host";
import type { PlanId } from "../../domain/model";
import { isGuestCopy, type PlanListing, type Registry } from "../../store/registry";
import type { Template, TemplateId } from "../../store/templates";
import { useSyncState } from "../../sync/SyncProvider";
import { shareOffered } from "../../sync/offered";
import { T } from "../../text";
import { inFlight } from "../../design/ui/inFlight";
import { SharedSection } from "../share/SharedSection";
import { EarlierLine } from "./EarlierLine";
import { EntryFailure } from "./EntryFailure";
import { EntryTag, LocalLine } from "./LocalLine";
import { canMoveToSpace } from "./moving";
import { NewPlanMenu, type OpenPlanSource } from "./NewPlanMenu";
import { useRowHandOver } from "./rowHandOver";
import { TemplatesSection } from "./TemplatesSection";
import { UpdateLine, useUpdates } from "./UpdateLine";

const TEXT = T.plans.list;

export function NewPlanButton(p: { creating: boolean; onNew(): void }) {
  return (
    <button type="button" className="button-primary new-plan" {...inFlight(p.creating, p.onNew)}>
      {p.creating ? <span className="dim">{T.plans.create.creating}</span> : T.names.newPlan}
    </button>
  );
}

export function ExampleButton(p: { creating: boolean; onExample(): void }) {
  return (
    <button type="button" {...inFlight(p.creating, p.onExample)}>
      {T.shell.example}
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
  onJoinShare(): void;
  onPeople(id: PlanId): void;
  onTemplate(id: TemplateId): void;
  onRenameTemplate(template: Template): void;
  source: OpenPlanSource | null;
}

export function Sidebar(p: SidebarProps) {
  const { state } = useSyncState();
  const updates = useUpdates();
  const readOnly = p.registry.spaceReadOnly();
  const canMove = canMoveToSpace(p.registry, state);
  const movable = (l: PlanListing): boolean => l.space === null && l.share === undefined && canMove;
  const locked = (l: PlanListing): boolean => isGuestCopy(l) || (l.space !== null && readOnly);
  const sharing = shareOffered();
  const shared = (l: PlanListing): boolean => sharing && (isGuestCopy(l) || (l.share !== undefined && !l.trashed));
  const live = p.plans.filter((l) => !l.trashed && !shared(l));
  const copies = p.plans.filter(shared);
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
    <nav ref={nav} id={PLAN_LIST_ID} className="sidebar" aria-label={TEXT.title}>
      <div className="sidebar-new">
        <NewPlanMenu registry={p.registry} creating={p.creating} source={p.source} onEmpty={p.onNew} onTemplate={p.onTemplate} />
      </div>
      <div className="group-title">{TEXT.title}</div>
      <ul className="entries">
        {live.map((l) => (
          <li key={l.id} className={l.id === p.selected ? "entry active" : "entry"} data-plan={l.id}>
            <button type="button" className="entry-open" aria-current={l.id === p.selected ? "page" : undefined} onClick={() => p.onSelect(l.id)}>
              <span className="entry-name">{l.name ?? TEXT.loading}</span>
              <EntryTag listing={l} shown={canMove} />
            </button>
            <EntryFailure registry={p.registry} listing={l} selected={p.selected} />
            <div className="entry-actions entry-more">
              {movable(l) && (
                <button type="button" className="button-small" onClick={() => p.onMove(l.id)}>
                  {TEXT.toSpace}
                </button>
              )}
              <button type="button" className="button-small" data-control="trash" disabled={locked(l)} onClick={(e) => leave(e.currentTarget, l.id, "trash", () => p.onTrash(l.id))}>
                {TEXT.toTrash}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <LocalLine plans={p.plans} shown={canMove} onMoveAll={p.onMoveAll} />
      <EarlierLine registry={p.registry} />
      <TemplatesSection registry={p.registry} root={nav} onUse={p.onTemplate} onRename={p.onRenameTemplate} />
      {sharing && <SharedSection registry={p.registry} copies={copies} selected={p.selected} onSelect={p.onSelect} onPeople={p.onPeople} onJoin={p.onJoinShare} />}
      {trashed.length > 0 && (
        <section aria-label={TEXT.trash}>
          <div className="group-title">{TEXT.trash}</div>
          <ul className="entries">
            {trashed.map((l) => (
              <li key={l.id} className="entry" data-plan={l.id}>
                <span className="entry-name">{l.name ?? TEXT.loading}</span>
                <div className="entry-actions">
                  <button
                    type="button"
                    className="button-small"
                    data-control="restore"
                    disabled={locked(l) || p.asking === true}
                    onClick={(e) => leave(e.currentTarget, l.id, "restore", () => p.onRestore(l.id))}
                  >
                    {TEXT.restore}
                  </button>
                  <button
                    type="button"
                    className="button-small button-danger entry-more"
                    data-control="purge"
                    disabled={locked(l) || p.asking === true}
                    onClick={(e) => leave(e.currentTarget, l.id, "purge", () => p.onPurge(l.id))}
                  >
                    {TEXT.deleteForever}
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
