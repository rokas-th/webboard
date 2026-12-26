import { describe, expect, it } from "vitest";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, IPAD_ABSENT, IPHONE, IPHONE_ABSENT, LINUX, LINUX_BLUR, MAC, MAC_DEV_COPY, MAC_GLASS, MAC_STORE, MAC_STORE_ABSENT, MICROSOFT_STORE, setPlatform, SNAP, WINDOWS } from "../test/platform";
import { shareOffered } from "./offered";

describe("shareOffered", () => {
  it.each([
    ["the direct Mac build", MAC, true],
    ["the direct Mac build with glass", MAC_GLASS, true],
    ["the development copy, like the direct Mac build", MAC_DEV_COPY, true],
    ["Linux", LINUX, true],
    ["Linux with blur", LINUX_BLUR, true],
    ["the snap, like the direct Linux build", SNAP, true],
    ["Windows", WINDOWS, false],
    ["the Microsoft Store, like the direct Windows build", MICROSOFT_STORE, false],
    ["the Mac App Store build with sync", MAC_STORE, true],
    ["the Mac App Store build without sync", MAC_STORE_ABSENT, false],
    ["the iPhone", IPHONE, false],
    ["the iPad", IPAD, false],
    ["the iPhone without sync", IPHONE_ABSENT, false],
    ["the iPad without sync", IPAD_ABSENT, false],
    ["an Android phone", ANDROID_PHONE, false],
    ["an Android tablet", ANDROID_TABLET, false],
  ] as const)("%s", (_, platform, expected) => {
    setPlatform(platform);
    expect(shareOffered()).toBe(expected);
  });

  it("Windows updates itself like the other direct builds, and that alone does not offer sharing", () => {
    expect(WINDOWS.updates).toBe("self");
    setPlatform(WINDOWS);
    expect(shareOffered()).toBe(false);
  });
});
