interface OwnException {
  file: string;
  property: string;
  value: string;
  count: number;
  reason: string;
}

export const READ_AT_LEAST = { sheets: 15, declarations: 4000 } as const;

export const OWN_EXCEPTIONS: readonly OwnException[] = [
  { file: "../styles/print.css", property: "font-size", value: "8pt", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "font-size", value: "15pt", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "font-size", value: "10pt", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "font-size", value: "7pt", count: 1, reason: "print" },
  { file: "../styles/settings.css", property: "font-size", value: "28px", count: 1, reason: "back-chevron" },
  { file: "../styles/board.css", property: "border-radius", value: "7px 7px 0 0 / 6px 6px 0 0", count: 1, reason: "inner-corner" },
  { file: "../styles/detail.css", property: "margin-inline-start", value: "clamp(-6px, calc((257px - 100%) * 999), 0px)", count: 1, reason: "wrap-switch" },
  { file: "../styles/detail.css", property: "margin-inline-start", value: "clamp(-6px, calc((313px - 100%) * 999), 0px)", count: 1, reason: "wrap-switch" },
  { file: "../styles/detail.css", property: "margin-inline", value: "-22px", count: 1, reason: "cancels-modal-padding" },
  { file: "../styles/list.css", property: "margin-left", value: "26px", count: 1, reason: "pick-box-width" },
  { file: "../styles/list.css", property: "margin-bottom", value: "-11px", count: 1, reason: "tap-past-row" },
  { file: "../styles/list.css", property: "padding-bottom", value: "11px", count: 1, reason: "tap-past-row" },
  { file: "../styles/list.css", property: "margin-bottom", value: "calc(30px + var(--selbar-h))", count: 1, reason: "bar-height" },
  { file: "../styles/list.css", property: "margin-right", value: "22px", count: 1, reason: "half-tap" },
  { file: "../styles/list.css", property: "padding-right", value: "22px", count: 1, reason: "half-tap" },
  { file: "../styles/list.css", property: "padding-left", value: "22px", count: 1, reason: "half-tap" },
  { file: "../styles/list.css", property: "padding-right", value: "44px", count: 1, reason: "two-half-taps" },
  { file: "../styles/pick.css", property: "padding-left", value: "calc(2 * var(--tap))", count: 2, reason: "two-taps" },
  { file: "../styles/pick.css", property: "padding-left", value: "34px", count: 2, reason: "outline-mark" },
  { file: "../styles/pick.css", property: "padding-left", value: "46px", count: 1, reason: "outline-mark" },
  { file: "../styles/pick.css", property: "padding-bottom", value: "calc(30px + var(--selbar-h))", count: 1, reason: "bar-height" },
  { file: "../styles/print.css", property: "margin", value: "12mm", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "margin", value: "0 0 1mm", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "margin", value: "0 0 4mm", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "padding", value: "1mm 1.5mm", count: 1, reason: "print" },
  { file: "../styles/print.css", property: "padding-left", value: "0.8mm", count: 1, reason: "print" },
  { file: "../styles/sheet.css", property: "margin-left", value: "-18px", count: 1, reason: "half-width" },
  { file: "../styles/shell.css", property: "padding-left", value: "calc(96px / 0.92 - 24px)", count: 1, reason: "window-points" },
  { file: "../styles/shell.css", property: "padding-left", value: "calc(96px / 0.92)", count: 1, reason: "window-points" },
  { file: "../styles/shell.css", property: "padding-right", value: "72px", count: 1, reason: "counter-width" },
  { file: "../styles/shell.css", property: "margin-left", value: "7px", count: 1, reason: "hit-gap" },
  { file: "../styles/timeline.css", property: "margin-top", value: "-4.5px", count: 1, reason: "half-height" },
  { file: "../styles/timeline.css", property: "margin-left", value: "-7px", count: 1, reason: "half-width" },
];

export const OWN_STACKING: Readonly<Record<string, readonly string[]>> = {
  "../styles/list.css": ["3"],
  "../styles/phone.css": ["3"],
  "../styles/shell.css": ["19", "31"],
  "../styles/timeline.css": ["3", "4", "6", "7", "21"],
};
