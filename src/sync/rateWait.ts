export const LATER_MS = 300_000;

const MINUTES = /Try again in (\d+) minutes?\.$/;
const LATER = /Try again later\.$/;

export const namesNoTime = (message: string): boolean => LATER.test(message);

export function rateWait(message: string): number | null {
  const minutes = MINUTES.exec(message);
  if (minutes !== null) return Number(minutes[1]) * 60_000;
  return LATER.test(message) ? LATER_MS : null;
}
