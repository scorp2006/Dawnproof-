import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { after, before, test } from "node:test";

const root = mkdtempSync(`${tmpdir()}/dawnproof-web-`), STATE = `${root}/state`, SHARED = `${root}/shared`;
let port, child;

const put = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
};
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const beat = (seconds, step) => put(`${STATE}/heartbeat.json`, { time: ago(seconds), experiment: "e1", step });
const ask = (path, { method = "GET", host = `127.0.0.1:${port}` } = {}) => new Promise((done, fail) => {
  request({ host: "127.0.0.1", port, path, method, headers: { host } }, (response) => {
    let body = "";
    response.setEncoding("utf8").on("data", (c) => { body += c; }).on("end", () => done({ code: response.statusCode, headers: response.headers, body }));
  }).on("error", fail).end();
});
const state = async () => {
  const r = await ask("/api/state");
  assert.equal(r.code, 200);
  return JSON.parse(r.body);
};

before(async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  ({ port } = probe.address());
  probe.close();
  await once(probe, "close");
  child = spawn(process.execPath, [`${import.meta.dirname}/server.mjs`], {
    env: { ...process.env, DAWNPROOF_PORT: String(port), DAWNPROOF_STATE: STATE, DAWNPROOF_SHARED: SHARED },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(child.stdout, "data");
});
after(() => child.kill());

test("empty state", async () => {
  const s = await state();
  assert.equal(s.status, "not started");
  assert.deepEqual([s.experiments, s.scored, s.events, s.hidden], [[], [], [], { used: 0, allowed: 3 }]);
  assert.equal((await ask("/report")).body, "No report has been saved yet.");
  for (const path of ["/", "/app.js", "/style.css"]) {
    const r = await ask(path);
    assert.equal(r.code, 200);
    assert.match(r.headers["content-security-policy"], /^default-src 'none'/);
  }
  assert.equal((await ask("/", { method: "HEAD" })).body, "");
  assert.equal((await ask("/", { host: `localhost:${port}` })).code, 200);
});

test("a running experiment, with half-written files", async () => {
  put(`${STATE}/experiments/e1/propose.json`, { status: "ok", scope: "sample", card: { idea: "<img src=x onerror=alert(1)>", finding: "holiday" } });
  put(`${STATE}/findings.json`, [{ id: "holiday", question: "What is the holiday effect?" }]);
  for (const step of ["write_code", "check", "code_quality"]) put(`${STATE}/experiments/e1/${step}.json`, { status: "ok" });
  put(`${STATE}/experiments/e1/judge.json`, '{"status":');
  for (const name of ["pred_v1_1", "pred_v1_2", "pred_hidden_1"]) put(`${STATE}/experiments/e1/run/${name}.parquet`, "x");
  put(`${STATE}/events.jsonl`, `${JSON.stringify({ time: ago(100), experiment: "e1", step: "train", event: "started" })}\n{"time":"20`);
  put(`${STATE}/lessons.jsonl`, `${JSON.stringify({ id: "e0", time: ago(200), scope: "sample", outcome: "not better", scores: { mean: { wape_clean: 0.4 }, gain: -0.1, noise: 0.2, best_before: { experiment: "last_week", wape_clean: 0.3 } } })}\n{"id":`);
  put(`${STATE}/loop.json`, { end: ago(-3600) });
  put(`${SHARED}/verdicts/best_sample.json`, { experiment: "last_week", wape_clean: 0.3 });
  put(`${SHARED}/verdicts/ledger.jsonl`, '{"look":1}\n');
  beat(1, "train");
  const s = await state();
  assert.equal(s.status, "working");
  const [x] = s.experiments;
  assert.equal(x.idea, "<img src=x onerror=alert(1)>");
  assert.equal(x.question, "What is the holiday effect?");
  assert.deepEqual(x.runs, { done: 2, total: 6 });
  assert.deepEqual(x.steps.map((step) => step.status), ["ok", "ok", "ok", "ok", "running", "not finished", "not finished"]);
  assert.equal(s.events.length, 1);
  assert.equal(s.scored[0].id, "e0");
  assert.equal(s.scopes[0].baseline, 0.3);
  assert.equal(s.hidden.used, 1);
  assert.ok(s.end > s.now);
  assert.doesNotMatch(readFileSync(`${import.meta.dirname}/app.js`, "utf8"), /innerHTML|outerHTML|insertAdjacentHTML/);
});

test("a stale heartbeat means stopped", async () => {
  beat(120, "train");
  assert.equal((await state()).status, "stopped");
});

test("waiting for Claude", async () => {
  const retry_at = ago(-600);
  put(`${STATE}/experiments/e1/tirion/write/job.json`, { retry_at });
  put(`${STATE}/experiments/e1/write_code.json`, "");
  beat(1, "write_code");
  const s = await state();
  assert.equal(s.status, "waiting");
  assert.equal(s.retry_at, Date.parse(retry_at));
  assert.equal(s.experiments[0].steps[1].status, "waiting for Claude");
  mkdirSync(`${STATE}/experiments/e2`); // still proposing: nothing is saved in it yet
  assert.deepEqual((await state()).experiments.map((x) => x.id), ["e1", "e2"]);
});

test("planted events are labelled and only the end of a long log is read", async () => {
  const line = (event, extra) => `${JSON.stringify({ time: ago(1), experiment: "e1", step: "train", event, ...extra })}\n`;
  put(`${STATE}/events.jsonl`, line("done").repeat(5000) + line("crashed", { detail: { planted: true } }) + line("claude unavailable"));
  const { events } = await state();
  assert.equal(events.length, 40);
  assert.deepEqual([events[0].kind, events[0].planted, events[1].kind, events[1].planted], ["wait", false, "problem", true]);
  assert.match(events[1].text, /^Crash:/);
});

test("a loop that finished in time is finished, with prepared experiments left over", async () => {
  put(`${STATE}/experiments/e1/code_quality.json`, { status: "not run" });
  put(`${STATE}/events.jsonl`, `${JSON.stringify({ time: ago(1), experiment: null, step: "loop", event: "finished" })}\n`);
  assert.notEqual((await state()).status, "finished"); // the end time has not passed
  put(`${STATE}/loop.json`, { end: ago(10) });
  const s = await state();
  assert.deepEqual([s.status, s.left], ["finished", 1]);
});

test("best results as sentences, short causes, one family for a full copy, events last", async () => {
  put(`${SHARED}/verdicts/best_full.json`, { experiment: "e8-full", wape_clean: 0.3153 });
  const before = { experiment: "weekday_mean_4", wape_clean: 0.3834 };
  const lesson = (id, scope, extra) => `${JSON.stringify({ id, scope, scores: { mean: { wape_clean: 0.3153 }, best_before: before }, ...extra })}\n`;
  put(`${STATE}/lessons.jsonl`, lesson("e8", "sample") + lesson("e8-full", "full", { family: "deep" }));
  const failed = (cause) => `${JSON.stringify({ time: ago(1), experiment: "e8", step: "train", event: "crashed", detail: { cause } })}\n`;
  put(`${STATE}/events.jsonl`, failed(`exit code 1\ntirion: session sess_ab12\n${"x".repeat(500)}`)
    + failed("exit code 1\ntirion: session sess_ab12\nerror: non-interactive prompt requested permission; rerun with --prompt-permission-mode auto-approve-ask"));
  const s = await state();
  assert.deepEqual(s.scopes.map((x) => x.sentence), ["No model has beaten the simple forecast 0.3000 on the 2,000 sample series yet.",
    "Best so far on all 50,000 series: 0.3153, 18% less error than the simple forecast 0.3834."]);
  assert.deepEqual(s.scored.map((x) => x.family), ["deep", "deep"]);
  assert.equal(s.events[0].text, "Crash: e8, train job crashed (Tirion was blocked by its own permission check)");
  assert.equal(s.events[1].text, `Crash: e8, train job crashed (exit code 1; ${"x".repeat(184)}...)`);
  const page = (await ask("/")).body;
  assert.ok(page.indexOf('id="best"') < page.indexOf("<main>"));
  assert.ok(page.lastIndexOf("<section") === page.indexOf('<section aria-labelledby="h-events"')); // one column on a phone
});

test("the saved pages and the listed downloads are served, nothing else", async () => {
  for (const path of ["/downloads/model.zip", "/report/details", "/report/scores.svg"]) assert.equal((await ask(path)).code, 404, path);
  assert.deepEqual((await state()).downloads, []);
  for (const name of ["report.html", "details.html", "report.md", "details.md", "scores.svg"]) put(`${STATE}/report/${name}`, `saved ${name}`);
  put(`${STATE}/report/downloads/model.zip`, "zipped");
  put(`${STATE}/report/downloads/other.txt`, "not listed");
  const start = await ask("/report");
  assert.deepEqual([start.code, start.headers.location], [302, "/report/report.html"]);
  // The links on the saved pages are relative file names.
  for (const [page, link, body] of [["/report/report.html", "details.html", "saved details.html"], ["/report/details", "report.html", "saved report.html"],
    ["/report/report.md", "scores.svg", "saved scores.svg"], ["/report/details.md", "report.md", "saved report.md"], ["/report/report.html", "downloads/model.zip", "zipped"]]) {
    const r = await ask(new URL(link, `http://x${page}`).pathname);
    assert.deepEqual([r.code, r.body], [200, body], link);
    assert.match(r.headers["content-security-policy"], /^default-src 'none'/);
  }
  const file = await ask("/downloads/model.zip");
  assert.deepEqual([file.headers["content-type"], file.headers["content-length"], file.headers["content-disposition"]],
    ["application/zip", "6", 'attachment; filename="model.zip"']);
  const head = await ask("/downloads/model.zip", { method: "HEAD" });
  assert.deepEqual([head.headers["content-length"], head.body], ["6", ""]);
  assert.equal((await ask("/downloads/notebook.ipynb")).body, "notebook.ipynb has not been made.");
  assert.equal((await ask("/downloads/model.zip", { host: "evil.example" })).code, 403);
  assert.equal((await ask("/downloads/model.zip", { method: "POST" })).code, 405);
  for (const path of ["/downloads/other.txt", "/downloads/../report.html", "/downloads/%2e%2e%2freport.html", "/report/downloads/other.txt"]) {
    assert.equal((await ask(path)).code, 404, path);
  }
  assert.deepEqual((await state()).downloads, ["model.zip"]);
});

test("wrong host, POST and other paths are refused", async () => {
  for (const host of ["evil.example", `evil.example:${port}`, "127.0.0.1", "localhost:1"]) assert.equal((await ask("/api/state", { host })).code, 403);
  assert.equal((await ask("/api/state", { method: "POST" })).code, 405);
  for (const path of ["/../../etc/passwd", "/..%2F..%2Fetc%2Fpasswd", "/%2e%2e/%2e%2e/etc/passwd", "/%2e%2e%2f%2e%2e%2fetc%2fpasswd", "//etc/passwd", "/server.mjs", "/constructor"]) {
    assert.equal((await ask(path)).code, 404, path);
  }
});

test("the running time counts from the start of this run, not of an earlier one", async () => {
  const end = ago(-3600), begin = ago(600);
  const loop = (time, stop) => JSON.stringify({ time, experiment: null, step: "loop", event: "started", detail: { end: stop } });
  put(`${STATE}/loop.json`, { end });
  put(`${STATE}/events.jsonl`, `${[loop(ago(90_000), ago(80_000)), loop(begin, end), loop(ago(60), end)].join("\n")}\n`);
  assert.equal((await state()).start, Date.parse(begin));
});
