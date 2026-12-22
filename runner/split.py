"""Splits the clean-day validation scores of a finished run by how much each series sold before the window."""
import os
import sys
from datetime import date, timedelta
from pathlib import Path

import pandas as pd

from .check import RULES, write_json

GROUPS = ["zero", "low", "middle", "high"]


def sales_groups(history, series, start):
    """Group of each series from its mean daily sales over the 28 days before start."""
    first = str(date.fromisoformat(start) - timedelta(28))
    past = history[(history.date >= first) & (history.date < start)]
    mean = past.groupby("series").sales.mean().loc[sorted(series)]
    sold = mean[mean > 0].sort_values(kind="stable").index  # stable: ties stay in series order
    groups = pd.Series("zero", index=mean.index)
    groups[sold] = [GROUPS[1 + 3 * i // len(sold)] for i in range(len(sold))]
    return groups


def score(rows):
    clean = rows[rows.stockout_hours == 0]
    error, actual = clean.prediction - clean.sales, float(clean.sales.sum())
    absolute = float(error.abs().sum())
    return {"series": int(rows.series.nunique()), "clean_days": len(clean), "actual_clean": actual,
            "abs_error_clean": absolute, "wape_clean": absolute / actual if actual else None,
            "bias_clean": float(error.sum()) / actual if actual else None}


def mean(scores):
    """Mean of each number over the cells where it is not null."""
    known = {key: [s[key] for s in scores if s[key] is not None] for key in scores[0]}
    return {key: sum(values) / len(values) if values else None for key, values in known.items()}


def split(run_dir):
    files = [(window, path) for window in RULES["validation_windows"]
             for path in sorted(run_dir.glob(f"pred_{window}_*.parquet"))]
    if not files or not (run_dir / "run.json").exists():
        print(f"{run_dir} is not a finished validation run", file=sys.stderr)
        return 1
    visible = Path(os.environ.get("NIGHTSHIFT_SHARED", "/srv/nightshift")) / "visible"
    history = pd.read_parquet(visible / "history.parquet", columns=["series", "date", "sales", "stockout_hours"])
    cells = {}
    for window, path in files:
        rows = pd.read_parquet(path).merge(history, on=["series", "date"], how="left", validate="1:1")
        if rows.sales.isna().any():
            raise ValueError(f"{path.name}: a forecast day has no sales in history.parquet")
        group = rows.series.map(sales_groups(history, rows.series.unique(), RULES["validation_windows"][window]))
        cells[path.stem.removeprefix("pred_")] = {g: score(rows[group == g]) for g in GROUPS} | {"all": score(rows)}
    write_json(run_dir / "split.json", {
        "cells": cells, "mean": {g: mean([cell[g] for cell in cells.values()]) for g in [*GROUPS, "all"]}})
    return 0
