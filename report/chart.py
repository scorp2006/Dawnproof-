"""The scores of one run as an SVG: one panel per scope, because their scores must never be compared."""
import html
from datetime import datetime, timedelta

WIDTH, PANEL, LEFT, RIGHT, TOP, HIGH, CHAR = 900, 320, 62, 778, 62, 210, 8.8
# Used by the page's own style and, with their colours, by the file.
STYLE = """svg.chart{font:16px system-ui,sans-serif;fill:var(--ink)}
.chart .grid{stroke:var(--ink);opacity:.15}.chart .best{fill:none;stroke:var(--sun);stroke-width:3}
.chart .won{fill:var(--ink)}.chart .lost{fill:var(--back);stroke:var(--ink);stroke-width:1.5}
.chart .head{font-weight:600}"""
COLOURS = """:root{color-scheme:light dark;--ink:#1c2330;--back:#fbfaf7;--sun:#c98a0c}
@media (prefers-color-scheme:dark){:root{--ink:#e8eaf0;--back:#10141f;--sun:#f2b632}}
.back{fill:var(--back)}"""


def step_of(span, steps):
    return next((s for s in steps if span / s <= 5), steps[-1])


def y_ticks(low, high):
    step = step_of(high - low, [m * 10.0 ** e for e in range(-4, 3) for m in (1, 2, 5)])
    digits = next(d for d in range(6) if abs(step - round(step, d)) < 1e-9)
    value = -(-low // step) * step
    while value <= high + 1e-9:
        yield value, f"{value:.{digits}f}"
        value += step


def x_ticks(start, end):
    """Round local clock times, at most about six."""
    hours = step_of((end - start).total_seconds() / 3600, [1 / 12, 1 / 4, 1 / 2, 1, 2, 3, 4, 6, 12, 24])
    step = timedelta(hours=hours)
    midnight = start.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    tick = midnight + -(-(start.replace(tzinfo=None) - midnight) // step) * step
    while (moment := tick.astimezone()) <= end:
        yield moment, f"{moment:%H:%M}"
        tick += step


def place(text, x, y, taken, top, won):
    """The first free spot beside a dot, then further and further above and below it."""
    width = CHAR * len(text)
    spots = [(9, 5), (-9 - width, 5), (-width / 2, -11), (-width / 2, 23)]
    if won:  # the best-so-far line comes from above and leaves to the right
        spots = [(-9 - width, 5), (-width / 2, 23), (9, -11)]
    spots += [(dx, sign * n * 17 + 5) for n in range(1, 12) for sign in (-1, 1) for dx in (9, -9 - width)]
    for dx, dy in spots:
        box = (x + dx, y + dy - 12, x + dx + width, y + dy + 3)
        inside = box[0] >= LEFT and box[2] <= RIGHT and box[1] >= top and box[3] <= top + HIGH
        if inside and not any(box[0] < b[2] and b[0] < box[2] and box[1] < b[3] and b[1] < box[3] for b in taken):
            taken.append(box)
            return box[0], y + dy
    return None


def panel(at, scope, points, before, baseline, start, end):
    name = "Sample data" if scope == "sample" else "Full data"
    top = at + TOP
    out = [f'<text class="head" x="0" y="{at + 20}">{name}: error score (wape_clean), lower is better</text>']
    if baseline is not None:
        out.append(f'<text x="0" y="{at + 42}">Simple forecast: {baseline:.4f} (not drawn)</text>')
    if not points:
        word = "sample" if scope == "sample" else "full-data"
        return out + [f'<text x="{LEFT}" y="{top + 40}">No {word} result in this run</text>']
    values = [p["wape"] for p in points] + ([before] if before is not None and before != baseline else [])
    margin = (max(values) - min(values)) * 0.08 or max(values) * 0.02 or 0.01
    low, high = min(values) - margin, max(values) + margin
    seconds = (end - start).total_seconds() or 1

    def x(moment):
        return round(LEFT + (RIGHT - LEFT) * min(1, max(0, (moment - start).total_seconds() / seconds)), 1)

    def y(value):  # what lies outside is drawn at the edge
        return round(top + HIGH * min(1, max(0, (high - value) / (high - low))), 1)

    for value, label in y_ticks(low, high):
        out.append(f'<line class="grid" x1="{LEFT}" x2="{RIGHT}" y1="{y(value)}" y2="{y(value)}"/>'
                   f'<text x="{LEFT - 8}" y="{y(value) + 5}" text-anchor="end">{label}</text>')
    for moment, label in x_ticks(start, end):
        out.append(f'<line class="grid" x1="{x(moment)}" x2="{x(moment)}" y1="{top}" y2="{top + HIGH}"/>'
                   f'<text x="{x(moment)}" y="{top + HIGH + 22}" text-anchor="middle">{label}</text>')
    best, path = before, "" if before is None else f"M{LEFT} {y(before)}"
    for p in points:
        if p["won"]:
            path += f"H{x(p['time'])}V{y(p['wape'])}" if path else f"M{x(p['time'])} {y(p['wape'])}"
            best = p["wape"]
    if path:
        out.append(f'<path class="best" d="{path}H{RIGHT}"/>'
                   f'<text x="{RIGHT + 6}" y="{y(best) - 2}">best that</text>'
                   f'<text x="{RIGHT + 6}" y="{y(best) + 16}">passed the test</text>')
    taken = [(x(p["time"]) - 5, y(p["wape"]) - 5, x(p["time"]) + 5, y(p["wape"]) + 5) for p in points]
    for p in points:
        kind, word = ("won", "promoted") if p["won"] else ("lost", "not better")
        out.append(f'<circle class="{kind}" cx="{x(p["time"])}" cy="{y(p["wape"])}" r="5">'
                   f'<title>{html.escape(p["id"])}: {p["wape"]:.4f}, {word}</title></circle>')
    worst = max((p for p in points if not p["won"]), key=lambda p: p["wape"], default=None)
    for p in [p for p in points if p["won"]] + ([worst] if worst else []):
        if spot := place(p["id"], x(p["time"]), y(p["wape"]), taken, top, p["won"]):
            out.append(f'<text x="{spot[0]:.1f}" y="{spot[1]:.1f}">{html.escape(p["id"])}</text>')
    return out


def chart(panels, start, end, standalone):
    """panels: (scope, points in time order, best score before the run, simple forecast score)."""
    start, end = start or datetime.now().astimezone(), end or datetime.now().astimezone()
    height = PANEL * len(panels) + 34
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="0 0 {WIDTH} {height}" role="img" '
           'aria-labelledby="chart-title chart-desc">',
           '<title id="chart-title">Scores of the experiments in this run</title>',
           '<desc id="chart-desc">Sample data and full data in separate panels, over local time. Lower is better. '
           'Filled dots were promoted, hollow dots were not better. The line is the best score that passed the test.</desc>']
    if standalone:
        out += [f"<style>{COLOURS}{STYLE}</style>", f'<rect class="back" width="{WIDTH}" height="{height}"/>']
    for i, one in enumerate(panels):
        out += panel(i * PANEL, *one, start, end)
    out.append(f'<text x="0" y="{height - 30}">Filled dot: passed the test. Hollow dot: did not. '
               'Across: local time.</text>'
               f'<text x="0" y="{height - 8}">A hollow dot below the line had a better average, but its gain was '
               'too small to trust.</text>')
    return "\n".join([*out, "</svg>\n"])
