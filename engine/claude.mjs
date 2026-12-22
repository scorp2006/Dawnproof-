// Claude as an Omega model provider, built on `claude -p` with tools off. Each call is a durable job.
import { runAgent } from "@future-agi/omega-core";
import { createOmegaModelProviderAdapter } from "@future-agi/omega-model-provider-adapter";
import { execFile } from "node:child_process";
import { runJob } from "./job.mjs";
import { childEnv, command, readText } from "./util.mjs";

const MODEL = "sonnet";
const LIMIT = Number(process.env.NIGHTSHIFT_CLAUDE_TIMEOUT ?? 300); // seconds
const claude = (system) => [...command("NIGHTSHIFT_CLAUDE", "claude"), "-p", "--output-format", "json", "--model", MODEL,
  "--tools", "", "--safe-mode", "--strict-mcp-config", "--system-prompt", system];

function reply(code, out) { // the parsed result, or null: anything else means Claude is unavailable
  try {
    const r = JSON.parse(out);
    return code === 0 && r.type === "result" && r.is_error === false && typeof r.result === "string" && r.result.trim() ? r : null;
  } catch { return null; }
}
const text = (c) => (typeof c === "string" ? c : c.filter((p) => p.type === "text").map((p) => p.text).join("\n"));

const provider = ({ dir, validate, log }) => createOmegaModelProviderAdapter({
  id: `claude-cli:${MODEL}`, supports: ["text"], providerKind: "claude-cli", providerModel: MODEL, credentialRef: "claude-login",
  packageId: "engine", adapterFamily: "claude-cli", honorsMaxOutputTokens: false, billing: "paid",
  async generate({ request }) {
    const part = (system) => request.messages.filter((m) => (m.role === "system") === system).map((m) => text(m.content)).join("\n\n");
    const job = await runJob({
      dir, cwd: dir, limit: LIMIT, log, command: () => claude(part(true)),
      input: (note) => part(false) + (note ? `\n\nYour last reply was not usable: ${note}\nReply again with only the JSON object.` : ""),
      verdict({ code, out, err }) {
        const raw = `exit ${code}\n${out}\n${err}`, r = reply(code, out);
        if (!r) return { kind: "wait", text: raw };
        try { validate(r.result); return { kind: "done" }; } catch (e) { return { kind: "again", text: raw, note: e.message }; }
      },
    });
    const { result, usage } = JSON.parse(readText(`${dir}/out.${job.attempt}`));
    const inputTokens = usage?.input_tokens ?? 0, outputTokens = usage?.output_tokens ?? 0;
    return { content: result, toolCalls: [], usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } };
  },
});

/** Asks until Claude gives an answer that `validate` accepts, and returns what `validate` returns. */
export async function ask({ dir, instructions, prompt, validate, log }) {
  const p = provider({ dir, validate, log });
  const r = await runAgent({ name: "Planner", instructions, model: p.id }, prompt, { providers: [p] });
  return validate(r.content);
}

/** One tiny question. Returns null if Claude answers, else the raw output. */
export const unavailable = () => new Promise((done) => {
  const [cmd, ...args] = claude("Reply with OK.");
  const c = execFile(cmd, args, { env: childEnv(), timeout: LIMIT * 1000, killSignal: "SIGKILL" },
    (e, out, err) => done(reply(e ? 1 : 0, out) ? null : `${e?.message ?? ""}\n${out}\n${err}`));
  c.stdin?.on("error", () => {});
  c.stdin?.end("Are you there?");
});
