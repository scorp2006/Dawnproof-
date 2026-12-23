"""The files to take away for the best full model. Only its validation windows are read, never the hidden week."""
import gzip
import json
import os
import zipfile

import pandas as pd

WHAT = {
    "predictions.csv.gz": "its forecasts for the three test weeks",
    "model.zip": "the code, the judge's verdict and the training checkpoint of one week",
    "notebook.ipynb": "a notebook that checks the score for you",
}
CHECKPOINTS = (".pt", ".txt", ".npz", ".joblib", ".pkl", ".json")

README = """Experiment {id}

experiment.py defines fit_predict(history, future, seed, workdir):
  history  pandas DataFrame with the columns {history}, only days before the forecast week
  future   pandas DataFrame with the columns {future}, the 7 forecast days
  seed     an integer
  workdir  a pathlib.Path where checkpoints are saved
It returns one forecast per row of future, in the same order.

checkpoints/ holds what the training saved for one week and one seed only: window {window} (starting {start}),
seed {seed}. {found}
Without a checkpoint file the model has to be trained again.

card.json describes the idea. verdict.json is the judge's verdict.
Data: {data}, licence {licence}.
"""

NOTEBOOK = [
    "# Check the score yourself\n\nThis is experiment `{id}`. Keep `predictions.csv.gz` in the same folder as "
    "this notebook and run the cells from top to bottom. Change the path below if your sales file is elsewhere.",
    'HISTORY = "/srv/dawnproof/visible/history.parquet"  # the sales that everyone may see\n'
    "WINDOWS = {windows}\nSEEDS = {seeds}\nJUDGE = {judge}  # wape_clean as the judge saved it",
    "Read the forecasts and put the real sales beside them.",
    "import numpy as np\nimport pandas as pd\n\n"
    'forecasts = pd.read_csv("predictions.csv.gz")\n'
    'sales = pd.read_parquet(HISTORY, columns=["series", "date", "sales", "stockout_hours"])\n'
    'rows = forecasts.merge(sales, on=["series", "date"], how="left", validate="m:1")\n'
    'assert rows.sales.notna().all(), "some forecast days have no sales in this file"',
    "The score, `wape_clean`, is the total size of the errors divided by the total sales. Only days without "
    "any stock-out count, because an empty shelf hides what people wanted to buy. Lower is better.",
    "clean = rows[rows.stockout_hours == 0].copy()\n"
    "for seed in SEEDS:\n"
    '    clean[f"error_{{seed}}"] = (clean[f"seed_{{seed}}"] - clean.sales).abs()\n'
    "mine = {{f\"{{w}}_{{s}}\": part[f\"error_{{s}}\"].sum() / part.sales.sum()\n"
    '        for w, part in clean.groupby("window") if w in WINDOWS for s in SEEDS}}\n'
    "average = float(np.mean(list(mine.values())))\n"
    'table = pd.DataFrame({{"here": mine, "judge": JUDGE}})\n'
    'table.loc["average"] = table.mean()\n'
    "table",
    "The two columns should agree. Next: how large the error is on each weekday.",
    'clean["error"] = clean[[f"error_{{s}}" for s in SEEDS]].mean(axis=1)\n'
    "weekday = pd.to_datetime(clean.date).dt.day_name()\n"
    'by_day = clean.groupby(weekday)[["error", "sales"]].sum()\n'
    'by_day["wape_clean"] = by_day.error / by_day.sales\n'
    "by_day",
    "Last: the ten series (one product in one shop) with the largest total error.",
    'clean.groupby("series")[["error", "sales"]].sum().nlargest(10, "error")',
]


def predictions(path, rules, run):
    with gzip.open(path, "wt", newline="", compresslevel=6) as file:
        for i, window in enumerate(rules["validation_windows"]):
            table = None
            for seed in rules["seeds"]:
                one = pd.read_parquet(run / f"pred_{window}_{seed}.parquet", columns=["series", "date", "prediction"])
                one = one.rename(columns={"prediction": f"seed_{seed}"})
                table = one if table is None else table.merge(one, on=["series", "date"], validate="1:1")
            if (table.date.astype(str) >= rules["hidden"]["start"]).any():
                raise ValueError("a forecast file reaches into the hidden week")
            table.insert(0, "window", window)
            table.to_csv(file, index=False, header=i == 0)


def regular(path):
    """A link could point anywhere, also at the hidden week's files."""
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"{path.name} is not a regular file")
    return path


def model(path, rules, folder, verdict):
    window, seed = list(rules["validation_windows"])[-1], rules["seeds"][0]
    workdir = folder / "run" / "cells" / f"{window}_{seed}" / "workdir"
    saved = [p for p in sorted(workdir.glob("*")) if p.suffix in CHECKPOINTS and p.is_file() and not p.is_symlink()]
    found = "The files are listed there." if saved else "The training saved no checkpoint file here."
    readme = README.format(
        id=folder.name, history=", ".join(rules["history_columns"]), future=", ".join(rules["future_columns"]),
        window=window, start=rules["validation_windows"][window], seed=seed, found=found,
        data=rules["dataset"]["name"], licence=rules["dataset"]["license"])
    with zipfile.ZipFile(path, "w") as archive:  # stored as they are, and write() copies them piece by piece
        for name in ("experiment.py", "card.json"):
            archive.write(regular(folder / "code" / name), name)
        archive.writestr("verdict.json", json.dumps(verdict, indent=1))
        for checkpoint in saved:
            archive.write(checkpoint, f"checkpoints/{checkpoint.name}")
        archive.writestr("README.txt", readme)


def notebook(path, rules, folder, verdict):
    values = {"id": folder.name, "windows": list(rules["validation_windows"]), "seeds": rules["seeds"],
              "judge": {cell: float(s["wape_clean"]) for cell, s in verdict["scores"].items()}}
    cells = []
    for i, source in enumerate(NOTEBOOK):  # words and code take turns
        kind = "markdown" if i in (0, 2, 4, 6, 8) else "code"
        cell = {"cell_type": kind, "id": f"cell-{i}", "metadata": {},
                "source": (source.format(**values) if "{" in source else source).splitlines(keepends=True)}
        cells.append(cell | ({"execution_count": None, "outputs": []} if kind == "code" else {}))
    path.write_text(json.dumps({"nbformat": 4, "nbformat_minor": 5, "metadata": {}, "cells": cells}, indent=1))


def make(rules, state, out, best):
    """Returns {name: size in bytes, or None if it could not be made}; empty if there is no model to take."""
    made = {}
    for name in WHAT:
        target, temporary = out / name, out / f"{name}.tmp"
        try:
            if best:
                out.mkdir(parents=True, exist_ok=True)
                folder = state / "experiments" / best
                if name == "predictions.csv.gz":
                    predictions(temporary, rules, folder / "run")
                else:
                    verdict = json.loads((folder / "judge.json").read_text())["verdict"]
                    (model if name == "model.zip" else notebook)(temporary, rules, folder, verdict)
                os.replace(temporary, target)
                made[name] = target.stat().st_size
                continue
        except Exception as error:  # whatever is wrong, the report is still written
            print(f"{name} could not be made: {type(error).__name__}: {error}")
            made[name] = None
        for old in (temporary, target):  # nothing from an earlier model stays on offer
            try:
                old.unlink(missing_ok=True)
            except OSError as error:
                print(f"{old.name} could not be removed: {error}")
    return made
