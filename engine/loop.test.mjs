import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    state,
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
  for (let i = 0; i < 1500; i++) { if (what()) return; await sleep(20); }
  throw new Error(`timed out waiting for ${what}`);
}

describe("loop", { concurrency: 8 }, () => {
  test("a short run finishes several experiments, each id and lesson once, and stops at the end time", async (t) => {
    const w = setup(t, { FAKE_JUDGE: "worse" });
    await w.finish(24);
    const end = Date.parse(json(`${w.state}/loop.json`).end), ids = w.lessons().map((l) => l.id);
    assert.ok(Date.now() >= end);
    assert.ok(ids.length >= 3, `${ids}`);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(w.trained().toSorted(), ids.toSorted());
    const events = jsonl(`${w.state}/events.jsonl`);
    for (const e of events) if (e.step === "loop" && ["created", "starting"].includes(e.event)) assert.ok(Date.parse(e.time) < end + 1000, `${e.event} ${e.experiment}`);
    const before = w.calls("claude").length;
    await w.finish(24); // the same command again keeps the end time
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
