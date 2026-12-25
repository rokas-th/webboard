import { useRef, useState } from "react";
import type { PlanId } from "../../domain/model";
import { isGuestCopy, type PlanListing, type Registry } from "../../store/registry";
import type { Template, TemplateId } from "../../store/templates";
import type { SyncState } from "../../sync/manager";
import { syncOffered } from "../../sync/offered";
import { canReload } from "../../sync/reload";
import { useSyncState } from "../../sync/SyncProvider";
import { T } from "../../text";
import { inFlight } from "../../design/ui/inFlight";
import { Sheet } from "../common/Sheet";
import { EarlierLine } from "../shell/EarlierLine";
import { FailedPlanView } from "../shell/PlanFailed";
import { restorePlan, type PlanFiles } from "../shell/selection";
import { EntryTag, LocalLine } from "../shell/LocalLine";
import { canMoveToSpace } from "../shell/moving";
import { NewPlanButton } from "../shell/Sidebar";
import { TemplatesSection } from "../shell/TemplatesSection";
import { TABLE_TEXT } from "../shell/tableText";
import { lastSection } from "../settings/lastSection";
import { useUiValue, type SyncPane } from "../state";

const TEXT = T.plans.list;

export const NEW_PLAN = T.names.newPlan;

export function ImportButton(p: { files: PlanFiles }) {
  return (
    <button type="button" {...inFlight(p.files.importing, p.files.importPlan)}>
      {p.files.importing ? <span className="dim">{T.plans.file.importing}</span> : T.plans.file.import}
    </button>
  );
}

export function SettingsRow(p: { hasPlan: boolean; onClose(): void }) {
  const { setUi } = useUiValue();
  return (
    <button
      type="button"
      className="choice-row plans-settings-row"
      onClick={() => {
        setUi({ settings: lastSection(window.localStorage, p.hasPlan), settingsRoot: true });
        p.onClose();
      }}
    >
      {T.settings.open}
    </button>
  );
}

export function CreateError(p: { error: string | null }) {
  return p.error === null ? null : <p className="entry-bad bad">{p.error}</p>;
}

function PlanRow(p: {
  registry: Registry;
  listing: PlanListing;
  current: boolean;
  locked: boolean;
  tagged: boolean;
  reloadEnabled: boolean;
  onOpen(id: PlanId): void;
  onTrash(id: PlanId): void;
}) {
  const l = p.listing;
  const failure = p.registry.failures().get(l.id);
  return (
    <li className={p.current ? "entry active" : "entry"}>
      <button type="button" className="entry-open" aria-current={p.current ? "page" : undefined} onClick={() => p.onOpen(l.id)}>
        <span className="entry-name">{l.name ?? TEXT.loading}</span>
        <EntryTag listing={l} shown={p.tagged} />
      </button>
      {failure === undefined ? (
        <div className="entry-actions">
          <button type="button" className="button-small" disabled={p.locked} onClick={() => p.onTrash(l.id)}>
            {TEXT.toTrash}
          </button>
        </div>
      ) : (
        <FailedPlanView
          registry={p.registry}
          id={l.id}
          error={failure}
          reloadEnabled={p.reloadEnabled}
          frame="sheet"
          onRetry={() => void p.registry.retryPlan(l.id)}
          onTrash={p.onTrash}
        />
      )}
    </li>
  );
}

function SyncRows(p: { state: SyncState; onSync(pane: SyncPane): void }) {
  const s = p.state;
  const out = s.kind === "off" || (s.kind === "error" && s.code === "revoked");
  const join = out || (s.kind === "error" && s.code === "unauthorized");
  if (!join) return null;
  return (
    <div className="plans-sync">
      {out && (
        <button type="button" className="choice-row" onClick={() => p.onSync("setup")}>
          {T.sync.pane.setup}
        </button>
      )}
      <button type="button" className="choice-row" onClick={() => p.onSync("join")}>
        {T.sync.pane.join}
      </button>
    </div>
  );
}

export function PlansSheet(p: {
  registry: Registry;
  selected: PlanId | null;
  hasPlan: boolean;
  files: PlanFiles;
  error: string | null;
  onNew(name: string): void;
  onOpen(id: PlanId): void;
  onTrash(id: PlanId): void;
  onPurge(id: PlanId): void;
  asking?: boolean;
  onMoveAll(ids: readonly PlanId[]): void;
  onSync(pane: SyncPane): void;
  onTemplate(id: TemplateId): void;
  onRenameTemplate(template: Template): void;
  onTable(): void;
  onClose(): void;
}) {
  const { state } = useSyncState();
  const nav = useRef<HTMLElement>(null);
  const [name, setName] = useState(NEW_PLAN);
  const registry = p.registry;
  const plans = registry.plans();
  const readOnly = registry.spaceReadOnly();
  const locked = (l: PlanListing): boolean => isGuestCopy(l) || (l.space !== null && readOnly);
  const canMove = canMoveToSpace(registry, state);
  const live = plans.filter((l) => !l.trashed);
  const trashed = plans.filter((l) => l.trashed);
  return (
    <Sheet open title={TEXT.title} onClose={p.onClose}>
      <nav ref={nav} className="sidebar plans-sheet" aria-label={TEXT.title}>
        <div className="sidebar-new plans-new">
          <input type="text" aria-label={TEXT.name} value={name} onChange={(e) => setName(e.target.value)} />
          <NewPlanButton creating={p.files.creating} onNew={() => p.onNew(name)} />
          <CreateError error={p.error} />
          <ImportButton files={p.files} />
          <button type="button" onClick={p.onTable}>
            {TABLE_TEXT.menu}
          </button>
        </div>
        {syncOffered() && <SyncRows state={state} onSync={p.onSync} />}
        <div className="group-title">{TEXT.title}</div>
        <ul className="entries">
          {live.map((l) => (
            <PlanRow
              key={l.id}
              registry={registry}
              listing={l}
              current={l.id === p.selected}
              locked={locked(l)}
              tagged={canMove}
              reloadEnabled={canReload(state)}
              onOpen={p.onOpen}
              onTrash={p.onTrash}
            />
          ))}
        </ul>
        <LocalLine plans={plans} shown={canMove} onMoveAll={p.onMoveAll} />
        <EarlierLine registry={registry} />
        <TemplatesSection registry={registry} root={nav} onUse={p.onTemplate} onRename={p.onRenameTemplate} />
        {trashed.length > 0 && (
          <section aria-label={TEXT.trash}>
            <div className="group-title">{TEXT.trash}</div>
            <ul className="entries">
              {trashed.map((l) => (
                <li key={l.id} className="entry">
                  <span className="entry-name">{l.name ?? TEXT.loading}</span>
                  <div className="entry-actions">
                    <button type="button" className="button-small" disabled={locked(l) || p.asking === true} onClick={() => restorePlan(registry, l.id)}>
                      {TEXT.restore}
                    </button>
                    <button type="button" className="button-small button-danger" disabled={locked(l) || p.asking === true} onClick={() => p.onPurge(l.id)}>
                      {TEXT.deleteForever}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        <SettingsRow hasPlan={p.hasPlan} onClose={p.onClose} />
      </nav>
    </Sheet>
  );
}
