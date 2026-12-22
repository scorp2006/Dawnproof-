// node engine/run.mjs --id <experiment-id> --scope sample|full [--card <file>]
// One experiment as a durable Omega workflow. Run the same command again after a crash and it continues.
import { SqliteWorkflowRunStore, createOmega, createWorkflowCheckpointer, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { ask, unavailable } from "./claude.mjs";
import { runJob } from "./job.mjs";
import { ROOT, SHARED, STATE, command, event, flush, readJson, readText, rules, save, sha256, sleep } from "./util.mjs";

const { values: args } = parseArgs({ options: { id: { type: "string" }, scope: { type: "string" }, card: { type: "string" } } });
const { id, scope } = args;
if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id ?? "")) throw new Error("--id needs 1 to 64 characters from a-z, 0-9 and -");
if (!Object.hasOwn(rules.scopes, scope ?? "")) throw new Error(`--scope must be one of ${Object.keys(rules.scopes).join(", ")}`);

const DIR = `${STATE}/experiments/${id}`, CODE = `${DIR}/code`, RUN = `${DIR}/run`, LESSONS = `${STATE}/lessons.jsonl`;
const PYTHON = command("DAWNPROOF_PYTHON", `${ROOT}/.venv/bin/python`);
const windows = Object.keys(rules.validation_windows), seeds = rules.seeds.map(String);
const output = (step) => readJson(`${DIR}/${step}.json`);
const lines = (path) => readText(path).split("\n").filter(Boolean).map((l) => JSON.parse(l));

// ---- 1. propose
function checkCard(card) {
  const keys = ["future_inputs", "idea", "method", "reason"];
  if (!isDeepStrictEqual(Object.keys(card ?? {}).sort(), keys)) throw new Error(`The object must have exactly the keys ${keys.join(", ")}.`);
  for (const k of ["idea", "reason", "method"]) if (typeof card[k] !== "string" || !card[k].trim()) throw new Error(`"${k}" must be a text that is not empty.`);
  const cols = card.future_inputs;
  if (!Array.isArray(cols) || new Set(cols).size !== cols.length) throw new Error('"future_inputs" must be a list without repeats.');
  const bad = cols.filter((c) => !rules.future_columns.includes(c));
  if (bad.length) throw new Error(`"future_inputs" has columns that are not known in advance: ${bad.join(", ")}.`);
  return card;
}
const cardFrom = (path) => {
  const { id: _id, scope: _scope, ...card } = JSON.parse(readFileSync(path, "utf8"));
  return checkCard(card);
};
async function propose() {
  if (args.card) return { status: "ok", scope, source: "file", card: cardFrom(args.card) };
  const card = await ask({
    dir: `${STATE}/claude/${id}-propose`, log: log("propose"),
    validate: (s) => checkCard(JSON.parse(s.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""))),
    instructions: 'You plan forecasting experiments. Reply with only one JSON object: {"idea": string, "reason": string, "method": string, "future_inputs": [column names]}',
    prompt: `Propose one new experiment that could beat the current best.

Task: forecast daily sales of each store-product series for the next ${rules.horizon_days} days. The score is WAPE over days without stock-outs, lower is better. A model is promoted only if its gain is larger than the noise over ${windows.length} time windows and ${seeds.length} seeds. It runs offline on one machine with one GPU, with numpy, pandas, lightgbm, sklearn and torch.
History columns, only for days before the forecast: ${rules.history_columns.join(", ")}
Columns known for the forecast days, the only ones allowed in "future_inputs": ${rules.future_columns.join(", ")}
Using sales, stock-out hours, weather, discount or activity of the forecast days is a leak and is rejected.
"method" must be concrete enough for a programmer to write it: features, model, training target, how the seed is used.

Scope: ${scope} (${rules.scopes[scope]} series)
Current best: ${readText(`${SHARED}/verdicts/best_${scope}.json`).trim() || "none yet"}
Last lessons, oldest first. Do not repeat an idea unless its "retest_when" is met:
${lines(LESSONS).slice(-20).map((l) => JSON.stringify(l)).join("\n") || "none yet"}`,
  });
  return { status: "ok", scope, source: "claude", card };
}

// ---- 2. write_code
const fullCard = () => { const { idea, reason, method, future_inputs } = output("propose").card; return { id, idea, reason, method, future_inputs, scope }; };
const codePrompt = (extra) => `Write experiment.py and card.json in this folder. Change nothing outside it and install nothing.

${readFileSync(`${ROOT}/docs/CONTRACT.md`, "utf8").match(/^## Experiment\n[\s\S]*?(?=^## )/m)[0]}
Columns of history: ${rules.history_columns.join(", ")}
Columns of future: ${rules.future_columns.join(", ")}

card.json must hold exactly this:
${JSON.stringify(fullCard())}

experiment.py must do what the card's method says, in the shortest correct code, use only the card's future_inputs from the forecast days, and use the seed. Fixed values must not be presented as results.
Everything you need is in this message. Read, search and write only inside this folder, and put temporary files here too: looking at any other path ends the job at once. Do not delete files or run anything that needs approval. There is no data here, so test with a few made-up rows.
Before you finish, run this check until it exits with 0, and fix what it reports:
cd ${ROOT} && ${PYTHON.join(" ")} -m runner check ${CODE}
For your own tests use ${PYTHON.join(" ")} in this folder. Never set environment variables in a command.
${extra}`;

async function tirion(step, name, extra = "") {
  const dir = `${DIR}/tirion/${name}`, result = (n) => `${dir}/result.${n}.json`;
  const blocked = (n) => { // why attempt n was stopped for an approval that nobody can give at night, or null
    const line = readText(`${dir}/out.${n}`).split("\n").findLast((l) => l.startsWith('{"type":"approval_denied"'));
    try { return line ? JSON.parse(line).data.reason : null; } catch { return null; }
  };
  const hint = (why) => (why ? `\nYour last try was stopped because it ran something that needs approval: ${why}. Nobody can approve it, so do it another allowed way or leave it out. Files it wrote are still here.` : "");
  const job = await runJob({
    dir, cwd: CODE, limit: 1000, maxCrashes: rules.max_crashes, log: log(step),
    command: (n) => [...command("DAWNPROOF_TIRION", "tirion"), "-C", CODE, "--prompt", codePrompt(extra + hint(blocked(n - 1))), "--mode", "build", "--access", "workspace",
      "--shell-sandbox", "required", "--prompt-permission-mode", "fail-on-ask", "--no-memory-auto-save", "--no-subagents",
      "--timeout", "900", "--format", "jsonl", "--result-file", result(n)],
    async verdict({ code, err, n }) {
      if (code === 0) return { kind: "done" };
      let r = {};
      try { r = readJson(result(n)) ?? {}; } catch { /* a cut-off file says nothing */ }
      const kind = r.exit_classification, error = JSON.stringify(r.error ?? null);
      if (["permission_fail", "budget_cap", "incomplete", "structured_output_invalid"].includes(kind)) return { kind: "crash" };
      // Tirion reports a refusal by Claude like any other failure. Hints in its error text and a question to Claude itself decide.
      const hint = code === 75 || kind === "connection_lost" ||
        /limit|quota|overload|capacity|unavailable|network|connect|timed? ?out|log ?in|auth|credit|billing|\b(4[02]9|40[123]|5\d\d)\b/i.test(error);
      const silent = hint ? "" : await unavailable();
      return silent === null ? { kind: "crash" } : { kind: "wait", text: `exit ${code}\n${error}\n${err}\n${silent}` };
    },
  });
  let session = null;
  for (const text of [readText(result(job.attempt)), readText(`${dir}/out.${job.attempt}`)]) session ??= text.match(/"session_id"\s*:\s*"([^"]+)"/)?.[1] ?? null;
  save(`${dir}/session.json`, { session_id: session, attempt: job.attempt });
  return job.status === "done" ? { status: "ok", session_id: session } : { status: "failed", cause: blocked(job.attempt) ? `Blocked: needs approval (${blocked(job.attempt)}). This says nothing about the idea.` : `Tirion failed: ${job.cause}` };
}
async function writeCode() {
  mkdirSync(CODE, { recursive: true });
  execFileSync("git", ["init", "-q", CODE], { stdio: "ignore" });
  return tirion("write_code", "write");
}

// ---- 3. check
const runner = (step, dir, rest, ok) => runJob({
  dir, cwd: ROOT, maxCrashes: rules.max_crashes, log: log(step), command: () => [...PYTHON, "-m", "runner", ...rest],
  verdict: ({ code }) => ({ kind: code === 3 ? "rejected" : code === 0 && ok() ? "done" : "crash" }),
});
async function checkOnce(round) { // returns {problems} or {cause} if the checker itself failed
  const problems = [];
  let card;
  try { card = readJson(`${CODE}/card.json`); } catch { /* reported below */ }
  if (!isDeepStrictEqual(card, fullCard())) problems.push({ rule: "card", line: null, detail: "card.json is not the card that was given" });
  if (!existsSync(`${CODE}/experiment.py`)) return { problems: [...problems, { rule: "files", line: null, detail: "experiment.py is missing" }] };
  const job = await runner("check", `${DIR}/check/${round}`, ["check", CODE], () => true);
  if (job.status === "failed") return { cause: `The check failed: ${job.cause}` };
  if (job.status === "rejected") {
    const found = readJson(`${CODE}/check.json`)?.problems;
    problems.push(...(found?.length ? found : [{ rule: "check", line: null, detail: job.cause }]));
  }
  return { problems };
}
async function check() {
  const saved = `${DIR}/check/problems.json`; // once it exists the repair may have changed the files, so never redo round 1
  let r = existsSync(saved) ? { problems: readJson(saved) } : await checkOnce(1), repaired = false;
  if (r.problems?.length) {
    save(saved, r.problems);
    const fix = await tirion("check", "repair", `\nThe files are already here, but the check found these problems. Fix them:\n${JSON.stringify(r.problems, null, 2)}`);
    if (fix.status !== "ok") return fix;
    r = await checkOnce(2);
    repaired = true;
  }
  if (r.cause) return { status: "failed", cause: r.cause, repaired };
  if (r.problems.length) return { status: "rejected", cause: r.problems.map((p) => `${p.rule}: ${p.detail}`).join("; "), problems: r.problems, repaired };
  return { status: "ok", problems: [], repaired };
}

// ---- 5. train, 6. judge, 7. record
async function train() {
  const job = await runner("train", `${DIR}/train`, ["run", CODE, "--out", RUN, "--windows", ...windows, "--seeds", ...seeds], () => existsSync(`${RUN}/run.json`));
  return job.status === "done" ? { status: "ok", run: readJson(`${RUN}/run.json`) } : { status: job.status, cause: `Training ${job.status}: ${job.cause}` };
}
async function judge() {
  const request = `${id}-${scope}`, target = `${SHARED}/requests/${request}`, tmp = `${SHARED}/requests/.tmp-${request}`;
  const verdictFile = `${SHARED}/verdicts/${request}.json`;
  if (!existsSync(verdictFile) && !existsSync(target)) {
    mkdirSync(tmp, { recursive: true });
    for (const w of windows) for (const s of seeds) {
      copyFileSync(`${RUN}/pred_${w}_${s}.parquet`, `${tmp}/pred_${w}_${s}.parquet`);
      flush(`${tmp}/pred_${w}_${s}.parquet`);
    }
    save(`${tmp}/request.json`, { id: request, kind: "validate", experiment: id, scope, future_inputs: fullCard().future_inputs });
    renameSync(tmp, target);
    flush(`${SHARED}/requests`);
    log("judge")("requested", { request });
  }
  while (!existsSync(verdictFile)) await sleep(200);
  const verdict = readJson(verdictFile);
  if (verdict.status !== "scored") return { status: "rejected", cause: `The judge rejected the request: ${verdict.problems.join("; ")}`, verdict };
  return { status: "ok", outcome: verdict.promoted ? "promoted" : "not better", verdict };
}
function record() {
  const old = lines(LESSONS), known = old.find((l) => l.id === id);
  if (known) return { status: "ok", lesson: known };
  const { verdict: v, outcome: scored } = output("judge"), { idea, method } = fullCard(), bad = ended();
  const outcome = bad?.status ?? scored;
  const lesson = {
    id, time: new Date().toISOString(), idea, method, scope, outcome,
    scores: v?.status === "scored" ? { mean: v.mean, best_before: v.best_before, gain: v.gain, noise: v.noise } : null,
    cause: bad?.cause ?? `Gain ${v.gain} against noise ${v.noise}`,
    sha256: { code: existsSync(`${CODE}/experiment.py`) ? sha256(`${CODE}/experiment.py`) : null, rules: sha256(`${ROOT}/rules.json`) },
    retest_when: {
      promoted: "The scoring rules or the data change.",
      "not better": "The best model changes, the method changes in substance, or a larger scope is tried.",
      rejected: "The idea can be written without the problems named in the cause.",
      failed: "The failure named in the cause is fixed.",
    }[outcome],
  };
  save(LESSONS, [...old, lesson].map((l) => `${JSON.stringify(l)}\n`).join(""));
  return { status: "ok", lesson };
}

// ---- the workflow
const work = {
  propose, write_code: writeCode, check,
  code_quality: () => ({ status: "not run", reason: "SonarQube is not connected yet" }),
  train, judge, record,
};
const names = Object.keys(work);
const log = (step) => (name, detail) => event(id, step, name, detail);
const ended = () => names.map(output).find((o) => o?.status === "rejected" || o?.status === "failed");
let current = null;
async function execute(name) {
  current = name;
  const saved = output(name);
  if (saved) return saved;
  log(name)("started");
  const result = name !== "record" && ended() ? { status: "skipped", reason: "An earlier step ended the experiment" } : await work[name]();
  save(`${DIR}/${name}.json`, result);
  log(name)("finished", { status: result.status, outcome: result.outcome, cause: result.cause });
  return result;
}

mkdirSync(DIR, { recursive: true });
const lock = new DatabaseSync(`${STATE}/engine.lock`); // the system frees this lock when the process dies, however it dies
try { lock.exec("BEGIN EXCLUSIVE"); } catch { throw new Error(`Another engine is using ${STATE}`); }
if (output("propose") && output("propose").scope !== scope) throw new Error(`Experiment ${id} was started with scope ${output("propose").scope}`);
if (args.card && !output("propose")) cardFrom(args.card); // a bad card stops here, before anything is saved

const beat = () => save(`${STATE}/heartbeat.json`, { time: new Date().toISOString(), pid: process.pid, experiment: id, step: current });
beat();
setInterval(beat, 5000).unref();

// Omega may repeat an interrupted step ("idempotent"), because each step continues from its own files.
const steps = names.map((name) => toolStep(name, tool({
  name, description: `Step ${name} of an experiment.`, inputSchema: {}, annotations: { idempotent: true }, execute: () => execute(name),
}), { arguments: {} }));
const chain = ["input", ...names, "final"];
const workflow = defineWorkflow({
  id: "experiment", name: "Experiment", outputNodeId: "final",
  steps: [inputStep(), ...steps, outputStep("final", { inputFrom: "nodes.record.content" })],
  edges: chain.slice(1).map((to, i) => workflowEdge(chain[i], to)),
});
const store = await SqliteWorkflowRunStore.open(`${STATE}/omega.sqlite`);
const run = await createOmega().runWorkflow(workflow, {}, { threadId: id, checkpointer: createWorkflowCheckpointer({ store }) });
store.close();
if (run.status !== "succeeded") throw new Error(`Workflow ${run.status}: ${JSON.stringify(run.error ?? run.steps?.at(-1))}`);
console.log(JSON.stringify(output("record").lesson));
process.exit(0);
