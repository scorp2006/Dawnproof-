// node app/build-run.mjs - turns the raw log of a run into the small file the app replays.
import { readFileSync, writeFileSync } from "node:fs";

const run = process.argv[2] ?? "2026-12-23";
const folder = new URL(`../runs/${run}/`, import.meta.url);
const rows = (name) => readFileSync(new URL(name, folder), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const BASE = { sample: 0.3886, full: 0.3834 }; // the simple forecast, from the morning report

const events = rows("events.jsonl");
const start = Date.parse(events[0].time);
const at = (time) => Math.round((Date.parse(time) - start) / 1000);
const end = at(events.at(-1).time);

const steps = {};
for (const { experiment, step, event, time } of events) {
  if (!experiment || step === "loop") continue;
  const own = (steps[experiment] ??= []);
  if (event === "started") own.push([step, at(time), end]);
  if (event === "finished") {
    const open = own.findLast((item) => item[0] === step);
    if (open) open[2] = at(time);
  }
}

const experiments = rows("lessons.jsonl").map((lesson) => {
  const { mean, gain, noise } = lesson.scores;
  return {
    id: lesson.id, scope: lesson.scope, family: lesson.family, finding: lesson.finding, idea: lesson.idea,
    won: lesson.outcome === "promoted", at: at(lesson.time), score: mean.wape_clean,
    less: 100 * (1 - mean.wape_clean / BASE[lesson.scope]),
    gain: gain ?? null, noise: noise ?? null, steps: steps[lesson.id] ?? [],
  };
});
const waiting = Object.keys(steps).filter((id) => !experiments.some((item) => item.id === id));
const log = events.filter((item) => item.event !== "launching")
  .map(({ time, experiment, step, event }) => [at(time), experiment ?? "", step, event]);
const beats = readFileSync(new URL("heartbeat.log", folder), "utf8").trim().split("\n").length;
const data = { run, start, end, beats, base: BASE, experiments, waiting: waiting.map((id) => ({ id, steps: steps[id] })), log };
writeFileSync(new URL("run.json", import.meta.url), JSON.stringify(data));
console.log(experiments.length, "experiments,", log.length, "events,", end, "seconds,", waiting.join(" "));
