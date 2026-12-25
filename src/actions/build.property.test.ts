import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { childrenOf } from "../plan/project";
import { decodeAs, parseKey } from "../plan/units";
import { simulate, type SimBuilt, type SimOptions, type SimResult } from "../test/sim";
import { lostWrites, viewOf } from "../test/simChecks";

const ids = vi.hoisted(() => {
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let s = 1;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  return {
    reset(seed: number): void {
      s = seed >>> 0;
    },
    newId(): string {
      return Array.from({ length: 11 }, () => ALPHABET[next() % 64]).join("");
    },
  };
});

vi.mock("../log/ids", () => ({ newId: () => ids.newId() }));

const NUM_RUNS = 60;
const PARAMS: fc.Parameters<[number]> = { numRuns: NUM_RUNS, seed: 20261225, endOnFailure: true };
const TIMEOUT = { timeout: 120_000 };
const SIM_OPTS: SimOptions = { steps: true, people: true, defaults: true, many: true };
const CREATE_UNITS = new Set(["e", "n", "p", "s", "wi", "pa"]);

const memo = new Map<number, SimResult>();

const run = (seed: number): SimResult => {
  const known = memo.get(seed);
  if (known !== undefined) return known;
  ids.reset(seed);
  const result = simulate(seed, SIM_OPTS);
  memo.set(seed, result);
  return result;
};

const arbSeed = fc.integer({ min: 0, max: 2 ** 31 - 1 });

const property = (check: (sim: SimResult) => void): void =>
  fc.assert(
    fc.property(arbSeed, (seed) => {
      try {
        check(run(seed));
      } catch (e) {
        console.error(`simulate(${seed}, ${JSON.stringify(SIM_OPTS)}) failed`);
        throw e;
      }
    }),
    PARAMS,
  );

const manyOf = (sim: SimResult): SimBuilt[] => sim.built.filter((b) => b.kind === "createMany");

const createdIn = (b: SimBuilt): string[] =>
  b.action.w
    .map((x) => parseKey(x.u))
    .filter((k) => k.kind === "e")
    .map((k) => k.arg);

describe("simulated devices that create several tasks at once", () => {
  it("devices and the shuffled log agree, and no owner write is lost", TIMEOUT, () => {
    property((sim) => {
      const expected = viewOf(sim.shuffled);
      expect(sim.shuffled.pending).toEqual([]);
      sim.devices.forEach((d) => {
        const v = viewOf(d.log);
        expect(v.plan).toEqual(expected.plan);
        expect(v.choices).toEqual(expected.choices);
      });
      expect(lostWrites(sim.shuffled)).toEqual([]);
    });
  });

  it("each action writes only item units, each once, with rising keys after the last child that is not in the Trash", TIMEOUT, () => {
    property((sim) => {
      manyOf(sim).forEach((b) => {
        expect(b.action.w.map((x) => parseKey(x.u).kind).filter((k) => !CREATE_UNITS.has(k))).toEqual([]);
        expect(new Set(b.action.w.map((x) => x.u)).size).toBe(b.action.w.length);
        const places = new Map(b.action.w.filter((x) => parseKey(x.u).kind === "p").map((x) => [parseKey(x.u).arg, decodeAs("place", x.u, x.v)] as const));
        const created = createdIn(b).map((id) => {
          const place = places.get(id);
          if (place === undefined) throw new Error(`Created ${id} has no place`);
          return place;
        });
        const parent = created[0].parent;
        expect(created.every((p) => p.parent === parent)).toBe(true);
        const before = childrenOf(b.view.plan, parent)
          .filter((c) => !c.trashed)
          .slice(-1)
          .map((c) => (places.get(c.id) ?? c.place).order);
        const orders = [...before, ...created.map((p) => p.order)];
        expect(orders).toEqual([...new Set(orders)].sort());
      });
    });
  });

  it("the runs exercise several names, steps, people, dated, undated and undone creates", TIMEOUT, () => {
    const sims = fc.sample(arbSeed, { numRuns: NUM_RUNS, seed: PARAMS.seed }).map(run);
    const count = (f: (s: SimResult) => boolean): number => sims.filter(f).length;
    const writes = (s: SimResult, kind: string): boolean => manyOf(s).some((b) => b.action.w.some((x) => parseKey(x.u).kind === kind));
    const starts = (s: SimResult): unknown[] => manyOf(s).flatMap((b) => b.action.w.filter((x) => parseKey(x.u).kind === "s").map((x) => decodeAs("sched", x.u, x.v).start));
    const undone = (s: SimResult): boolean => {
      const made = new Set(manyOf(s).map((b) => b.action.id));
      return s.built.some((b) => b.kind === "undo" && b.action.w.some((x) => made.has(parseKey(x.u).arg)));
    };
    const hits = {
      several: count((s) => manyOf(s).some((b) => createdIn(b).length > 1)),
      stepped: count((s) => writes(s, "wi")),
      assigned: count((s) => writes(s, "pa")),
      dated: count((s) => starts(s).some((x) => x !== null)),
      undated: count((s) => starts(s).includes(null)),
      undone: count(undone),
    };
    Object.entries(hits).forEach(([what, n]) => expect([what, n, n >= NUM_RUNS / 20]).toEqual([what, n, true]));
  });
});
