// The user's own project: the checked data, the finished steps and the worker that does the work.
import { h } from "./ui.js";
import { PLANNED, WINDOWS } from "./contest.js";

const KEY = "dawnproof.project";
export const TOTAL = 5 + PLANNED * (WINDOWS + 3); // findings, cheat, simple forecast, hidden week, forecast
export const project = { table: null, map: null, horizon: 7, name: "", checked: null, saved: {}, running: null, state: "new", kept: 0, log: [], listeners: new Set(), pace: 170 };
const tell = () => project.listeners.forEach((run) => run());

function store() {
  const { name, horizon, checked, saved, state } = project;
  try {
    const series = checked.series.map((item) => ({ name: item.name, total: item.total, values: Array.from(item.values, (v) => (Number.isNaN(v) ? null : v)) }));
    localStorage.setItem(KEY, JSON.stringify({ name, horizon, saved, state, checked: { ...checked, series } }));
  } catch { /* too big for this browser: the night still runs, it just can't survive a closed tab */ }
}
export function restore() {
  try {
    const old = JSON.parse(localStorage.getItem(KEY));
    if (!old) return;
    old.checked.series.forEach((item) => { item.values = Float64Array.from(item.values, (v) => v ?? Number.NaN); });
    Object.assign(project, old, { state: old.state === "done" ? "done" : "stopped" });
  } catch { localStorage.removeItem(KEY); }
}
const stamp = () => new Date().toTimeString().slice(0, 8);
export function start({ fresh } = {}) {
  if (project.worker) return;
  if (fresh) { project.saved = {}; project.log = []; }
  project.state = "running"; project.kept = 0;
  const worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
  project.worker = worker;
  worker.addEventListener("message", ({ data }) => {
    if (data.type === "kept") project.kept += 1;
    if (data.type === "start") { project.running = data.key; if (project.kept) { project.log.unshift([stamp(), `${project.kept} finished steps kept, carrying on`, true]); project.kept = 0; } }
    if (data.type === "saved") { project.saved[data.key] = data.value; project.log.unshift([stamp(), `${data.key} saved`]); store(); }
    if (data.type === "error") { project.log.unshift([stamp(), data.text, true]); end("stopped"); }
    if (data.type === "done") end("done");
    tell();
  });
  worker.addEventListener("error", () => { project.log.unshift([stamp(), "The worker stopped. Start again to carry on.", true]); end("stopped"); tell(); });
  const { checked, horizon, saved, pace } = project;
  worker.postMessage({ series: checked.series.map((item) => item.values), first: checked.first, horizon, saved, pace });
  tell();
}
function end(state) {
  project.worker?.terminate();
  Object.assign(project, { worker: null, running: null, state });
  store();
}
export function pullPlug() {
  const dark = document.querySelector("#dark"), lost = project.running;
  end("stopped");
  project.log.unshift([stamp(), `PLUG PULLED while working on ${lost ?? "a step"}`, true]);
  const count = Object.keys(project.saved).length;
  const again = h("button", { class: "btn", type: "button", onclick: () => { dark.hidden = true; dark.replaceChildren(); start(); } }, "Turn it back on");
  dark.replaceChildren(h("h2", {}, "The power is gone."), h("p", {}, `The worker was killed in the middle of a step. ${count} finished steps were already saved.`), again);
  dark.hidden = false;
  again.focus();
  tell();
}
// What the screens need, worked out from the saved steps only.
export function results() {
  const { saved } = project, out = [];
  for (let n = 1; n <= PLANNED; n += 1) {
    const judge = saved[`n${n}/judge`], plan = saved[`n${n}/idea`];
    if (judge) out.push({ id: `n${n}`, idea: plan.say, finding: plan.finding, model: plan.model, scope: "yours", ...judge });
  }
  return out;
}
