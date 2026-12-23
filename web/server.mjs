// node web/server.mjs — a read-only live page for a run, built only from saved files.
import { closeSync, createReadStream, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { pipeline } from "node:stream";

const PORT = Number(process.env.DAWNPROOF_PORT ?? 4173);
const STATE = process.env.DAWNPROOF_STATE ?? `${homedir()}/state`;
const SHARED = process.env.DAWNPROOF_SHARED ?? "/srv/dawnproof";
const rules = JSON.parse(readFileSync(new URL("../rules.json", import.meta.url), "utf8"));
const STEPS = ["propose", "write_code", "check", "code_quality", "train", "judge", "record"];
const CELLS = Object.keys(rules.validation_windows).flatMap((w) => rules.seeds.map((s) => `pred_${w}_${s}.parquet`));
const STALE = 90_000, TAIL = 256 * 1024;
const DOWNLOADS = { "predictions.csv.gz": "application/gzip", "model.zip": "application/zip", "notebook.ipynb": "application/x-ipynb+json" };
const download = (name) => `${STATE}/report/downloads/${name}`;

// Missing or half-written files read as nothing.
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
const list = (path) => { try { return readdirSync(path); } catch { return []; } };
const object = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
};
const json = (path) => object(read(path));
const rows = (text) => text.split("\n").slice(0, -1).map(object).filter(Boolean); // the last piece is unfinished
const time = (value) => (typeof value === "string" && Date.parse(value)) || null;
const str = (value) => (typeof value === "string" ? value : "");
const num = (value) => (Number.isFinite(value) ? value : null);
const planted = (row) => Boolean(row.planted || row.detail?.planted);

function slice(path, fromEnd) { // at most TAIL bytes of the end, or 4 KB of the start
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size, length = Math.min(size, fromEnd ? TAIL : 4096), at = fromEnd ? size - length : 0;
    const buffer = Buffer.alloc(length);
    const text = buffer.toString("utf8", 0, readSync(fd, buffer, 0, length, at));
    return at ? text.slice(text.indexOf("\n") + 1) : text;
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// A cause as one line of at most 200 characters, without session ids or advice on permission flags.
function short(cause) {
  const text = str(cause);
  if (/requested permission|--prompt-permission-mode|PermissionRequest|permission check/i.test(text)) return "Tirion was blocked by its own permission check";
  const lines = text.split("\n").map((l) => l.replace(/(tirion: )?(session )?\bsess_\w+/g, "").trim()).filter(Boolean);
  const line = [...new Set([...lines.slice(0, 1), ...lines.slice(-1)])].join("; "); // how it ended and the last thing it said
  return line.length <= 200 ? line : `${line.slice(0, 197)}...`;
}

// The best result of a scope as a sentence.
function sentence(scope, best, baseline) {
  const count = rules.scopes[scope].toLocaleString("en-US"), on = scope === "full" ? `all ${count} series` : `the ${count} sample series`;
  if (!best || best.wape === null) return `No score on ${on} is saved yet.`;
  if (rules.baselines.includes(best.experiment)) return `No model has beaten the simple forecast ${best.wape.toFixed(4)} on ${on} yet.`;
  const than = baseline === null ? "" : `, ${Math.round(100 * (1 - best.wape / baseline))}% less error than the simple forecast ${baseline.toFixed(4)}`;
  return `Best so far on ${on}: ${best.wape.toFixed(4)}${than}.`;
}

// The same for an experiment and its full copy.
function familyOf(id, lessons) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return "unknown";
  const original = id.replace(/-full$/, "");
  for (const one of [original, `${original}-full`]) {
    const dir = `${STATE}/experiments/${one}`;
    const family = lessons.find((l) => l.id === one && l.family)?.family || json(`${dir}/code/card.json`)?.family || json(`${dir}/propose.json`)?.card?.family;
    if (family) return str(family) || "unknown";
  }
  return "unknown";
}

// One event in plain words; kind is "problem", "wait", "restart" or "".
function words(e, again) {
  const d = e.detail && typeof e.detail === "object" ? e.detail : {};
  const step = str(e.step).replaceAll("_", " "), id = str(e.experiment);
  const who = [id, step === "loop" ? "" : step].filter(Boolean).join(", ") || "Run";
  const why = short(d.cause || d.error);
  const say = (kind, text) => ({ kind, text: `${text}${why ? ` (${why})` : ""}` });
  switch (e.event) {
    case "started":
      if (step === "loop") return say("", "The run loop started");
      return again ? say("restart", `Restart: ${who} started again`) : say("", `${who}: started`);
    case "finished":
      if (step === "loop") return say("", "The run loop finished");
      if (d.status === "failed" || d.status === "rejected") return say("problem", `${who}: ${d.status}`);
      return say("", `${who}: finished, ${str(d.outcome || d.status)}`);
    case "crashed": return say("problem", `Crash: ${who} job crashed`);
    case "failed": return say("problem", `Crash: ${who} job failed for good`);
    case "error": return say("problem", `Crash: ${who} process ended with an error`);
    case "cannot start": return say("problem", `Crash: ${who} process could not start`);
    case "gave up": return say("problem", `Crash: gave up on ${who}`);
    case "claude unavailable": return { ...say("wait", `Wait: ${who} is waiting for Claude`), retry_at: time(d.retry_at) };
    case "lane busy": return say("wait", `Wait: ${who} found its lane busy`);
    case "reattached":
    case "found": return say("restart", `Restart: ${who} picked up a job that was already running`);
    case "starting": return d.start > 1 ? say("restart", `Restart: ${who} process, start ${num(d.start)}`) : say("", `${who}: process starting`);
    default: return say("", `${who}: ${str(e.event)}`);
  }
}

function question(finding) {
  try {
    return str(JSON.parse(read(`${STATE}/findings.json`)).find((f) => f.id === finding)?.question);
  } catch { return ""; }
}

function experiment(id, beats, now) {
  const dir = `${STATE}/experiments/${id}`, propose = json(`${dir}/propose.json`);
  const card = propose?.card ?? json(`${dir}/code/card.json`);
  const retry = {};
  for (const [step, job] of [["propose", `${STATE}/claude/${id}-propose`], ["write_code", `${dir}/tirion/write`], ["check", `${dir}/tirion/repair`]]) {
    const saved = json(`${job}/job.json`), at = time(saved?.retry_at);
    if (at > now && !saved.status) retry[step] = at;
  }
  const running = new Set(beats.filter((b) => b.experiment === id && now - b.time <= STALE).map((b) => b.step));
  const files = new Set(list(`${dir}/run`));
  return {
    id,
    scope: str(propose?.scope || card?.scope) || (id.endsWith("-full") ? "full" : "sample"),
    idea: str(card?.idea),
    question: question(card?.finding),
    runs: { done: CELLS.filter((f) => files.has(f)).length, total: CELLS.length },
    retry_at: Object.values(retry)[0] ?? null,
    steps: STEPS.map((name) => {
      const saved = json(`${dir}/${name}.json`);
      const status = saved ? str(saved.status) : retry[name] ? "waiting for Claude" : running.has(name) ? "running" : "not finished";
      return { name, status };
    }),
  };
}

function state() {
  const now = Date.now(), end = time(json(`${STATE}/loop.json`)?.end);
  const folders = list(`${STATE}/experiments`).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const beats = list(STATE).filter((f) => /^heartbeat.*\.json$/.test(f)).map((f) => json(`${STATE}/${f}`)).filter(Boolean)
    .map((b) => ({ time: time(b.time), experiment: b.experiment, step: b.step }));
  for (const id of folders) {
    const b = json(`${STATE}/experiments/${id}/run/heartbeat.json`);
    if (b) beats.push({ time: time(b.updated), experiment: id, step: "train" });
  }
  const beat = Math.max(0, ...beats.map((b) => b.time)) || null;
  const fresh = beat !== null && now - beat <= STALE;
  const unfinished = folders.filter((id) => !json(`${STATE}/experiments/${id}/record.json`))
    .map((id) => experiment(id, beats, now));

  const lessons = rows(read(`${STATE}/lessons.jsonl`) ?? "");
  const plantedIds = new Set(lessons.filter(planted).map((l) => l.id));
  const scored = lessons.filter((l) => !planted(l) && !plantedIds.has(l.id) && num(l.scores?.mean?.wape_clean) !== null)
    .sort((a, b) => time(a.time) - time(b.time))
    .map((l, order) => ({
      order, id: str(l.id), scope: str(l.scope), family: familyOf(str(l.id), lessons), wape: l.scores.mean.wape_clean,
      gain: num(l.scores.gain), noise: num(l.scores.noise), verdict: str(l.outcome), before: l.scores.best_before,
    }));
  const scopes = Object.keys(rules.scopes).map((scope) => {
    const best = json(`${SHARED}/verdicts/best_${scope}.json`);
    const base = [best, ...scored.filter((s) => s.scope === scope).map((s) => s.before)].find((b) => rules.baselines.includes(b?.experiment));
    const top = best && { experiment: str(best.experiment), wape: num(best.wape_clean) };
    const baseline = base ? num(base.wape_clean) : null;
    return { scope, best: top, baseline, sentence: sentence(scope, top, baseline) };
  });

  const seen = new Set(), tail = rows(slice(`${STATE}/events.jsonl`, true));
  const events = tail.map((e) => {
    const key = `${e.experiment} ${e.step}`, again = e.event === "started" && seen.has(key);
    if (e.event === "started") seen.add(key);
    return { time: time(e.time), planted: planted(e) || plantedIds.has(e.experiment), ...words(e, again) };
  }).slice(-40).reverse();
  // This run began at the first loop start with its end time. Earlier runs are in the same log. Without one, the first event counts.
  const began = end && (read(`${STATE}/events.jsonl`) ?? "").split("\n").find((l) => l.includes('"step":"loop"') && l.includes(`"end":"${json(`${STATE}/loop.json`).end}"`));
  const start = time((began ? object(began) : rows(slice(`${STATE}/events.jsonl`, false))[0])?.time) ?? events.at(-1)?.time ?? null;

  const waits = unfinished.map((x) => x.retry_at).filter(Boolean);
  const busy = unfinished.some((x) => x.steps.some((s) => s.status === "running"));
  // The loop may end with prepared experiments that it had no time to train.
  const over = tail.findLast((e) => e.step === "loop")?.event === "finished" && end !== null && end <= now;
  const left = over ? unfinished.filter((x) => json(`${STATE}/experiments/${x.id}/code_quality.json`) && !json(`${STATE}/experiments/${x.id}/train.json`)).length : 0;
  let status = "finished";
  if (!folders.length && !events.length && !beat) status = "not started";
  else if (over) status = "finished";
  else if (unfinished.length) status = !fresh ? "stopped" : waits.length && !busy ? "waiting" : "working";
  else if (fresh && end > now) status = "working"; // between two experiments

  return {
    now, status, left, retry_at: status === "waiting" ? Math.min(...waits) : null, heartbeat: beat, start, end,
    experiments: unfinished, scopes,
    scored: scored.map(({ before, ...s }) => s).sort((a, b) => a.wape - b.wape),
    events,
    downloads: Object.keys(DOWNLOADS).filter((name) => { try { return statSync(download(name)).isFile(); } catch { return false; } }),
    hidden: { used: rows(read(`${SHARED}/verdicts/ledger.jsonl`) ?? "").length, allowed: rules.hidden.max_looks },
  };
}

const OWN = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const file = (name, type) => () => [200, type, readFileSync(new URL(name, import.meta.url))];
const routes = {
  "/": file("index.html", "text/html"),
  "/app.js": file("app.js", "text/javascript"),
  "/style.css": file("style.css", "text/css"),
  "/api/state": () => [200, "application/json", JSON.stringify(state())],
  // A redirect, so that the relative links on the saved pages work.
  "/report": () => (read(`${STATE}/report/report.html`) === null ? [200, "text/plain", "No report has been saved yet."]
    : [302, "text/plain", "See /report/report.html", OWN, { Location: "/report/report.html" }]),
};

// The saved pages carry their own style inline and run no script.
const SAVED = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";
const saved = (name, type) => () => {
  const text = read(`${STATE}/report/${name}`);
  return text === null ? [404, "text/plain", "This file has not been saved yet."] : [200, type, text, SAVED];
};
for (const [name, type] of [["report.html", "text/html"], ["details.html", "text/html"], ["report.md", "text/markdown"], ["details.md", "text/markdown"], ["scores.svg", "image/svg+xml"]]) {
  routes[`/report/${name}`] = saved(name, type);
}
routes["/report/details"] = routes["/report/details.html"];

// Only the names in the list are ever opened; nothing from the request becomes part of a path.
function attach(name, request, response) {
  let fd, info;
  try {
    fd = openSync(download(name), "r");
    info = fstatSync(fd);
  } catch { /* there is no such file */ }
  if (!info?.isFile()) {
    if (fd !== undefined) closeSync(fd);
    return false;
  }
  response.writeHead(200, {
    "Content-Type": DOWNLOADS[name], "Content-Length": info.size, "Content-Disposition": `attachment; filename="${name}"`,
    "Content-Security-Policy": OWN, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") {
    closeSync(fd);
    response.end();
  } else pipeline(createReadStream(null, { fd }), response, () => {}); // a reader who leaves is no error; the file is closed
  return true;
}

createServer((request, response) => {
  const send = (code, type, body, policy = OWN, headers = {}) => {
    response.writeHead(code, {
      "Content-Type": `${type}; charset=utf-8`, "Content-Security-Policy": policy,
      "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...headers,
    });
    response.end(body);
  };
  try {
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(request.headers.host)) return send(403, "text/plain", "Wrong host.");
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "text/plain", "Only GET and HEAD.");
    const path = request.url.split("?")[0];
    const name = Object.keys(DOWNLOADS).find((n) => path === `/downloads/${n}` || path === `/report/downloads/${n}`);
    if (name) return attach(name, request, response) || send(404, "text/plain", `${name} has not been made.`);
    if (!Object.hasOwn(routes, path)) return send(404, "text/plain", "Not found.");
    send(...routes[path]());
  } catch (error) {
    console.error(error);
    send(500, "text/plain", "The page could not be built.");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`http://127.0.0.1:${PORT}`));
