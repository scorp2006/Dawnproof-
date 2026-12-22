import json
import os
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest

from runner.check import RULES
from runner.split import sales_groups

START = RULES["validation_windows"]["v1"]
SALES = {1: 0.0, 2: 2.0, 3: 1.0, 4: 1.0, 5: 4.0, 6: 3.0, 7: 5.0}  # 3 and 4 tie
GROUPS = {1: "zero", 2: "middle", 3: "low", 4: "low", 5: "high", 6: "middle", 7: "high"}


def make_history():
    days = pd.date_range("2024-05-01", "2024-06-25").strftime("%Y-%m-%d")
    rows = pd.MultiIndex.from_product([SALES, days], names=["series", "date"]).to_frame(index=False)
    rows["sales"], rows["stockout_hours"] = rows.series.map(SALES), 0
    rows.loc[rows.date < "2024-05-08", "sales"] = 100.0  # older than 28 days before v1
    rows.loc[(rows.series == 2) & (rows.date == START), ["sales", "stockout_hours"]] = [0.0, 5]
    return rows


def split(tmp_path, history):
    (tmp_path / "visible").mkdir()
    history.to_parquet(tmp_path / "visible/history.parquet")
    out = tmp_path / "out"
    out.mkdir()
    (out / "run.json").write_text("{}")
    rows = history[(history.date >= START) & (history.date < "2024-06-12")]
    for seed in (1, 2):  # one, then two, too many each day
        rows[["series", "date"]].assign(prediction=rows.series.map(SALES) + seed).to_parquet(out / f"pred_v1_{seed}.parquet")
    (out / "pred_hidden_1.parquet").write_text("must never be opened")
    done = subprocess.run([sys.executable, "-m", "runner", "split", out], cwd=Path(__file__).resolve().parents[1],
                          env=os.environ | {"NIGHTSHIFT_SHARED": str(tmp_path)}, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    return json.loads((out / "split.json").read_text())


def test_scores_by_hand_and_hidden_is_ignored(tmp_path):
    result = split(tmp_path, make_history())
    assert set(result["cells"]) == {"v1_1", "v1_2"}
    cell = result["cells"]["v1_1"]
    assert cell["zero"] == {"series": 1, "clean_days": 7, "actual_clean": 0, "abs_error_clean": 7,
                            "wape_clean": None, "bias_clean": None}
    assert cell["low"] == {"series": 2, "clean_days": 14, "actual_clean": 14, "abs_error_clean": 14,
                           "wape_clean": 1, "bias_clean": 1}
    # Series 2 has one stock-out day: 6 * 2 + 7 * 3 = 33.
    assert cell["middle"] == {"series": 2, "clean_days": 13, "actual_clean": 33, "abs_error_clean": 13,
                              "wape_clean": 13 / 33, "bias_clean": 13 / 33}
    assert cell["high"]["actual_clean"] == 63 and cell["high"]["wape_clean"] == 14 / 63
    assert cell["all"] == {"series": 7, "clean_days": 48, "actual_clean": 110, "abs_error_clean": 48,
                           "wape_clean": 48 / 110, "bias_clean": 48 / 110}
    assert result["mean"]["zero"]["wape_clean"] is None
    assert result["mean"]["all"]["wape_clean"] == pytest.approx(1.5 * 48 / 110)


def test_groups_ignore_forecast_days():
    history = make_history()
    assert sales_groups(history, SALES, START).to_dict() == GROUPS
    history.loc[history.date >= START, "sales"] = 50.0 - history.series
    assert sales_groups(history, SALES, START).to_dict() == GROUPS
