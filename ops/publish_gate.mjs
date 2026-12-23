// Used by publish_gate.sh, which has no jq: node publish_gate.mjs <file, or - for stdin> <dotted key>
import { readFileSync } from "node:fs";

const [file, key] = process.argv.slice(2);
const value = key.split(".").reduce((o, k) => o?.[k], JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8")));
process.stdout.write(String(value ?? ""));
