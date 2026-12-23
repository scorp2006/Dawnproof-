"""Turns one list of blocks into Markdown or into a page that runs no script and loads nothing."""
import html
import re

from .chart import STYLE

CSS = """:root{color-scheme:light dark;--ink:#1c2330;--back:#fbfaf7;--quiet:#4d5667;--rule:#c9ccd3;--link:#14489c;
--sun:#c98a0c}
@media (prefers-color-scheme:dark){:root{--ink:#e8eaf0;--back:#10141f;--quiet:#aeb6c8;--rule:#3a4256;--link:#9cc2ff;
--sun:#f2b632}}
body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:auto;padding:0 1rem 2rem;background:var(--back);
color:var(--ink);overflow-wrap:break-word;border-top:.4rem solid var(--sun)}
h1{margin:1.2rem 0 0;font-size:2rem}h2{margin:1.8rem 0 .5rem;font-size:1.2rem;border-bottom:2px solid var(--sun)}
h3{font-size:1rem}a{color:var(--link)}li{margin:.3rem 0}ul{padding-left:1.2rem}
.sub{color:var(--quiet);margin:0}.lead{font-size:1.3rem;line-height:1.4;font-weight:600}
div{overflow-x:auto}table{border-collapse:collapse}td,th{border-bottom:1px solid var(--rule);padding:.3rem .5rem;
text-align:left;overflow-wrap:normal}
figure{margin:1rem 0;overflow-x:auto}svg.chart{width:100%;min-width:36rem;height:auto}
@media print{:root{--ink:#000;--back:#fff;--quiet:#333;--rule:#999;--link:#000;--sun:#c98a0c}
body{font-size:10.5pt;max-width:none;padding:0}h2{break-after:avoid;margin-top:1rem}figure,li{break-inside:avoid}
svg.chart{min-width:0}}
""" + STYLE


def show(value):
    if value is None:
        return "—"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return f"{value:.4f}" if isinstance(value, float) else str(value)


def size(count):
    return f"{count / 1e6:.1f} MB" if count >= 1e6 else f"{max(1, round(count / 1e3))} KB"


def markdown(parts):
    def text(value):  # one line, no HTML, no links or images
        return re.sub(r"([\\`*_\[\]|#~])", r"\\\1", html.escape(" ".join(show(value).split()), quote=False))

    def row(cells):
        return "| " + " | ".join(map(text, cells)) + " |"

    out = []
    for kind, *content in parts:
        if kind[0] == "h":
            out.append(f"{'#' * int(kind[1])} {text(content[0])}")
        elif kind in ("p", "sub", "lead"):
            out.append(text(content[0]))
        elif kind == "ul":
            out.append("\n".join(f"- {text(item)}" for item in content[0]))
        elif kind == "link":  # the words and the file are our own
            out.append(f"[{content[0]}]({content[1]}.md)")
        elif kind == "chart":
            out.append("![Chart of the scores in this run](scores.svg)")
        elif kind == "files":  # no links: these files are in another folder
            out.append("\n".join(f"- {text(line(name, what, count))}" for name, what, count in content[0]))
        else:
            header, rows = content
            out.append("\n".join([row(header), "|" + " --- |" * len(header), *map(row, rows)]))
    return "\n\n".join(out) + "\n"


def line(name, what, count):
    return f"{name} could not be made." if count is None else f"{name} ({size(count)}): {what}."


def web(parts, title):
    def text(value):
        return html.escape(show(value))

    def row(cells, tag):
        return "<tr>" + "".join(f"<{tag}>{text(c)}</{tag}>" for c in cells) + "</tr>"

    def file(name, what, count):
        words = text(line(name, what, count))
        return words if count is None else f'<a href="downloads/{name}">{name}</a>{words.removeprefix(name)}'

    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8">',
           '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
           '<meta name="viewport" content="width=device-width,initial-scale=1">',
           f"<title>{title}</title><style>{CSS}</style></head><body>"]
    for kind, *content in parts:
        if kind == "ul":
            out.append("<ul>" + "".join(f"<li>{text(i)}</li>" for i in content[0]) + "</ul>")
        elif kind == "files":
            out.append("<ul>" + "".join(f"<li>{file(*i)}</li>" for i in content[0]) + "</ul>")
        elif kind == "table":
            header, rows = content
            out.append(f"<div><table>{row(header, 'th')}{''.join(row(r, 'td') for r in rows)}</table></div>")
        elif kind == "link":
            out.append(f'<p><a href="{content[1]}.html">{content[0]}</a></p>')
        elif kind == "chart":  # already escaped where it is drawn
            out.append(f"<figure>{content[0]}</figure>")
        elif kind in ("sub", "lead"):
            out.append(f'<p class="{kind}">{text(content[0])}</p>')
        else:
            out.append(f"<{kind}>{text(content[0])}</{kind}>")
    return "\n".join([*out, "</body></html>\n"])
