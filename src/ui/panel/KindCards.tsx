import { useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { LinkType } from "../../domain/model";
import { KIND_BOX, kindPicture, type Span } from "./linkPictures";
import { KIND_GROUP, KIND_TITLE, LINK_TYPES, linkSentence, type Side } from "./linkText";

const STEPS: ReadonlyMap<string, -1 | 1> = new Map([
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
  ["ArrowRight", 1],
  ["ArrowDown", 1],
]);

function KindDrawing(p: { type: LinkType; side: Side }) {
  const pic = kindPicture(p.type);
  const bar = (s: Span, top: number, own: boolean) => <rect className={own ? "kind-bar own" : "kind-bar"} x={s.x0} y={top} width={s.x1 - s.x0} height={KIND_BOX.bar} rx={2.5} />;
  return (
    <svg className="kind-drawing" viewBox={`0 0 ${KIND_BOX.width} ${KIND_BOX.height}`} aria-hidden="true">
      {bar(pic.first, KIND_BOX.firstTop, p.side === "blocks")}
      {bar(pic.second, KIND_BOX.secondTop, p.side === "waits")}
      <path className="kind-tie" d={pic.tie} />
      <path className="kind-head" d={pic.head} />
    </svg>
  );
}

function Tick() {
  return (
    <svg className="kind-tick" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" />
      <path d="M4.8,8.2 L7.1,10.5 L11.3,5.8" />
    </svg>
  );
}

export function KindCards(p: { side: Side; type: LinkType; onPick(type: LinkType): boolean }) {
  const group = useRef<HTMLDivElement>(null);
  const pick = (type: LinkType): void => {
    const on = type === p.type || p.onPick(type) ? type : p.type;
    const el = group.current?.querySelector<HTMLButtonElement>(`[data-kind="${on}"]`);
    if (el === null || el === undefined) throw new Error(`KindCards: no ${on} card to focus`);
    el.focus();
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, from: number): void => {
    const step = STEPS.get(e.key);
    if (step === undefined || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    pick(LINK_TYPES[(from + step + LINK_TYPES.length) % LINK_TYPES.length]);
  };
  return (
    <div ref={group} className="kind-cards" role="radiogroup" aria-label={KIND_GROUP}>
      {LINK_TYPES.map((t, i) => {
        const on = t === p.type;
        return (
          <button
            key={t}
            type="button"
            role="radio"
            className={on ? "kind-card on" : "kind-card"}
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            data-kind={t}
            onKeyDown={(e) => onKeyDown(e, i)}
            onClick={() => pick(t)}
          >
            <KindDrawing type={t} side={p.side} />
            <span className="kind-title">
              {KIND_TITLE[t]}
              {on && <Tick />}
            </span>
            <span className="kind-sentence">{linkSentence(p.side, t, 0)}</span>
          </button>
        );
      })}
    </div>
  );
}
