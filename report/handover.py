"""The short handover, and the build of every saved file."""
import os
import re
from collections import Counter
from datetime import datetime, timedelta

from . import downloads
from .build import baseline, details, final_verdicts, load, period, read_json, read_jsonl, restarts, short, write_splits
from .chart import chart
from .page import markdown, web

NOISE = "noise (how much a score moves by chance from week to week and run to run)"
STEPS = {"propose": "planning", "write_code": "writing code", "check": "checking", "train": "training"}


def plural(count, word, many=None):
    return f"{count} {word if count == 1 else many or word + 's'}"


def cut(idea):
    """The first sentence, at most 200 characters."""
    first = re.split(r"(?<=[.!?])\s+(?=[A-Z])", " ".join(str(idea or "No idea is saved.").split()))[0]
    return first if len(first) <= 200 else first[:197].rsplit(" ", 1)[0] + "..."


def when(value):
    return datetime.fromisoformat(value).astimezone()


def number(lesson, key):
    value = (lesson.get("scores") or {}).get(key)
    return value.get("wape_clean") if key == "mean" and value else value


def named(items, most=5):
    more = f" and {len(items) - most} more" if len(items) > most else ""
    return ", ".join(items[:most]) + more


class Run:
    """What the handover is about: the last run period and what is saved now."""

    def __init__(self, data):
        self.data = data
        self.before, self.events = period(data.events)
        times = [when(e["time"]) for e in self.events]
        self.start, self.end = (min(times), max(times)) if times else (None, None)
        self.lessons = [x for x in data.lessons
                        if not (self.start and x.get("time") and when(x["time"]) < self.start)]
        best = read_json(data.shared / "verdicts" / "best_full.json") or {}
        self.best = best if best.get("experiment") not in data.skip else {}
        name = self.best.get("experiment")
        self.model = name if name and name not in data.rules["baselines"] else None
        self.won = next((x for x in data.lessons if x.get("id") == name), {})
        self.base = baseline(data.rules, data.shared, data.lessons, "full")
        self.finals = final_verdicts(data.shared, data.skip)
        self.hidden = next((v for v in self.finals if v["experiment"] == self.model), None)
        gain, noise = number(self.won, "gain"), number(self.won, "noise")
        self.close = (gain, noise) if None not in (gain, noise) and gain < 1.25 * noise else None
        self.explained = False

    def noise(self):
        first, self.explained = not self.explained, True
        return NOISE if first else "noise"

    def idea(self):
        folder = self.data.state / "experiments" / str(self.model)
        card = read_json(folder / "code" / "card.json") or (read_json(folder / "propose.json") or {}).get("card")
        return (card or {}).get("idea") or self.won.get("idea") or "No idea is saved."

    def greeting(self):
        """Opens the handover: how many experiments, how many won, and why the others did not."""
        hours = int((self.end - self.start).total_seconds() // 3600) + 1
        dark = sum((self.start + timedelta(hours=h)).hour in (22, 23, 0, 1, 2, 3, 4, 5) for h in range(hours))
        hello = "Good morning. While you slept, I" if 2 * dark > hours else "Hello. During this run I"
        done = [x for x in self.lessons if x.get("outcome")]
        kinds = Counter("small" if x["outcome"] == "not better" and (number(x, "gain") or 0) > 0 else x["outcome"]
                        for x in done)
        won, rest = kinds["promoted"], len(done) - kinds["promoted"]
        text = f"{hello} finished {plural(len(done), 'experiment')}. {won or 'None'} beat the best so far."
        why = [f"{count} {words}" for count, words in (
            (kinds["not better"], "scored worse"),
            (kinds["small"], "did a little better, but the gain was too small to trust"),
            (kinds["failed"] + kinds["rejected"], "failed or broke the rules")) if count]
        return text + (f" The other {rest} did not: {', and '.join(why)}." if won and rest else
                       f" Here is why: {', and '.join(why)}." if rest else "")

    def again(self):
        """What was tried again, in words. A crashed attempt may have been started in an earlier run."""
        crashed = [e for e in self.events if e.get("event") == "crashed"]
        for e in crashed[:3]:
            def same(x, name, e=e):
                return (x.get("event") == name and x.get("experiment") == e.get("experiment")
                        and x.get("step") == e.get("step") and x["time"] >= e["time"])
            who = {"write_code": "Tirion's session", "propose": "Claude's planning"}.get(
                e.get("step"), f"The {STEPS.get(e.get('step'), 'job')} job")
            old = (e.get("detail") or {}).get("attempt")
            here = any(x.get("event") == "launching" and x.get("experiment") == e.get("experiment")
                       and x.get("step") == e.get("step") and (x.get("detail") or {}).get("attempt") == old
                       for x in self.events)
            begun = "" if here or not old else ", which an earlier run had started,"
            ending = ("and that worked" if any(same(x, "done") for x in self.events) else
                      "but it failed for good" if any(same(x, "failed") for x in self.events) else
                      "and that is not finished yet")
            yield (f"{who} for {e.get('experiment')}{begun} ended early. The engine tried again by itself, {ending}.")
        if len(crashed) > 3:
            yield f"{len(crashed) - 3} more jobs ended early and were tried again."
        if stopped := restarts(self.events) - len(crashed):
            yield f"The engine started {plural(stopped, 'step')} again after a stop."

    def headline(self):
        count = f"{self.data.rules['scopes']['full']:,}"
        score, base = self.best.get("wape_clean"), self.base and self.base.get("wape_clean")
        if score is None:
            yield "lead", "No full-data result is saved yet."
            return
        if not self.model:
            yield "lead", (f"No model has beaten the simple forecast on all {count} shop-and-product pairs yet. "
                           f"Its error score is {score:.4f} (lower is better).")
        elif base:
            yield "lead", (f"Our best model makes about {100 * (1 - score / base):.0f}% less error "
                           f"than the simple forecast ({score:.4f} against {base:.4f}, lower is better, on all "
                           f"{count} shop-and-product pairs).")
        else:
            yield "lead", (f"Our best model has an error score of {score:.4f} on all {count} "
                           "shop-and-product pairs. No simple forecast score is saved to compare with.")
        if not any(x.get("scope") == "full" and x.get("outcome") == "promoted" for x in self.lessons):
            yield "p", "This run did not improve the best full model."
        if not self.model:
            return
        if self.hidden:
            yield "p", (f"On the hidden week, which chose no model, its error score was "
                        f"{self.hidden['mean']['wape_clean']:.4f}.")
        if self.close:
            yield "p", f"A close call: it gained {self.close[0]:.4f}, and {self.noise()} was {self.close[1]:.4f}."

    def happened(self):
        yield "h2", "What happened"
        if not self.events:
            yield "p", "No run has been recorded yet."
            return
        scored = [x for x in self.lessons if x.get("scores")]
        won = Counter(x.get("scope") for x in scored if x.get("outcome") == "promoted")
        # The cheat is planted before the loop starts, so it is looked for after the earlier runs' last event.
        since = max((when(e["time"]) for e in self.before), default=None)
        leaks = [e for e in self.data.leaks if (not since or when(e["time"]) > since) and when(e["time"]) <= self.end]
        cheat = ("No test with a planted cheat is saved for this run." if not leaks else
                 "A planted cheating experiment was caught before the start."
                 if leaks[-1]["event"] == "planted leak caught" else
                 "A planted cheating experiment was NOT caught.")
        lines = [f"The run covers {(self.end - self.start).total_seconds() / 3600:.1f} hours.",
                 f"{plural(len(scored), 'experiment')} got a result. {won['sample']} won on the sample data and "
                 f"{won['full']} on the full data.",
                 *(list(self.again()) or ["No step had to be started again after a stop or crash."]), cheat]
        if not (self.data.state / "heartbeat.log").is_file():
            lines.append("No heartbeat log is saved, so silent pauses cannot be checked.")
        yield "ul", lines

    def silence(self):
        """The longest time between two heartbeats of this run."""
        try:
            lines = (self.data.state / "heartbeat.log").read_text(errors="replace").splitlines()
        except OSError:
            return 0
        beats = sorted(int(first) for line in lines if (first := line.split(" ")[0]).isdigit()
                       and self.start.timestamp() <= int(first) <= self.end.timestamp())
        return max((b - a for a, b in zip(beats, beats[1:])), default=0)

    def cause(self):
        last = [e for e in self.events if e.get("event") in ("crashed", "failed")][-1]
        return cut(short((last.get("detail") or {}).get("cause"))).rstrip(".") + "."

    def running(self):
        """True while the loop of this run has not said that it finished."""
        loop = [e.get("event") for e in self.events if e.get("step") == "loop" and e.get("event") in ("started", "finished")]
        return bool(loop) and loop[-1] == "started"

    def wrong(self):
        yield "h2", "What went wrong"
        failed = [x for x in self.lessons if x.get("outcome") in ("failed", "rejected")]
        crashed = Counter(e.get("step") for e in self.events if e.get("event") in ("crashed", "failed"))
        waits = sum(e.get("event") == "claude unavailable" for e in self.events)
        gap = self.silence() if self.events else 0
        lines = []
        for x in failed[:5]:
            cause = short(x.get("cause"))
            cause = cause if len(cause) <= 120 else cause[:117] + "..."
            lines.append(f"{x.get('id')} ({x.get('scope')}) {'failed' if x['outcome'] == 'failed' else 'was rejected'}"
                         f": {cause}")
        if len(failed) > 5:
            lines.append(f"{len(failed) - 5} more failed or were rejected.")
        if crashed:
            steps = ", ".join(f"{n} while {STEPS.get(step, step)}" for step, n in crashed.most_common())
            lines.append(f"Job attempts that crashed: {steps}. The last cause saved: {self.cause()}")
        if waits:
            lines.append(f"The run had to wait for Claude {plural(waits, 'time')}.")
        if gap > 60:
            lines.append(f"The longest silence in the heartbeat log was {gap / 60:.0f} minutes.")
        if not (failed or crashed or waits or gap > 60):
            yield "p", "No experiment failed or was rejected, and no job crashed."
        scored = [x for x in self.lessons if x.get("scores")]
        lost = [x for x in scored if x.get("outcome") == "not better"]
        if lost:
            words = f"{len(lost)} of {plural(len(scored), 'result')} did not beat the best of their time."
            # Sample and full scores are never compared: the worst is picked among one kind only.
            for scope, kind in (("sample", "sample"), ("full", "full-data")):
                found = [x for x in lost if x.get("scope") == scope and number(x, "mean") is not None]
                if found:
                    worst = max(found, key=lambda x: number(x, "mean"))
                    words += (f" The weakest {kind} one was {worst.get('id')}, score {number(worst, 'mean'):.4f}: "
                              f"{cut(worst.get('idea'))}")
                    break
            lines.append(words)
        if lines:
            yield "ul", lines

    def attention(self):
        items = []
        if self.model and self.close:
            items.append(f"The best full model won by a close call: a gain of {self.close[0]:.4f} with "
                         f"{self.noise()} of {self.close[1]:.4f}.")
        score = self.best.get("wape_clean")
        lower = [x for x in self.data.lessons if score is not None and x.get("scope") == "full"
                 and x.get("outcome") == "not better" and (number(x, "mean") or score) < score]
        if lower:
            other = min(lower, key=lambda x: number(x, "mean"))
            items.append(f"{other.get('id')} has a lower (better) average score than the best model, "
                         f"{number(other, 'mean'):.4f} against {score:.4f}, but was not promoted: its gain did not "
                         f"beat the {self.noise()}.")
        if self.model:
            items += self.bias()
        used = len(read_jsonl(self.data.shared / "verdicts" / "ledger.jsonl"))
        if used:
            items.append(f"The hidden week has been looked at {used} of "
                         f"{self.data.rules['hidden']['max_looks']} allowed times.")
        if self.model and not self.hidden:
            items.append(f"The current best full model, {self.model}, has no score for the hidden week.")
        if any((read_json(p) or {}).get("status") == "not run" and p.parent.name not in self.data.skip
               for p in self.data.state.glob("experiments/*/code_quality.json")):
            items.append("SonarQube did not check the experiments' code. Only the leak check did.")
        yield "h2", "Needs your attention"
        yield ("ul", items[:5]) if items else ("p", "Nothing needs your attention.")

    def bias(self):
        scores = self.best.get("scores") or {}
        windows = {w: [s["bias_clean"] for cell, s in scores.items() if cell.startswith(f"{w}_")]
                   for w in self.data.rules["validation_windows"]}
        windows = {w: sum(v) / len(v) for w, v in windows.items() if v}
        if not windows:
            return []
        mean = sum(windows.values()) / len(windows)
        if abs(mean) <= 0.03:
            return []

        def words(value):
            return f"{100 * abs(value):.0f}% too {'much' if value > 0 else 'little'}"

        text = f"The best full model forecasts about {words(mean)} on days without stock-outs."
        worst = max(windows, key=lambda w: abs(windows[w]))
        if abs(windows[worst]) > 2 * abs(mean):
            start = self.data.rules["validation_windows"][worst]
            text += f" The worst was the week from {start}: about {words(windows[worst])}."
        return [text]

    def next(self):
        items = []
        near = [x for x in self.lessons if x.get("outcome") == "not better"
                and 0 < (number(x, "gain") or 0) <= (number(x, "noise") or 0)]
        near.sort(key=lambda x: number(x, "gain") / number(x, "noise"), reverse=True)
        for x in near[:2]:
            items.append(f"Test {x.get('id')} ({x.get('scope')}) with more random starts (seeds): it gained "
                         f"{number(x, 'gain'):.4f}, not above the {self.noise()} of {number(x, 'noise'):.4f}. Idea: {cut(x.get('idea'))}")
        saved = {x.get("id") for x in self.data.lessons}
        waiting = [folder.name for folder in sorted(self.data.state.glob("experiments/*"))
                   if folder.name not in saved | self.data.skip and not (folder / "train.json").exists()
                   and (read_json(folder / "code_quality.json") or {}).get("status") not in (None, "skipped")]
        if waiting:
            items.append(f"Train what is already prepared: {named(waiting)}.")
        held = [c for c in read_json(self.data.state / "findings.json") or [] if c.get("verdict") == "held"]
        if held:
            used = Counter(x.get("finding") for x in self.data.lessons)
            card = min(held, key=lambda c: used[c["id"]])
            items.append(f"Build on a finding that held, used by {plural(used[card['id']], 'experiment')} so far: "
                         f"{cut(card['idea'])}")
        full = {x.get("id") for x in self.data.lessons if x.get("scores")}
        winners = [str(x.get("id")) for x in self.data.lessons if x.get("scope") == "sample"
                   and x.get("outcome") == "promoted" and f"{x.get('id')}-full" not in full]
        if winners:
            items.append(f"These won on the sample but have no full result: {named(winners)}.")
        yield "h2", "Try next"
        yield ("ul", items[:4]) if items else ("p", "The saved data suggests no next step.")

    def panels(self):
        for scope in self.data.rules["scopes"]:
            mine = [x for x in self.lessons if x.get("scope") == scope]
            points = sorted(({"time": when(x["time"]), "wape": number(x, "mean"), "id": str(x.get("id")),
                              "won": x.get("outcome") == "promoted"}
                             for x in mine if x.get("time") and number(x, "mean") is not None),
                            key=lambda p: p["time"])
            before = next((b for x in mine if (b := number(x, "best_before"))), {})
            base = baseline(self.data.rules, self.data.shared, self.data.lessons, scope)
            yield scope, points, before.get("wape_clean"), base and base.get("wape_clean")

    def blocks(self, picture, files):
        yield "h1", "Morning report"
        if self.start:
            end = f"{self.end:%H:%M}" if self.end.date() == self.start.date() else f"{self.end:%Y-%m-%d %H:%M}"
            yield "sub", f"{self.start:%Y-%m-%d}, this run: from {self.start:%H:%M} to {end} {self.end:%Z}."
            if self.running():
                yield "p", "This run had not finished when this report was made, so the numbers can still change."
            if any(x.get("outcome") for x in self.lessons):
                yield "p", self.greeting()
        yield from self.headline()
        if self.model:
            yield "sub", f"In the log this model is called {self.model}. Its idea is on the details page."
        yield from self.happened()
        yield "chart", picture
        yield from self.wrong()
        yield from self.attention()
        yield from self.next()
        yield "h2", "Downloads"
        if files:
            yield "p", f"For {self.model}:"
            yield "files", [(name, downloads.WHAT[name], count) for name, count in files.items()]
        else:
            yield "p", "There is nothing to download yet: no full model has been promoted."
        yield "link", "All the details", "details"


def build(shared, state):
    unsplit = write_splits(state)
    data = load(shared, state)
    out = state / "report"
    out.mkdir(parents=True, exist_ok=True)
    run = Run(data)
    safe = run.model if run.model and re.fullmatch(r"[a-z0-9][a-z0-9-]*", str(run.model)) else None
    files = downloads.make(data.rules, state, out / "downloads", safe)
    panels = list(run.panels())
    parts = list(run.blocks(chart(panels, run.start, run.end, False), files))
    long = list(details(data, unsplit))
    if run.model:
        first = next(i for i, block in enumerate(long) if block[0] == "h2")
        long[first:first] = [("h2", "The best full model"), ("p", f"{run.model}: {run.idea()}")]
    for name, text in (("scores.svg", chart(panels, run.start, run.end, True)),
                       ("details.md", markdown(long)), ("details.html", web(long, "Dawnproof details")),
                       ("report.md", markdown(parts)), ("report.html", web(parts, "Morning report"))):
        (out / f"{name}.tmp").write_text(text)
        os.replace(out / f"{name}.tmp", out / name)
