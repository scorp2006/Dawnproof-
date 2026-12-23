import { home } from "./home.js";
import { mine, replay } from "./night.js";
import { project, restore } from "./project.js";
import { myReport, runReport } from "./report.js";
import { dataCheck, newProject } from "./setup.js";

const main = document.querySelector("#main");
const run = await (await fetch(new URL("run.json", import.meta.url))).json();
let stop = null, screen = "";
restore();

function show() {
  const [, name = "", kind] = location.hash.split("/");
  const own = kind ? kind === "mine" : !["new", "checked"].includes(project.state);
  const views = { new: newProject, check: dataCheck, night: () => (own ? mine() : replay(run)), report: () => (own ? myReport() : runReport(run)) };
  stop?.();
  const view = (views[name] ?? (() => home(run)))();
  stop = view.stop;
  document.body.className = view.theme ?? "";
  main.replaceChildren(view.node);
  document.querySelectorAll(".top nav a").forEach((a) => { if (a.hash === `#/${name}`) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  if (name !== screen) { scrollTo({ top: 0, behavior: "instant" }); if (screen !== "") main.focus({ preventScroll: true }); }
  screen = name;
}
addEventListener("hashchange", show);
show();
