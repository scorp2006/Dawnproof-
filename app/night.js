import { fixed, h, plural } from "./ui.js";
import { sky } from "./sky.js";
import { project, pullPlug, results, start, TOTAL } from "./project.js";

const clock = (seconds) => { const all = 15 * 3600 + 51 + seconds; return [all / 3600, (all / 60) % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":"); };
const WORDS = { propose: "has an idea", write_code: "code by Tirion", check: "leak check", train: "training", judge: "judged", record: "lesson saved" };

function frame(kind, stops) {
  const canvas = h("canvas", { "aria-hidden": "true" });
  const time = h("div", { class: "clock" }), under = h("div", { class: "soft" });
  const best = h("div", { class: "clock" }), bestText = h("div", { class: "soft" });
  const bar = h("div", { class: "wrap" });
  const lanes = stops.map(([name, text]) => { const slot = h("div"); return { slot, node: h("div", { class: "lane" }, h("b", {}, name), h("small", {}, text), slot) }; });
  const detail = h("div", { "aria-live": "polite" }), log = h("ol", { class: "log" });
  const tab = (id, text) => h("a", { class: "chip", href: `#/night/${id}`, "aria-pressed": String(kind === id) }, text);
  const scene = h("section", { class: "scene" }, canvas, h("div", { class: "hud" }, h("div", { class: "wrap" }, h("div", {}, time, under), h("div", { class: "best" }, best, bestText))));
  const node = h("div", { class: "live" }, h("h1", { class: "skip" }, "Live night"), scene, h("div", { class: "bar" }, bar),
    h("div", { class: "wrap" }, h("div", { class: "row", style: "margin-top:1.4rem" }, tab("run", "The 6-hour run"), tab("mine", "My night")),
      h("div", { class: "track", style: `--n:${stops.length}` }, lanes.map((l) => l.node)), h("div", { class: "split" }, detail, log)));
  const token = (i, id, label, done, pick) => {
    const { slot, node: stop } = lanes[i];
    stop.classList.toggle("on", Boolean(id));
    if (slot.dataset.id !== String(id)) { slot.dataset.id = String(id); slot.replaceChildren(id ? h("button", { class: "tok", type: "button", onclick: () => pick?.(id) }, label) : ""); }
    slot.firstElementChild?.style.setProperty("--done", `${done}%`);
  };
  const light = (p) => scene.classList.toggle("light-sky", p > 0.93);
  return { node, canvas, time, under, best, bestText, bar, detail, log, token, light };
}

export function describe(item, base) {
  const { gain, noise } = item, digits = fixed(gain ?? 0, 4) === fixed(noise ?? 0, 4) ? 6 : 4, top = Math.max(Math.abs(gain ?? 0), noise ?? 0, 1e-9) * 1.25;
  return [
    h("div", { class: "row" }, h("h2", {}, item.id), h("span", { class: `tag ${item.won ? "good" : ""}` }, item.won ? "New best" : "Not better")),
    h("p", { style: "margin:1rem 0" }, item.idea),
    h("p", { class: "mono" }, `error ${fixed(item.score, 4)}, ${fixed(item.less)}% less than the simple forecast${base ? ` (${base})` : ""}`),
    gain === null || gain === undefined ? null : h("div", { style: "max-width:30rem;margin-top:1.2rem" }, h("div", { class: "meter" }, h("i", { style: `width:${Math.max(0, gain) / top * 100}%` })),
      h("p", { class: "soft" }, gain > 0 ? `It gained ${fixed(gain, digits)}. Luck alone can do ${fixed(noise, digits)}, so ${item.won ? "this one counts." : "it doesn't count."}` : "It did worse than the best so far.")),
  ];
}

export function replay(run) {
  const view = frame("run", [["Idea", "Claude"], ["Code", "Tirion"], ["Leak check", "No peeking"], ["Training", "3 weeks, 2 seeds"], ["Judge", "Separate user"], ["Lesson", "Saved by Omega"]]);
  const names = ["propose", "write_code", "check", "train", "judge", "record"];
  const everyone = [...run.experiments, ...run.waiting];
  let t = 0, speed = 300, playing = true, chosen = null, before = performance.now(), last = -1, timer = 0;
  const pick = (id) => { chosen = id; last = -1; };
  const chart = sky(view.canvas, { onPick: pick });
  const range = h("input", { type: "range", min: "0", max: String(run.end), value: "0", "aria-label": "Time in the run", oninput: () => { t = Number(range.value); last = -1; } });
  const play = h("button", { class: "btn", type: "button", onclick: () => { if (t >= run.end) t = 0; playing = !playing; label(); } });
  const label = () => { play.textContent = playing ? "Pause" : "Play"; };
  const speeds = [100, 300, 900].map((n) => h("button", { class: "chip", type: "button", "aria-pressed": String(n === speed), onclick: () => { speed = n; speeds.forEach((b, i) => b.setAttribute("aria-pressed", String([100, 300, 900][i] === n))); } }, `${n}x`));
  view.bar.append(play, range, h("div", { class: "row" }, speeds), h("a", { class: "btn ghost", href: "#/report/run" }, "Morning report"));
  label();
  function show() {
    const done = run.experiments.filter((e) => e.at <= t), won = done.filter((e) => e.won), top = won.findLast((e) => e.scope === "full") ?? won.at(-1);
    view.time.textContent = clock(t);
    view.under.textContent = `23 December, ${Math.floor(t / 3600)} h ${String(Math.floor(t / 60) % 60).padStart(2, "0")} min on its own`;
    view.best.textContent = top ? `${fixed(top.less)}%` : "20.4%";
    view.bestText.textContent = `less error, ${done.length} of ${run.experiments.length} tried`;
    range.value = String(t);
    range.setAttribute("aria-valuetext", clock(t));
    const p = t / run.end;
    view.light(p);
    chart.set({ p, area: [0.07, 0.93, 0.36, 0.76], low: 14, high: 21.5, chosen, stars: done.map((e) => ({ id: e.id, x: e.at / run.end, y: e.less, won: e.won, ring: e.scope === "full", label: e.id })) });
    names.forEach((name, i) => {
      const now = everyone.flatMap((e) => e.steps.filter(([step, a, b]) => step === name && a <= t && t < Math.max(b, a + (i === 2 || i > 3 ? 260 : 0))).map((step) => [e.id, step])).at(-1);
      view.token(i, now?.[0], now?.[0], now ? Math.min(100, 100 * (t - now[1][1]) / Math.max(1, now[1][2] - now[1][1])) : 0, pick);
    });
    const rows = run.log.filter(([at, id, step, event]) => at <= t && id && WORDS[step] && (event === "finished" || event === "crashed")).slice(-14).reverse();
    view.log.replaceChildren(...rows.map(([at, id, step, event]) => h("li", { class: event === "crashed" ? "hot" : "" }, h("time", {}, clock(at)), `${id} ${event === "crashed" ? "stopped early, trying again" : WORDS[step]}`)));
    const item = everyone.find((e) => e.id === chosen) ?? done.at(-1);
    if (item?.score) view.detail.replaceChildren(...describe(item, item.scope === "full" ? "all 50,000 series" : "2,000 sample series").filter(Boolean));
    else view.detail.replaceChildren(h("h2", {}, item ? item.id : "The planted cheat was caught."), h("p", { style: "margin-top:1rem" }, item ? "Still being worked on." : "The night may start. Higher stars have less error, bright ones are new bests."));
  }
  function tick(now) {
    timer = requestAnimationFrame(tick);
    const passed = Math.min(0.1, (now - before) / 1000); before = now;
    if (playing) { t = Math.min(run.end, t + passed * speed); if (t >= run.end) { playing = false; label(); } }
    if (Math.abs(t - last) >= speed / 12 || (t !== last && !playing)) { last = t; show(); }
  }
  timer = requestAnimationFrame(tick);
  return { node: view.node, stop() { cancelAnimationFrame(timer); chart.stop(); } };
}

export function mine() {
  if (!project.checked || (project.state === "checked" && !project.worker)) return { node: h("div", { class: "page dusk" }, h("div", { class: "wrap" }, h("header", {}, h("h1", {}, "No night is running."), h("p", {}, "Start one with your own file, or watch the 6-hour run.")), h("div", { class: "row" }, h("a", { class: "btn", href: project.checked ? "#/check" : "#/new" }, "Start a night"), h("a", { class: "btn ghost", href: "#/night/run" }, "Watch the 6-hour run")))) };
  const view = frame("mine", [["Idea", "From the best so far"], ["Leak check", "Change the future, see if it notices"], ["Training", "3 past periods"], ["Judge", "Gain must beat luck"], ["Lesson", "Saved on this computer"]]);
  let chosen = null;
  const chart = sky(view.canvas, { onPick: (id) => { chosen = id; show(); } });
  const plug = h("button", { class: "btn plug", type: "button", onclick: pullPlug }, "Pull the plug");
  const again = h("button", { class: "btn", type: "button", onclick: () => start() }, "Carry on");
  const report = h("a", { class: "btn", href: "#/report/mine" }, "Read the morning report");
  const meter = h("div", { class: "meter", style: "flex:1;min-width:140px;margin:0", role: "progressbar", "aria-label": "Steps saved", "aria-valuemin": "0", "aria-valuemax": String(TOTAL) }, h("i"));
  const count = h("span", { class: "mono" });
  view.bar.append(plug, again, report, meter, count);
  function show() {
    const list = results(), won = list.filter((e) => e.won), kept = Object.keys(project.saved).length, p = kept / TOTAL;
    plug.hidden = project.state !== "running"; again.hidden = project.state !== "stopped"; report.hidden = project.state !== "done";
    view.time.textContent = { running: "Working", stopped: "Stopped", done: "Done" }[project.state] ?? "Ready";
    view.under.textContent = `${project.name}, quick night in this browser`;
    const less = Math.max(0, won.at(-1)?.less ?? 0);
    view.best.textContent = `${fixed(less)}%`;
    view.bestText.textContent = `less error, ${plural(list.length, "idea")} tried`;
    meter.firstElementChild.style.width = `${100 * p}%`; meter.setAttribute("aria-valuenow", String(kept));
    count.textContent = `${kept} of ${TOTAL} steps saved`;
    view.light(p);
    const values = list.map((e) => e.less), high = Math.max(5, ...values) + 2, low = Math.min(0, ...values) - 1;
    chart.set({ p, area: [0.07, 0.93, 0.36, 0.76], low, high, chosen, stars: list.map((e, i) => ({ id: e.id, x: (i + 0.5) / 14, y: e.less, won: e.won, label: e.id })) });
    const [id, step = ""] = (project.running ?? "").split("/");
    const place = { idea: 0, check: 1, judge: 3 }[step] ?? (step.startsWith("train") ? 2 : -1);
    for (let i = 0; i < 5; i += 1) view.token(i, i === place ? id : null, id, i === 2 ? 34 * (Number(step.at(-1)) + 1) : 100, null);
    if (list.length) view.token(4, list.at(-1).id, `${list.at(-1).id} ${list.at(-1).won ? "new best" : "noted"}`, 100, null);
    view.log.replaceChildren(...project.log.slice(0, 14).map(([time, text, hot]) => h("li", { class: hot ? "hot" : "" }, h("time", {}, time), text)));
    const item = list.find((e) => e.id === chosen) ?? list.at(-1);
    view.detail.replaceChildren(...(item ? describe(item).filter(Boolean) : [h("h2", {}, project.saved.cheat ? "The planted cheat was caught." : "Getting ready."), h("p", { style: "margin-top:1rem" }, "First it looks for patterns, then it proves it can catch a cheat. After that the ideas start.")]));
  }
  project.listeners.add(show); show();
  return { node: view.node, stop() { project.listeners.delete(show); chart.stop(); } };
}
