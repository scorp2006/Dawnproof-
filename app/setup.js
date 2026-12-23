import { checkData, guessColumns, MAX_SERIES, parseCsv, sampleCsv } from "./data.js";
import { dateText, h, plural } from "./ui.js";
import { project, start } from "./project.js";

const LIMIT = 40 * 1024 * 1024;

export function newProject() {
  const box = h("div");
  const say = h("p", { role: "alert" });
  const load = (text, name) => {
    const table = parseCsv(text);
    if (table.columns.length < 2 || table.rows.length < 2) { say.textContent = "This file has no table in it. Use a CSV with a header row, a date column and a sales column."; return; }
    Object.assign(project, { table, map: guessColumns(table), name });
    say.textContent = "";
    fields();
  };
  const read = (file) => {
    if (!file) return;
    if (file.size > LIMIT) { say.textContent = "This file is over 40 MB. Try a smaller part of it."; return; }
    file.text().then((text) => load(text, file.name)).catch(() => { say.textContent = "This file could not be read. Save it as a CSV and try again."; });
  };
  function picker() {
    const input = h("input", { type: "file", accept: ".csv,.txt,.tsv,text/csv", onchange: () => read(input.files[0]) });
    const drop = h("label", { class: "drop" }, input, h("strong", {}, "Drop a sales file here"), h("span", { class: "soft" }, "CSV with a date, a sales number, and a shop or product. It stays on this computer."), h("span", { class: "btn" }, "Choose a file"));
    for (const type of ["dragover", "dragleave", "drop"]) {
      drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.toggle("over", type === "dragover"); if (type === "drop") read(event.dataTransfer.files[0]); });
    }
    box.replaceChildren(drop, h("div", { class: "row", style: "margin-top:1.2rem" }, h("button", { class: "btn ghost", type: "button", onclick: () => load(sampleCsv(), "Practice shops") }, "Use the practice file"), h("span", { class: "soft" }, "Made-up sales for 6 shops, with mistakes left in.")));
  }
  function fields() {
    const { table, map } = project;
    const choose = (key) => h("select", { onchange: (event) => { map[key] = Number(event.target.value); map.keys = map.keys.filter((i) => i !== map.date && i !== map.sales); fields(); } },
      table.columns.map((name, i) => h("option", { value: String(i), selected: map[key] === i }, name)));
    const keys = table.columns.map((name, i) => (i === map.date || i === map.sales ? null
      : h("button", { class: "chip", type: "button", "aria-pressed": String(map.keys.includes(i)), onclick: () => { map.keys = map.keys.includes(i) ? map.keys.filter((k) => k !== i) : [...map.keys, i]; fields(); } }, name)));
    const horizon = h("input", { type: "number", min: "1", max: "28", value: String(project.horizon), oninput: () => { project.horizon = Math.min(28, Math.max(1, Math.round(Number(horizon.value)) || 7)); } });
    box.replaceChildren(h("div", { class: "two" },
      h("div", { class: "panel" }, h("h3", {}, project.name), h("p", { class: "soft" }, `${plural(table.rows.length, "row")}, ${plural(table.columns.length, "column")}`),
        h("div", { class: "fields" },
          h("label", { class: "field" }, "Date", choose("date")), h("label", { class: "field" }, "What to forecast", choose("sales")),
          h("fieldset", {}, h("legend", {}, "One forecast for each"), h("div", { class: "chips", style: "margin:0" }, keys)),
          h("label", { class: "field" }, "Days ahead (1 to 28)", horizon)),
        h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => {
          project.checked = checkData(table, map, project.horizon); project.saved = {}; project.state = "checked"; location.hash = "#/check";
        } }, "Check the data"), h("button", { class: "btn ghost", type: "button", onclick: picker }, "Other file"))),
      h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "First rows" }, h("table", {},
        h("thead", {}, h("tr", {}, table.columns.map((name) => h("th", { scope: "col" }, name)))),
        h("tbody", {}, table.rows.slice(0, 9).map((row) => h("tr", {}, table.columns.map((_, i) => h("td", { class: "mono" }, row[i] ?? ""))))))) ));
  }
  picker();
  return { theme: "dusk", node: h("div", { class: "page" }, h("div", { class: "wrap" }, h("header", {}, h("h1", {}, "What should it study tonight?"), h("p", {}, "Give it past sales. It works out the columns, and you correct what it got wrong.")), box, say)) };
}

function lights(checked) {
  const canvas = h("canvas", { role: "img", "aria-label": `Every product by day. ${checked.missing} days are missing.` });
  const rows = checked.series.slice(0, 80), days = checked.days;
  canvas.width = days; canvas.height = rows.length;
  const pen = canvas.getContext("2d"), image = pen.createImageData(days, rows.length);
  rows.forEach(({ values }, y) => {
    const top = [...values].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b).at(-Math.ceil(values.length / 25)) || 1;
    values.forEach((v, x) => {
      const at = 4 * (y * days + x), t = Math.min(1, v / top);
      image.data.set(Number.isNaN(v) ? [230, 78, 52, 255] : [18 + 237 * t, 34 + 178 * t, 52 + 92 * t, 255], at);
    });
  });
  pen.putImageData(image, 0, 0);
  return canvas;
}

export function dataCheck() {
  const { checked } = project;
  if (!checked) return { theme: "dusk", node: h("div", { class: "page" }, h("div", { class: "wrap" }, h("header", {}, h("h1", {}, "Nothing to check yet."), h("p", {}, "Add a sales file first.")), h("a", { class: "btn", href: "#/new" }, "New project"))) };
  const item = (kind, title, text) => h("li", { class: kind }, h("i", { "aria-hidden": "true" }, { ok: "✓", fix: "~", stop: "✕" }[kind]), h("div", {}, h("b", {}, title), h("div", { class: "soft" }, text)));
  const { bad } = checked, dropped = bad.date + bad.sales + bad.negative;
  const list = [
    ...checked.problems.map((text) => item("stop", "Can't start", text)),
    ...checked.leaks.map((leak) => item("stop", `"${leak.name}" is locked away`, `${leak.why} The models never see it.`)),
    checked.doubled ? item("fix", `${plural(checked.doubled, "double row")} found`, "Only the last one of each is kept.") : item("ok", "No double rows", "Each product has one row a day."),
    checked.missing ? item("fix", `${plural(checked.missing, "missing day")}`, "Left empty, not counted as zero sales.") : item("ok", "No missing days", "Every product has every day."),
    dropped ? item("fix", `${plural(dropped, "row")} can't be used`, `${bad.date} with a wrong date, ${bad.sales} without a number, ${bad.negative} below zero. Left out.`) : item("ok", "Every row can be read", "Dates and numbers are fine."),
    checked.short ? item("fix", `${plural(checked.short, "product")} left out`, "Too few days to test a forecast on.") : null,
    checked.capped ? item("fix", `The ${MAX_SERIES} biggest products are used`, `${plural(checked.capped, "smaller one")} left out, so it runs well in a browser.`) : null,
  ];
  const go = h("button", { class: "btn", type: "button", disabled: !checked.ok, onclick: () => { start({ fresh: true }); location.hash = "#/night/mine"; } }, "Start the night");
  return { theme: "dusk", node: h("div", { class: "page" }, h("div", { class: "wrap" },
    h("header", {}, h("h1", {}, checked.ok ? "Your data is ready." : "This can't run yet."),
      h("p", {}, checked.ok ? `${plural(checked.series.length, "product")}, ${plural(checked.days, "day")}, ${dateText(checked.first)} to ${dateText(checked.last)}. The last ${checked.horizon} days are now hidden until the end.` : "Fix the file or change the columns, then check again.")),
    h("div", { class: "two" }, h("ul", { class: "found" }, list),
      checked.series.length && checked.days <= 4000 ? h("div", { class: "map" }, lights(checked), h("div", { class: "key mono" }, h("span", { style: "--c:#ffd490" }, "Many sales"), h("span", { style: "--c:#122234" }, "Few"), h("span", { style: "--c:#e64e34" }, "Missing")), h("p", { class: "soft", style: "margin-top:.8rem" }, "One line for each product, one column for each day.")) : null),
    h("div", { class: "row", style: "margin-top:2rem" }, go, h("a", { class: "btn ghost", href: "#/new" }, "Change the file")),
    h("p", { class: "soft", style: "margin-top:1rem" }, "A quick night tries 14 built-in ideas in this browser, in under a minute. The full engine adds Claude, Tirion and a GPU."))) };
}
