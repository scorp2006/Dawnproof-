import { dateText, fixed, h, plural, REPO, RUN, s, save } from "./ui.js";
import { sky } from "./sky.js";
import { describe } from "./night.js";
import { project, results } from "./project.js";

// From the findings of the run, measured on days the finding was not made on.
const FOUND = [
  { title: "Sunday sells more than Thursday", found: 37.3, tested: 40.0, held: true, tip: "Plan more stock and staff for Sunday." },
  { title: "Discounted days sell more", found: 50.3, tested: 34.0, held: true, tip: "Stock up when a discount is planned." },
  { title: "Holidays beat the same weekday", found: 26.2, tested: 28.2, held: true, tip: "Order more for holidays." },
  { title: "Rainy days sell less", found: -2.5, tested: 7.9, held: false, tip: "Don't cut stock because of rain. It turned around." },
];

function gains(list, onPick) { // gain over the best of its time, next to what luck alone can do
  const own = list.filter((e) => Number.isFinite(e.gain)), W = 1000, H = 330, mid = 150;
  const top = Math.max(...own.map((e) => Math.max(e.gain, e.noise))) * 1.2 || 1, scale = (v) => mid - Math.max(-1.15, Math.min(1, v / top)) * 125;
  const wide = (W - 60) / own.length;
  return s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Gain of each experiment against luck" },
    s("line", { x1: 50, x2: W, y1: mid, y2: mid, stroke: "currentColor", "stroke-opacity": 0.4 }), s("text", { x: 0, y: mid + 4 }, "0"), s("text", { x: 0, y: 26 }, "better"), s("text", { x: 0, y: H - 22 }, "worse"),
    own.map((e, i) => {
      const x = 50 + wide * (i + 0.5), pick = () => onPick(e);
      return s("g", { tabindex: 0, role: "button", "aria-label": `${e.id}, ${e.won ? "new best" : "not better"}`, onclick: pick, onkeydown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick(); } } },
        s("rect", { class: "hit", x: x - wide / 2, y: 0, width: wide, height: H }),
        s("rect", { x: x - wide * 0.38, width: wide * 0.76, y: scale(e.noise), height: Math.max(0, mid - scale(e.noise)), fill: "currentColor", "fill-opacity": 0.1 }),
        s("line", { x1: x, x2: x, y1: mid, y2: scale(e.gain), class: e.won ? "won" : "lost", stroke: "currentColor", "stroke-opacity": 0.35, "stroke-width": 2 }),
        s("circle", { cx: x, cy: scale(e.gain), r: e.won ? 9 : 5.5, class: e.won ? "won" : "lost" }));
    }));
}
function finding(item) {
  const top = Math.max(Math.abs(item.found), Math.abs(item.tested), 1), line = (name, v) => h("span", {}, name, h("i", { style: `--v:${Math.max(2, 100 * Math.abs(v) / top)}%` }), `${fixed(v, 0)}%`);
  return h("div", {}, h("span", { class: `tag ${item.held ? "good" : ""}`, style: "justify-self:start" }, item.held ? "Held" : "Didn't hold"), h("div", {}, h("h3", {}, item.title), h("p", { class: "soft" }, item.held ? item.tip : item.tip.startsWith("Don't") ? item.tip : "It was there at first and then gone, so don't plan on it.")), h("div", { class: "pair" }, line("found", item.found), line("later", item.tested)));
}

function page({ kind, title, lead, stars, facts, list, base, found, links, notes }) {
  const canvas = h("canvas", { "aria-hidden": "true" }), detail = h("div", { "aria-live": "polite", style: "min-height:14rem;margin-top:1.5rem" });
  const pick = (item) => detail.replaceChildren(...describe(item, base).filter(Boolean));
  const tab = (id, text) => h("a", { class: "chip", href: `#/report/${id}`, "aria-pressed": String(kind === id) }, text);
  const node = h("div", { class: "sheet" }, h("section", { class: "scene" }, canvas, h("div", { class: "wrap" }, h("h1", {}, title), h("p", {}, lead))),
    h("div", { class: "wrap" }, h("div", { class: "row", style: "margin:1.4rem 0" }, tab("run", "The 6-hour run"), tab("mine", "My night")),
      h("div", { class: "facts" }, facts.map(([value, text]) => h("div", {}, h("b", {}, value), h("span", { class: "soft" }, text)))),
      h("section", { class: "block" }, h("h2", {}, "Which ideas beat luck?"), h("p", { class: "soft", style: "margin:.8rem 0 1.5rem" }, "The grey box is what luck alone can do. An idea only counts when its dot lands above the box. Press one to read it."),
        h("div", { class: "scroll" }, h("div", { style: "min-width:680px" }, gains(list, pick))), detail),
      h("section", {}, h("h2", {}, "What it learned about the shops"), h("p", { class: "soft", style: "margin-top:.8rem" }, "Each pattern was found on early days and tested on later ones."), h("div", { class: "finds" }, found.map(finding))),
      h("section", { class: "block two" }, h("h2", {}, "Before you act on it"), h("ul", { class: "found" }, notes.map((text) => h("li", { class: "fix" }, h("i", { "aria-hidden": "true" }, "!"), h("span", {}, text))))),
      h("section", { style: "padding-bottom:4rem" }, h("h2", {}, "Take it with you"), h("div", { class: "links" }, links))));
  const view = sky(canvas); view.jump(1); view.set({ p: 1, area: [0.56, 0.95, 0.18, 0.6], ...stars });
  pick(list.findLast((e) => e.won) ?? list.at(-1));
  return { theme: "dawn", node, stop: view.stop };
}
const link = (href, title, text) => h("a", { href }, h("b", {}, title), h("span", { class: "soft" }, text));
const button = (title, text, onclick) => h("button", { type: "button", onclick }, h("b", {}, title), h("span", { class: "soft" }, text));

export function runReport(run) {
  const won = run.experiments.filter((e) => e.won), best = won.findLast((e) => e.scope === "full");
  return page({
    kind: "run", title: "Good morning. The error is down 21%.", lead: `${best.id} beats the simple forecast on all 50,000 sales histories: ${fixed(best.score, 4)} against ${fixed(run.base.full, 4)}.`, base: "",
    stars: { low: 14, high: 21.5, stars: run.experiments.map((e) => ({ id: e.id, x: e.at / run.end, y: e.less, won: e.won, ring: e.scope === "full", label: e.id })) },
    facts: [["6.26 h", "with no restart"], [String(run.experiments.length), "experiments"], [String(won.length), "new bests"], ["0.2888", "error on the hidden week"]],
    list: run.experiments, found: FOUND,
    notes: ["The last step was a close call: it gained 0.0023, and luck can do 0.0022.", "It forecasts about 6% too little on days when the shelves were full. Add a little on top.", "25 of 29 ideas were not better. Each one is saved with its reason, so it isn't tried twice."],
    links: [link(`${REPO}/blob/main/runs/2026-12-23/report/report.md`, "Full report", "As the system wrote it"), link(RUN, "Raw log", "Every step, and a heartbeat every 10 seconds"), link(`${REPO}/blob/main/runs/2026-12-23/best-full-experiment.py.txt`, "Winning code", "Written by Tirion")],
  });
}

export function myReport() {
  if (project.state !== "done") return { theme: "dusk", node: h("div", { class: "page" }, h("div", { class: "wrap" }, h("header", {}, h("h1", {}, "It isn't morning yet."), h("p", {}, project.worker ? "Your night is still running." : "Start a night with your own file to get a report.")), h("div", { class: "row" }, h("a", { class: "btn", href: project.checked && project.state !== "checked" ? "#/night/mine" : "#/new" }, project.worker ? "Watch it" : "Start a night"), h("a", { class: "btn ghost", href: "#/report/run" }, "Read the 6-hour run's report")))) };
  const { saved, checked, horizon, name } = project, list = results(), won = list.filter((e) => e.won), best = won.at(-1), { hidden } = saved;
  const cut = 100 * (1 - hidden.best / hidden.simple), good = best && cut > 0;
  const values = list.map((e) => e.less);
  const lead = best ? `${best.id} was the best of ${list.length} ideas on past weeks. On the hidden ${horizon} days, which no model had seen, it made ${fixed(Math.abs(cut), 0)}% ${cut > 0 ? "less" : "more"} error than the simple forecast.` : `None of the ${list.length} ideas beat the simple forecast by more than luck.`;
  const csv = () => {
    const cell = (text) => `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`; // a name must not turn into a spreadsheet formula
    const rows = checked.series.flatMap((item, i) => saved.forecast[i].map((v, d) => `${dateText(checked.last + 1 + d)},${cell(item.name)},${v}`));
    save("dawnproof-forecast.csv", ["date,series,forecast", ...rows].join("\n"), "text/csv");
  };
  const text = () => save("dawnproof-report.md", [`# Morning report: ${name}`, "", lead, "", "| idea | error | gain | luck | result |", "| --- | --- | --- | --- | --- |", ...list.map((e) => `| ${e.id}: ${e.idea} | ${fixed(e.score, 4)} | ${fixed(e.gain, 4)} | ${fixed(e.noise, 4)} | ${e.won ? "new best" : "not better"} |`)].join("\n"), "text/markdown");
  return page({
    kind: "mine", title: good ? `Good morning. The error is down ${fixed(cut, 0)}%.` : "Good morning. Keep the simple forecast.", lead, base: "",
    stars: { low: Math.min(0, ...values) - 1, high: Math.max(5, ...values) + 2, stars: list.map((e, i) => ({ id: e.id, x: (i + 0.5) / list.length, y: e.less, won: e.won, label: e.id })) },
    facts: [[String(list.length), "ideas tried"], [String(won.length), "new bests"], [fixed(hidden.best, 3), "error on the hidden days"], [fixed(hidden.simple, 3), "simple forecast, same days"]],
    list, found: saved.findings,
    notes: [`The hidden days were looked at once, after the winner was chosen.`, `${plural(list.length - won.length, "idea")} did not beat luck.`, checked.leaks.length ? `Kept away from the models: ${checked.leaks.map((l) => l.name).join(", ")}.` : "Your file had no columns that give the answer away."],
    links: [button("Forecast", `The next ${plural(horizon, "day")} for every product, as CSV`, csv), button("Report", "Every idea with its result, as text", text), button("Print", "Or save as PDF", () => print())],
  });
}
