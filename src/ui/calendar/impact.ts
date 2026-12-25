import { T } from "../../text";

export const impactText = (p: { endsChanged: number; movedLater: number }): string => T.calendar.impact(p.endsChanged, p.movedLater);
