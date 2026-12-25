import { useId } from "react";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";

export const { calendarBanner: CALENDAR_BANNER } = T.choices;

export function CalendarBanner(p: { view: PlanView; onChoose(choice: string): void }) {
  const textId = useId();
  const c = p.view.choices.find((x) => x.kind === "calendar");
  if (c === undefined) return null;
  return (
    <div className="choice-banner calendar-banner">
      <span id={textId} className="banner-text">
        {CALENDAR_BANNER}
      </span>
      <button type="button" className="button-small" aria-describedby={textId} onClick={() => p.onChoose(c.id)}>
        {T.choices.chooseMore}
      </button>
    </div>
  );
}
