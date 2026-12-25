import { Fragment } from "react";
import type { PlanId } from "../../domain/model";
import { isGuestCopy, type PlanListing, type Registry } from "../../store/registry";
import { useLiveShares } from "../../sync/SyncProvider";
import { EntryFailure } from "../shell/EntryFailure";
import { SHARE_TEXT, shareTag } from "./text";

function ShareTag(p: { listing: PlanListing }) {
  const shares = useLiveShares();
  const share = p.listing.share;
  if (share === undefined) throw new Error(`Plan ${p.listing.id} is listed as shared without its share`);
  const text = shareTag(share, shares.ownerName(share.id), shares.people(share.id));
  const fault = shares.peopleFault(share.id);
  return (
    <span className="entry-tag tag-shared" title={fault === null ? text : `${text}. ${SHARE_TEXT.countUnknown(fault)}`}>
      {text}
    </span>
  );
}

function ManageButton(p: { id: PlanId; name: string | null; onPeople(id: PlanId): void }) {
  return (
    <button type="button" className="button-small" aria-label={SHARE_TEXT.manageOf(p.name)} onClick={() => p.onPeople(p.id)}>
      {SHARE_TEXT.manage}
    </button>
  );
}

function AgainButton(p: { plan: PlanId }) {
  const shares = useLiveShares();
  return (
    <button type="button" className="button-small" onClick={() => shares.tryAgain(p.plan)}>
      {SHARE_TEXT.tryAgain}
    </button>
  );
}

export function SharedSection(p: { registry: Registry; copies: readonly PlanListing[]; selected: PlanId | null; onSelect(id: PlanId): void; onPeople(id: PlanId): void; onJoin(): void }) {
  const shares = useLiveShares();
  const faults = shares.faultLines();
  const offered = new Set(faults.map((f) => f.opens));
  const nameOf = (id: PlanId): string | null => p.registry.plans().find((l) => l.id === id)?.name ?? null;
  const nothing = p.copies.length === 0 && shares.listError() === null && !shares.asking();
  return (
    <section aria-label={SHARE_TEXT.section}>
      <div className="group-title">{SHARE_TEXT.section}</div>
      {faults.map((f) => (
        <Fragment key={f.text}>
          <p className="entry-bad shared-line">{f.text}</p>
          {(f.opens !== null || f.retries !== null) && (
            <div className="shared-line shared-fault">{f.opens !== null ? <ManageButton id={f.opens} name={nameOf(f.opens)} onPeople={p.onPeople} /> : f.retries !== null && <AgainButton plan={f.retries} />}</div>
          )}
        </Fragment>
      ))}
      {nothing && <p className="shared-line dim">{SHARE_TEXT.none}</p>}
      {p.copies.length > 0 && (
        <ul className="entries">
          {p.copies.map((l) => (
            <li key={l.id} className={l.id === p.selected ? "entry active" : "entry"} data-plan={l.id}>
              <button type="button" className="entry-open" aria-current={l.id === p.selected ? "page" : undefined} onClick={() => p.onSelect(l.id)}>
                <span className="entry-name">{l.name ?? SHARE_TEXT.loading}</span>
                <ShareTag listing={l} />
              </button>
              <EntryFailure registry={p.registry} listing={l} selected={p.selected} />
              {!isGuestCopy(l) && !offered.has(l.id) && (
                <div className={p.registry.failures().has(l.id) ? "entry-actions" : "entry-actions entry-more"}>
                  <ManageButton id={l.id} name={l.name} onPeople={p.onPeople} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="shared-line">
        <button type="button" className="button-small" onClick={p.onJoin}>
          {SHARE_TEXT.open}
        </button>
      </div>
    </section>
  );
}
