// node engine/loop.mjs --hours <h> [--new]
// Runs experiments all night in two lanes of run.mjs children. Every decision comes from files, so the same command continues.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { runJob, started } from "./job.mjs";
import { LIMITS, PYTHON, ROOT, SHARED, STAGES, STATE, childEnv, command, ended, event, experiments, flush, output, readJson, readText, rules, save, sleep, submit } from "./util.mjs";

const { values: args } = parseArgs({ options: { hours: { type: "string" }, new: { type: "boolean" } } });
const WAITS = (process.env.DAWNPROOF_RETRY_MS?.split(",") ?? [5, 15, 45, 60].map((s) => s * 1000)).map(Number);
const RUN = process.env.DAWNPROOF_RUN ? command("DAWNPROOF_RUN") : [process.execPath, `${import.meta.dirname}/run.mjs`];
const MAX_ERRORS = 5, MAX_PREPARED = 3;
const log = (name, id = null, detail = null) => event(id, "loop", name, detail);

mkdirSync(`${STATE}/experiments`, { recursive: true });
const lock = new DatabaseSync(`${STATE}/loop.lock`);
try { lock.exec("BEGIN EXCLUSIVE"); } catch { throw new Error(`Another loop is using ${STATE}`); }
// The leak check proves itself: it must reject an experiment that cheats on purpose.
function plantedCheck() {
  const target = `${STATE}/planted/${new Date().toISOString().replaceAll(":", "-")}`;
  mkdirSync(target, { recursive: true });
  for (const file of ["experiment.py", "card.json"]) copyFileSync(`${import.meta.dirname}/planted/${file}`, `${target}/${file}`);
  const [program, ...first] = PYTHON;
  const { status } = spawnSync(program, [...first, "-m", "runner", "check", target], { cwd: ROOT, env: childEnv(), stdio: "ignore", timeout: 60_000 });
  const problems = readJson(`${target}/check.json`)?.problems ?? [];
  const caught = status === 3 && problems.some((p) => p.rule === "leak");
  event(null, "check", caught ? "planted leak caught" : "planted leak NOT caught", { problems }, { planted: true });
  if (!caught) throw new Error(`The leak check did not reject the planted cheat in ${target} (exit ${status})`);
}

let period = args.new ? undefined : readJson(`${STATE}/loop.json`);
if (!period) {
  if (!(Number(args.hours) > 0)) throw new Error("--hours needs a number above 0");
  const end = new Date(Date.now() + args.hours * 3_600_000).toISOString();
  plantedCheck(); // before the period is saved, so that a killed or failed check is done again
  period = save(`${STATE}/loop.json`, { end });
}
log("started", null, period);

const dir = (id) => `${STATE}/experiments/${id}`;
const has = (id, file) => existsSync(`${dir(id)}/${file}`);
const mine = () => experiments().filter((id) => /^e\d+(-full)?$/.test(id));
const full = (id) => id.endsWith("-full");
const done = (id) => Boolean(output(id, "record")?.lesson);
const prepared = (id) => has(id, "code_quality.json") || Boolean(ended(id));
const training = (id) => has(id, "train") || has(id, "train.json");
const running = { prepare: null, finish: null };

// What the sample code would need at full scope, from the slowest and largest of its runs.
function estimate(id) {
  const cells = Object.values(readJson(`${dir(id)}/run/run.json`).cells), times = rules.scopes.full / rules.scopes.sample;
  const peak = (k) => Math.max(...cells.map((c) => c[k]));
  const measured = { seconds: peak("seconds"), ram: peak("peak_ram_bytes"), gpu: peak("peak_gpu_bytes") };
  const big = { seconds: measured.seconds * times, ram: (measured.ram - 0.8e9) * times + 0.8e9, gpu: measured.gpu * times };
  return { from: id, measured, full: big };
}

// A promoted sample experiment is run at full scope: with the same code if that fits the limits, else Tirion adapts it.
function queueFull() {
  for (const id of mine()) {
    const copy = `${id}-full`, lesson = output(id, "record")?.lesson;
    if (full(id) || lesson?.outcome !== "promoted" || lesson.scope !== "sample" || has(copy, "write_code.json") || output(copy, "propose")?.adapt) continue;
    const e = estimate(id), adapt = Object.keys(LIMITS).some((k) => e.full[k] > LIMITS[k]) ? e : undefined;
    mkdirSync(`${dir(copy)}/code`, { recursive: true });
    copyFileSync(`${dir(id)}/code/experiment.py`, `${dir(copy)}/code/experiment.py`);
    flush(`${dir(copy)}/code/experiment.py`);
    save(`${dir(copy)}/code/card.json`, { ...readJson(`${dir(id)}/code/card.json`), id: copy, scope: "full" });
    // The file written last marks the copy as queued: propose.json if Tirion still has to adapt it.
    save(`${dir(copy)}/propose.json`, { status: "ok", scope: "full", source: `promoted from ${id}`, card: output(id, "propose").card, adapt });
    if (!adapt) save(`${dir(copy)}/write_code.json`, { status: "ok", source: `copied from ${id}` });
    log(adapt ? "queued full, adapted" : "queued full, same code", copy, e);
  }
}

const next = {
  // Training that has begun comes first, then full scope, then the oldest.
  finish(over) {
    return mine().filter((id) => !done(id) && prepared(id) && id !== running.prepare?.id && (!over || training(id) || ended(id)))
      .sort((a, b) => training(b) - training(a) || full(b) - full(a))[0];
  },
  prepare(over) {
    if (over) return;
    const all = mine(), open = all.filter((id) => !done(id));
    const unfinished = open.filter((id) => !prepared(id) && id !== running.finish?.id).sort((a, b) => full(b) - full(a))[0];
    if (unfinished || open.filter((id) => prepared(id) && id !== running.finish?.id).length >= MAX_PREPARED) return unfinished;
    const id = `e${Math.max(0, ...all.map((x) => Number.parseInt(x.slice(1), 10))) + 1}`;
    mkdirSync(dir(id));
    log("created", id);
    return id;
  },
};

const starts = (lane, id) => `${dir(id)}/starts-${lane}.json`;
const alive = (s) => Boolean(s?.pid) && started(s.pid) === s.start;

function settle(lane, id, s, code, stopped) { // what the end of a child means
  running[lane] = null;
  const next = { ...s, pid: null, start: null, retry_at: null };
  if (stopped || code === 75) { // not an error: the loop stopped it, or another engine holds the lane
    save(starts(lane, id), { ...next, starts: s.starts - 1, retry_at: code === 75 ? Date.now() + WAITS[0] : null });
    log(stopped ? "stopped" : "lane busy", id, { lane });
  } else if (code === 0 || (code === null && (lane === "prepare" ? prepared(id) : done(id)))) {
    save(starts(lane, id), { ...next, starts: 0 });
    log("ended", id, { lane });
  } else {
    if (s.starts < MAX_ERRORS) next.retry_at = Date.now() + WAITS[Math.min(s.starts, WAITS.length) - 1];
    next.error = readText(`${dir(id)}/err-${lane}.log`).trim().slice(-2000);
    save(starts(lane, id), next);
    log("error", id, { lane, code, error: next.error });
  }
}

// A child of an earlier loop may still run. Its exit code is lost, so its files say how it ended.
function adopt(lane, id) {
  const s = readJson(starts(lane, id));
  if (!alive(s)) return;
  const job = running[lane] = { id, pid: s.pid, stopped: false };
  log("found", id, { lane, pid: s.pid });
  const timer = setInterval(() => {
    if (alive(s)) return;
    clearInterval(timer);
    settle(lane, id, s, null, job.stopped);
  }, 200);
}

function start(lane, id) {
  const file = starts(lane, id), step = STAGES[lane].find((s) => !has(id, `${s}.json`)) ?? null;
  let s = readJson(file) ?? { step, starts: 0 };
  if (s.step !== step) s = { ...s, step, starts: 0 }; // errors count only while the experiment makes no progress
  if (Date.now() < s.retry_at) return;
  if (step && s.starts >= MAX_ERRORS) {
    const cause = `run.mjs --stage ${lane} did not get past ${step} in ${s.starts} starts: ${s.error ?? "no error output"}`;
    save(`${dir(id)}/${step}.json`, { status: "failed", cause });
    log("gave up", id, { step, cause });
    return;
  }
  s = save(file, { ...s, starts: s.starts + 1, pid: null });
  log("starting", id, { lane, start: s.starts });
  const scope = output(id, "propose")?.scope ?? (full(id) ? "full" : "sample");
  const err = openSync(`${dir(id)}/err-${lane}.log`, "w"); // a file, not a pipe, so the child can outlive the loop
  const [program, ...first] = RUN;
  const child = spawn(program, [...first, "--id", id, "--scope", scope, "--stage", lane], { detached: true, stdio: ["ignore", "ignore", err], env: childEnv() });
  closeSync(err);
  const job = running[lane] = { id, pid: child.pid, stopped: false };
  if (child.pid) s = save(file, { ...s, pid: child.pid, start: started(child.pid) });
  child.on("error", (e) => log("cannot start", id, { lane, error: e.message })).on("close", (code) => settle(lane, id, s, code ?? -1, job.stopped));
}

// The one look at the hidden week for the best full model. Its result goes only into <dir>/hidden.json.
// The request id never changes, so a restart gets the judge's saved answer and uses no second look.
async function hiddenLook() {
  const id = readJson(`${SHARED}/verdicts/best_full.json`)?.experiment;
  if (!mine().includes(id) || has(id, "hidden.json")) return; // a baseline is not one of mine
  const request = `${id}-final`, verdictFile = `${SHARED}/verdicts/${request}.json`, out = `${dir(id)}/hidden`;
  const sent = () => existsSync(verdictFile) || existsSync(`${SHARED}/requests/${request}`);
  const looks = readText(`${SHARED}/verdicts/ledger.jsonl`).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  if (!sent() && looks.length >= rules.hidden.max_looks && !looks.some((l) => l.experiment === id)) return;
  try {
    if (!sent()) {
      const seeds = rules.seeds.map(String);
      const job = await runJob({
        dir: `${dir(id)}/hidden-job`, cwd: ROOT, maxCrashes: rules.max_crashes, log: (name, detail) => log(`hidden run ${name}`, id, detail),
        command: () => [...PYTHON, "-m", "runner", "run", `${dir(id)}/code`, "--out", out, "--windows", "hidden", "--seeds", ...seeds],
        verdict: ({ code }) => ({ kind: code === 3 ? "rejected" : code === 0 && existsSync(`${out}/run.json`) ? "done" : "crash" }),
      });
      if (job.status !== "done") throw new Error(`The hidden run ${job.status}: ${job.cause}`);
      const { future_inputs } = readJson(`${dir(id)}/code/card.json`);
      submit({ id: request, kind: "final", experiment: id, scope: "full", future_inputs }, out, seeds.map((s) => `pred_hidden_${s}.parquet`));
      log("hidden look requested", id, { request });
    }
    while (!existsSync(verdictFile)) await sleep(200);
    const verdict = readJson(verdictFile);
    save(`${dir(id)}/hidden.json`, verdict);
    if (verdict.status === "scored") log("hidden look scored", id);
    else log("hidden look failed", id, { cause: verdict.problems.join("; ") });
  } catch (e) {
    log("hidden look failed", id, { cause: e.message });
  }
}

for (const lane of Object.keys(running)) for (const id of mine()) if (!running[lane]) adopt(lane, id);
for (;;) {
  const over = Date.now() >= Date.parse(period.end);
  if (!over) queueFull();
  const p = running.prepare;
  // A proposal may wait hours for Claude. It must not hold up the end, or a full copy that needs no Claude.
  if (p && !p.stopped && (over || (!output(p.id, "propose") && mine().some((id) => full(id) && !prepared(id))))) {
    p.stopped = true;
    try { process.kill(p.pid, "SIGKILL"); } catch { /* it has just ended */ } // its job lives on and is found again
  }
  for (const lane of ["finish", "prepare"]) {
    const id = !running[lane] && next[lane](over);
    if (id) start(lane, id);
  }
  if (over && !running.prepare && !running.finish && !next.finish(over)) break;
  await sleep(200);
}
await hiddenLook();
log("finished");
