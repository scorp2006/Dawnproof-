import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { resetTime } from "./job.mjs";

const RUN = `${import.meta.dirname}/run.mjs`, FAKE = `${import.meta.dirname}/fake.mjs`;
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const jsonl = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const STEPS = ["propose", "write_code", "check", "code_quality", "train", "judge", "record"];

function setup(t, plan = {}) {
  const root = mkdtempSync(`${tmpdir()}/engine-`), state = `${root}/state`, shared = `${root}/shared`, fakeLog = `${root}/calls.jsonl`;
  for (const d of ["requests", "verdicts"]) mkdirSync(`${shared}/${d}`, { recursive: true });
  writeFileSync(fakeLog, "");
  const fake = (name) => `${process.execPath} ${FAKE} ${name}`;
  const env = { ...process.env, DAWNPROOF_STATE: state, DAWNPROOF_SHARED: shared, DAWNPROOF_CLAUDE: fake("claude"), DAWNPROOF_TIRION: fake("tirion"),
    DAWNPROOF_PYTHON: fake("python"), DAWNPROOF_WAITS_MS: "100", ANTHROPIC_API_KEY: "must-not-be-passed-on", FAKE_LOG: fakeLog, NODE_COMPILE_CACHE: `${root}/compiled`, ...plan }; // restarts load faster
  const judge = spawn(process.execPath, [FAKE, "judge"], { env: { ...env, ANTHROPIC_API_KEY: "" }, stdio: "inherit" });
  const w = {
    dir: `${state}/experiments/e1`, state,
    engine(...extra) {
      const c = spawn(process.execPath, ["--import", FAKE, RUN, "--id", "e1", "--scope", "sample", ...extra], { env, stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      c.stderr.on("data", (d) => { err += d; });
      w.running = c;
      c.done = new Promise((r) => c.on("close", (code, signal) => r({ code, signal, err })));
      return c;
    },
    async finish(...extra) { const r = await w.engine(...extra).done; assert.equal(r.code, 0, r.err); return w.lesson(); },
    lesson() { const l = jsonl(`${state}/lessons.jsonl`); assert.equal(l.length, 1); return l[0]; },
    calls: (name) => jsonl(fakeLog).filter((c) => c.name === name),
    counts: () => Object.fromEntries(["claude", "tirion", "check", "run", "judge"].map((n) => [n, w.calls(n).length])),
    kills: () => readFileSync(`${fakeLog}.kills`, "utf8").split("\n").filter(Boolean),
  };
  t.after(async () => { w.running?.kill("SIGKILL"); judge.kill("SIGKILL"); await sleep(50); rmSync(root, { recursive: true, force: true }); });
  return w;
}
async function until(what) {
  for (let i = 0; i < 1000; i++) { const v = what(); if (v) return v; await sleep(20); }
  throw new Error(`timed out waiting for ${what}`);
}
const ONCE = { claude: 1, tirion: 1, check: 1, run: 1, judge: 1 };

describe("engine", { concurrency: 8 }, () => {
  test("promoted, after one reply with the wrong shape; a rerun changes nothing", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "shape,ok" });
    const lesson = await w.finish();
    assert.equal(lesson.outcome, "promoted");
    assert.equal(lesson.scores.gain, 0.1);
    assert.match(readFileSync(`${w.state}/claude/e1-propose/in.2`, "utf8"), /exactly the keys/);
    assert.equal(json(`${w.dir}/code_quality.json`).status, "not run");
    assert.equal(json(`${w.dir}/tirion/write/session.json`).session_id, "sess_fake");
    assert.deepEqual(await w.finish(), lesson);
    assert.deepEqual(w.counts(), { ...ONCE, claude: 2 });
  });

  test("a card builds on a finding that did not fail, and the lesson keeps it", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "failedfinding,ok" });
    const finding = (id, verdict) => ({ id, question: `${id}?`, verdict, caution: "c", evidence: { effect_percent: 12, interval_95_low_percent: 3, rows: 9 }, holdout: { effect_percent: 8 } });
    mkdirSync(w.state, { recursive: true });
    writeFileSync(`${w.state}/findings.json`, JSON.stringify([finding("weekday", "did not hold"), finding("holiday", "held")]));
    assert.equal((await w.finish()).finding, "holiday");
    const prompt = readFileSync(`${w.state}/claude/e1-propose/in.1`, "utf8");
    assert.match(prompt, /"id":"weekday".*"experiments_that_used_it":0,"first_period":\{"effect_percent":12,"interval_95_low_percent":3\},"later_period":\{"effect_percent":8\}/);
    assert.match(prompt, /only be used through history/);
    assert.match(readFileSync(`${w.state}/claude/e1-propose/in.2`, "utf8"), /"finding" must be one of holiday/);
    assert.equal(json(`${w.dir}/code/card.json`).finding_use, "use the pattern");
  });

  test("a very long reply is read quickly, and only id, outcome and scores are printed", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "long" });
    const engine = w.engine();
    let out = "";
    engine.stdio[1]?.on("data", (d) => { out += d; });
    assert.equal((await engine.done).code, 0);
    assert.match(readFileSync(`${w.state}/claude/e1-propose/in.1`, "utf8"), /No findings about the shops are saved/);
    assert.equal(w.lesson().outcome, "promoted");
    assert.deepEqual(JSON.parse(out), { id: "e1", outcome: "promoted", mean: { wape_clean: 0.4 } });
  });

  test("not better, with a card from a file and one engine at a time", async (t) => {
    const w = setup(t, { FAKE_JUDGE: "worse" });
    mkdirSync(w.dir, { recursive: true });
    writeFileSync(`${w.dir}/card-in.json`, JSON.stringify({ idea: "i", reason: "r", method: "m", future_inputs: ["date"] }));
    const first = w.engine();
    await until(() => w.calls("tirion").length);
    first.kill("SIGSTOP"); // it keeps its locks, and cannot finish while the others start
    for (const extra of [[], ["--stage", "prepare"], ["--stage", "finish"]]) {
      const second = await w.engine(...extra).done;
      assert.match(second.err, /Another engine/);
    }
    first.kill("SIGCONT");
    assert.equal((await first.done).code, 0);
    assert.equal(w.lesson().outcome, "not better");
    assert.equal(json(`${w.dir}/propose.json`).source, "file");
    assert.deepEqual(w.counts(), { ...ONCE, claude: 0 });
  });

  for (const step of STEPS) test(`kill -9 at every write and launch of ${step}`, async (t) => {
    const w = setup(t, { KILL_STEP: step });
    let r;
    do r = await w.engine().done; while (r.signal === "SIGKILL");
    assert.equal(r.code, 0, r.err);
    assert.equal(w.lesson().outcome, "promoted");
    assert.deepEqual(w.counts(), ONCE);
    const jobs = ["propose", "write_code", "check", "train"].includes(step);
    for (const p of ["event started", `before ${step}.json`, `after ${step}.json`, ...(jobs ? ["before launch", "after launch", "before job.json"] : [])]) assert.ok(w.kills().includes(p), p);
  });

  test("a job that always crashes, with the engine killed each time, is launched 3 times", async (t) => {
    const w = setup(t, { FAKE_RUN: "crash" });
    for (let n = 1; n <= 3; n++) {
      const e = w.engine();
      await until(() => w.calls("run").length === n);
      e.kill("SIGKILL");
      await e.done;
      if (n === 2) process.kill(-json(`${w.dir}/train/pid.2`).pid, "SIGKILL"); // engine and job die together
    }
    const lesson = await w.finish();
    assert.equal(lesson.outcome, "failed");
    assert.match(lesson.cause, /exit code 1\nboom: out of memory/);
    await w.finish();
    assert.deepEqual(w.counts(), { ...ONCE, run: 3, judge: 0 });
  });

  test("an unavailable Claude means waiting, also over a restart", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "limit,garbage,empty,hang,ok", DAWNPROOF_CLAUDE_TIMEOUT: "1", DAWNPROOF_WAITS_MS: "2500,100" });
    const file = `${w.state}/claude/e1-propose/job.json`;
    const e = w.engine();
    const at = await until(() => existsSync(file) && json(file).retry_at);
    e.kill("SIGKILL");
    await e.done;
    const again = w.engine();
    await sleep(800);
    assert.equal(json(file).retry_at, at);
    assert.equal((await again.done).code, 0);
    assert.ok(w.calls("claude")[1].time >= Date.parse(at));
    assert.equal(w.lesson().outcome, "promoted");
    assert.deepEqual(w.counts(), { ...ONCE, claude: 5 });
    assert.equal(json(file).crashes, 0);
    assert.equal(readdirSync(`${w.state}/claude`).filter((f) => f.endsWith(".txt")).length, 4);
  });

  test("Tirion failing because Claude is unavailable is a wait, other failures are crashes", async (t) => {
    const w = setup(t, { FAKE_TIRION: "fail,fail,ok", FAKE_CLAUDE: "ok,limit,ok" });
    assert.equal((await w.finish()).outcome, "promoted");
    const job = json(`${w.dir}/tirion/write/job.json`);
    assert.deepEqual([job.waits, job.crashes, job.attempt], [1, 1, 3]);
  });

  test("a try stopped for approval tells the next try why, and three are recorded as blocked", async (t) => {
    const w = setup(t, { FAKE_TIRION: "blocked,ok" });
    assert.equal((await w.finish()).outcome, "promoted");
    const prompts = w.calls("tirion").map((c) => c.argv[c.argv.indexOf("--prompt") + 1]);
    assert.doesNotMatch(prompts[0], /needs approval: sets a variable/);
    assert.match(prompts[1], /needs approval: sets a variable/);
    const b = setup(t, { FAKE_TIRION: "blocked" });
    const lesson = await b.finish();
    assert.equal(lesson.outcome, "failed");
    assert.match(lesson.cause, /^Blocked: needs approval/);
    assert.equal(b.calls("tirion").length, 3);
  });

  test("a leak is rejected after one repair, and training never starts", async (t) => {
    const w = setup(t, { FAKE_CHECK: "leak" });
    const lesson = await w.finish();
    assert.equal(lesson.outcome, "rejected");
    assert.match(lesson.cause, /uses future sales/);
    assert.equal(json(`${w.dir}/train.json`).status, "skipped");
    assert.deepEqual(w.counts(), { claude: 1, tirion: 2, check: 2, run: 0, judge: 0 });
  });

  test("reset times are used only when they are clear", () => {
    const now = Date.parse("2026-01-10T10:00:00Z"), at = (s) => { const t = resetTime(s, now); return t && new Date(t).toISOString(); };
    assert.equal(at("limit hit, resets 3am (Asia/Kolkata)"), "2026-01-10T21:30:00.000Z");
    assert.equal(at('{"resets_at":"2026-01-11T00:00:00Z"}'), "2026-01-11T00:00:00.000Z");
    assert.equal(at(`limit reached|${now / 1000 + 60}`), "2026-01-10T10:01:00.000Z");
    for (const s of ["resets 2026-01-20T00:00:00Z", "resets 2026-01-09T00:00:00Z", "resets soon", "resets 3am (Not/AZone)", "resets 9:59am (UTC)", "at 3am"]) assert.equal(at(s), null, s);
  });

  // Earlier experiments as their files would look, with code of the given size.
  function seed(w, id, card, { source = "claude", bytes = 0 } = {}) {
    const dir = `${w.state}/experiments/${id}`;
    mkdirSync(`${dir}/code`, { recursive: true });
    writeFileSync(`${dir}/propose.json`, JSON.stringify({ status: "ok", scope: "sample", source, card: { idea: `idea of ${id}`, method: `method of ${id}`, family: "statistical", ...card } }));
    writeFileSync(`${dir}/code/experiment.py`, `# code of ${id}\n${"#".repeat(bytes)}\n`);
  }

  test("the planner sees open ideas, counts proposals and must leave a finding used twice in a row", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "use-holiday,use-rain" });
    mkdirSync(w.state, { recursive: true });
    writeFileSync(`${w.state}/findings.json`, JSON.stringify(["holiday", "rain"].map((id) => ({ id, question: "q", verdict: "held", caution: "c", evidence: {}, holdout: {} }))));
    seed(w, "e2", { finding: "holiday" });
    seed(w, "e3", { finding: "holiday" });
    seed(w, "e3-full", { finding: "holiday" }, { source: "promoted from e3" });
    writeFileSync(`${w.state}/lessons.jsonl`, `${JSON.stringify({ id: "e2", outcome: "failed", finding: "holiday", scores: null })}\n`);
    const r = await w.engine("--id", "e9", "--stage", "prepare").done;
    assert.equal(r.code, 0, r.err);
    const prompt = readFileSync(`${w.state}/claude/e9-propose/in.1`, "utf8");
    assert.match(prompt, /not scored yet \(id \| family \| finding \| idea\):\ne3 \| statistical \| holiday \| idea of e3\ne3-full \|/);
    assert.match(prompt, /last five proposals:\ne2 \| statistical \| holiday \| idea of e2\ne3 \|[^\n]*\nPropose something clearly different/);
    assert.match(prompt, /"id":"holiday".*"experiments_that_used_it":2,/);
    assert.match(prompt, /The last 2 ideas were all "statistical"/);
    assert.match(readFileSync(`${w.state}/claude/e9-propose/in.2`, "utf8"), /last two proposals both used the finding "holiday"/);
    assert.equal(json(`${w.state}/experiments/e9/propose.json`).card.finding, "rain");
  });

  test("code of at most two named experiments, 40 KB together, goes to the programmer", async (t) => {
    for (const [bytes, included] of [[10, ["e2", "e3"]], [30_000, ["e2"]]]) {
      const w = setup(t, { FAKE_CLAUDE: "build-e2 e3 e4" });
      for (const id of ["e2", "e3", "e4"]) seed(w, id, {}, { bytes });
      const r = await w.engine("--id", "e9", "--stage", "prepare").done;
      assert.equal(r.code, 0, r.err);
      const { argv } = w.calls("tirion")[0], prompt = argv[argv.indexOf("--prompt") + 1];
      assert.deepEqual([...prompt.matchAll(/^# code of (\S+)$/gm)].map((m) => m[1]), included);
    }
  });
});
