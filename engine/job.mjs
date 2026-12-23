// Durable jobs: a job outlives the engine, and a restarted engine finds it again.
// Files in the job folder, per attempt n: in.n, out.n, err.n, pid.n (written by the wrapper), exit.n. State: job.json.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { constants } from "node:os";
import { basename } from "node:path";
import { STATE, childEnv, readJson, readText, save, sleep } from "./util.mjs";

const WAITS = (process.env.DAWNPROOF_WAITS_MS?.split(",") ?? [1, 2, 5, 10, 20, 30].map((m) => m * 60_000)).map(Number);
const DAY = 86_400_000;

// The lock is held for the whole attempt and pid.n is written under it, so attempt n can start only once, however
// often it is launched. The job dies with the wrapper, so a free lock means that no copy is running.
const WRAPPER = `
cd "$1" || exit 1
n=$2 limit=$3 cwd=$4; shift 4
put() { echo "$2" >tmp.$n && sync tmp.$n && mv tmp.$n "$1.$n" && sync .; }
exec 9>>lock; flock 9 || exit 1
[ -e pid.$n ] && exit 0
read -r s </proc/$$/stat; s=(\${s##*) })
put pid "{\\"pid\\":$$,\\"start\\":\\"\${s[19]}\\"}" || exit 1
(cd "$cwd" && exec setpriv --pdeathsig KILL timeout -k 5 "$limit" setpriv --pdeathsig KILL "$@") <in.$n >out.$n 2>err.$n 9>&-
put exit $?`;

export const started = (pid) => { // the start time of a live process
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ");
    return s[0] === "Z" ? null : s[19];
  } catch { return null; }
};

// The moment a text says the limit resets, or null unless it is clearly a future time less than 7 days away.
export function resetTime(text, now = Date.now()) {
  const at = String.raw`reset\w*\W+(?:at\W+)?`;
  const iso = text.match(new RegExp(`${at}(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d(?::\\d\\d(?:\\.\\d+)?)?(?:Z|[+-]\\d\\d:\\d\\d))`, "i"));
  const epoch = text.match(new RegExp(`(?:${at}|\\|)(\\d{10})\\b`, "i"));
  let time = iso ? Date.parse(iso[1]) : epoch ? epoch[1] * 1000 : Number.NaN;
  const clock = text.match(new RegExp(`${at}(\\d{1,2})(?::(\\d\\d))?\\s*([ap]m)\\b(?:\\s*\\(([\\w/+-]+)\\))?`, "i"));
  if (Number.isNaN(time) && clock && clock[1] >= 1 && clock[1] <= 12) {
    const want = `${String((clock[1] % 12) + (/p/i.test(clock[3]) ? 12 : 0)).padStart(2, "0")}:${clock[2] ?? "00"}`;
    try {
      const f = new Intl.DateTimeFormat("en-GB", { timeZone: clock[4], hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      // Stop at 23.5 hours: a time that has only just passed must not cost a whole day.
      for (let t = Math.ceil(now / 60_000) * 60_000; t < now + 23.5 * 3_600_000; t += 60_000) if (f.format(t) === want) { time = t; break; }
    } catch { /* unknown time zone */ }
  }
  return time > now && time < now + 7 * DAY ? time : null;
}

const causeOf = (code, err) => {
  const signal = Object.entries(constants.signals).find(([, n]) => n === code - 128)?.[0];
  const how = code === null ? "ended without an exit code" : `exit code ${code}${signal ? ` (${signal})` : ""}`;
  return [how, ...err.trimEnd().split("\n").slice(-20)].join("\n").trim();
};

/**
 * Runs a job to its end and returns its saved state {status: "done"|"rejected"|"failed", attempt, cause}.
 * command(n) gives the program and arguments, input(note) its stdin. verdict({code, out, err, n}) says what an ended
 * attempt means: {kind: "done"|"rejected"|"crash"|"again"|"wait", text, note}. "again" retries at once with the note,
 * at most twice, then counts as "wait". "wait" is Claude being unavailable and is never a crash.
 */
export async function runJob({ dir, cwd, command, input = () => "", limit = 0, maxCrashes, verdict, log, env = {}, notes = `${STATE}/claude` }) {
  const file = `${dir}/job.json`;
  let s = readJson(file) ?? save(file, { attempt: 1, crashes: 0, waits: 0, again: 0, retry_at: null, note: null });
  while (!s.status) {
    const n = s.attempt, path = (name) => `${dir}/${name}.${n}`;
    if (existsSync(path("pid"))) log("reattached", { attempt: n });
    else {
      while (Date.now() < Date.parse(s.retry_at ?? 0)) await sleep(Math.min(1000, Date.parse(s.retry_at) - Date.now()));
      save(path("in"), input(s.note));
      log("launching", { attempt: n });
      const c = spawn("/usr/bin/bash", ["-c", WRAPPER, "job", dir, String(n), String(limit), cwd, ...command(n)], { detached: true, stdio: "ignore", env: { ...childEnv(), ...env } });
      let ended = false;
      c.on("exit", () => { ended = true; }).on("error", () => { ended = true; }).unref();
      while (!existsSync(path("pid"))) {
        if (ended && !existsSync(path("pid"))) throw new Error(`The job wrapper could not start in ${dir}`);
        await sleep(20);
      }
    }
    const { pid, start } = readJson(path("pid"));
    while (started(pid) === start) await sleep(200);

    const code = existsSync(path("exit")) ? Number(readText(path("exit"))) : null;
    const out = readText(path("out")), err = readText(path("err"));
    const v = await verdict({ code, out, err, n });
    const next = { ...s, attempt: n + 1, retry_at: null, note: null };
    if (v.kind === "done" || v.kind === "rejected") s = { ...s, status: v.kind, cause: v.kind === "done" ? null : causeOf(code, err) };
    else if (v.kind === "crash") {
      const crashes = s.crashes + 1, cause = causeOf(code, err);
      s = crashes >= maxCrashes ? { ...s, crashes, status: "failed", cause } : { ...next, crashes, cause };
    } else {
      const when = statSync(path("pid")).mtime.toISOString().replaceAll(":", "-");
      save(`${notes}/${when}-${basename(dir)}-${n}.txt`, v.text);
      if (v.kind === "again" && s.again < 2) s = { ...next, again: s.again + 1, note: v.note };
      else {
        const at = (v.kind === "wait" && resetTime(v.text)) || Date.now() + WAITS[Math.min(s.waits, WAITS.length - 1)];
        s = { ...next, again: 0, waits: s.waits + 1, retry_at: new Date(at).toISOString() };
      }
    }
    save(file, s);
    log(s.status ?? { crash: "crashed", again: "wrong reply" }[s.retry_at ? "" : v.kind] ?? "claude unavailable", { attempt: n, retry_at: s.retry_at, cause: s.cause ?? v.note ?? null });
  }
  return s;
}
