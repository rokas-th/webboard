import type { PlanId } from "../../domain/model";
import type { PlanListing, Registry } from "../../store/registry";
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

export function SharedSection(p: { registry: Registry; copies: readonly PlanListing[]; selected: PlanId | null; onSelect(id: PlanId): void; onJoin(): void }) {
  const shares = useLiveShares();
  const faults = shares.faults();
  const nothing = p.copies.length === 0 && shares.listError() === null && !shares.asking();
  return (
    <section aria-label={SHARE_TEXT.section}>
      <div className="group-title">{SHARE_TEXT.section}</div>
      {faults.map((f) => (
        <p key={f} className="entry-bad shared-line">
          {f}
        </p>
      ))}
      {nothing && <p className="shared-line dim">{SHARE_TEXT.none}</p>}
      {p.copies.length > 0 && (
        <ul className="entries">
          {p.copies.map((l) => (
            <li key={l.id} className={l.id === p.selected ? "entry active" : "entry"} data-plan={l.id}>
              <button type="button" className="entry-open" aria-current={l.id === p.selected ? "page" : undefined} onClick={() => p.onSelect(l.id)}>
                <span className="entry-name">{l.name ?? "Loading…"}</span>
                <ShareTag listing={l} />
              </button>
              <EntryFailure registry={p.registry} listing={l} selected={p.selected} />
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
