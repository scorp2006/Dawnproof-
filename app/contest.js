// The quick night: builds models, tests each on three past periods, and lets a separate judge decide.
export const PLANNED = 14;
export const WINDOWS = 3;
const mean = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : 0);
const known = (list) => list.filter((v) => !Number.isNaN(v));
function median(list) {
  const own = [...list].sort((a, b) => a - b), half = own.length >> 1;
  if (!own.length) return 0;
  return own.length % 2 ? own[half] : (own[half - 1] + own[half]) / 2;
}
const sameDay = (values, end, h, weeks) => {
  const out = [];
  for (let day = end + h - 7 * Math.ceil((h + 1) / 7); day >= 0 && out.length < weeks; day -= 7) {
    if (!Number.isNaN(values[day])) out.push(values[day]);
  }
  return out;
};

// ---- models: they get the history only -------------------------------------------------------
export const SIMPLE = {
  last: { name: "Same day last week", run: ({ history, end, horizon }) => history.map((v) => Array.from({ length: horizon }, (_, h) => sameDay(v, end, h, 1)[0] ?? 0)) },
  four: { name: "Average of the last four same weekdays", run: ({ history, end, horizon }) => history.map((v) => Array.from({ length: horizon }, (_, h) => mean(sameDay(v, end, h, 4)))) },
};

function shapes(history, end, own, clip) {
  const pooled = Array(7).fill(0), count = Array(7).fill(0);
  const all = history.map((values) => {
    const from = Math.max(0, end - 84), base = mean(known([...values.slice(from, end)])) || 1;
    const sum = Array(7).fill(0), n = Array(7).fill(0);
    for (let day = from; day < end; day += 1) {
      if (Number.isNaN(values[day])) continue;
      const r = Math.min(values[day] / base, clip);
      sum[day % 7] += r; n[day % 7] += 1; pooled[day % 7] += r; count[day % 7] += 1;
    }
    return { sum, n };
  });
  const shared = pooled.map((v, i) => (count[i] ? v / count[i] : 1));
  return all.map(({ sum, n }) => shared.map((v, i) => Math.max(0.02, (sum[i] + v * own) / (n[i] + own || 1))));
}

function levelAt(values, end, shape, memory, clip) {
  const from = Math.max(0, end - Math.ceil(memory * 6)), clean = [];
  for (let day = from; day < end; day += 1) if (!Number.isNaN(values[day])) clean.push([values[day] / shape[day % 7], 0.5 ** ((end - day) / memory)]);
  const roof = clip * (median(clean.map((c) => c[0])) || Infinity);
  let top = 0, weight = 0;
  for (const [v, w] of clean) { top += Math.min(v, roof) * w; weight += w; }
  return weight ? top / weight : 0;
}

function features(values, end, h, level, shape, market) {
  const ratio = (list) => (list.length && level ? Math.min(3, mean(list) / level) : 1);
  const day = (end + h) % 7, same = sameDay(values, end, h, 4);
  return [1, shape[day], ratio(known([...values.slice(Math.max(0, end - 7), end)])), ratio(known([...values.slice(Math.max(0, end - 28), end)])),
    ratio(same.slice(0, 1)), ratio(same), market, h / 7];
}

function ridge(rows, target, weight) {
  const n = rows[0].length, a = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === j ? 1 : 0)));
  rows.forEach((x, k) => {
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) a[i][j] += weight[k] * x[i] * x[j];
      a[i][n] += weight[k] * x[i] * target[k];
    }
  });
  for (let i = 0; i < n; i += 1) {
    const pivot = a[i][i];
    for (let j = i; j <= n; j += 1) a[i][j] /= pivot;
    for (let k = 0; k < n; k += 1) {
      if (k === i) continue;
      const f = a[k][i];
      for (let j = i; j <= n; j += 1) a[k][j] -= f * a[i][j];
    }
  }
  const beta = a.map((row) => row[n]);
  return (x) => x.reduce((s, v, i) => s + v * beta[i], 0);
}

function bestSplit(rows, rest, weight) {
  let best = { gain: 0 };
  for (let f = 1; f < rows[0].length; f += 1) {
    const sorted = rows.map((x) => x[f]).sort((a, b) => a - b);
    for (const q of [0.15, 0.35, 0.5, 0.65, 0.85]) {
      const cut = sorted[Math.floor(q * sorted.length)];
      let ls = 0, lw = 0, rs = 0, rw = 0;
      for (let k = 0; k < rows.length; k += 1) {
        if (rows[k][f] <= cut) { ls += rest[k] * weight[k]; lw += weight[k]; } else { rs += rest[k] * weight[k]; rw += weight[k]; }
      }
      if (!lw || !rw) continue;
      const gain = ls ** 2 / lw + rs ** 2 / rw;
      if (gain > best.gain) best = { gain, f, cut, left: ls / lw, right: rs / rw };
    }
  }
  return best;
}

function trees(rows, target, weight) {
  const start = target.reduce((s, v, k) => s + v * weight[k], 0) / weight.reduce((s, v) => s + v, 0);
  const rest = target.map((v) => v - start), all = [];
  for (let round = 0; round < 30; round += 1) {
    const split = bestSplit(rows, rest, weight);
    if (!split.gain) break;
    all.push(split);
    for (let k = 0; k < rows.length; k += 1) rest[k] -= 0.2 * (rows[k][split.f] <= split.cut ? split.left : split.right);
  }
  return (x) => all.reduce((s, t) => s + 0.2 * (x[t.f] <= t.cut ? t.left : t.right), start);
}

function learn(history, end, horizon, parts, kind) {
  const rows = [], target = [], weight = [];
  const origins = [];
  for (let o = end - horizon; o >= 35 && origins.length < 12; o -= 3) origins.push(o);
  const step = Math.max(1, Math.ceil((history.length * origins.length * horizon) / 9000));
  let k = 0;
  for (const o of origins) {
    const market = momentum(history, o);
    history.forEach((values, s) => {
      const level = levelAt(values, o, parts.shape[s], parts.memory, parts.clip);
      for (let h = 0; h < horizon; h += 1) {
        const y = values[o + h];
        k += 1;
        if (k % step || Number.isNaN(y) || !level) continue;
        rows.push(features(values, o, h, level, parts.shape[s], market));
        target.push(Math.min(4, y / level));
        weight.push(level);
      }
    });
  }
  if (rows.length < 60) return null;
  return (kind === "trees" ? trees : ridge)(rows, target, weight);
}

function momentum(history, end) {
  const sum = (a, b) => history.reduce((s, v) => s + known([...v.slice(Math.max(0, a), b)]).reduce((x, y) => x + y, 0), 0);
  const before = sum(end - 28, end - 14);
  return before ? Math.min(1.5, Math.max(0.6, sum(end - 14, end) / before)) : 1;
}

export function forecast(model, { history, end, horizon }) {
  if (model.simple) return SIMPLE[model.simple].run({ history, end, horizon });
  const { memory, own, clip, trend, learner } = model;
  const shape = shapes(history, end, own, clip);
  const market = momentum(history, end);
  const fitted = learner ? learn(history, end, horizon, { shape, memory, clip }, learner) : null;
  return history.map((values, s) => {
    const level = levelAt(values, end, shape[s], memory, clip);
    return Array.from({ length: horizon }, (_, h) => {
      const plain = level * shape[s][(end + h) % 7] * market ** (trend * (h + 7) / 14);
      const smart = fitted ? Math.max(0, level * fitted(features(values, end, h, level, shape[s], market))) : plain;
      return (plain + smart) / 2;
    });
  });
}

// ---- leak check: change the future; an honest forecast does not notice -------------------------
export function peeks(run, series, end, horizon) {
  const other = series.map((values) => values.map((v, day) => (day >= end ? 1000 - (Number.isNaN(v) ? 0 : v) : v)));
  return JSON.stringify(run(series, end, horizon)) !== JSON.stringify(run(other, end, horizon));
}
export const cheat = (series, end, horizon) => series.map((v) => Array.from({ length: horizon }, (_, h) => v[end + h] || 0));
export const honest = (model) => (series, end, horizon) => forecast(model, { history: series.map((v) => v.slice(0, end)), end, horizon });

// ---- judge -------------------------------------------------------------------------------------
export function wape(series, guess, end) {
  let miss = 0, all = 0;
  series.forEach((values, s) => guess[s].forEach((v, h) => {
    const real = values[end + h];
    if (!Number.isNaN(real)) { miss += Math.abs(real - v); all += real; }
  }));
  return all ? miss / all : 0;
}
export function verdict(scores, best) {
  const gains = scores.map((v, i) => best[i] - v), gain = mean(gains);
  const noise = Math.sqrt(gains.reduce((s, v) => s + (v - gain) ** 2, 0) / (gains.length - 1) / gains.length);
  return { gain, noise, won: gain > 0 && gain > noise };
}

// ---- ideas: each starts from the best model so far, and no idea is tried twice ------------------
const IDEAS = [
  { set: { memory: 14, own: 1e6, clip: 9, trend: 0, learner: "" }, say: "Give every product the same weekday shape and a level from the last weeks.", finding: "week" },
  { set: { own: 3 }, say: "Let each product keep its own weekday shape, pulled towards the shared one.", finding: "week" },
  { set: { clip: 1.8 }, say: "Cut rare spikes before working out the level.", finding: "spikes" },
  { set: { memory: 6 }, say: "Forget faster: trust the last week more.", finding: "drift" },
  { set: { memory: 28 }, say: "Remember longer: a calmer level.", finding: "drift" },
  { set: { learner: "ridge" }, say: "Learn a small correction from all products together.", finding: "top" },
  { set: { learner: "trees" }, say: "Learn the correction with boosted trees.", finding: "top" },
  { set: { trend: 1 }, say: "Follow the direction the whole shop is moving in.", finding: "drift" },
  { set: { own: 10 }, say: "Lean on the shared weekday shape more.", finding: "week" },
  { set: { memory: 10 }, say: "A memory of about ten days.", finding: "drift" },
  { set: { clip: 2.5 }, say: "Cut only the most extreme spikes.", finding: "spikes" },
  { set: { memory: 20 }, say: "A memory of about three weeks.", finding: "drift" },
  { set: { own: 1 }, say: "Trust each product's own weekday shape almost fully.", finding: "week" },
  { set: { trend: 0.4 }, say: "Follow the direction, but only a little.", finding: "drift" },
];
export function idea(number, best) {
  const { set, say, finding } = IDEAS[number];
  return { model: { ...IDEAS[0].set, ...(best.simple ? {} : best), ...set }, say, finding };
}

// ---- findings: found on the first half, tested on the second -----------------------------------
export function findings(series, first) {
  const names = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"]; // day 0 of 1970 was a Thursday
  const days = series[0].length, half = days >> 1;
  const totals = Array.from({ length: days }, (_, d) => series.reduce((s, v) => s + (v[d] || 0), 0));
  const byDay = (a, b) => names.map((_, w) => mean(totals.slice(a, b).filter((_, i) => (first + a + i) % 7 === w)));
  const early = byDay(0, half), late = byDay(half, days);
  const top = early.indexOf(Math.max(...early)), low = early.indexOf(Math.min(...early));
  const lift = (list) => 100 * (list[top] / (list[low] || 1) - 1);
  const own = series.map((v, s) => [s, known([...v.slice(0, half)]).reduce((a, b) => a + b, 0), known([...v.slice(half)]).reduce((a, b) => a + b, 0)]);
  const best = [...own].sort((a, b) => b[1] - a[1]).slice(0, Math.max(1, Math.round(series.length / 5)));
  const part = (i) => 100 * best.reduce((s, o) => s + o[i], 0) / (own.reduce((s, o) => s + o[i], 0) || 1);
  const drift = (a, b) => 100 * (mean(totals.slice((a + b) >> 1, b)) / (mean(totals.slice(a, (a + b) >> 1)) || 1) - 1);
  const held = (a, b) => a * b > 0 && Math.abs(b) >= Math.abs(a) / 2;
  const row = (id, title, a, b, tip) => ({ id, title, found: a, tested: b, held: held(a, b), tip });
  return [
    row("week", `${names[top]} sells more than ${names[low]}`, lift(early), lift(late), `Plan more stock and staff for ${names[top]}.`),
    row("top", `The top ${best.length} of ${series.length} products carry most sales`, part(1), part(2), "Watch these first. A gap here costs the most."),
    row("drift", "Sales keep moving in one direction", drift(0, half), drift(half, days), "Check the trend before you order far ahead."),
  ];
}

// ---- the whole night. `saved` holds finished steps, so a killed night goes on where it stopped --
export async function night({ series, first, horizon, saved = {}, tell, pause = async () => {} }) {
  const days = series[0].length, hidden = days - horizon;
  const ends = Array.from({ length: WINDOWS }, (_, i) => hidden - horizon * (WINDOWS - i));
  const visible = series.map((v) => v.slice(0, hidden)); // the models and the judge's test weeks never include the hidden week
  const step = async (key, work) => {
    if (key in saved) { tell({ type: "kept", key, value: saved[key] }); return saved[key]; }
    tell({ type: "start", key });
    await pause(key);
    const value = work();
    saved[key] = value;
    tell({ type: "saved", key, value });
    return value;
  };
  await step("findings", () => findings(visible, first));
  const caught = await step("cheat", () => peeks(cheat, visible, ends[2], horizon));
  if (!caught) throw new Error("The planted cheat was not caught, so the night does not start.");
  const base = await step("base", () => {
    const all = Object.keys(SIMPLE).map((simple) => ({ simple, scores: ends.map((end) => wape(visible, forecast({ simple }, { history: visible.map((v) => v.slice(0, end)), end, horizon }), end)) }));
    return all.sort((a, b) => mean(a.scores) - mean(b.scores))[0];
  });
  let best = { model: { simple: base.simple }, scores: base.scores, id: "simple" };
  for (let n = 0; n < PLANNED; n += 1) {
    const id = `n${n + 1}`;
    const plan = await step(`${id}/idea`, () => idea(n, best.model));
    const clean = await step(`${id}/check`, () => !peeks(honest(plan.model), visible, ends[2], horizon));
    if (!clean) continue;
    const scores = [];
    for (let w = 0; w < WINDOWS; w += 1) {
      scores.push(await step(`${id}/train${w}`, () => wape(visible, forecast(plan.model, { history: visible.map((v) => v.slice(0, ends[w])), end: ends[w], horizon }), ends[w])));
    }
    const result = await step(`${id}/judge`, () => ({ ...verdict(scores, best.scores), score: mean(scores), less: 100 * (1 - mean(scores) / mean(base.scores)) }));
    if (result.won) best = { model: plan.model, scores, id };
  }
  await step("hidden", () => {
    const history = series.map((v) => v.slice(0, hidden));
    const look = (model) => wape(series, forecast(model, { history, end: hidden, horizon }), hidden);
    return { best: look(best.model), simple: look({ simple: base.simple }), id: best.id };
  });
  await step("forecast", () => forecast(best.model, { history: series, end: days, horizon }).map((row) => row.map((v) => Math.round(v * 100) / 100)));
  tell({ type: "done" });
  return saved;
}
