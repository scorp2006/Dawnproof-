// Paths, atomic files and the event log.
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve, sep } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");
export const STATE = resolve(process.env.DAWNPROOF_STATE ?? `${homedir()}/state`);
export const SHARED = resolve(process.env.DAWNPROOF_SHARED ?? "/srv/dawnproof");
export const rules = JSON.parse(readFileSync(`${ROOT}/rules.json`, "utf8"));
export const command = (name, fallback) => (process.env[name] ?? fallback).split(" ");
export const PYTHON = command("DAWNPROOF_PYTHON", `${ROOT}/.venv/bin/python`);
// What one full-scope training run may take, by estimate, for a sample experiment's code to be used unchanged.
export const LIMITS = { seconds: 20 * 60, ram: 11e9, gpu: 6.5e9 };
export function inside(base, name) { // the path of `name` in `base`, never outside it
  const path = resolve(base, name);
  if (!path.startsWith(resolve(base) + sep)) throw new Error(`${name} is not inside ${base}`);
  return path;
}

// Children look up programs here only: Claude Code and Tirion are in the user's own folder.
const PATH = `${homedir()}/.local/bin:/usr/local/bin:/usr/bin:/bin`;
export const childEnv = () => {
  const env = { ...process.env, PATH, DAWNPROOF_STATE: STATE };
  delete env.ANTHROPIC_API_KEY; // the plan sign-in only, never a billed key
  return env;
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
export const readText = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
export const readJson = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined);

export const STAGES = { prepare: ["propose", "write_code", "check", "code_quality"], finish: ["train", "judge", "record"] };
export const experiments = () => (existsSync(`${STATE}/experiments`) ? readdirSync(`${STATE}/experiments`).sort((a, b) => a.localeCompare(b, "en", { numeric: true })) : []);
export const output = (id, step) => readJson(inside(`${STATE}/experiments`, `${id}/${step}.json`));
export const ended = (id) => Object.values(STAGES).flat().map((s) => output(id, s)).find((o) => o?.status === "rejected" || o?.status === "failed");

export function flush(path) { // works for files and folders
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
export function save(path, value) { // on disk completely, or not at all
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  flush(`${path}.tmp`);
  renameSync(`${path}.tmp`, path);
  flush(dirname(path));
  return value;
}
export function event(experiment, step, name, detail = null, extra = {}) {
  mkdirSync(STATE, { recursive: true });
  appendFileSync(`${STATE}/events.jsonl`, `${JSON.stringify({ time: new Date().toISOString(), experiment, step, event: name, detail, ...extra })}\n`);
}
// A judge request appears complete or not at all.
export function submit(body, from, files) {
  const target = `${SHARED}/requests/${body.id}`, tmp = `${SHARED}/requests/.tmp-${body.id}`;
  mkdirSync(tmp, { recursive: true });
  for (const file of files) {
    copyFileSync(`${from}/${file}`, `${tmp}/${file}`);
    flush(`${tmp}/${file}`);
  }
  save(`${tmp}/request.json`, body);
  renameSync(tmp, target);
  flush(`${SHARED}/requests`);
}
