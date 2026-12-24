export interface InFlight {
  "aria-disabled": true | undefined;
  onClick(): void;
}

export const inFlight = (running: boolean, press: () => void): InFlight => ({
  "aria-disabled": running || undefined,
  onClick: () => {
    if (!running) press();
  },
});
