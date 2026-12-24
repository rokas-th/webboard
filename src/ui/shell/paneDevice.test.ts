import { expect, it } from "vitest";
import { paneDevice } from "../../design/ui/panes";
import { ANDROID_PHONE, ANDROID_TABLET } from "../../test/platform";

it("an Android tablet has a pane set for each way it is held, and an Android phone has none", () => {
  expect([paneDevice(ANDROID_TABLET, 1280, 800), paneDevice(ANDROID_TABLET, 800, 1280)]).toEqual(["padLandscape", "padPortrait"]);
  expect([paneDevice(ANDROID_PHONE, 412, 915), paneDevice(ANDROID_PHONE, 915, 412)]).toEqual(["phone", "phone"]);
});
