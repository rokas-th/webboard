import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeName } from "../../actions/build";
import { Refused } from "../../actions/intents";
import { readPlatform } from "../../platform";
import { CANCEL_LABEL } from "../../services/alert";
import { shareCancelInvite, shareEditMember, shareInvite, shareRemoveMember, type GuestRole, type InviteCode, type ShareInvite, type ShareMember } from "../../services/ipc";
import type { OwnerView } from "../../sync/shares";
import { useLiveShares } from "../../sync/SyncProvider";
import type { Invitee } from "../../text/en/share";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import { useDateStyle } from "../DeviceProvider";
import { usePaneCommand } from "../sync/command";
import { dayTime } from "../sync/time";
import { Errors, MemberRow, usePeople } from "./People";
import { ROLE_LABEL, ROLE_TABLE, SHARE_TEXT } from "./text";

const LOCK = "share-people";

const roleOf = (value: string): GuestRole => {
  if (value === "editor" || value === "viewer") return value;
  throw new Error(`OwnerPeople: ${value} is not a role`);
};

type Run = (work: () => Promise<string>) => void;

function RenameForm(p: { shareId: string; member: ShareMember; busy: boolean; run: Run; onDone(): void }) {
  const [name, setName] = useState(p.member.name);
  const save = (): void =>
    p.run(async () => {
      if (name.trim() === "") throw new Refused(SHARE_TEXT.nameEmpty);
      const next = normalizeName(name);
      await shareEditMember(p.shareId, p.member.id, { name: next });
      p.onDone();
      return SHARE_TEXT.renamed(next);
    });
  return (
    <div className="sync-confirm sync-form">
      <label className="sync-field">
        <span>{SHARE_TEXT.renameOf(p.member.name)}</span>
        <input type="text" autoComplete="off" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="sync-buttons">
        <button type="button" onClick={p.onDone}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-primary" {...inFlight(p.busy, save)}>
          {SHARE_TEXT.renameSave}
        </button>
      </div>
    </div>
  );
}

function RemoveAsk(p: { shareId: string; member: ShareMember; busy: boolean; run: Run; onDone(): void }) {
  const { id, name } = p.member;
  const remove = (): void =>
    p.run(async () => {
      await shareRemoveMember(p.shareId, id);
      p.onDone();
      return SHARE_TEXT.personRemoved(name);
    });
  return (
    <div className="sync-confirm">
      <p>{SHARE_TEXT.removeAsk(name)}</p>
      <div className="sync-buttons">
        <button type="button" autoFocus onClick={p.onDone}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-danger" {...inFlight(p.busy, remove)}>
          {SHARE_TEXT.removeYes(name)}
        </button>
      </div>
    </div>
  );
}

function OwnerRow(p: { shareId: string; member: ShareMember; index: number; you: boolean; busy: boolean; run: Run }) {
  const { shareId, member: m, busy, run } = p;
  const [open, setOpen] = useState<"rename" | "remove" | null>(null);
  const done = (): void => setOpen(null);
  if (m.role === "owner") {
    return (
      <MemberRow member={m} index={p.index} you={p.you}>
        <span className="share-role">{ROLE_LABEL.owner}</span>
      </MemberRow>
    );
  }
  const change = (role: GuestRole): void =>
    run(async () => {
      await shareEditMember(shareId, m.id, { role });
      return SHARE_TEXT.roleChanged(m.name);
    });
  return (
    <MemberRow
      member={m}
      index={p.index}
      you={p.you}
      below={
        open === "rename" ? (
          <RenameForm shareId={shareId} member={m} busy={busy} run={run} onDone={done} />
        ) : (
          open === "remove" && <RemoveAsk shareId={shareId} member={m} busy={busy} run={run} onDone={done} />
        )
      }
    >
      <span className="share-person-actions">
        <select aria-label={SHARE_TEXT.roleOf(m.name)} value={m.role} disabled={busy} onChange={(e) => change(roleOf(e.target.value))}>
          <option value="editor">{ROLE_LABEL.editor}</option>
          <option value="viewer">{ROLE_LABEL.viewer}</option>
        </select>
        <button type="button" className="button-small" aria-expanded={open === "rename"} onClick={() => setOpen(open === "rename" ? null : "rename")}>
          {SHARE_TEXT.rename}
        </button>
        <button type="button" className="button-small button-danger" aria-expanded={open === "remove"} onClick={() => setOpen(open === "remove" ? null : "remove")}>
          {SHARE_TEXT.removePerson}
        </button>
      </span>
    </MemberRow>
  );
}

function CodeShown(p: { name: string; code: InviteCode }) {
  const block = useRef<HTMLDivElement>(null);
  const style = useDateStyle();
  useEffect(() => {
    if (block.current === null) throw new Error("OwnerPeople: the invite code is not rendered");
    block.current.focus();
  }, [p.code]);
  return (
    <div ref={block} className="sync-code" tabIndex={-1} role="group" aria-label={SHARE_TEXT.inviteFor(p.name)}>
      <p className="dim">{SHARE_TEXT.inviteFor(p.name)}</p>
      <p className="sync-code-value">{p.code.code}</p>
      <p>{SHARE_TEXT.inviteUntil(dayTime(p.code.expiresAt, style))}</p>
      <p className="dim">{SHARE_TEXT.inviteHint}</p>
    </div>
  );
}

function InviteForm(p: { shareId: string; view: OwnerView; load(): Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<GuestRole>("editor");
  const [issued, setIssued] = useState<{ name: string; code: InviteCode } | null>(null);
  const cmd = usePaneCommand("share-invite");
  const listed = useRef(false);
  const inList = issued !== null && p.view.invites.some((i) => i.id === issued.code.id);
  useEffect(() => {
    if (inList) listed.current = true;
    else if (listed.current) {
      listed.current = false;
      setIssued(null);
    }
  }, [inList]);
  const show = (): void =>
    cmd.run(async () => {
      if (name.trim() === "") throw new Refused(SHARE_TEXT.inviteNameEmpty);
      const who = normalizeName(name);
      const code = await shareInvite(p.shareId, { kind: "person", name: who, role });
      listed.current = false;
      setIssued({ name: who, code });
      setOpen(false);
      setName("");
      await p.load();
    });
  return (
    <div className="sync-form share-invite">
      {issued !== null && <CodeShown name={issued.name} code={issued.code} />}
      {!open && (
        <div className="sync-buttons">
          <button type="button" className="button-primary" onClick={() => setOpen(true)}>
            {SHARE_TEXT.invite}
          </button>
        </div>
      )}
      {open && (
        <div className="sync-confirm sync-form">
          <div className="share-invite-fields">
            <label className="sync-field">
              <span>{SHARE_TEXT.inviteName}</span>
              <input type="text" autoComplete="off" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="sync-field">
              <span>{SHARE_TEXT.inviteRole}</span>
              <select value={role} onChange={(e) => setRole(roleOf(e.target.value))}>
                <option value="editor">{SHARE_TEXT.mayEdit}</option>
                <option value="viewer">{SHARE_TEXT.mayView}</option>
              </select>
            </label>
          </div>
          <div className="sync-buttons">
            <button type="button" onClick={() => setOpen(false)}>
              {CANCEL_LABEL}
            </button>
            <button type="button" className="button-primary" {...inFlight(cmd.busy, show)}>
              {SHARE_TEXT.inviteShow}
            </button>
          </div>
        </div>
      )}
      <Errors messages={cmd.errors} />
    </div>
  );
}

function Invites(p: { shareId: string; view: OwnerView; busy: boolean; run: Run }) {
  const style = useDateStyle();
  const { invites, members } = p.view;
  if (invites.length === 0) return null;
  const inviteeOf = (i: ShareInvite): Invitee => (i.kind === "device" ? { k: "device", of: members.find((m) => m.id === i.member)?.name ?? null } : { k: "person", name: i.name });
  const cancel = (i: ShareInvite): void =>
    p.run(async () => {
      await shareCancelInvite(p.shareId, i.id);
      return SHARE_TEXT.inviteCanceled(inviteeOf(i));
    });
  return (
    <section className="share-invites" aria-label={SHARE_TEXT.invitesTitle}>
      <h4>{SHARE_TEXT.invitesTitle}</h4>
      <ul className="share-people">
        {invites.map((i) => (
          <li key={i.id} className="share-person">
            <div className="share-person-line">
              <span className="share-who">
                <span className="share-name" title={SHARE_TEXT.invitee(inviteeOf(i))}>
                  {SHARE_TEXT.invitee(inviteeOf(i))}
                </span>
                <span className="share-devices dim">{[...(i.role === null ? [] : [ROLE_LABEL[i.role]]), SHARE_TEXT.inviteUntil(dayTime(i.expiresAt, style))].join(" · ")}</span>
              </span>
              <span className="share-person-actions">
                <button type="button" className="button-small" aria-label={SHARE_TEXT.inviteCancelOf(inviteeOf(i))} {...inFlight(p.busy, () => cancel(i))}>
                  {SHARE_TEXT.inviteCancel}
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>
      <p className="share-text dim">{SHARE_TEXT.inviteLost}</p>
    </section>
  );
}

function RoleTable() {
  const cell = (yes: boolean) => <td className={yes ? undefined : "dim"}>{yes ? SHARE_TEXT.yes : SHARE_TEXT.no}</td>;
  return (
    <table className="share-roles">
      <caption>{SHARE_TEXT.rolesTitle}</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">{ROLE_LABEL.owner}</th>
          <th scope="col">{ROLE_LABEL.editor}</th>
          <th scope="col">{ROLE_LABEL.viewer}</th>
        </tr>
      </thead>
      <tbody>
        {ROLE_TABLE.map((r) => (
          <tr key={r.what}>
            <th scope="row">{r.what}</th>
            {cell(r.owner)}
            {cell(r.editor)}
            {cell(r.viewer)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OwnerPeople(p: { shareId: string }) {
  const shares = useLiveShares();
  const { shareId } = p;
  const read = useCallback(() => shares.ownView(shareId), [shares, shareId]);
  const { view, error, load } = usePeople(read, true);
  const cmd = usePaneCommand(LOCK);
  const run: Run = (work) =>
    cmd.run(async () => {
      try {
        toast(await work());
      } finally {
        await load();
      }
    });
  const you = shares.memberId(shareId);
  return (
    <>
      <p className="share-text">{SHARE_TEXT.peopleText}</p>
      {view === null && error === null && <p className="share-text dim">{SHARE_TEXT.peopleLoading}</p>}
      {error !== null && <p className="sync-error bad">{error}</p>}
      {view !== null && (
        <>
          <ul className="share-people" aria-label={SHARE_TEXT.peopleList}>
            {view.members
              .filter((m) => !m.removed)
              .map((m, i) => (
                <OwnerRow key={m.id} shareId={shareId} member={m} index={i} you={m.id === you} busy={cmd.busy} run={run} />
              ))}
          </ul>
          <Errors messages={cmd.errors} />
          <InviteForm shareId={shareId} view={view} load={load} />
          <Invites shareId={shareId} view={view} busy={cmd.busy} run={run} />
        </>
      )}
      <RoleTable />
      <p className="share-text dim">{`${SHARE_TEXT.ownDevices} ${readPlatform(window).updates === "store" ? SHARE_TEXT.viaComputerStore : SHARE_TEXT.viaComputer}`}</p>
    </>
  );
}
