import { h, REPO, RUN } from "./ui.js";
import { sky } from "./sky.js";

const COLUMNS = [["weekday", true], ["holiday", true], ["store", true], ["product", true], ["sales", false], ["stockout_hours", false], ["discount", false], ["rain", false]];

function cheatBox() {
  const chosen = new Set(["weekday"]);
  const out = h("div", { class: "term", role: "status" });
  const show = () => {
    const line = [...chosen].map((c) => `future["${c}"]`).join(" + ") || "0";
    const bad = COLUMNS.filter(([c, ok]) => chosen.has(c) && !ok);
    out.replaceChildren(
      h("span", { class: "dim" }, "# your forecast code\n"), `return ${line}\n\n`, h("span", { class: "dim" }, "$ check\n"),
      ...bad.map(([c]) => h("span", { class: "bad" }, `leak: column '${c}' is read from the forecast days but it is not known in advance\n`)),
      h("span", { class: bad.length ? "bad" : "good" }, bad.length ? "rejected. This code will never be trained." : "clean. This code may go to training."),
    );
  };
  const chips = COLUMNS.map(([name]) => {
    const button = h("button", { class: "chip", type: "button", "aria-pressed": String(chosen.has(name)), onclick: () => {
      if (!chosen.delete(name)) chosen.add(name);
      button.setAttribute("aria-pressed", String(chosen.has(name)));
      show();
    } }, name);
    return button;
  });
  show();
  return h("div", {}, h("div", { class: "chips" }, chips), out);
}

export function home(run) {
  const canvas = h("canvas", { "aria-hidden": "true" });
  const won = run.experiments.filter((e) => e.won);
  const best = won.findLast((e) => e.scope === "full");
  const fact = (value, text) => h("div", {}, h("b", {}, value), h("span", { class: "soft" }, text));
  const step = (name, text) => h("li", {}, h("b", {}, name), text);
  const tool = (name, text, link, label) => h("div", {}, h("h3", {}, name), h("p", {}, text), h("a", { href: link }, label));
  const node = h("div", {},
    h("section", { class: "scene hero" }, canvas, h("div", { class: "wrap" },
      h("h1", {}, "Bring your data at night. Wake up to proof."),
      h("p", {}, "Dawnproof is a data team that works while you sleep. It has ideas, writes the code, trains the models and tells you in the morning which one to trust."),
      h("div", { class: "row" }, h("a", { class: "btn", href: "#/new" }, "Start a night"), h("a", { class: "btn ghost", href: "#/night/run" }, "Replay the 6-hour run")))),
    h("div", { class: "wrap" },
      h("div", { class: "facts" },
        fact("6.26 h", "on its own, with no restart"), fact(String(run.experiments.length), "experiments, idea to verdict"),
        fact("50,000", "shop and product sales histories"), fact(`${fixedLess(best)}%`, "less error than the simple forecast")),
      h("section", { class: "block two" },
        h("div", {}, h("h2", {}, "Try to cheat."), h("p", { style: "margin-top:1rem" }, "An AI that marks its own work can fool itself, and you. So before any code is trained, a checker looks for answers it could not know on the day."),
          h("p", { class: "soft", style: "margin-top:1rem" }, "Pick what your forecast may read about tomorrow. Before every run, Dawnproof plants a cheat like this on purpose. If it isn't caught, the night doesn't start.")),
        cheatBox()),
      h("section", { class: "block", style: "padding-top:0" }, h("h2", {}, "One idea, seven steps, saved after each."),
        h("ol", { class: "path" }, step("Findings", "Patterns, tested on later days"), step("Idea", "Claude picks one to try"), step("Code", "Tirion writes and tests it"),
          step("Leak check", "No peeking at the answers"), step("Training", "Three weeks, two seeds, no network"), step("Judge", "Another user on the machine scores it"), step("Lesson", "Saved, and used by the next idea"))),
      h("section", { class: "block", style: "padding-top:0" }, h("h2", {}, "Built on three tools."),
        h("div", { class: "tools" },
          tool("Tirion", "Writes every experiment, sandboxed and with nobody at the keyboard. When a try is blocked, the next one is told why.", RUN, "See the run log"),
          tool("Omega", "Turns every experiment into a durable workflow. Each finished step is saved, so a killed night carries on from there.", `${REPO}/blob/main/engine/run.mjs`, "See the workflow"),
          tool("SonarQube Cloud", "Checks the code of this project, and winning code before a person merges it. What it finds goes back to Tirion to fix.", "https://sonarcloud.io/project/overview?id=scorp2006_Dawnproof", "See the live gate")))),
    h("footer", {}, h("div", { class: "wrap row", style: "justify-content:space-between" }, h("span", { class: "soft" }, "Data: FreshRetailNet-50K by Dingdong-Inc, CC BY 4.0"), h("a", { href: REPO }, "Code on GitHub"))));
  const view = sky(canvas);
  view.set({ p: 0.72, area: [0.54, 0.95, 0.16, 0.62], low: 14, high: 21.5, stars: run.experiments.map((e) => ({ id: e.id, x: e.at / run.end, y: e.less, won: e.won, ring: e.scope === "full", label: "" })) });
  return { node, stop: view.stop };
}
const fixedLess = (item) => Math.round(item.less);
