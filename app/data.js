// Reads a sales file and checks it before any model may see it. No network: the file stays in the browser.
export const DAY = 86_400_000;
export const MAX_SERIES = 400;

export function parseCsv(text) {
  const first = text.slice(0, text.indexOf("\n") + 1 || undefined);
  const mark = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += c; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === mark) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r" && c !== "\uFEFF") cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  const filled = rows.filter((item) => item.some(Boolean));
  return { columns: filled[0] ?? [], rows: filled.slice(1) };
}

const number = (text) => {
  const value = Number(String(text ?? "").replaceAll(",", ""));
  return String(text ?? "").trim() !== "" && Number.isFinite(value) ? value : Number.NaN;
};

// Day-first or month-first is decided from the whole column, never from one cell.
export function dateReader(values) {
  const parts = values.map((text) => /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text)).filter(Boolean);
  const monthFirst = parts.some((m) => Number(m[2]) > 12) && !parts.some((m) => Number(m[1]) > 12);
  return (text) => {
    let y, m, d;
    const iso = /^(\d{4})[/.-]?(\d{2})[/.-]?(\d{2})/.exec(text);
    const other = iso ? null : /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text);
    if (iso) [, y, m, d] = iso.map(Number);
    else if (other) { y = Number(other[3]); m = Number(other[monthFirst ? 1 : 2]); d = Number(other[monthFirst ? 2 : 1]); }
    else return Number.NaN;
    const time = Date.UTC(y, m - 1, d), back = new Date(time);
    return back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? time / DAY : Number.NaN;
  };
}

export function guessColumns({ columns, rows }) {
  const some = rows.slice(0, 200);
  const share = (i, test) => some.filter((row) => test(row[i] ?? "")).length / Math.max(1, some.length);
  const read = columns.map((_, i) => dateReader(some.map((row) => row[i] ?? "")));
  const named = (list, words) => list.find((i) => words.test(columns[i])) ?? list[0];
  const all = columns.map((_, i) => i);
  const dates = all.filter((i) => share(i, (v) => !Number.isNaN(read[i](v))) > 0.8);
  const date = named(dates, /date|day|datum/i) ?? 0;
  const numbers = all.filter((i) => i !== date && share(i, (v) => !Number.isNaN(number(v))) > 0.8);
  const sales = named(numbers, /sale|qty|quantity|unit|demand|sold|volume/i) ?? numbers[0] ?? 0;
  const keys = all.filter((i) => i !== date && i !== sales
    && (!numbers.includes(i) || /(^|_)(id|store|shop|product|sku|item)/i.test(columns[i])));
  return { date, sales, keys };
}

function correlation(a, b) {
  const n = a.length, mean = (x) => x.reduce((s, v) => s + v, 0) / n;
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i += 1) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

const LATER = /revenue|amount|turnover|total|stock|sold.?out|return|profit|margin|weather|rain|temp/i;

export function answerColumns({ columns, rows }, map) {
  const used = new Set([map.date, map.sales, ...map.keys]);
  const found = [];
  columns.forEach((name, i) => {
    if (used.has(i)) return;
    const pairs = rows.map((row) => [number(row[i]), number(row[map.sales])]).filter((p) => !p.some(Number.isNaN));
    const r = pairs.length > 20 ? correlation(pairs.map((p) => p[0]), pairs.map((p) => p[1])) : 0;
    if (Math.abs(r) > 0.95) found.push({ name, why: "It moves almost exactly like the sales, so it gives the answer away." });
    else if (LATER.test(name)) found.push({ name, why: "Nobody knows it before the day is over." });
  });
  return found;
}

export function checkData(table, map, horizon) {
  const read = dateReader(table.rows.map((row) => row[map.date] ?? ""));
  const bad = { date: 0, sales: 0, negative: 0 };
  const cells = new Map();
  let first = Infinity, last = -Infinity, doubled = 0;
  for (const row of table.rows) {
    const day = read(row[map.date] ?? ""), value = number(row[map.sales]);
    if (Number.isNaN(day)) { bad.date += 1; continue; }
    if (Number.isNaN(value)) { bad.sales += 1; continue; }
    if (value < 0) { bad.negative += 1; continue; }
    const name = map.keys.map((i) => row[i]).join(" / ") || "All sales";
    if (!cells.has(name)) cells.set(name, new Map());
    const own = cells.get(name);
    if (own.has(day)) doubled += 1;
    own.set(day, value); // the last row wins
    first = Math.min(first, day);
    last = Math.max(last, day);
  }
  const days = Number.isFinite(first) ? last - first + 1 : 0;
  const need = 28 + 4 * horizon;
  const all = [...cells].map(([name, own]) => {
    const values = new Float64Array(Math.min(days, 4000)).fill(Number.NaN);
    for (const [day, value] of own) if (day - first < values.length) values[day - first] = value;
    return { name, values, seen: own.size, total: [...own.values()].reduce((s, v) => s + v, 0) };
  });
  const long = all.filter((item) => item.seen >= need / 2 && item.total > 0).sort((a, b) => b.total - a.total);
  const series = long.slice(0, MAX_SERIES);
  const missing = series.reduce((sum, item) => sum + item.values.filter(Number.isNaN).length, 0);
  const problems = [];
  if (days < need) problems.push(`There are ${days} days. A ${horizon}-day forecast needs at least ${need}.`);
  else if (days > 4000) problems.push("The dates span more than 10 years. Check the date column.");
  else if (!series.length) problems.push("No product has enough days with sales.");
  return {
    ok: problems.length === 0, problems, series, first, last, days, need, horizon, doubled, missing, bad,
    short: all.length - long.length, capped: long.length - series.length,
    rows: table.rows.length, leaks: answerColumns(table, map),
  };
}

// A made-up practice file with the usual mistakes left in on purpose.
export function sampleCsv() {
  let state = 20261223;
  const random = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
  const shops = ["Harbour", "Station", "Old Town", "Market", "Campus", "Airport"];
  const goods = [["Bread", 42], ["Milk", 30], ["Oranges", 18], ["Coffee", 24]];
  const week = [0.86, 0.83, 0.88, 0.94, 1.15, 1.32, 1.1];
  const lines = ["date,store,product,units_sold,revenue,stockout_hours"];
  const start = Date.UTC(2026, 5, 22) / DAY;
  shops.forEach((shop, s) => goods.forEach(([product, base], g) => {
    let level = base * (0.7 + 0.12 * s);
    for (let d = 0; d < 182; d += 1) {
      level *= 1 + (random() - 0.495) * 0.035;
      const lift = shop === "Campus" && d > 70 ? 1.35 : 1;
      const spike = random() > 0.985 ? 2.2 : 1;
      const units = Math.max(0, Math.round(level * lift * spike * week[(d + g % 2) % 7] * (0.86 + random() * 0.28)));
      const date = new Date((start + d) * DAY).toISOString().slice(0, 10);
      const line = `${date},${shop},${product},${units},${(units * (1.2 + g * 0.65)).toFixed(2)},${random() > 0.93 ? 3 : 0}`;
      if (random() > 0.012) lines.push(line);
      if (random() > 0.996) lines.push(line);
    }
  }));
  lines[300] = lines[300].replace(/,\d+,/, ",n/a,");
  lines[1200] = lines[1200].replace(/,(\d+),/, ",-$1,");
  return lines.join("\n");
}
