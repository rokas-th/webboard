import { useId, useMemo, useRef, useState } from "react";
import { schedView } from "../../domain/derive";
import { linkKey, MAX_LAG, type Item, type ItemId, type Link, type LinkKey, type LinkType } from "../../domain/model";
import { skipReason, startReason, type SchedView, type StartReason } from "../../domain/schedule";
import { liveLinks } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { LAG_NOT_WHOLE } from "../copy";
import { useDateStyle } from "../DeviceProvider";
import { planGroupPath } from "../list/groups";
import type { Run } from "../run";
import { dayLabelNear } from "../timeline/dayText";
import { KindCards } from "./KindCards";
import { linkEnds } from "./linkCandidates";
import { LinkPicker } from "./LinkPicker";
import {
  ADD_LINK,
  editLabel,
  emptyText,
  HEADING,
  HOLDS,
  linkSentence,
  needsText,
  NOT_COUNTED,
  nothingCountsText,
  removeLabel,
  roomText,
  THEN_WAIT,
  WAIT_FIELD,
  WAIT_LESS,
  WAIT_MORE,
  waitUnit,
  WHY_HEADING,
  whyText,
  type LinkedKind,
  type Side,
} from "./linkText";
import { StartPictureView } from "./StartWhy";
import { WholeField } from "./typed";

const itemOf = (view: PlanView, id: ItemId): Item => {
  const it = view.plan.items.get(id);
  if (it === undefined) throw new Error(`LinksEditor: no item ${id}`);
  return it;
};

const linkedKind = (it: Item): LinkedKind => {
  if (it.kind === "group") throw new Error(`LinksEditor: group ${it.id} takes no links`);
  return it.kind;
};

const otherEnd = (side: Side, l: Link): ItemId => (side === "waits" ? l.from : l.to);

const keyOf = (l: Link): LinkKey => linkKey(l.from, l.to);

interface Badge {
  text: string;
  holds: boolean;
}

function LinkEdit(p: { side: Side; link: Link; run: Run }) {
  const l = p.link;
  const set = (type: LinkType, lag: number): boolean => p.run.run({ t: "link", from: l.from, to: l.to, type, lag }) !== null;
  return (
    <div className="link-edit">
      <KindCards side={p.side} type={l.type} onPick={(type) => set(type, l.lag)} />
      <div className="link-wait">
        <span>{THEN_WAIT}</span>
        <button type="button" className="step" aria-label={WAIT_LESS} onClick={() => set(l.type, l.lag - 1)}>
          −
        </button>
        <WholeField label={WAIT_FIELD} value={l.lag} min={-MAX_LAG} max={MAX_LAG} notWhole={LAG_NOT_WHOLE} onCommit={(lag) => set(l.type, lag)} />
        <button type="button" className="step" aria-label={WAIT_MORE} onClick={() => set(l.type, l.lag + 1)}>
          +
        </button>
        <span>{waitUnit(l.lag)}</span>
      </div>
    </div>
  );
}

function LinkCard(p: { view: PlanView; side: Side; link: Link; badge: Badge | null; open: boolean; readOnly: boolean; run: Run; onToggle(): void; onRemoved(): void }) {
  const body = useId();
  const l = p.link;
  const other = itemOf(p.view, otherEnd(p.side, l));
  const parent = other.place.parent;
  const marks = p.side === "waits" ? { "data-dep": l.from } : { "data-succ": l.to };
  const text = (
    <>
      <span className="link-head">
        <span className="link-name">{other.name}</span>
        {parent !== null && <span className="link-path">{planGroupPath(p.view.plan, parent)}</span>}
      </span>
      <span className="link-sentence">{linkSentence(p.side, l.type, l.lag)}</span>
      {p.badge !== null && <span className={p.badge.holds ? "link-badge holds" : "link-badge"}>{p.badge.text}</span>}
    </>
  );
  const remove = (): void => {
    if (p.run.run({ t: "unlink", link: keyOf(l) }) !== null) p.onRemoved();
  };
  return (
    <div className={p.badge !== null && p.badge.holds ? "link-card holds" : "link-card"} {...marks}>
      {p.readOnly ? (
        <div className="link-text">{text}</div>
      ) : (
        <div className="link-top">
          <button type="button" className="link-text" aria-expanded={p.open} aria-controls={p.open ? body : undefined} title={editLabel(other.name)} onClick={p.onToggle}>
            {text}
          </button>
          <button type="button" className="x link-remove" aria-label={removeLabel(other.name)} onClick={remove}>
            ×
          </button>
        </div>
      )}
      {p.open && !p.readOnly && (
        <div id={body}>
          <LinkEdit side={p.side} link={l} run={p.run} />
        </div>
      )}
    </div>
  );
}

function LinkList(p: {
  view: PlanView;
  side: Side;
  item: Item;
  links: readonly Link[];
  badgeOf(l: Link): Badge | null;
  open: LinkKey | null;
  readOnly: boolean;
  frame: "dialog" | "sheet";
  run: Run;
  onOpen(k: LinkKey | null): void;
}) {
  const add = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const pick = (other: ItemId): void => {
    const ends = linkEnds(p.side, p.item.id, other);
    setPicking(false);
    if (p.run.run({ t: "link", ...ends, type: "FS", lag: 0 }) !== null) p.onOpen(linkKey(ends.from, ends.to));
  };
  const removed = (): void => {
    const el = add.current;
    if (el === null) throw new Error("LinksEditor: no add button to keep the focus on");
    el.focus();
  };
  return (
    <>
      <h2>{HEADING[p.side]}</h2>
      <div className="link-cards" data-links={p.side}>
        {p.links.length === 0 && <p className="note">{emptyText(p.side, linkedKind(p.item))}</p>}
        {p.links.map((l) => {
          const k = keyOf(l);
          return (
            <LinkCard
              key={k}
              view={p.view}
              side={p.side}
              link={l}
              badge={p.badgeOf(l)}
              open={p.open === k}
              readOnly={p.readOnly}
              run={p.run}
              onToggle={() => p.onOpen(p.open === k ? null : k)}
              onRemoved={removed}
            />
          );
        })}
      </div>
      {!p.readOnly && (
        <button ref={add} type="button" className="link-add" data-detail-field={p.side === "waits" ? "deps" : "blocks"} aria-haspopup="dialog" onClick={() => setPicking(true)}>
          {ADD_LINK[p.side]}
        </button>
      )}
      {picking && !p.readOnly && <LinkPicker plan={p.view.plan} side={p.side} item={p.item.id} frame={p.frame} onPick={pick} onClose={() => setPicking(false)} />}
    </>
  );
}

function StartWhy(p: { view: PlanView; sv: SchedView; item: Item; preds: readonly Link[]; reason: StartReason }) {
  const style = useDateStyle();
  const succ = p.sv.items.get(p.item.id);
  if (succ === undefined) throw new Error(`LinksEditor: ${p.item.id} has a reason for its start and no schedule`);
  const name = (id: ItemId): string => itemOf(p.view, id).name;
  const first = p.preds[0];
  const text =
    p.reason.kind === "free" && first !== undefined
      ? nothingCountsText(skipReason(p.reason, first), name(first.from))
      : whyText(p.reason, { kind: linkedKind(p.item), name, day: (d) => dayLabelNear(d, p.view.today, style) });
  return (
    <>
      <h2>{WHY_HEADING}</h2>
      <p className="why-text">{text}</p>
      {p.reason.bounds.length > 0 && <StartPictureView view={p.view} succ={succ} reason={p.reason} cal={p.sv.cal} name={name} />}
    </>
  );
}

export function LinksEditor(p: { view: PlanView; item: Item; readOnly: boolean; frame: "dialog" | "sheet"; run: Run }) {
  const { plan, held, today } = p.view;
  const id = p.item.id;
  const style = useDateStyle();
  const [open, setOpen] = useState<LinkKey | null>(null);
  const live = useMemo(() => liveLinks(plan), [plan]);
  const sv = useMemo(() => schedView(plan, held), [plan, held]);
  const reason = useMemo(() => (sv.items.has(id) ? startReason(sv, id) : null), [sv, id]);
  const preds = live.filter((l) => l.to === id);
  const succs = live.filter((l) => l.from === id);
  const badgeOf = (l: Link): Badge | null => {
    if (reason === null) return null;
    const bound = reason.bounds.find((b) => keyOf(b.link) === keyOf(l));
    if (bound === undefined) return { text: NOT_COUNTED[skipReason(reason, l)], holds: false };
    if (reason.holders.includes(bound)) return { text: HOLDS, holds: true };
    return { text: bound.need > reason.start ? needsText(dayLabelNear(bound.need, today, style)) : roomText(bound.room), holds: false };
  };
  const shared = { view: p.view, item: p.item, open, readOnly: p.readOnly, frame: p.frame, run: p.run, onOpen: setOpen };
  return (
    <>
      <LinkList {...shared} side="waits" links={preds} badgeOf={badgeOf} />
      <LinkList {...shared} side="blocks" links={succs} badgeOf={() => null} />
      {reason !== null && <StartWhy view={p.view} sv={sv} item={p.item} preds={preds} reason={reason} />}
    </>
  );
}
