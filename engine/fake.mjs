// Tests only. Stand-ins: `node fake.mjs claude|tirion|python|judge ...`. FAKE_<NAME> lists what each call does, the last one repeats.
// Loaded into run.mjs with --import, it makes the run named by FAKE_BROKEN=<id>:<stage> exit with an error at once.
// Loaded into the engine with --import, it kills the engine with SIGKILL at every write and launch of step KILL_STEP,
// or at the points named in KILL_AT (comma separated).
import { spawn } from "node:child_process";
import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const LOG = process.env.FAKE_LOG, SHARED = process.env.DAWNPROOF_SHARED;
const calls = (name) => fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.name === name);
const begin = (name) => { // logs the call and returns what it should do
  if (process.env.ANTHROPIC_API_KEY) throw new Error("the API key was passed on");
  const plan = (process.env[`FAKE_${name.toUpperCase()}`] ?? "ok").split(","), n = calls(name).length;
  fs.appendFileSync(LOG, `${JSON.stringify({ name, time: Date.now(), pid: process.pid, argv: process.argv.slice(3) })}\n`);
  return plan[Math.min(n, plan.length - 1)];
};

const fakes = {
  async claude() {
    const act = begin("claude");
    let prompt = "";
    for await (const c of process.stdin) prompt += c;
    await sleep(150);
    const say = (result, is_error = false) => { console.log(JSON.stringify({ type: "result", subtype: "success", is_error, result })); process.exitCode = Number(is_error); };
    const found = prompt.match(/^\{"id":"([^"]+)".*"verdict":"(?:held|unclear)"/m)?.[1];
    const card = (n, finding = found, pad = "") => say(`\`\`\`json\n${JSON.stringify({ idea: `weekly lag ${n}`, reason: "sales repeat", method: `mean of ${n} lags`, family: "statistical", future_inputs: ["series", "date"],
      ...(finding && { finding, finding_use: "use the pattern" }) }).replace("{", `{${pad}`)}\n\`\`\``);
    if (act === "ok") card(calls("claude").length);
    else if (act === "failedfinding") card(1, "weekday");
    else if (act === "long") card(1, found, " ".repeat(200_000));
    else if (act === "repeat") card(1);
    else if (act.startsWith("use-")) card(calls("claude").length, act.slice(4));
    else if (act.startsWith("build-")) card(act.slice(6));
    else if (act === "shape") say('{"idea":"weekly lag"}');
    else if (act === "limit") say("You have used everything for now, come back later", true);
    else if (act === "garbage") console.log("<html>502</html>");
    else if (act === "hang") await sleep(60_000);
  },
  async tirion(argv) {
    const act = begin("tirion"), arg = (k) => argv[argv.indexOf(k) + 1];
    await sleep(150);
    const result = (o) => fs.writeFileSync(arg("--result-file"), JSON.stringify({ session_id: "sess_fake", ...o }));
    console.log(JSON.stringify({ type: "stream_header", data: { session_id: "sess_fake" } }));
    if (act === "blocked") { console.log('{"type":"approval_denied","data":{"tool_name":"shell","reason":"sets a variable"}}'); result({ exit_classification: "permission_fail" }); process.exitCode = 1; return; }
    if (arg("--prompt").startsWith("Fix SonarQube")) { // the gate: "ok" changes the code, "differ" its forecasts too
      fs.appendFileSync(`${arg("-C")}/experiment.py`, `# ${act === "differ" ? "differ" : "fixed"} ${calls("tirion").length}\n`);
      result({ exit_classification: "success" });
      return;
    }
    if (act !== "ok" && act !== "same") { result({ exit_classification: "failure", error: "refused" }); process.exitCode = 1; return; }
    fs.writeFileSync(`${arg("-C")}/card.json`, arg("--prompt").match(/^\{"id".*\}$/m)[0]);
    const tag = act === "same" ? "same" : JSON.parse(fs.readFileSync(`${arg("-C")}/card.json`)).id;
    fs.writeFileSync(`${arg("-C")}/experiment.py`, `def fit_predict(history, future, seed, workdir): ...  # ${tag}\n`);
    result({ exit_classification: "success" });
  },
  async python([, , verb, dir, ...rest]) { // -m runner check|run <dir>, or compare <a> <b>
    const cheat = dir.includes("/planted/"), act = begin(cheat ? "planted" : verb);
    await sleep(verb === "run" ? 400 : 150);
    if (act === "crash") { console.error("boom: out of memory"); process.exit(1); }
    if (verb === "compare") {
      const difference = Number(fs.readFileSync(dir, "utf8") !== fs.readFileSync(rest[0], "utf8"));
      console.log(JSON.stringify({ series: 2, rows: 14, max_difference: difference, same: !difference }));
      return;
    }
    if (verb === "check") { // the planted cheat is caught unless FAKE_PLANTED says otherwise
      const problems = act === "leak" || (cheat && !process.env.FAKE_PLANTED) ? [{ rule: "leak", line: 1, detail: "uses future sales" }] : [];
      fs.writeFileSync(`${dir}/check.json`, JSON.stringify({ ok: !problems.length, problems }));
      process.exit(problems.length ? 3 : 0);
    }
    const out = rest[rest.indexOf("--out") + 1];
    const list = (k) => { const a = rest.slice(rest.indexOf(k) + 1), end = a.findIndex((x) => x.startsWith("--")); return end < 0 ? a : a.slice(0, end); };
    fs.mkdirSync(out, { recursive: true });
    const code = `${dir}/experiment.py`, pred = fs.existsSync(code) && fs.readFileSync(code, "utf8").includes("# differ") ? "differ" : "fake";
    for (const w of list("--windows")) for (const s of list("--seeds")) fs.writeFileSync(`${out}/pred_${w}_${s}.parquet`, pred);
    fs.writeFileSync(`${out}/run.json`, JSON.stringify({ cells: { v1_1: { seconds: Number(process.env.FAKE_SECONDS ?? 1), peak_ram_bytes: 1e9, peak_gpu_bytes: 1e8 } } }));
  },
  async judge() {
    const parent = process.ppid;
    for (; process.ppid === parent; await sleep(50)) for (const id of fs.readdirSync(`${SHARED}/requests`).filter((f) => !f.startsWith("."))) {
      const file = `${SHARED}/verdicts/${id}.json`;
      if (fs.existsSync(file)) continue;
      const promoted = begin("judge") === "ok", dir = `${SHARED}/requests/${id}`;
      const request = JSON.parse(fs.readFileSync(`${dir}/request.json`));
      if (fs.readdirSync(dir).length !== (request.kind === "final" ? 3 : 7)) throw new Error("incomplete request");
      const ledger = `${SHARED}/verdicts/ledger.jsonl`; // a look is counted before the slow scoring, once per experiment
      if (request.kind === "final" && !(fs.existsSync(ledger) && fs.readFileSync(ledger, "utf8").includes(`"${request.experiment}"`)))
        fs.appendFileSync(ledger, `${JSON.stringify({ experiment: request.experiment })}\n`);
      await sleep(300);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...request, status: "scored", problems: [],
        mean: { wape_clean: 0.4 }, best_before: { experiment: "last_week", wape_clean: 0.5 }, gain: 0.1, noise: promoted ? 0.05 : 0.2, promoted }));
      fs.renameSync(`${file}.tmp`, file);
    }
  },
};

function killer() {
  const { appendFileSync, renameSync, readFileSync, existsSync } = fs, realSpawn = cp.spawn, marks = `${LOG}.kills`;
  let step = null;
  const die = (point) => { // once per point, over all restarts
    const wanted = process.env.KILL_AT ? process.env.KILL_AT.split(",").includes(point) : step === process.env.KILL_STEP;
    if (!wanted || (existsSync(marks) && readFileSync(marks, "utf8").includes(`${point}\n`))) return;
    appendFileSync(marks, `${point}\n`);
    process.kill(process.pid, "SIGKILL");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); // never go past this point
  };
  fs.appendFileSync = (path, text, ...o) => {
    const e = path.endsWith("events.jsonl") ? JSON.parse(text) : null;
    if (e?.event === "started") step = e.step;
    appendFileSync(path, text, ...o);
    if (e) die(`event ${e.event}`);
  };
  fs.renameSync = (from, to) => {
    if (basename(to).startsWith("heartbeat")) return renameSync(from, to);
    die(`before ${basename(to)}`); renameSync(from, to); die(`after ${basename(to)}`);
  };
  cp.spawn = (...a) => { die("before launch"); const c = realSpawn(...a); die("after launch"); return c; };
  syncBuiltinESMExports();
}

if (process.argv[1] === import.meta.filename) await fakes[process.argv[2]](process.argv.slice(3));
else if (process.env.KILL_STEP || process.env.KILL_AT) killer();
else if (process.env.FAKE_BROKEN) {
  const arg = (k) => process.argv[process.argv.indexOf(k) + 1];
  if (`${arg("--id")}:${arg("--stage")}` === process.env.FAKE_BROKEN) {
    begin("broken");
    console.error("boom: broken child");
    process.exit(1);
  }
}
