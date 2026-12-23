import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const LOOP = `${import.meta.dirname}/loop.mjs`, RUN = `${import.meta.dirname}/run.mjs`, FAKE = `${import.meta.dirname}/fake.mjs`;
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const jsonl = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function setup(t, plan = {}) {
  const root = mkdtempSync(`${tmpdir()}/loop-`), state = `${root}/state`, shared = `${root}/shared`, fakeLog = `${root}/calls.jsonl`;
  for (const d of ["requests", "verdicts"]) mkdirSync(`${shared}/${d}`, { recursive: true });
  writeFileSync(fakeLog, "");
  const fake = (name) => `${process.execPath} ${FAKE} ${name}`;
  const env = { ...process.env, DAWNPROOF_STATE: state, DAWNPROOF_SHARED: shared, DAWNPROOF_CLAUDE: fake("claude"), DAWNPROOF_TIRION: fake("tirion"),
    DAWNPROOF_PYTHON: fake("python"), DAWNPROOF_WAITS_MS: "300", DAWNPROOF_RETRY_MS: "200", ANTHROPIC_API_KEY: "must-not-be-passed-on", FAKE_LOG: fakeLog, ...plan };
  const judge = spawn(process.execPath, [FAKE, "judge"], { env: { ...env, ANTHROPIC_API_KEY: "" }, stdio: "inherit" });
  const w = {
    state, shared,
    loop(seconds) {
      const c = spawn(process.execPath, [LOOP, "--hours", String(seconds / 3600)], { env, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      c.stderr.on("data", (d) => { err += d; });
      w.running = c;
      c.done = new Promise((r) => c.on("close", (code, signal) => r({ code, signal, err })));
      return c;
    },
    async finish(seconds) { const r = await w.loop(seconds).done; assert.equal(r.code, 0, r.err); },
    file: (id, name) => `${state}/experiments/${id}/${name}`,
    ids: () => readdirSync(`${state}/experiments`),
    lessons: () => jsonl(`${state}/lessons.jsonl`),
    lesson(id) { const l = w.lessons().filter((x) => x.id === id); assert.equal(l.length, 1, `lessons of ${id}`); return l[0]; },
    calls: (name) => jsonl(fakeLog).filter((c) => c.name === name),
    trained: () => w.calls("run").map((c) => c.argv[3].split("/").at(-2)), // -m runner run <experiments/id/code>
  };
  t.after(async () => {
    w.running?.kill("SIGKILL");
    await sleep(100);
    for (const id of existsSync(`${state}/experiments`) ? w.ids() : []) for (const lane of ["prepare", "finish"]) { // children outlive the loop
      if (!existsSync(w.file(id, `starts-${lane}.json`))) continue;
      const { pid } = json(w.file(id, `starts-${lane}.json`));
      try { if (pid) process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    }
    judge.kill("SIGKILL");
    await sleep(500);
    rmSync(root, { recursive: true, force: true });
  });
  return w;
}
async function until(what) {
  for (let i = 0; i < 2500; i++) { if (what()) return; await sleep(20); } // the test files run side by side on a busy machine
  throw new Error(`timed out waiting for ${what}`);
}

describe("loop", { concurrency: 8 }, () => {
  test("a short run finishes several experiments, each id and lesson once, and stops at the end time", async (t) => {
    const w = setup(t, { FAKE_JUDGE: "worse" });
    await w.finish(45);
    const end = Date.parse(json(`${w.state}/loop.json`).end), ids = w.lessons().map((l) => l.id);
    assert.ok(Date.now() >= end);
    assert.ok(ids.length >= 3, `${ids}`);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(w.trained().toSorted(), ids.toSorted());
    const events = jsonl(`${w.state}/events.jsonl`);
    for (const e of events) if (e.step === "loop" && ["created", "starting"].includes(e.event)) assert.ok(Date.parse(e.time) < end + 1000, `${e.event} ${e.experiment}`);
    const before = w.calls("claude").length;
    await w.finish(45); // the same command again keeps the end time
    assert.equal(Date.parse(json(`${w.state}/loop.json`).end), end);
    assert.equal(w.calls("claude").length, before);
  });

  test("killed 6 times at random moments: one lesson, one training and one verdict each", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "ok,ok,ok,limit", FAKE_JUDGE: "worse" });
    for (let i = 0; i < 6; i++) {
      const c = w.loop(60);
      await sleep(700 + Math.random() * 800);
      c.kill("SIGKILL");
      await c.done;
    }
    w.loop(60);
    await until(() => w.lessons().length === 3);
    for (const id of ["e1", "e2", "e3"]) assert.equal(w.lesson(id).outcome, "not better");
    assert.equal(w.lessons().length, 3);
    assert.deepEqual(w.trained().toSorted(), ["e1", "e2", "e3"]);
    assert.equal(w.calls("judge").length, 3);
    assert.equal(w.calls("tirion").length, 3);
    assert.deepEqual(w.ids().toSorted(), ["e1", "e2", "e3", "e4"]);
  });

  test("prepared experiments are trained while Claude is unavailable", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "ok,ok,ok,limit", FAKE_JUDGE: "worse" });
    w.loop(60);
    await until(() => w.lessons().length === 3);
    assert.ok(w.calls("claude").length > 3);
    assert.equal(existsSync(w.file("e4", "propose.json")), false);
  });

  test("a promoted sample experiment is followed by its full version with the same code", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "ok,limit", FAKE_JUDGE: "ok,worse" });
    mkdirSync(w.state, { recursive: true });
    writeFileSync(`${w.state}/findings.json`, JSON.stringify([{ id: "holiday", question: "q", verdict: "held", caution: "c", evidence: {}, holdout: {} }]));
    w.loop(60);
    await until(() => w.lessons().length === 2);
    assert.equal(w.lesson("e1").outcome, "promoted");
    assert.equal(w.lesson("e1-full").scope, "full");
    const code = (id) => readFileSync(w.file(id, "code/experiment.py"), "utf8");
    assert.equal(code("e1-full"), code("e1"));
    assert.deepEqual(json(w.file("e1-full", "code/card.json")), { ...json(w.file("e1", "code/card.json")), id: "e1-full", scope: "full" });
    assert.equal(json(w.file("e1-full", "propose.json")).source, "promoted from e1");
    assert.equal(w.lesson("e1-full").finding, "holiday");
    assert.equal(w.calls("tirion").length, 1);
    assert.equal(w.calls("check").length, 2);
    assert.deepEqual(w.trained(), ["e1", "e1-full"]);
  });

  test("a promoted experiment too slow for full scope is adapted by Tirion, and may keep the same code", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "ok,limit", FAKE_JUDGE: "ok,worse", FAKE_TIRION: "same", FAKE_SECONDS: "100" });
    w.loop(60);
    await until(() => w.lessons().length === 2);
    assert.match(readFileSync(`${w.state}/claude/e1-propose/in.1`, "utf8"), /sample run should take under 45 seconds/);
    assert.equal(w.calls("tirion").length, 2);
    const { argv } = w.calls("tirion")[1], prompt = argv[argv.indexOf("--prompt") + 1];
    for (const text of ["code of e1,", "100 seconds, 1.0 GB main memory, 0.1 GB GPU", "2500 seconds, 5.8 GB main memory, 2.5 GB GPU", "1200 seconds, 11.0 GB main memory, 6.5 GB GPU", "Keep the idea, the inputs and the target"]) assert.ok(prompt.includes(text), text);
    assert.equal(json(w.file("e1-full", "write_code.json")).source, "adapted for full scope from e1");
    assert.equal(w.lesson("e1-full").outcome, "not better"); // not rejected as the same code
    assert.ok(jsonl(`${w.state}/events.jsonl`).some((e) => e.event === "queued full, adapted" && e.experiment === "e1-full"));
  });

  test("a new period starts with the planted cheat, which counts nowhere", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "limit" });
    w.loop(60);
    await until(() => w.calls("claude").length);
    const [first] = jsonl(`${w.state}/events.jsonl`);
    assert.deepEqual([first.planted, first.step, first.event, first.detail.problems[0].rule], [true, "check", "planted leak caught", "leak"]);
    assert.equal(readdirSync(`${w.state}/planted`).length, 1);
    assert.deepEqual([w.ids(), w.lessons()], [["e1"], []]);
  });

  test("a planted cheat that is not caught stops the loop before any experiment", async (t) => {
    const w = setup(t, { FAKE_PLANTED: "ok" });
    for (let n = 1; n <= 2; n++) assert.notEqual((await w.loop(60).done).code, 0); // and again on the next start
    assert.deepEqual(jsonl(`${w.state}/events.jsonl`).map((e) => e.event), ["planted leak NOT caught", "planted leak NOT caught"]);
    assert.deepEqual([w.ids(), w.calls("claude"), existsSync(`${w.state}/loop.json`)], [[], [], false]);
  });

  test("the real checker rejects the planted cheat for both columns", (t) => {
    const dir = mkdtempSync(`${tmpdir()}/planted-`), root = `${import.meta.dirname}/..`;
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const f of ["experiment.py", "card.json"]) copyFileSync(`${import.meta.dirname}/planted/${f}`, `${dir}/${f}`);
    assert.equal(spawnSync(`${root}/.venv/bin/python`, ["-m", "runner", "check", dir], { cwd: root }).status, 3);
    const details = json(`${dir}/check.json`).problems.map((p) => p.detail).join();
    assert.match(details, /'sales'.*forecast days/);
    assert.match(details, /'stockout_hours'.*forecast days/);
  });

  // An ended period whose only experiment is recorded and is the best full model.
  function ended(t, plan) {
    const w = setup(t, plan), put = (path, value) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
    };
    put(`${w.state}/loop.json`, { end: new Date(0).toISOString() });
    put(w.file("e1-full", "code/card.json"), { future_inputs: ["date"] });
    put(w.file("e1-full", "record.json"), { status: "ok", lesson: {} });
    put(`${w.shared}/verdicts/best_full.json`, { experiment: "e1-full" });
    w.put = put;
    w.looks = () => jsonl(`${w.shared}/verdicts/ledger.jsonl`).length;
    return w;
  }

  test("one look at the hidden week, also when the loop is killed during the run and the wait", async (t) => {
    const w = ended(t);
    for (const moment of [() => w.calls("run").length, () => w.looks()]) {
      const c = w.loop(60);
      await until(moment);
      c.kill("SIGKILL");
      await c.done;
    }
    await w.finish(60);
    await w.finish(60);
    assert.deepEqual([w.looks(), w.calls("run").length, w.calls("judge").length], [1, 1, 1]);
    const argv = w.calls("run")[0].argv.join(" ");
    assert.match(argv, /--out \S+e1-full\/hidden --windows hidden --seeds 1 2$/);
    const verdict = json(w.file("e1-full", "hidden.json"));
    assert.deepEqual([verdict.id, verdict.kind, verdict.scope, verdict.future_inputs], ["e1-full-final", "final", "full", ["date"]]);
    assert.deepEqual(w.lessons(), []);
  });

  test("a failed hidden run is only an event, and no look is left after three", async (t) => {
    const w = ended(t, { FAKE_RUN: "crash" });
    await w.finish(60);
    assert.ok(jsonl(`${w.state}/events.jsonl`).some((e) => e.event === "hidden look failed" && /out of memory/.test(e.detail.cause)));
    assert.deepEqual([w.looks(), existsSync(w.file("e1-full", "hidden.json"))], [0, false]);
    const b = ended(t);
    b.put(`${b.shared}/verdicts/ledger.jsonl`, ["a", "b", "c"].map((experiment) => `${JSON.stringify({ experiment })}\n`).join(""));
    await b.finish(60);
    assert.deepEqual([b.looks(), b.calls("run")], [3, []]);
  });

  test("a repeated idea is refused and asked again, and the same code is rejected", async (t) => {
    const w = setup(t, { FAKE_CLAUDE: "ok,repeat,ok,limit", FAKE_TIRION: "same", FAKE_JUDGE: "worse" });
    w.loop(60);
    await until(() => w.lessons().length === 2);
    assert.match(readFileSync(`${w.state}/claude/e2-propose/in.2`, "utf8"), /repeats the one of experiment e1/);
    assert.notEqual(json(w.file("e2", "propose.json")).card.idea, json(w.file("e1", "propose.json")).card.idea);
    assert.deepEqual([w.lesson("e2").outcome, w.lesson("e2").cause], ["rejected", "same code as e1"]);
    assert.deepEqual(w.trained(), ["e1"]);
  });

  test("a child that always errors is given up after 5 starts, also when the loop is killed between them", async (t) => {
    const w = setup(t, { DAWNPROOF_RUN: `${process.execPath} --import ${FAKE} ${RUN}`, FAKE_BROKEN: "e1:prepare", FAKE_JUDGE: "worse" });
    for (let n = 1; n <= 5; n++) {
      const c = w.loop(60);
      await until(() => w.calls("broken").length === n);
      c.kill("SIGKILL");
      await c.done;
    }
    w.loop(60);
    await until(() => w.lessons().some((l) => l.id === "e1"));
    assert.equal(w.calls("broken").length, 5);
    assert.equal(json(w.file("e1", "propose.json")).status, "failed");
    assert.equal(w.lesson("e1").outcome, "failed");
  });
});
