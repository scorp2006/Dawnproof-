"""Builds report.md and report.html from saved files only. Both come from the same list of blocks."""
import html
import json
import os
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

from runner.split import split

ROOT = Path(__file__).resolve().parents[1]
FAMILIES = ["lightgbm", "deep", "combination", "statistical"]
GROUPS = ["zero", "low", "middle", "high"]
CSS = """:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:auto;padding:1rem;overflow-wrap:break-word}
div{overflow-x:auto}table{border-collapse:collapse}td,th{border:1px solid #8886;padding:.3rem .5rem;text-align:left;
overflow-wrap:normal}pre{white-space:pre-wrap;border:1px solid #8886;padding:.5rem}"""


def read_json(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def read_jsonl(path):
    try:
        text = path.read_text(errors="replace")
    except OSError:
        return []
    rows = []
    for line in text.split("\n")[:-1]:  # what follows the last newline is unfinished
        try:
            rows.append(json.loads(line))
        except ValueError:
            pass
    return [row for row in rows if isinstance(row, dict)]


def planted(row):
    detail = row.get("detail")
    return bool(row.get("planted") or isinstance(detail, dict) and detail.get("planted"))


def show(value):
    if value is None:
        return "—"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return f"{value:.4f}" if isinstance(value, float) else str(value)


def local(value):
    return datetime.fromisoformat(value).astimezone().strftime("%Y-%m-%d %H:%M:%S %Z (UTC%z)")


def short(cause):
    """One line of at most 200 characters, without session ids or advice on permission flags."""
    text = str(cause or "none saved")
    if re.search(r"requested permission|--prompt-permission-mode|PermissionRequest|permission check", text, re.I):
        return "Tirion was blocked by its own permission check"
    lines = [line for x in text.split("\n") if (line := re.sub(r"(tirion: )?(session )?\bsess_\w+", "", x).strip())]
    text = "; ".join(dict.fromkeys(lines[:1] + lines[-1:]))  # how it ended and the last thing it said
    return text if len(text) <= 200 else text[:197] + "..."


def baseline(rules, shared, lessons, scope):
    saved = [read_json(shared / "verdicts" / f"best_{scope}.json")]
    saved += [(x.get("scores") or {}).get("best_before") for x in lessons if x.get("scope") == scope]
    return next((b for b in saved if b and b.get("experiment") in rules["baselines"]), None)


def final_verdicts(shared, skip):
    return [v for path in sorted((shared / "verdicts").glob("*.json")) if (v := read_json(path))
            and v.get("kind") == "final" and v.get("status") == "scored" and v.get("experiment") not in skip]


def summary_blocks(rules, shared, state, events, lessons, skip):
    yield "h2", "In short"
    series = f"all {rules['scopes']['full']:,} series"
    best = read_json(shared / "verdicts" / "best_full.json")
    base = baseline(rules, shared, lessons, "full")
    if not best or best.get("experiment") in skip:
        model = "No full-scope result is saved yet."
    elif best["experiment"] in rules["baselines"]:
        model = (f"No model has beaten the simple forecast on {series} yet. "
                 f"Its error score is {show(best['wape_clean'])} (lower is better).")
    elif not base:
        model = (f"Best full model {best['experiment']}: error score {show(best['wape_clean'])} on {series}. "
                 "No simple forecast score is saved to compare with.")
    else:
        model = (f"Best full model {best['experiment']}: about "
                 f"{100 * (1 - best['wape_clean'] / base['wape_clean']):.0f}% less error than the simple forecast "
                 f"({show(best['wape_clean'])} against {show(base['wape_clean'])} on {series}).")
    lines = [model]
    finals = final_verdicts(shared, skip)
    for v in finals:
        before = v.get("best_before") or {}
        against = (f" against {show(before.get('wape_clean'))} for the simple forecast"
                   if before.get("experiment") in rules["baselines"] else "")
        lines.append(f"Hidden week, which chose no model: {v['experiment']} had an error score of "
                     f"{show(v['mean']['wape_clean'])}{against}.")
    if not finals:
        lines.append("No hidden-week score is saved." if read_jsonl(shared / "verdicts" / "ledger.jsonl")
                     else "The hidden week is not used yet.")
    outcomes = {x.get("id"): x.get("outcome") for x in lessons}
    tried = set(outcomes) | {e["experiment"] for e in events if e.get("experiment")}
    counts = Counter(outcomes.values())
    won, lost, failed = counts["promoted"], counts["not better"], counts["failed"] + counts["rejected"]
    lines.append(f"Experiments tried: {len(tried)}. Won: {won}. Did not win: {lost}. Failed: {failed}. "
                 f"No result yet: {len(tried) - won - lost - failed}.")
    cards = read_json(state / "findings.json")
    held = [c for c in cards or [] if c.get("verdict") == "held"]
    held.sort(key=lambda c: max((abs(v or 0) for k, v in c["holdout"].items() if k.startswith("effect_")), default=0),
              reverse=True)
    lines += [f"Finding that held: {c['question']} {c['idea']}" for c in held[:3]]
    if not held:
        lines.append("No finding held on the later data." if cards else "No findings are saved yet.")
    yield "ul", lines


def period(events):
    """Splits off the last run period, which began with the last loop start that set a new end time."""
    begin, end = 0, None
    for i, event in enumerate(events):
        if event.get("step") == "loop" and event.get("event") == "started":
            new = (event.get("detail") or {}).get("end")
            if new != end:
                begin, end = i, new
    return events[:begin], events[begin:]


def run_blocks(events, lessons):
    yield "h2", "The run"
    before, events = period(events)
    earlier = []
    if before:
        start = datetime.fromisoformat(events[0]["time"])
        earlier = [x for x in lessons if x.get("time") and datetime.fromisoformat(x["time"]) < start]
    current = [x for x in lessons if x not in earlier]
    saved = {x.get("id") for x in lessons}
    seen = {e.get("experiment") for e in events} - {None}
    if events:
        times = sorted(datetime.fromisoformat(e["time"]) for e in events)
        hours = (times[-1] - times[0]).total_seconds() / 3600
        yield "ul", [f"Start: {local(times[0].isoformat())}",
                     f"End (last saved event): {local(times[-1].isoformat())}", f"Hours: {hours:.2f}"]
    else:
        yield "p", "No run has been recorded yet."
    counts = Counter(x.get("outcome") for x in current)
    unfinished = seen - saved
    if unfinished:
        counts["without a saved outcome"] = len(unfinished)
    if counts:
        yield "table", ["outcome", "experiments"], [[k, v] for k, v in counts.items()]
    else:
        yield "p", "No experiment outcome is saved yet."
    if events:
        names = Counter(e.get("event") for e in events)
        started = Counter((e.get("experiment"), e.get("step")) for e in events if e.get("event") == "started")
        waiting = [e for e in events if e.get("event") == "claude unavailable"]
        planned = sum(max(0.0, (datetime.fromisoformat(e["detail"]["retry_at"])
                                - datetime.fromisoformat(e["time"])).total_seconds())
                      for e in waiting if (e.get("detail") or {}).get("retry_at"))
        yield "ul", [f"Job crashes: {names['crashed'] + names['failed']}",
                     f"Restarts (steps started again): {sum(n - 1 for n in started.values())}",
                     f"Waits for Claude: {len(waiting)}, planned waiting hours: {planned / 3600:.2f}"]
    old = {e.get("experiment") for e in before} - {None} - saved - seen
    listed = [f"{x.get('id')}: {x.get('outcome')}" for x in earlier]
    listed += [f"{name}: no saved outcome" for name in sorted(old)]
    if listed:
        yield "h3", "Before this run"
        yield "ul", listed


def rule_blocks(rules):
    yield "h2", "Scoring rule"
    yield "ul", [
        f"Each model forecasts {rules['horizon_days']} days in each of {len(rules['validation_windows'])} time windows "
        f"with {len(rules['seeds'])} seeds, and its main score {rules['main_metric']} is the total absolute error "
        "divided by total sales over days without stock-outs (lower is better).",
        "The gain is the current best's score minus the new model's score, averaged over all windows and seeds, and "
        "the noise is the square root of the variance across windows plus the variance across seeds.",
        "A model is promoted only if its gain is above zero and larger than the noise."]


def model_blocks(rules, state, shared, lessons, family, unsplit):
    yield "h2", "Models"
    rows = []
    for scope in rules["scopes"]:
        mine = [x for x in lessons if x.get("scope") == scope]
        base = baseline(rules, shared, lessons, scope)
        rows.append([scope, "stronger baseline", base["experiment"] if base else "none saved yet",
                     base and base.get("wape_clean"), None, None, None, *[None] * len(GROUPS)])
        scored = [x for x in mine if x.get("scores")]
        unknown = ["unknown"] if any(family(x.get("id")) == "unknown" for x in scored) else []
        for name in FAMILIES + unknown:
            found = [x for x in scored if family(x.get("id")) == name]
            if not found:
                rows.append([scope, f"best {name}", "none tried yet", *[None] * (4 + len(GROUPS))])
                continue
            best = min(found, key=lambda x: x["scores"]["mean"]["wape_clean"])
            volumes = read_json(state / "experiments" / best["id"] / "run" / "split.json")
            groups = [(volumes or {}).get("mean", {}).get(g, {}).get("wape_clean") for g in GROUPS]
            scores = best["scores"]
            rows.append([scope, f"best {name}", best["id"], scores["mean"]["wape_clean"], scores.get("gain"),
                         scores.get("noise"), best.get("outcome") == "promoted", *groups])
    yield "table", ["scope", "model", "experiment", "mean wape_clean", "gain", "noise", "promoted",
                    *[f"{g} volume wape_clean" for g in GROUPS]], rows
    yield "p", "Gain and noise are against the best at the time of judging. A dash means that nothing is saved."
    if unsplit:
        yield "p", f"The scores by sales volume could not be computed for {', '.join(unsplit)}."


def leak_blocks(leaks):
    if not leaks:
        return
    yield "h2", "Leak check"
    last = leaks[-1]
    result = ("the check rejected it" if last["event"] == "planted leak caught"
              else "the check did NOT reject it, so the run stopped before any experiment")
    yield "p", (f"On {local(last['time'])} an experiment that cheats on purpose was given to the leak check, "
                f"and {result}.")


def hidden_blocks(rules, shared, skip):
    yield "h2", "Hidden week"
    used = len(read_jsonl(shared / "verdicts" / "ledger.jsonl"))
    finals = final_verdicts(shared, skip)
    if not used and not finals:
        yield "p", "The hidden week is not used yet."
        return
    yield "p", f"Looks used: {used} of {rules['hidden']['max_looks']} allowed."
    if not finals:
        yield "p", "No hidden-week score is saved."
        return
    metrics = ["wape_clean", "wape_all", "bias_clean", "bias_all"]

    def simple(v):
        best = v.get("best_before") or {}
        return best.get("wape_clean") if best.get("experiment") in rules["baselines"] else "none saved"

    rows = {v["experiment"]: [v["experiment"], *[v["mean"].get(m) for m in metrics], simple(v)] for v in finals}
    yield "table", ["experiment", *metrics, "baseline wape_clean"], list(rows.values())


def lesson_blocks(state, lessons, family):
    yield "h2", "What failed and why"
    failed = [f"{x.get('id')} ({x.get('scope')}, {x.get('outcome')}): {short(x.get('cause'))}"
              for x in lessons if x.get("outcome") in ("failed", "rejected")]
    yield ("ul", failed) if failed else ("p", "No failed or rejected experiment is saved.")
    yield "h2", "Lessons"
    if not lessons:
        yield "p", "No lesson is saved yet."
    for x in lessons:
        yield "h3", f"{x.get('id')}: {x.get('outcome')}"
        written = read_json(state / "experiments" / str(x.get("id")) / "write_code.json") or {}
        yield "ul", [f"Scope: {x.get('scope')}, family: {family(x.get('id'))}", f"Idea: {x.get('idea')}",
                     *([f"Code: {written['source']}"] if written.get("source") else []),
                     f"Cause: {short(x.get('cause'))}", f"Retest when: {x.get('retest_when')}"]


def finding_blocks(state, lessons):
    yield "h2", "Findings about the shops"
    cards = read_json(state / "findings.json")
    if not cards:
        yield "p", "No findings are saved yet."
        return
    for card in cards:
        yield "h3", card["question"]
        yield "p", f"Verdict: {card['verdict']}"
        yield "p", f"Idea: {card['idea']}"
        keys = list(dict.fromkeys([*card["evidence"], *card["holdout"]]))
        yield "table", ["number", "found on", "tested on"], [
            [k.replace("_", " "), card["evidence"].get(k), card["holdout"].get(k)] for k in keys]
        yield "p", f"Test: {card['experiment']}"
        yield "p", f"Caution: {card['caution']}"
        rows = [[x.get("id"), x.get("scope"), x.get("idea"), ((x.get("scores") or {}).get("mean") or {}).get("wape_clean"),
                 (x.get("scores") or {}).get("gain"), x.get("outcome") == "promoted"]
                for x in lessons if x.get("finding") == card["id"]]
        if rows:
            yield "table", ["experiment", "scope", "idea", "mean wape_clean", "gain", "promoted"], rows
        else:
            yield "p", "No experiment used this finding yet."


def quality_blocks(state, skip):
    yield "h2", "SonarQube"
    paths = [p for p in sorted(state.glob("experiments/*/code_quality.json")) if p.parent.name not in skip]
    if not paths:
        yield "p", "No code_quality.json is saved yet."
    for path in paths:
        yield "h3", path.parent.name
        yield "pre", path.read_text(errors="replace")


def limit_blocks(rules):
    owner, name = rules["dataset"]["name"].split("/")
    yield "h2", "Limits"
    yield "ul", [
        "The dataset is public, so renaming IDs lowers but does not remove the risk that a model knows it.",
        f"Data: {name} by {owner}, {rules['dataset']['license']}.",
        "Findings are associations in past data and never proof of cause.",
        "A few months of data cannot show yearly patterns. Sales are normalised units, not items or money.",
        "Sample results are not full results."]


def write_splits(state):
    """Scores by sales volume for every finished run that has none. Returns the experiments where that failed."""
    failed = []
    for run in sorted(state.glob("experiments/*/run")):
        if (run / "run.json").exists() and not (run / "split.json").exists():
            try:
                done = split(run) == 0
            except Exception:  # whatever is wrong with one run, the report is still written
                done = False
            if not done:
                failed.append(run.parent.name)
    return failed


def blocks(shared, state, unsplit):
    rules = json.loads((ROOT / "rules.json").read_text())
    events = read_jsonl(state / "events.jsonl")
    lessons = read_jsonl(state / "lessons.jsonl")
    leaks = [e for e in events if planted(e) and str(e.get("event")).startswith("planted leak")]
    tests = [("events.jsonl", e) for e in events if planted(e) and e not in leaks]
    tests += [("lessons.jsonl", x) for x in lessons if planted(x)]
    skip = {x.get("id") for x in lessons if planted(x)}
    events = [e for e in events if not planted(e) and e.get("experiment") not in skip]
    lessons = [x for x in lessons if not planted(x) and x.get("id") not in skip]

    def family(name):  # the same for an experiment and its full copy
        original = str(name).removesuffix("-full")
        for one in (original, f"{original}-full"):
            folder = state / "experiments" / one
            cards = [*(x for x in lessons if x.get("id") == one), read_json(folder / "code" / "card.json"),
                     (read_json(folder / "propose.json") or {}).get("card")]
            if found := next((c["family"] for c in cards if c and c.get("family")), None):
                return found
        return "unknown"

    yield "h1", "Dawnproof report"
    yield from summary_blocks(rules, shared, state, events, lessons, skip)
    yield from run_blocks(events, lessons)
    yield from rule_blocks(rules)
    yield from leak_blocks(leaks)
    yield from model_blocks(rules, state, shared, lessons, family, [x for x in unsplit if x not in skip])
    yield from hidden_blocks(rules, shared, skip)
    yield from lesson_blocks(state, lessons, family)
    yield from finding_blocks(state, lessons)
    yield from quality_blocks(state, skip)
    if tests:
        yield "h2", "Planted tests"
        yield "p", "These lines were planted on purpose and are left out of all counts and tables."
        yield "ul", [f"Planted test in {source}: {json.dumps(row)}" for source, row in tests]
    yield from limit_blocks(rules)


def markdown(parts):
    def text(value):  # one line, no HTML, no links or images
        return re.sub(r"([\\`*_\[\]|#~])", r"\\\1", html.escape(" ".join(show(value).split()), quote=False))

    def row(cells):
        return "| " + " | ".join(map(text, cells)) + " |"

    out = []
    for kind, *content in parts:
        if kind[0] == "h":
            out.append(f"{'#' * int(kind[1])} {text(content[0])}")
        elif kind == "p":
            out.append(text(content[0]))
        elif kind == "ul":
            out.append("\n".join(f"- {text(item)}" for item in content[0]))
        elif kind == "pre":
            out.append("\n".join(f"    {line}" for line in content[0].splitlines()))
        else:
            header, rows = content
            out.append("\n".join([row(header), "|" + " --- |" * len(header), *map(row, rows)]))
    return "\n\n".join(out) + "\n"


def web(parts):
    def text(value):
        return html.escape(show(value))

    def row(cells, tag):
        return "<tr>" + "".join(f"<{tag}>{text(c)}</{tag}>" for c in cells) + "</tr>"

    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8">',
           '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
           '<meta name="viewport" content="width=device-width,initial-scale=1">',
           f"<title>Dawnproof report</title><style>{CSS}</style></head><body>"]
    for kind, *content in parts:
        if kind == "ul":
            out.append("<ul>" + "".join(f"<li>{text(i)}</li>" for i in content[0]) + "</ul>")
        elif kind == "table":
            header, rows = content
            out.append(f"<div><table>{row(header, 'th')}{''.join(row(r, 'td') for r in rows)}</table></div>")
        else:
            out.append(f"<{kind}>{text(content[0])}</{kind}>")
    return "\n".join([*out, "</body></html>\n"])


def build(shared, state):
    parts = list(blocks(shared, state, write_splits(state)))
    out = state / "report"
    out.mkdir(parents=True, exist_ok=True)
    for name, render in (("report.md", markdown), ("report.html", web)):
        (out / f"{name}.tmp").write_text(render(parts))
        os.replace(out / f"{name}.tmp", out / name)
