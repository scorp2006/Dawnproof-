// node engine/run.mjs --id <experiment-id> --scope sample|full [--stage prepare|finish]
// A card in <state>/experiments/<id>/card-in.json is used instead of asking Claude.
// One experiment as a durable Omega workflow per stage. Run the same command again after a crash and it continues.
import { SqliteWorkflowRunStore, createOmega, createWorkflowCheckpointer, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { ask, unavailable } from "./claude.mjs";
import { runJob } from "./job.mjs";
import { LIMITS, PYTHON, ROOT, SHARED, STAGES, STATE, childEnv, command, ended as endedOf, event, experiments, inside, output as outputOf, readJson, readText, rules, save, sha256, sleep, submit } from "./util.mjs";

const { values: args } = parseArgs({ options: { id: { type: "string" }, scope: { type: "string" }, stage: { type: "string" } } });
// Paths are built only from these checked values, never from the arguments themselves.
const id = /^[a-z0-9][a-z0-9-]{0,63}$/.exec(args.id ?? "")?.[0];
const scope = Object.keys(rules.scopes).find((s) => s === args.scope), stage = Object.keys(STAGES).find((s) => s === args.stage);
if (args.stage !== undefined && !stage) throw new Error("--stage must be prepare or finish");
if (!id) throw new Error("--id needs 1 to 64 characters from a-z, 0-9 and -");
if (!scope) throw new Error(`--scope must be one of ${Object.keys(rules.scopes).join(", ")}`);

const DIR = inside(`${STATE}/experiments`, id), CODE = `${DIR}/code`, RUN = `${DIR}/run`, LESSONS = `${STATE}/lessons.jsonl`;
const CARD = `${DIR}/card-in.json`;
const windows = Object.keys(rules.validation_windows), seeds = rules.seeds.map(String);
const output = (step) => outputOf(id, step), ended = () => endedOf(id);
const lines = (path) => readText(path).split("\n").filter(Boolean).map((l) => JSON.parse(l));

// ---- 1. propose
const FAMILIES = ["lightgbm", "deep", "statistical", "combination"];
const findings = () => readJson(`${STATE}/findings.json`) ?? [];
const usable = () => findings().filter((f) => ["held", "unclear"].includes(f.verdict)).map((f) => f.id);
const byName = (a, b) => a.localeCompare(b);
function checkCard(card, fromClaude) { // cards from before have no family and no finding
  const ids = usable(), linked = fromClaude ? ids.length > 0 : card?.finding !== undefined || card?.finding_use !== undefined;
  const texts = ["idea", "reason", "method", ...(linked ? ["finding", "finding_use"] : [])];
  const keys = [...texts, "future_inputs", ...(fromClaude || card?.family !== undefined ? ["family"] : [])].sort(byName);
  if (!isDeepStrictEqual(Object.keys(card ?? {}).sort(byName), keys)) throw new Error(`The object must have exactly the keys ${keys.join(", ")}.`);
  for (const k of texts) if (typeof card[k] !== "string" || !card[k].trim()) throw new Error(`"${k}" must be a text that is not empty.`);
  if (linked && ids.length && !ids.includes(card.finding)) throw new Error(`"finding" must be one of ${ids.join(", ")}.`);
  if (keys.includes("family") && !FAMILIES.includes(card.family)) throw new Error(`"family" must be one of ${FAMILIES.join(", ")}.`);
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
const others = () => experiments().filter((x) => x !== id);
const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function refuseRepeat(card) {
  for (const x of others()) {
    const old = outputOf(x, "propose")?.card;
    for (const k of ["idea", "method"]) if (old && bare(old[k]) === bare(card[k])) throw new Error(`The "${k}" repeats the one of experiment ${x}. Propose something new.`);
  }
  return card;
}
// Every idea Claude or a card file proposed, oldest first. A full copy of a promoted one is not a new idea.
const proposals = () => others().map((x) => ({ id: x, ...outputOf(x, "propose") })).filter((p) => p.card && !p.source.startsWith("promoted"));
function refuseSameFinding(card) {
  const made = proposals(), uses = (f) => made.filter((p) => p.card.finding === f).length, last = made.slice(-2);
  if (card.finding && last.length === 2 && last.every((p) => p.card.finding === card.finding) && usable().some((f) => uses(f) < uses(card.finding)))
    throw new Error(`The last two proposals both used the finding "${card.finding}". Build on a finding that was used less often.`);
  return card;
}
function openIdeas() {
  const recorded = new Set(lines(LESSONS).map((l) => l.id));
  const pending = others().map((x) => ({ id: x, card: outputOf(x, "propose")?.card })).filter((p) => p.card && !recorded.has(p.id));
  const list = (items) => items.map(({ id: x, card }) => `${x} | ${card.family ?? "unknown"} | ${card.finding ?? "none"} | ${card.idea}`).join("\n") || "none";
  return `Proposed and not scored yet (id | family | finding | idea):
${list(pending)}
The last five proposals:
${list(proposals().slice(-5))}
Propose something clearly different from all of these.
A "combination" idea may build on the code of up to two earlier experiments: name their ids in "idea" or "method" and the programmer gets their experiment.py.`;
}
function pastResults() {
  const lessons = lines(LESSONS), scored = lessons.filter((l) => l.scores).sort((a, b) => a.scores.mean.wape_clean - b.scores.mean.wape_clean);
  let text = `Scored experiments, best first (id, family, mean wape_clean; ids ending -full are full scope):
${scored.slice(0, 30).map((l) => `${l.id} ${l.family ?? "unknown"} ${l.scores.mean.wape_clean}`).join("\n") || "none yet"}`;
  for (const l of lessons.toReversed()) {
    const cells = Object.values(readJson(`${STATE}/experiments/${l.id}/run/run.json`)?.cells ?? {});
    if (!cells.length) continue;
    const peak = (k) => Math.max(...cells.map((c) => c[k])), gb = (k) => (peak(k) / 1e9).toFixed(1);
    text += `\nLast training (${l.id}, ${l.scope}), peaks of one run: ${peak("seconds")} seconds, ${gb("peak_ram_bytes")} GB main memory, ${gb("peak_gpu_bytes")} GB GPU memory.`;
    break;
  }
  const recent = proposals().slice(-2).map((p) => p.card.family);
  if (recent.length === 2 && recent[0] && recent.every((f) => f === recent[0])) {
    const rest = FAMILIES.filter((f) => f !== recent[0]), rare = rest.filter((f) => scored.filter((l) => l.family === f).length < scored.length / 4);
    text += `\nThe last 2 ideas were all "${recent[0]}". Use a different family: ${(rare.length ? rare : rest).join(" or ")}.`;
  }
  return text;
}
function findingsText() {
  const all = findings();
  if (!all.length) return "No findings about the shops are saved.";
  const used = proposals().map((p) => p.card.finding);
  const effect = (numbers) => Object.fromEntries(Object.entries(numbers).filter(([k]) => /^(effect|interval_95)_/.test(k)));
  const list = all.map((f) => JSON.stringify({ id: f.id, question: f.question, verdict: f.verdict, experiments_that_used_it: used.filter((u) => u === f.id).length,
    first_period: effect(f.evidence), later_period: effect(f.holdout), caution: f.caution })).join("\n");
  const how = usable().length
    ? 'Build the idea on one finding: "finding" is the id of one with the verdict "held" or "unclear", and "finding_use" is one sentence on what it suggests the model should do. Prefer findings that no experiment has used yet.'
    : 'None of them has the verdict "held" or "unclear", so build on none and give no "finding".';
  return `Findings about the shops. ${how}
They describe the past. The rules on what is known for the forecast days do not change: a finding about discount or weather can only be used through history.
${list}`;
}
async function propose() {
  if (existsSync(CARD)) return { status: "ok", scope, source: "file", card: cardFrom(CARD) };
  const card = await ask({
    dir: inside(`${STATE}/claude`, `${id}-propose`), log: log("propose"),
    validate: (s) => refuseSameFinding(refuseRepeat(checkCard(JSON.parse(s.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim()), true))),
    instructions: `You plan forecasting experiments. Reply with only one JSON object: {"idea": string, "reason": string, "method": string, "family": "lightgbm"|"deep"|"statistical"|"combination", "future_inputs": [column names]${usable().length ? ', "finding": string, "finding_use": string' : ""}}`,
    prompt: `Propose one new experiment that could beat the current best.

Task: forecast daily sales of each store-product series for the next ${rules.horizon_days} days. The score is WAPE over days without stock-outs, lower is better. A model is promoted only if its gain is larger than the noise over ${windows.length} time windows and ${seeds.length} seeds. It runs offline on one machine with one GPU, with numpy, pandas, lightgbm, sklearn and torch.
History columns, only for days before the forecast: ${rules.history_columns.join(", ")}
Columns known for the forecast days, the only ones allowed in "future_inputs": ${rules.future_columns.join(", ")}
Using sales, stock-out hours, weather, discount or activity of the forecast days is a leak and is rejected.
"method" must be concrete enough for a programmer to write it: features, model, training target, how the seed is used.
The machine has 16 CPU threads, 15 GB of main memory and one NVIDIA GPU. An experiment has ${windows.length * seeds.length} training runs of at most 30 minutes each, and full scope (${rules.scopes.full} series) is ${rules.scopes.full / rules.scopes.sample} times larger than sample (${rules.scopes.sample} series).
A promoted idea is run again on ${rules.scopes.full / rules.scopes.sample} times more series within 30 minutes and ${LIMITS.ram / 1e9} GB of main memory, so a sample run should take under 45 seconds and use the GPU with large batches.
An idea or method that was already used is refused.

${findingsText()}

${openIdeas()}

Scope: ${scope} (${rules.scopes[scope]} series)
Current best: ${readText(`${SHARED}/verdicts/best_${scope}.json`).trim() || "none yet"}
${pastResults()}
Last lessons, oldest first. Do not repeat an idea unless its "retest_when" is met:
${lines(LESSONS).slice(-20).map((l) => JSON.stringify(l)).join("\n") || "none yet"}`,
  });
  return { status: "ok", scope, source: "claude", card };
}

// ---- 2. write_code
const fullCard = () => ({ id, ...output("propose").card, scope });
const codePrompt = (extra) => `Write experiment.py and card.json in this folder. Change nothing outside it and install nothing.

${readFileSync(`${ROOT}/docs/CONTRACT.md`, "utf8").match(/^## Experiment\n[\s\S]*?(?=^## )/m)[0]}
Columns of history: ${rules.history_columns.join(", ")}
Columns of future: ${rules.future_columns.join(", ")}

card.json must hold exactly this:
${JSON.stringify(fullCard())}

experiment.py must do what the card's method says, in the shortest correct code, use only the card's future_inputs from the forecast days, and use the seed. Fixed values must not be presented as results.
${scope === "sample" ? `One call of fit_predict on ${rules.scopes.sample} series should take under 45 seconds on 16 CPU threads and one GPU: it is called ${windows.length * seeds.length} times, and other experiments wait for it.\n` : ""}Everything you need is in this message. Read, search and write only inside this folder, and put temporary files here too: looking at any other path ends the job at once. Do not delete files or run anything that needs approval. There is no data here, so test with a few made-up rows.
Before you finish, run this check until it exits with 0, and fix what it reports:
cd ${ROOT} && ${PYTHON.join(" ")} -m runner check ${CODE}
For your own tests use ${PYTHON.join(" ")} in this folder. Never set environment variables in a command.
${adaptText()}${builtOnText()}${extra}`;

function builtOnText() { // Tirion may not look outside its folder, so the code an idea names comes with the prompt
  const { idea, method } = output("propose").card, text = `${idea}\n${method}`, path = (x) => `${STATE}/experiments/${x}/code/experiment.py`;
  const named = others().map((x) => [text.search(new RegExp(`(?<![a-z0-9-])${x}(?![a-z0-9]|-full)`, "i")), x])
    .filter(([at, x]) => at >= 0 && existsSync(path(x))).sort((a, b) => a[0] - b[0]).slice(0, 2);
  let room = 40 * 1024, out = "";
  for (const [, x] of named) {
    const code = readText(path(x));
    if (Buffer.byteLength(code) > room) continue;
    room -= Buffer.byteLength(code);
    out += `\nThe idea builds on experiment ${x}. Its experiment.py:\n\`\`\`python\n${code}\n\`\`\`\n`;
  }
  return out;
}

function adaptText() { // only for a full copy whose sample code would not fit the limits
  const a = output("propose").adapt;
  if (!a) return "";
  const numbers = (x) => `${Math.round(x.seconds)} seconds, ${(x.ram / 1e9).toFixed(1)} GB main memory, ${(x.gpu / 1e9).toFixed(1)} GB GPU memory`;
  return `
This is an adaptation for full scope. The experiment.py here is the code of ${a.from}, promoted on ${rules.scopes.sample} series; now it runs on ${rules.scopes.full} series.
Measured, peaks of one sample run: ${numbers(a.measured)}.
Estimated for one full run: ${numbers(a.full)}.
Limits for one full run: ${numbers(LIMITS)} (it is stopped after 30 minutes).
Change only speed and memory: batch size with a matching learning rate, fewer steps or ensemble members, smaller types, no copies, work in chunks, more CPU threads. Keep the idea, the inputs and the target. Where the card's method names such numbers, this comes first.\n`;
}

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
  execFileSync("/usr/bin/git", ["init", "-q", CODE], { stdio: "ignore", env: childEnv() });
  const result = await tirion("write_code", "write"), code = (x) => `${STATE}/experiments/${x}/code/experiment.py`;
  if (result.status !== "ok" || !existsSync(code(id))) return result;
  const { adapt } = output("propose"); // a full copy may well stay the same as another's code
  if (adapt) return { ...result, source: `adapted for full scope from ${adapt.from}` };
  const hash = sha256(code(id));
  const twin = others().find((x) => ["ok", "rejected"].includes(outputOf(x, "write_code")?.status) && existsSync(code(x)) && sha256(code(x)) === hash);
  return twin ? { ...result, status: "rejected", cause: `same code as ${twin}` } : result;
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
  const { source, adapt } = output("propose");
  if (r.problems?.length && (adapt || !source.startsWith("promoted"))) { // an unchanged copy stays the same code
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
  const request = `${id}-${scope}`, verdictFile = inside(`${SHARED}/verdicts`, `${request}.json`);
  if (!existsSync(verdictFile) && !existsSync(inside(`${SHARED}/requests`, request))) {
    submit({ id: request, kind: "validate", experiment: id, scope, future_inputs: fullCard().future_inputs }, RUN,
      windows.flatMap((w) => seeds.map((s) => `pred_${w}_${s}.parquet`)));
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
  const { verdict: v, outcome: scored } = output("judge") ?? {}, { idea = null, method = null, family, finding } = output("propose")?.card ?? {}, bad = ended();
  const outcome = bad?.status ?? scored;
  const lesson = {
    id, time: new Date().toISOString(), idea, method, family, finding, scope, outcome,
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
const lanes = stage ? [stage] : Object.keys(STAGES), names = lanes.flatMap((l) => STAGES[l]);
const log = (step) => (name, detail) => event(id, step, name, detail);
let current = null;
async function execute(name) {
  current = name;
  const saved = output(name);
  if (saved && (name !== "record" || saved.lesson)) return saved; // a given-up record step still needs its lesson
  log(name)("started");
  const result = name !== "record" && ended() ? { status: "skipped", reason: "An earlier step ended the experiment" } : await work[name]();
  save(`${DIR}/${name}.json`, result);
  log(name)("finished", { status: result.status, outcome: result.outcome, cause: result.cause, source: result.source });
  return result;
}

mkdirSync(DIR, { recursive: true });
const locks = lanes.map((l) => new DatabaseSync(`${STATE}/${l}.lock`)); // the system frees a lock when the process dies, however it dies
try { for (const lock of locks) lock.exec("BEGIN EXCLUSIVE"); } catch {
  console.error(`Another engine is using ${STATE}`);
  process.exit(75);
}
if (stage === "finish" && !output("code_quality") && !ended()) throw new Error(`Experiment ${id} is not prepared`);
if (output("propose")?.scope && output("propose").scope !== scope) throw new Error(`Experiment ${id} was started with scope ${output("propose").scope}`);
if (existsSync(CARD) && !output("propose")) cardFrom(CARD); // a bad card stops here, before anything is saved

const beat = () => lanes.forEach((l) => save(`${STATE}/heartbeat-${l}.json`, { time: new Date().toISOString(), pid: process.pid, experiment: id, step: current }));
beat();
setInterval(beat, 5000).unref();

// Omega may repeat an interrupted step ("idempotent"), because each step continues from its own files.
const steps = names.map((name) => toolStep(name, tool({
  name, description: `Step ${name} of an experiment.`, inputSchema: {}, annotations: { idempotent: true }, execute: () => execute(name),
}), { arguments: {} }));
const chain = ["input", ...names, "final"];
const workflow = defineWorkflow({
  id: ["experiment", stage].filter(Boolean).join("-"), name: "Experiment", outputNodeId: "final",
  steps: [inputStep(), ...steps, outputStep("final", { inputFrom: `nodes.${names.at(-1)}.content` })],
  edges: chain.slice(1).map((to, i) => workflowEdge(chain[i], to)),
});
const store = await SqliteWorkflowRunStore.open(`${STATE}/omega.sqlite`);
const run = await createOmega().runWorkflow(workflow, {}, { threadId: [id, stage].filter(Boolean).join("-"), checkpointer: createWorkflowCheckpointer({ store }) });
store.close();
if (run.status !== "succeeded") throw new Error(`Workflow ${run.status}: ${JSON.stringify(run.error ?? run.steps?.at(-1))}`);
if (stage !== "prepare") { // a lesson's texts may name details of this machine, so they stay in the file
  const { outcome, scores } = output("record").lesson;
  console.log(JSON.stringify({ id, outcome, mean: scores?.mean ?? null }));
}
process.exit(0);
