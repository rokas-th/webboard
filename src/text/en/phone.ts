import type { Widen } from "../widen";
import { changes, count } from "./words";

export const phone = {
  emptyPlan: "No items yet. Add one with +.",
  plan: "Plan",
  calendar: "Calendar",
  changeCalendar: "Change calendar…",
  file: "File",
  tabBar: {
    installFailed: (why: string): string => `The tab bar could not be installed: ${why} The views stay at the bottom of the screen.`,
    setFailed: (why: string): string => `The tab bar stopped following the app: ${why} The views stay at the bottom of the screen.`,
  },
  choice: { keep: "Keep", showMoves: " · show what moves" },
  status: {
    title: "Status",
    noRegion: "No holiday region — dates use weekdays and closures",
    chooseRegion: "Choose region",
    receiving: (n: number): string => `Receiving… · ${changes(n)} waiting`,
    choices: (n: number): string => `${count(n, "open choice", "open choices")} · Choose…`,
    openChoices: "Open choices",
    more: (n: number): string => ` · +${n} more`,
  },
} as const;

export type PhoneText = Widen<typeof phone>;
