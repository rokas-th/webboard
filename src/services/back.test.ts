import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_PHONE, IPHONE, LINUX, MAC, WINDOWS, setPlatform } from "../test/platform";
import { leaveApp, listenForBack } from "./back";

vi.unmock("@tauri-apps/api/app");

afterEach(() => {
  clearMocks();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

interface Seen {
  cmd: string;
  event: unknown;
}

const android = (): { seen: Seen[]; press(): void } => {
  setPlatform(ANDROID_PHONE);
  const seen: Seen[] = [];
  const channels: number[] = [];
  let index = 0;
  mockIPC((cmd, args) => {
    const given: Record<string, unknown> = { ...args };
    seen.push({ cmd, event: given.event });
    const id = /^"__CHANNEL__:(\d+)"$/.exec(JSON.stringify(given.handler) ?? "");
    if (id !== null) channels.push(Number(id[1]));
    return null;
  });
  const press = (): void => {
    const [channel] = channels;
    if (channel === undefined || channels.length !== 1) throw new Error(`${channels.length} listeners, not one`);
    const { runCallback } = Reflect.get(window, "__TAURI_INTERNALS__");
    runCallback(channel, { index, message: { canGoBack: false } });
    index += 1;
  };
  return { seen, press };
};

describe("Tauri's own Back listener", () => {
  it("takes one listener under the name the app plugin sends", async () => {
    const { seen, press } = android();
    const onPress = vi.fn();
    await listenForBack(onPress);
    expect(seen).toEqual([{ cmd: "plugin:app|register_listener", event: "back-button" }]);
    press();
    press();
    expect(onPress.mock.calls).toEqual([[], []]);
  });

  it("reports a press that threw, and still delivers the next one", async () => {
    const { press } = android();
    const thrown: (() => void)[] = [];
    vi.spyOn(globalThis, "queueMicrotask").mockImplementation((run) => {
      thrown.push(run);
    });
    const failure = new Error("the menu lost its opener");
    const onPress = vi.fn(() => undefined).mockImplementationOnce(() => {
      throw failure;
    });
    await listenForBack(onPress);
    press();
    expect(thrown.length).toBe(1);
    expect(thrown[0]).toThrow(failure);
    press();
    expect([onPress.mock.calls.length, thrown.length]).toEqual([2, 1]);
  });
});

it("sends leave_app without arguments", async () => {
  const { seen } = android();
  await leaveApp();
  expect(seen).toEqual([{ cmd: "leave_app", event: undefined }]);
});

it.each([MAC, LINUX, WINDOWS, IPHONE])("refuses to listen on %o", async (platform) => {
  setPlatform(platform);
  await expect(listenForBack(() => undefined)).rejects.toThrow(`Back was asked for on ${platform.os}, where only Android has it`);
});
