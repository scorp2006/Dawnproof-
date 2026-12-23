import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cheat, honest, night, peeks, PLANNED, verdict } from "./contest.js";
import { answerColumns, checkData, dateReader, guessColumns, parseCsv, sampleCsv } from "./data.js";

const table = parseCsv(sampleCsv());
const map = guessColumns(table);
const checked = checkData(table, map, 7);
const input = () => ({ series: checked.series.map((s) => s.values), first: checked.first, horizon: 7 });

test("reads quotes, other separators and a byte order mark", () => {
  assert.deepEqual(parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n'), { columns: ["a", "b"], rows: [["x;1", 'say "hi"']] });
});
test("day-first and month-first come from the whole column", () => {
  assert.equal(dateReader(["03/04/2026", "25/04/2026"])("03/04/2026"), Date.UTC(2026, 3, 3) / 864e5);
  assert.equal(dateReader(["03/04/2026", "04/25/2026"])("03/04/2026"), Date.UTC(2026, 2, 4) / 864e5);
  assert.ok(Number.isNaN(dateReader([])("2026-02-31")));
});
test("guesses the columns of the practice file", () => assert.deepEqual(map, { date: 0, sales: 3, keys: [1, 2] }));
test("finds every planted mistake", () => {
  assert.ok(checked.ok);
  assert.equal(checked.series.length, 24);
  assert.ok(checked.doubled > 0 && checked.missing > 0);
  assert.equal(checked.bad.sales, 1);
  assert.equal(checked.bad.negative, 1);
  assert.deepEqual(answerColumns(table, map).map((c) => c.name), ["revenue", "stockout_hours"]);
});
test("refuses a file that is too short", () => assert.equal(checkData({ ...table, rows: table.rows.slice(0, 20) }, map, 7).ok, false));
test("the leak check catches the cheat and passes an honest model", () => {
  const { series } = input();
  assert.equal(peeks(cheat, series, 150, 7), true);
  assert.equal(peeks(honest({ memory: 14, own: 3, clip: 2, trend: 1, learner: "trees" }), series, 150, 7), false);
});
test("a gain inside the noise does not win", () => {
  assert.equal(verdict([0.2, 0.2, 0.2], [0.21, 0.21, 0.21]).won, true);
  assert.equal(verdict([0.1, 0.3, 0.2], [0.21, 0.21, 0.21]).won, false);
});
test("a killed night keeps finished steps and ends with the same result", async () => {
  const whole = await night({ ...input(), tell: () => {} });
  const saved = {};
  let count = 0;
  await assert.rejects(night({ ...input(), saved, tell: ({ type }) => { if (type === "start" && (count += 1) === 30) throw new Error("plug"); } }), /plug/);
  assert.equal(Object.keys(saved).length, 29);
  const again = [];
  const resumed = await night({ ...input(), saved, tell: ({ type, key }) => { if (type === "start") again.push(key); } });
  assert.deepEqual(resumed, whole);
  assert.equal(again.length, Object.keys(whole).length - 29);
  console.log(Object.entries(whole).filter(([k]) => /judge|hidden/.test(k)).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join("\n"));
});
test("the hidden week never reaches a model or the test weeks", async () => {
  const changed = input();
  changed.series = changed.series.map((v) => v.map((x, d) => (d >= v.length - 7 ? 5 : x)));
  const [a, b] = await Promise.all([night({ ...input(), tell: () => {} }), night({ ...changed, tell: () => {} })]);
  for (let n = 1; n <= PLANNED; n += 1) assert.deepEqual(a[`n${n}/judge`], b[`n${n}/judge`]);
});
test("the replay file matches the raw log", () => {
  const run = JSON.parse(readFileSync(new URL("run.json", import.meta.url), "utf8"));
  assert.equal(run.experiments.length, 29);
  assert.equal(run.experiments.filter((e) => e.won).length, 4);
  assert.ok(run.end > 6 * 3600);
});
