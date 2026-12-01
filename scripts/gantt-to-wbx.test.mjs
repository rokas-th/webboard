import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const VITE_NODE = join(ROOT, "node_modules", ".bin", "vite-node");
const SCRIPT = join(ROOT, "scripts", "gantt-to-wbx.mjs");

const task = (id, name, start, end, dur, extra = {}) => ({
  TaskID: id,
  TaskName: name,
  StartDate: `${start}T06:00:00.000Z`,
  EndDate: `${end}T15:00:00.000Z`,
  Duration: dur,
  DurationUnit: "day",
  Progress: 0,
  Predecessor: "",
  resources: [],
  color: "#3366ff",
  info: "",
  subtasks: [],
  ...extra,
});

const sourceWith = (buildName) => ({
  data: [
    task(1, "Phase A", "2026-09-07", "2026-09-18", 10, {
      Predecessor: null,
      color: "#999999",
      subtasks: [
        task(2, "Design", "2026-09-07", "2026-09-11", 5, { Progress: 100, resources: [{ resourceId: "r1", resourceName: "Lab" }] }),
        task(3, buildName, "2026-09-14", "2026-09-18", 5, { Progress: 40, Predecessor: "2FS" }),
        task(4, "Review", "2026-09-18", "2026-09-18", 0, { Predecessor: "3FF" }),
      ],
    }),
  ],
  resources: [],
  projectStartDate: null,
  projectEndDate: null,
  advanced: {
    timezone: "Europe/Zurich",
    timezoneOffset: -60,
    dependencyConflict: "Add Offset to Dependency",
    workWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    workTime: [
      { from: 8, to: 12 },
      { from: 13, to: 17 },
    ],
    holidays: [],
  },
});

const FIDELITY =
  "Fidelity: every task and milestone shows the .gantt file's start, end and status, in the converted plan and in the written file read back; nothing unscheduled, held or in conflict";

const convert = (buildName) => {
  const d = mkdtempSync(join(tmpdir(), "gantt-to-wbx-"));
  const input = join(d, "Fixture Plan 20260901.gantt");
  writeFileSync(input, JSON.stringify(sourceWith(buildName)));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_ENV"));
  const r = spawnSync(VITE_NODE, ["--root", ROOT, SCRIPT, "--", input], { cwd: ROOT, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  return { dir: d, output: join(d, "Fixture Plan 20260901.webboard"), lines: r.stdout.split("\n").filter((l) => l !== "") };
};

test("prints the trimmed names right after the counts when a task name had a space at its end", () => {
  const { dir, output, lines } = convert("Build ");
  assert.deepEqual(lines.slice(0, 5), [
    "Plan: Fixture Plan",
    "Counts: 1 group, 2 tasks, 1 milestone, 2 links, 0 notes, 1 person, 1 assignment",
    "Trimmed: spaces at the start or end of 1 item name",
    FIDELITY,
    "Dropped:",
  ]);
  assert.ok(lines.slice(5, -1).every((l) => l.startsWith("- ")));
  assert.equal(lines.at(-1), `Wrote: ${output}`);
  assert.deepEqual(readdirSync(dir).sort(), ["Fixture Plan 20260901.gantt", "Fixture Plan 20260901.webboard"]);
});

test("prints no Trimmed line and the same other lines when nothing was trimmed", () => {
  const plain = convert("Build");
  const trimmed = convert("Build ");
  assert.equal(plain.lines.filter((l) => l.startsWith("Trimmed:")).length, 0);
  assert.deepEqual(plain.lines.slice(0, 4), ["Plan: Fixture Plan", "Counts: 1 group, 2 tasks, 1 milestone, 2 links, 0 notes, 1 person, 1 assignment", FIDELITY, "Dropped:"]);
  assert.deepEqual(
    plain.lines.slice(0, -1),
    trimmed.lines.slice(0, -1).filter((l) => !l.startsWith("Trimmed:")),
  );
  assert.equal(plain.lines.at(-1), `Wrote: ${plain.output}`);
});
