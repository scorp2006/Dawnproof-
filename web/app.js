// Asks /api/state every 3 seconds. All text reaches the page through textContent.
const $ = (id) => document.getElementById(id);

function el(tag, text, attributes = {}, children = []) {
  const svg = ["svg", "circle", "line", "text", "title"].includes(tag);
  const node = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  if (text !== null) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const number = (value) => (value === null ? "—" : value.toFixed(4));
const when = (ms) => (ms === null ? "unknown time" : new Date(ms).toLocaleString(undefined, { timeZoneName: "short" }));
function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

// Redraws a part only when its data changed, so focus and scrolling stay put.
const drawn = {};
function part(id, data, draw) {
  const key = JSON.stringify(data);
  if (drawn[id] !== key) $(id).replaceChildren(...draw(data));
  drawn[id] = key;
}

const table = (label, head, body) => el("div", null, { class: "scroll", tabindex: "0", role: "region", "aria-label": label }, [
  el("table", null, {}, [
    el("thead", null, {}, [el("tr", null, {}, head.map((h) => el("th", h, { scope: "col" })))]),
    el("tbody", null, {}, body.map(([first, ...rest]) => el("tr", null, {}, [el("th", first, { scope: "row" }), ...rest.map((c) => el("td", c))]))),
  ]),
]);

function alive(s) {
  $("status").textContent = {
    "not started": "No run has been saved yet.",
    working: "Working.",
    waiting: `Waiting for Claude. Next try: ${when(s.retry_at)}.`,
    finished: s.left ? `Finished. Prepared experiments left untrained: ${s.left}.` : "Finished.",
    stopped: "Stopped: an experiment is unfinished and nothing has reported for over 90 seconds.",
  }[s.status];
  $("status").className = s.status;
  const until = s.status === "finished" ? (s.heartbeat ?? s.events[0]?.time ?? s.now) : s.now;
  $("times").textContent = [
    s.heartbeat === null ? "No sign of life is saved." : `Last sign of life: ${span(s.now - s.heartbeat)} ago.`,
    s.start === null ? "" : `Running for ${span(until - s.start)}.`,
    s.end === null ? "" : s.end > s.now ? `Time left: ${span(s.end - s.now)}.` : "The planned time is over.",
  ].join(" ");
  const share = s.start !== null && s.end > s.start ? (s.now - s.start) / (s.end - s.start) : s.status === "finished" ? 1 : 0;
  $("sunrise").style.setProperty("--passed", `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`);
}

const now = (experiments) => (experiments.length ? experiments.map((x) => el("article", null, {}, [
  el("h3", `${x.id} (${x.scope} scope)`),
  el("p", x.idea || "No idea saved yet."),
  ...(x.question ? [el("p", `Finding: ${x.question}`)] : []),
  table(`Steps of ${x.id}`, ["step", "status"], x.steps.map((step) => [
    step.name.replaceAll("_", " "),
    step.name === "train" && step.status !== "skipped" ? `${step.status}, ${x.runs.done} of ${x.runs.total} runs done` : step.status,
  ])),
])) : [el("p", "No experiment is unfinished.")]);

function chart(scope, points, baseline) {
  const values = points.map((p) => p.wape).concat(baseline ?? []);
  const low = Math.min(...values), high = Math.max(...values);
  const x = (i) => 50 + (points.length < 2 ? 130 : (i * 260) / (points.length - 1));
  const y = (v) => (high === low ? 55 : 95 - ((v - low) / (high - low)) * 80);
  const marks = [el("title", `${scope} scope: wape_clean of each scored experiment in time order, lower is better`)];
  for (const v of new Set([low, high])) marks.push(el("text", number(v), { x: 0, y: y(v) + 4 }));
  if (baseline !== null) marks.push(el("line", null, { x1: 45, x2: 315, y1: y(baseline), y2: y(baseline) }));
  points.forEach((p, i) => marks.push(el("circle", null, { cx: x(i), cy: y(p.wape), r: 4 }, [el("title", `${p.id}: ${number(p.wape)}`)])));
  return el("figure", null, {}, [
    el("svg", null, { viewBox: "0 0 320 110", role: "img" }, marks),
    el("figcaption", `Dots: experiments in time order. Line: baseline ${number(baseline)}. Lower is better.`),
  ]);
}

const scores = ({ scopes, scored }) => scopes.flatMap(({ scope, best, baseline }) => {
  const mine = scored.filter((s) => s.scope === scope);
  return [
    el("h3", `${scope} scope`),
    el("p", best ? `To beat: ${number(best.wape)} by ${best.experiment} (wape_clean).` : "No score to beat is saved yet."),
    ...(mine.length ? [
      chart(scope, [...mine].sort((a, b) => a.order - b.order), baseline),
      table(`Scored ${scope} experiments`, ["id", "family", "mean wape_clean", "gain", "noise", "verdict"],
        mine.map((s) => [s.id, s.family, number(s.wape), number(s.gain), number(s.noise), s.verdict])),
    ] : [el("p", `No ${scope} experiment has been scored yet.`)]),
  ];
});

const events = (list) => (list.length ? [el("ol", null, {}, list.map((e) => el("li", null, { class: e.kind }, [
  el("time", when(e.time)),
  ...(e.planted ? [el("strong", "planted test")] : []),
  el("span", e.retry_at ? `${e.text}. Next try: ${when(e.retry_at)}` : e.text),
])))] : [el("p", "Nothing has happened yet.")]);

async function refresh() {
  try {
    const response = await fetch("/api/state", { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(response.statusText);
    const s = await response.json();
    alive(s);
    part("best", s.scopes.map((x) => x.sentence), (list) => list.toReversed().map((text) => el("p", text)));
    part("downloads", s.downloads, (names) => (names.length
      ? ["Downloads:", ...names.flatMap((name) => [" ", el("a", name, { href: `/downloads/${name}` })])] : []));
    part("now", s.experiments, now);
    part("hidden", s.hidden, (h) => [`Looks used: ${h.used} of ${h.allowed} allowed.`]);
    part("scores", { scopes: s.scopes, scored: s.scored }, scores);
    part("events", s.events, events);
    $("offline").textContent = "";
  } catch {
    $("offline").textContent = "Cannot reach the server. What you see may be old.";
  }
  setTimeout(refresh, 3000);
}
refresh().catch(console.error);
