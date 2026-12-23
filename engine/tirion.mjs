// Tirion on one folder, as a durable job. Used by run.mjs and gate.mjs.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { unavailable } from "./claude.mjs";
import { runJob } from "./job.mjs";
import { childEnv, command, readJson, readText, rules, save } from "./util.mjs";

/** prompt(hint) gives the prompt of a try; `notes` is where the answers of an unavailable Claude are kept. */
export async function tirion({ dir, cwd, prompt, log, notes }) {
  mkdirSync(cwd, { recursive: true });
  execFileSync("/usr/bin/git", ["init", "-q", cwd], { stdio: "ignore", env: childEnv() });
  const result = (n) => `${dir}/result.${n}.json`;
  const blocked = (n) => { // why attempt n was stopped for an approval that nobody can give at night, or null
    const line = readText(`${dir}/out.${n}`).split("\n").findLast((l) => l.startsWith('{"type":"approval_denied"'));
    try { return line ? JSON.parse(line).data.reason : null; } catch { return null; }
  };
  const hint = (why) => (why ? `\nYour last try was stopped because it ran something that needs approval: ${why}. Nobody can approve it, so do it another allowed way or leave it out. Files it wrote are still here.` : "");
  const job = await runJob({
    dir, cwd, limit: 1000, maxCrashes: rules.max_crashes, log, notes,
    command: (n) => [...command("DAWNPROOF_TIRION", "tirion"), "-C", cwd, "--prompt", prompt(hint(blocked(n - 1))), "--mode", "build", "--access", "workspace",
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
