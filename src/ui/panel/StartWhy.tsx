import type { WorkCalendar } from "../../domain/calendar";
import { fmtNear, toIso, type Day } from "../../domain/dates";
import type { ItemId } from "../../domain/model";
import type { Sched, StartReason } from "../../domain/schedule";
import type { PlanView } from "../../store/doc";
import { useDateStyle } from "../DeviceProvider";
import { dayLabelNear } from "../timeline/dayText";
import { startPicture, type LinkRow, type PictureRow } from "./linkPictures";
import { HOLDS, LEAVES_ROOM, needsText, PICTURE_LABEL, roomText, WAITING_DAYS } from "./linkText";

const ROW = 44;
const BAR_TOP = 21;
const BAR = 12;
const CENTRE = BAR_TOP + BAR / 2;
const BELOW = BAR_TOP + BAR + 5;
const MIN_BAR = 1;

const at = (x: number): string => `${x}%`;

function Bar(p: { row: PictureRow; top: number; own: boolean }) {
  const cls = p.own ? "why-bar own" : "why-bar";
  const { x0, x1 } = p.row.bar;
  if (!p.row.milestone) return <rect className={cls} x={at(x0)} y={p.top + BAR_TOP} width={at(Math.max(x1 - x0, MIN_BAR))} height={BAR} rx={3} />;
  return (
    <svg x={at(x0)} y={p.top + CENTRE} overflow="visible">
      <path className={cls} d="M0,-7 L7,0 L0,7 L-7,0 Z" />
    </svg>
  );
}

function Ties(p: { row: LinkRow; top: number; ownTop: number }) {
  const { row } = p;
  const lane = p.top + (row.below ? BELOW : CENTRE);
  const short = row.lines.some((l) => l.kind === "short");
  const tone = short ? "why-line conflict" : row.holds ? "why-line holds" : "why-line";
  const down = short || row.holds ? tone : `${tone} room`;
  return (
    <g data-tie={row.id}>
      {row.below && <line className={tone} x1={at(row.anchor)} x2={at(row.anchor)} y1={p.top + CENTRE} y2={lane} />}
      {row.lines.map((l) => (
        <line key={l.kind} className={l.kind === "wait" || l.kind === "room" ? `${tone} ${l.kind}` : tone} data-line={l.kind} x1={at(l.x0)} x2={at(l.x1)} y1={lane} y2={lane} />
      ))}
      <line className={down} x1={at(row.target)} x2={at(row.target)} y1={lane} y2={p.ownTop + BAR_TOP} />
      <circle className={tone} cx={at(row.anchor)} cy={p.top + CENTRE} r={2.5} />
      <circle className={tone} cx={at(row.target)} cy={p.ownTop + BAR_TOP} r={2.5} />
    </g>
  );
}

const rowState = (row: LinkRow, start: Day, day: (d: Day) => string): string => {
  if (row.holds) return HOLDS;
  return row.bound.need > start ? needsText(day(row.bound.need)) : roomText(row.bound.room);
};

export function StartPictureView(p: { view: PlanView; succ: Sched; reason: StartReason; cal: WorkCalendar; name(id: ItemId): string }) {
  const style = useDateStyle();
  const pic = startPicture(p.succ, p.reason, p.cal);
  const near = (d: Day): string => fmtNear(toIso(d), p.view.today, style);
  const day = (d: Day): string => dayLabelNear(d, p.view.today, style);
  const ownTop = pic.links.length * ROW;
  const height = ownTop + ROW;
  return (
    <div className="why-picture">
      <div className="why-legend" aria-hidden="true">
        <span className="why-key holds">{HOLDS}</span>
        <span className="why-key room">{LEAVES_ROOM}</span>
        <span className="why-key wait">{WAITING_DAYS}</span>
      </div>
      <svg className="why-scale" height={16} aria-hidden="true">
        {pic.ticks.map((t) => (
          <text key={t.day} x={at(t.x)} y={11}>
            {near(t.day)}
          </text>
        ))}
      </svg>
      <div className="why-chart">
        <svg className="why-drawing" height={height} role="img" aria-label={PICTURE_LABEL}>
          {pic.ticks.map((t) => (
            <line key={t.day} className="why-grid" x1={at(t.x)} x2={at(t.x)} y1={0} y2={height} />
          ))}
          {pic.links.map((r, i) => (
            <Bar key={r.id} row={r} top={i * ROW} own={false} />
          ))}
          <Bar row={pic.own} top={ownTop} own />
          {pic.links.map((r, i) => (
            <Ties key={r.id} row={r} top={i * ROW} ownTop={ownTop} />
          ))}
        </svg>
        <ul className="why-rows">
          {pic.links.map((r) => (
            <li key={r.id} data-why-row={r.id}>
              <span className="why-name">{p.name(r.id)}</span>
              <span className={r.holds ? "why-state holds" : "why-state"}>{rowState(r, p.reason.start, day)}</span>
            </li>
          ))}
          <li data-why-row={pic.own.id}>
            <span className="why-name own">{p.name(pic.own.id)}</span>
            <span className="why-state">{day(p.reason.start)}</span>
          </li>
        </ul>
      </div>
    </div>
  );
}
