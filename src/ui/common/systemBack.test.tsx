import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../services/ipc";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { ANDROID_PHONE, setPlatform } from "../../test/platform";
import { backListenerCount, commandsSince, failNextListen, hold, pressBack, resetTauri, tauri } from "../../test/tauriMock";
import { useBackLayer, useCloseGuard } from "./dismiss";
import { Sheet } from "./Sheet";
import { followSystemBack, saveFailedLine, SAVE_WAIT_MS, STILL_SAVING } from "./systemBack";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const back = async (): Promise<void> => {
  await act(async () => {
    pressBack();
    await Promise.resolve();
  });
};

const left = (): number => commandsSince(0).filter((c) => c === "leave_app").length;

const toasts = (): (string | null)[] => [...document.querySelectorAll(".toast")].map((t) => t.textContent);

const logged = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

beforeEach(() => {
  setPlatform(ANDROID_PHONE);
  resetTauri({});
  clearToasts();
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

function Layer(p: { name: string; onClose?(): void }) {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useBackLayer(ref, open, () => {
    p.onClose?.();
    setOpen(false);
  });
  return open ? <div ref={ref}>{p.name}</div> : null;
}

describe("a press on Back", () => {
  it("closes one layer each time, also twice in one go, and only then saves and leaves", async () => {
    const save = vi.fn(async () => undefined);
    followSystemBack(save);
    render(
      <>
        <Layer name="under" />
        <Layer name="over" />
      </>,
    );
    act(() => pressBack());
    expect([screen.queryByText("over"), screen.queryByText("under") !== null]).toEqual([null, true]);
    cleanup();
    render(
      <>
        <Layer name="under" />
        <Layer name="over" />
      </>,
    );
    pressBack();
    pressBack();
    expect([screen.queryByText("over"), screen.queryByText("under"), save.mock.calls.length, left()]).toEqual([null, null, 0, 0]);
    await back();
    expect([save.mock.calls.length, left()]).toEqual([1, 1]);
  });

  it("waits for the save before it leaves, and leaves once however often Back is pressed", async () => {
    let saved = (): void => undefined;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          saved = resolve;
        }),
    );
    followSystemBack(save);
    await back();
    await back();
    expect([save.mock.calls.length, left()]).toEqual([1, 0]);
    const leaving = hold("leave_app");
    await act(async () => saved());
    await back();
    expect([save.mock.calls.length, left()]).toEqual([1, 1]);
    await act(async () => leaving.resolve(null));
    await back();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("commits the focused field before it saves", async () => {
    const order: string[] = [];
    followSystemBack(async () => {
      order.push("save");
    });
    render(<input aria-label="Search" onBlur={() => order.push("commit")} />);
    act(() => screen.getByRole("textbox", { name: "Search" }).focus());
    await back();
    expect([order, left()]).toEqual([["commit", "save"], 1]);
  });

  it("does not leave when that commit fails, and leaves on the next press", async () => {
    const onError = (e: ErrorEvent): void => e.preventDefault();
    window.addEventListener("error", onError);
    try {
      followSystemBack(async () => undefined);
      render(
        <input
          aria-label="Search"
          onBlur={() => {
            throw new Error("the plan refused the name");
          }}
        />,
      );
      act(() => screen.getByRole("textbox", { name: "Search" }).focus());
      await back();
      expect(left()).toBe(0);
      await back();
      expect(left()).toBe(1);
    } finally {
      window.removeEventListener("error", onError);
    }
  });

  it("stays and says why when the save failed, and leaves on the next press", async () => {
    const log = logged();
    const failure = new AppError("store.io", "The disk is full.");
    followSystemBack(() => Promise.reject(failure));
    render(<Toasts />);
    await back();
    expect([left(), toasts(), log.mock.calls]).toEqual([0, [saveFailedLine("The disk is full.")], [[failure]]]);
    expect(saveFailedLine("The disk is full.")).toBe("WebBoard could not save everything: The disk is full. Press Back again to leave.");
    await back();
    expect([left(), toasts().length]).toEqual([1, 1]);
    await back();
    expect([left(), toasts().length]).toEqual([1, 2]);
  });

  it("says that a save takes long, and leaves on the next press", async () => {
    vi.useFakeTimers();
    followSystemBack(() => new Promise(() => undefined));
    render(<Toasts />);
    act(() => pressBack());
    await act(() => vi.advanceTimersByTimeAsync(SAVE_WAIT_MS - 1));
    expect([left(), toasts()]).toEqual([0, []]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect([left(), toasts()]).toEqual([0, [STILL_SAVING]]);
    act(() => pressBack());
    await act(() => vi.advanceTimersByTimeAsync(SAVE_WAIT_MS));
    expect(left()).toBe(1);
  });

  it("shows why Android did not leave, and can try again", async () => {
    const log = logged();
    followSystemBack(async () => undefined);
    render(<Toasts />);
    tauri.answers.leave_app = () => {
      throw { code: "leave.refused", message: "Android kept it in front" };
    };
    await back();
    await settle();
    expect([left(), toasts(), log.mock.calls.length]).toEqual([1, ["Android kept it in front"], 1]);
    await back();
    expect(left()).toBe(2);
  });

  it("goes on working after a layer threw while it closed", async () => {
    const reported: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      reported.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      followSystemBack(async () => undefined);
      const failure = new Error("the menu lost its opener");
      const onClose = vi.fn(() => undefined).mockImplementationOnce(() => {
        throw failure;
      });
      render(<Layer name="menu" onClose={onClose} />);
      await back();
      expect([reported, screen.queryByText("menu") !== null]).toEqual([[failure], true]);
      await back();
      expect([reported.length, screen.queryByText("menu"), left()]).toEqual([1, null, 0]);
      await back();
      expect(left()).toBe(1);
    } finally {
      window.removeEventListener("error", onError);
    }
  });

  it("answers the discard question with Keep editing, and asks again on the press after it", async () => {
    const onClose = vi.fn();
    function Guarded() {
      useCloseGuard({ title: "Discard calendar changes?", message: "Your calendar changes are not applied yet." });
      return <input aria-label="Hours" />;
    }
    followSystemBack(async () => undefined);
    render(
      <Sheet open title="Working time" onClose={onClose}>
        <Guarded />
      </Sheet>,
    );
    const question = (): HTMLElement | null => screen.queryByRole("alertdialog", { name: "Discard calendar changes?" });
    act(() => {
      pressBack();
      pressBack();
    });
    expect([question(), onClose.mock.calls.length]).toEqual([null, 0]);
    await back();
    expect(question()).not.toBeNull();
    await back();
    expect([question(), onClose.mock.calls.length]).toEqual([null, 0]);
    await back();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect([onClose.mock.calls.length, left()]).toEqual([1, 0]);
  });
});

it("a listener that cannot be registered says so", async () => {
  const log = logged();
  failNextListen("back-button", new Error("no such plugin"));
  followSystemBack(async () => undefined);
  render(<Toasts />);
  await settle();
  expect([backListenerCount(), toasts(), log.mock.calls.length]).toEqual([0, ["The Back button does not work until WebBoard restarts: no such plugin"], 1]);
});
