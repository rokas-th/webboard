import type { WorkCalendar } from "../../domain/calendar";
import type { Day } from "../../domain/dates";
import type { ItemId, LinkType } from "../../domain/model";
import { endOf, startOf, type LinkBound, type Sched, type StartReason } from "../../domain/schedule";

export interface Span {
  x0: number;
  x1: number;
}

export interface KindPicture {
  first: Span;
  second: Span;
  tie: string;
  head: string;
}

export const KIND_BOX = { width: 120, height: 36, bar: 10, firstTop: 3, secondTop: 23 } as const;

const FIRST_Y = KIND_BOX.firstTop + KIND_BOX.bar / 2;
const SECOND_Y = KIND_BOX.secondTop + KIND_BOX.bar / 2;
const HEAD = 5;
const ELBOW = 10;

const SPANS: Readonly<Record<LinkType, { first: Span; second: Span }>> = {
  FS: { first: { x0: 6, x1: 50 }, second: { x0: 68, x1: 112 } },
  SS: { first: { x0: 20, x1: 84 }, second: { x0: 20, x1: 64 } },
  FF: { first: { x0: 24, x1: 100 }, second: { x0: 56, x1: 100 } },
  SF: { first: { x0: 66, x1: 112 }, second: { x0: 8, x1: 48 } },
};

export function kindPicture(type: LinkType): KindPicture {
  const { first, second } = SPANS[type];
  const from = type === "FS" || type === "FF" ? first.x1 : first.x0;
  const toStart = type === "FS" || type === "SS";
  const to = toStart ? second.x0 : second.x1;
  const turn = type === "FF" ? from + ELBOW : type === "SS" ? from - ELBOW : (from + to) / 2;
  const back = toStart ? to - HEAD : to + HEAD;
  return {
    first,
    second,
    tie: `M${from},${FIRST_Y} H${turn} V${SECOND_Y} H${back}`,
    head: `M${to},${SECOND_Y} L${back},${SECOND_Y - 4} V${SECOND_Y + 4} Z`,
  };
}

export type LineKind = "tie" | "wait" | "room" | "short";

export interface Line extends Span {
  kind: LineKind;
}

export interface PictureRow {
  id: ItemId;
  milestone: boolean;
  bar: Span;
}

export interface LinkRow extends PictureRow {
  bound: LinkBound;
  holds: boolean;
  below: boolean;
  lines: readonly Line[];
  anchor: number;
  target: number;
}

export interface StartPicture {
  links: readonly LinkRow[];
  own: PictureRow;
  ticks: readonly { day: Day; x: number }[];
}

const TICKS = 4;
const LAST_TICK = 88;

const leading = (s: Sched, cal: WorkCalendar): number => startOf(s, cal) + (s.kind === "milestone" ? 0.5 : 0);

const trailing = (s: Sched, cal: WorkCalendar): number => endOf(s, cal) + (s.kind === "milestone" ? 0.5 : 1);

const drawn = (lines: readonly Line[]): Line[] => lines.filter((l) => l.x0 !== l.x1);

export function startPicture(succ: Sched, reason: StartReason, cal: WorkCalendar): StartPicture {
  const raw = reason.bounds.map((bound) => {
    const { link, pred } = bound;
    const edgeAt = (day: Day): number => (link.type === "FS" || link.type === "SS" ? leading : trailing)({ ...succ, start: day }, cal);
    const fromEnd = link.type === "FS" || link.type === "FF";
    const anchor = (fromEnd ? trailing : leading)(pred, cal);
    const target = edgeAt(reason.start);
    const required = edgeAt(bound.need);
    const free = edgeAt(bound.unwaited);
    const waited: Line[] =
      link.lag > 0
        ? [
            { kind: "tie", x0: anchor, x1: free },
            { kind: "wait", x0: free, x1: required },
          ]
        : [{ kind: "tie", x0: anchor, x1: required }];
    const lines: Line[] = bound.need > reason.start ? [{ kind: "short", x0: anchor, x1: target }] : [...waited, { kind: "room", x0: required, x1: target }];
    return { bound, anchor, target, lines: drawn(lines), below: !fromEnd || target < anchor || required < anchor, bar: { x0: leading(pred, cal), x1: trailing(pred, cal) } };
  });
  const ownBar: Span = { x0: leading(succ, cal), x1: trailing(succ, cal) };
  const xs = [ownBar, ...raw.flatMap((r) => [r.bar, ...r.lines])].flatMap((s) => [s.x0, s.x1]);
  const from = Math.floor(Math.min(...xs));
  const days = Math.ceil(Math.max(...xs)) - from;
  const pct = (x: number): number => ((x - from) / days) * 100;
  const scaled = <T extends Span>(s: T): T => ({ ...s, x0: pct(s.x0), x1: pct(s.x1) });
  const every = Math.ceil(days / TICKS);
  return {
    links: raw.map((r) => ({
      id: r.bound.link.from,
      milestone: r.bound.pred.kind === "milestone",
      bar: scaled(r.bar),
      bound: r.bound,
      holds: reason.holders.includes(r.bound),
      below: r.below,
      lines: r.lines.map(scaled),
      anchor: pct(r.anchor),
      target: pct(r.target),
    })),
    own: { id: succ.id, milestone: succ.kind === "milestone", bar: scaled(ownBar) },
    ticks: Array.from({ length: Math.ceil(days / every) }, (_, i) => ({ day: from + i * every, x: pct(from + i * every) })).filter((t) => t.x <= LAST_TICK),
  };
}
