import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_KEY } from "./lang";

const load = async (lang: "en" | "de") => {
  window.localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ v: 1, at: lang }));
  vi.resetModules();
  const [step, steps] = await Promise.all([import("./step"), import("../domain/steps")]);
  return { ...step, ...steps };
};

afterEach(() => {
  window.localStorage.removeItem(LANGUAGE_KEY);
  vi.resetModules();
});

describe("the shown name of a step", () => {
  it.each([
    ["en", ["Now", "Next", "Later", "Done"]],
    ["de", ["Jetzt", "Als Nächstes", "Später", "Erledigt"]],
  ] as const)("is the language's word for a step nobody renamed (%s)", async (lang, words) => {
    const m = await load(lang);
    expect([...m.VIRTUAL_STEPS].map(([id, s]) => m.stepLabel({ id, name: s.n }))).toEqual(words);
  });

  it("is the plan's name for a renamed step and for a step of one's own", async () => {
    const m = await load("de");
    expect([
      { id: "now", name: "Today" },
      { id: "now", name: "Next" },
      { id: "qa", name: "Now" },
      { id: "qa", name: "Review" },
    ].map(m.stepLabel)).toEqual(["Today", "Next", "Now", "Review"]);
  });
});
