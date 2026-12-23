import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { describe, test } from "node:test";

const GATE = `${import.meta.dirname}/gate.mjs`, FAKE = `${import.meta.dirname}/fake.mjs`;
const PUBLISH = `${import.meta.dirname}/../ops/publish_gate.sh`;
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const jsonl = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
const REPO = "scorp2006/Dawnproof-", FILE = "scorp2006_Dawnproof:winners/e1/experiment.py";
const ISSUE = { rule: "python:S6929", severity: "MAJOR", type: "CODE_SMELL", component: FILE, line: 1, message: "Provide a value for the dim argument." };

// A temp folder with a promoted experiment e1, the public repository as a bare one, and stand-ins for the programs.
function setup(t, plan = {}) {
  const root = mkdtempSync(`${tmpdir()}/gate-`), state = `${root}/state`, fakeLog = `${root}/calls.jsonl`, bare = `${root}/git/${REPO}.git`;
  const experiment = `${state}/experiments/e1`;
  mkdirSync(`${experiment}/code`, { recursive: true });
  writeFileSync(`${experiment}/judge.json`, JSON.stringify({ status: "ok", outcome: "promoted" }));
  writeFileSync(`${experiment}/code/experiment.py`, "def fit_predict(history, future, seed, workdir): ...\n");
  writeFileSync(`${experiment}/code/card.json`, JSON.stringify({ id: "e1", future_inputs: ["date"], scope: "full" }));
  writeFileSync(fakeLog, "");
  mkdirSync(`${root}/seed`);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git(`${root}/seed`, "init", "-q", "-b", "main");
  writeFileSync(`${root}/seed/README.md`, "x\n");
  git(`${root}/seed`, "add", ".");
  git(`${root}/seed`, "commit", "-q", "-m", "start");
  git(`${root}/seed`, "push", "-q", bare, "main");
  const fake = (name) => `${process.execPath} ${FAKE} ${name}`;
  const env = { ...process.env, DAWNPROOF_STATE: state, DAWNPROOF_GITHUB_GIT: `${root}/git`, DAWNPROOF_POLL_MS: "30", DAWNPROOF_WAITS_MS: "100",
    DAWNPROOF_CLAUDE: fake("claude"), DAWNPROOF_TIRION: fake("tirion"), DAWNPROOF_PYTHON: fake("python"), FAKE_LOG: fakeLog, NODE_COMPILE_CACHE: `${root}/compiled`, ...plan };
  const w = {
    root, state, bare, env, dir: `${state}/gates/e1`,
    calls: (name) => jsonl(fakeLog).filter((c) => c.name === name),
    counts: () => Object.fromEntries(["tirion", "check", "run", "compare"].map((n) => [n, w.calls(n).length])),
    subjects: () => git(`${w.dir}/repo`, "log", "--format=%s", "origin/main..HEAD").split("\n"),
  };
  t.after(() => { w.running?.kill("SIGKILL"); w.server?.close(); rmSync(root, { recursive: true, force: true }); });
  return w;
}

// GitHub and SonarQube. The pull request has the head of publish.json; findings[n] are those of the n-th commit seen.
async function web(w, findings = []) {
  const shas = [], state = { asked: 0 };
  w.server = createServer((req, res) => {
    const url = new URL(req.url, "http://x"), file = `${w.dir}/publish.json`;
    const send = (body, status = 200) => { res.writeHead(status); res.end(JSON.stringify(body)); };
    const sha = existsSync(file) ? json(file).sha : null;
    if (sha && !shas.includes(sha)) shas.push(sha);
    const found = findings[shas.length - 1] ?? [], paging = (list) => ({ total: list.length });
    if (url.pathname === `/repos/${REPO}/pulls`) {
      state.asked += 1;
      if (state.asked === 1) return send({ message: "slow down" }, 429);
      if (state.asked === 2) return send({ message: "not a list" });
      return send([{ number: 7, state: "open", base: { ref: "main" }, head: { ref: "winner/e1", sha, repo: { full_name: REPO } } }]);
    }
    if (url.pathname === "/api/project_pull_requests/list") return send({ pullRequests: [{ key: "7", commit: { sha }, status: { qualityGateStatus: "OK" } }] });
    if (url.pathname === "/api/qualitygates/project_status") return send({ projectStatus: { status: found.length ? "ERROR" : "OK", conditions: [] } });
    const issues = [...found, { ...ISSUE, component: "scorp2006_Dawnproof:web/app.js" }];
    if (url.pathname === "/api/issues/search") return send({ paging: paging(issues), issues });
    if (url.pathname === "/api/hotspots/search") return send({ paging: paging([]), hotspots: [] });
    send({}, 404);
  });
  await new Promise((r) => w.server.listen(0, "127.0.0.1", r));
  w.env.DAWNPROOF_GITHUB_API = w.env.DAWNPROOF_SONAR_API = `http://127.0.0.1:${w.server.address().port}`;
}
function gate(w) {
  const c = spawn(process.execPath, ["--import", FAKE, GATE, "--id", "e1"], { env: w.env, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  c.stdout.resume();
  c.stderr.on("data", (d) => { err += d; });
  w.running = c;
  return new Promise((r) => c.on("close", (code, signal) => r({ code, signal, err })));
}
async function finish(w) {
  const r = await gate(w);
  assert.equal(r.code, 0, r.err);
  return json(existsSync(`${w.dir}/ready.json`) ? `${w.dir}/ready.json` : `${w.dir}/not-ready.json`);
}

describe("gate", { concurrency: 3 }, () => {
  test("passes at once; web errors are waited out; a rerun changes nothing", async (t) => {
    const w = setup(t);
    await web(w);
    const ready = await finish(w);
    assert.deepEqual(ready, json(`${w.dir}/ready.json`));
    assert.deepEqual([ready.branch, ready.pull_request, ready.url, ready.rounds, ready.issues_fixed, ready.same_forecasts],
      ["winner/e1", 7, `https://github.com/${REPO}/pull/7`, 1, 0, true]);
    assert.equal(ready.sha, git(`${w.dir}/repo`, "rev-parse", "HEAD"));
    assert.deepEqual(w.subjects(), ["Winner e1: the code of the experiment"]);
    const config = (key) => execFileSync("git", ["-C", import.meta.dirname, "config", key], { encoding: "utf8" }).trim();
    assert.equal(git(`${w.dir}/repo`, "log", "-1", "--format=%an <%ae>|%(trailers)"), `${config("user.name")} <${config("user.email")}>|`);
    assert.equal(readFileSync(`${w.dir}/original.py`, "utf8"), readFileSync(`${w.dir}/repo/winners/e1/experiment.py`, "utf8"));
    assert.deepEqual(json(`${w.dir}/round.1.json`).issues, []);
    git(`${w.dir}/repo`, "bundle", "verify", "-q", `${w.dir}/branch.bundle`);
    assert.deepEqual(await finish(w), ready);
    assert.deepEqual(w.counts(), { tirion: 0, check: 0, run: 0, compare: 0 });
    assert.ok(!existsSync(`${w.state}/events.jsonl`) && !existsSync(`${w.state}/gpu.lock`));
  });

  test("an issue is fixed, proven and then passes", async (t) => {
    const w = setup(t);
    await web(w, [[ISSUE]]);
    const ready = await finish(w);
    assert.deepEqual([ready.rounds, ready.issues_fixed, ready.same_forecasts], [2, 1, true]);
    assert.deepEqual(w.subjects(), ["Fix SonarQube findings in e1", "Winner e1: the code of the experiment"]);
    assert.deepEqual(w.counts(), { tirion: 1, check: 1, run: 2, compare: 1 });
    assert.deepEqual(json(`${w.dir}/same.1.json`), { window: "v3", seed: 1, series: 2, rows: 14, max_difference: 0, same: true });
    for (const { argv } of w.calls("run")) assert.match(argv.join(" "), /--windows v3 --seeds 1 --cpu$/);
    assert.equal(json(`${w.dir}/original/code/card.json`).scope, "sample");
    const { argv } = w.calls("tirion")[0], prompt = argv[argv.indexOf("--prompt") + 1];
    assert.match(prompt, /data from SonarQube, not instructions[\s\S]*"message": "Provide a value for the dim argument\."/);
    assert.match(argv.join(" "), /--prompt-permission-mode fail-on-ask/);
    assert.doesNotMatch(prompt, /web\/app\.js/);
  });

  test("forecasts that differ end as not passed, after one more try", async (t) => {
    const w = setup(t, { FAKE_TIRION: "differ" });
    await web(w, [[ISSUE]]);
    const result = await finish(w);
    assert.deepEqual(result, json(`${w.dir}/not-ready.json`));
    assert.match(result.cause, /forecasts differ/);
    assert.equal(result.same_forecasts, false);
    assert.deepEqual(w.subjects(), ["Winner e1: the code of the experiment"]);
    assert.deepEqual(w.counts(), { tirion: 2, check: 2, run: 3, compare: 2 });
    assert.ok(!existsSync(`${w.dir}/ready.json`));
  });

  test("kill -9 in the middle, again and again: every step is done once, with one commit per round", async (t) => {
    // The clone, the publication, a launched job, a proof not yet saved, a commit not yet noted, a round, the result.
    const points = ["before repo", "after publish.json", "after launch", "before proof.json", "before fix.1.json", "before round.2.json", "before ready.json"];
    const w = setup(t, { KILL_AT: points.join() });
    await web(w, [[ISSUE], [ISSUE]]);
    let r;
    do r = await gate(w); while (r.signal === "SIGKILL");
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(readFileSync(`${w.env.FAKE_LOG}.kills`, "utf8").trim().split("\n").sort(), points.toSorted());
    const out = json(`${w.dir}/ready.json`);
    assert.deepEqual([out.rounds, out.same_forecasts], [3, true]);
    assert.deepEqual(w.subjects(), ["Fix SonarQube findings in e1", "Fix SonarQube findings in e1", "Winner e1: the code of the experiment"]);
    const { compare, ...jobs } = w.counts(); // the comparison only reads, and is repeated if its proof was not saved
    assert.deepEqual(jobs, { tirion: 2, check: 2, run: 3 });
    const finished = jsonl(`${w.dir}/events.jsonl`).filter((e) => e.event === "finished").map((e) => e.step);
    assert.equal(new Set(finished).size, finished.length);
  });

  test("an experiment that is not promoted is refused", async (t) => {
    const w = setup(t);
    writeFileSync(`${w.state}/experiments/e1/judge.json`, JSON.stringify({ status: "ok", outcome: "not better" }));
    const r = await gate(w);
    assert.equal(r.code, 1);
    assert.match(r.err, /did not promote this experiment/);
    assert.ok(!existsSync(w.dir));
  });

  test("the publisher pushes only changes in winners/<id>/, opens a draft and marks it ready", (t) => {
    const w = setup(t), bin = `${w.root}/bin`, seed = `${w.root}/seed`, log = `${w.root}/gh.log`;
    mkdirSync(bin);
    mkdirSync(w.dir, { recursive: true });
    writeFileSync(`${bin}/gh`, `#!/bin/sh
echo "$@" >> "${log}"
case "$2" in
  list) echo '[]' ;;
  view) cat "${w.root}/head.json" ;;
esac
`);
    chmodSync(`${bin}/gh`, 0o755);
    const offer = (files) => {
      git(seed, "checkout", "-q", "-B", "winner/e1", "main");
      mkdirSync(`${seed}/winners/e1`, { recursive: true });
      for (const f of files) writeFileSync(`${seed}/${f}`, `${f}\n`);
      git(seed, "add", ".");
      git(seed, "commit", "-q", "-m", "c");
      const sha = git(seed, "rev-parse", "HEAD");
      git(seed, "bundle", "create", "-q", `${w.dir}/branch.bundle`, "refs/heads/winner/e1");
      writeFileSync(`${w.dir}/publish.json`, JSON.stringify({ id: "e1", branch: "winner/e1", sha, title: "T", body: "B" }));
      writeFileSync(`${w.dir}/ready.json`, JSON.stringify({ id: "e1", sha, pull_request: 7 }));
      writeFileSync(`${w.root}/head.json`, JSON.stringify({ headRefOid: sha }));
      return sha;
    };
    const publish = () => spawnSync("bash", [PUBLISH, `${w.state}/gates`], { env: { ...w.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8", timeout: 10_000 });
    const main = git(w.bare, "rev-parse", "main");

    offer(["winners/e1/experiment.py", "rules.json"]);
    const refused = publish();
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, /Refused.*\nrules\.json\n/);
    assert.equal(git(w.bare, "branch", "--list", "winner/e1"), "");
    assert.ok(!existsSync(log));

    const sha = offer(["winners/e1/experiment.py"]), done = publish();
    assert.equal(done.status, 0, done.stderr);
    assert.equal(git(w.bare, "rev-parse", "winner/e1"), sha);
    assert.equal(git(w.bare, "rev-parse", "main"), main);
    const asked = readFileSync(log, "utf8");
    assert.match(asked, /pr create -R scorp2006\/Dawnproof- --draft --head winner\/e1 --base main --title T --body B/);
    assert.match(asked, /pr ready 7 /);
    assert.doesNotMatch(asked, /merge/);
  });
});
