import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Platform } from "../../platform";
import { ANDROID_TABLET, IPAD, MAC, setPlatform } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { ColumnsPopover } from "./ColumnsPopover";
import { DEFAULT_LIST_PREFS } from "./prefs";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe("the columns popover's height", () => {
  it.each<[Platform, number]>([
    [MAC, 1280 - 6 - 8],
    [IPAD, 1280 - 6 - 8],
    [ANDROID_TABLET, 1280 - 48 - 6 - 8],
  ])("ends above Android's bottom bar and at the window's edge elsewhere, on %o", (platform, height) => {
    setPlatform(platform);
    setScreen(800, 1280);
    document.documentElement.style.setProperty("--safe-bottom", "48px");
    const anchor = document.createElement("button");
    document.body.append(anchor);
    render(<ColumnsPopover prefs={DEFAULT_LIST_PREFS} anchor={anchor} onPrefs={() => undefined} onClose={() => undefined} />);
    expect(document.querySelector<HTMLElement>(".cols-body")?.style.maxHeight).toBe(`${height}px`);
  });
});
