import json
import os
import subprocess
import sys
from pathlib import Path

import pandas as pd

from report.findings import verdict


def run(tmp_path, command):
    done = subprocess.run([sys.executable, "-m", "report", command], cwd=Path(__file__).resolve().parents[1],
                          env=os.environ | {"DAWNPROOF_SHARED": str(tmp_path), "DAWNPROOF_STATE": str(tmp_path)},
                          capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def make_history():
    """4 stores with 5 series each. Series 0 sells 9 times as much as each of the others."""
    days = pd.date_range("2024-03-28", "2024-06-25")
    rows = pd.MultiIndex.from_product([range(20), days], names=["series", "date"]).to_frame(index=False)
    later = rows.date >= "2024-05-15"
    rows["store"] = rows.series // 5
    rows["sales"] = rows.series.map(lambda s: 90.0 if s % 5 == 0 else 10.0)
    # Saturdays sell double at first; later the pattern is all but gone.
    rows.loc[(rows.date.dt.dayofweek == 5) & ~later, "sales"] *= 2
    rows.loc[(rows.date.dt.dayofweek == 5) & later, "sales"] *= 1.02
    # Some Wednesdays are holidays and sell half as much again, in both periods.
    rows["holiday"] = rows.date.isin(pd.to_datetime(["2024-04-10", "2024-06-12"])).astype(int)
    rows.loc[rows.holiday == 1, "sales"] *= 1.5
    discounted = rows.date.dt.dayofweek == 1  # Tuesdays at a factor of 0.8 sell half as much again
    rows["discount"] = 1.0 - 0.2 * discounted
    rows.loc[discounted, "sales"] *= 1.5
    # Series 1 and 6 run out every Friday and then sell 4 units less.
    out = rows.series.isin([1, 6, 11, 16]) & (rows.date.dt.dayofweek == 4)
    rows["stockout_hours"] = 0
    rows.loc[out & (rows.date.dt.day % 2 == 0), "stockout_hours"] = 3
    rows.loc[rows.stockout_hours > 0, "sales"] -= 4
    rows["rain"], rows["temperature"] = 0.0, 20.0
    rows["date"] = rows.date.dt.strftime("%Y-%m-%d")
    return rows


def test_findings_with_known_answers(tmp_path):
    (tmp_path / "visible").mkdir()
    make_history().to_parquet(tmp_path / "visible/history.parquet")
    run(tmp_path, "findings")
    cards = {c["id"]: c for c in json.loads((tmp_path / "findings.json").read_text())}
    assert len(cards) == 8
    weekday = cards["weekday"]
    assert weekday["evidence"]["best_weekday"] == "Saturday" and weekday["verdict"] == "did not hold"
    assert 0 < weekday["holdout"]["effect_percent"] < 5
    assert cards["holiday"]["verdict"] == "held" and cards["holiday"]["holdout"]["effect_percent"] == 50
    assert cards["discount"]["evidence"]["effect_percent"] > 10
    assert "fits a price factor" in cards["discount"]["caution"]
    lost = cards["lost-sales"]["evidence"]
    assert lost["estimate_lost_low_units"] == 4 * lost["stockout_rows_compared"] > 0
    assert cards["stockout-repeat"]["verdict"] == "held"
    assert cards["top-share"]["evidence"]["top_series"] == 2
    assert cards["rain"]["verdict"] == "unclear" and cards["rain"]["holdout"]["effect_percent"] is None


def test_verdict_rule():
    assert verdict(10, 5, 1, 9) == "held"
    assert verdict(10, 4, 1, 9) == "did not hold"
    assert verdict(10, -10, -12, -8) == "did not hold"
    assert verdict(10, 8, -1, 9) == "unclear"


def test_empty_state_builds(tmp_path):
    run(tmp_path, "build")
    text = (tmp_path / "report/report.md").read_text()
    for sentence in ["No run has been recorded", "not used yet", "none tried yet", "No findings are saved"]:
        assert sentence in text
    assert "<!doctype html>" in (tmp_path / "report/report.html").read_text()


def test_findings_list_their_experiments(tmp_path):
    card = {"question": "Q?", "verdict": "held", "idea": "i", "evidence": {}, "holdout": {}, "experiment": "t",
            "caution": "c"}
    (tmp_path / "findings.json").write_text(json.dumps([card | {"id": "holiday"}, card | {"id": "rain"}]))
    lesson = {"id": "e1", "scope": "sample", "idea": "lags", "finding": "holiday", "outcome": "promoted",
              "scores": {"mean": {"wape_clean": 0.5}, "gain": 0.1}}
    (tmp_path / "lessons.jsonl").write_text(json.dumps(lesson) + "\n")
    run(tmp_path, "build")
    text = (tmp_path / "report/report.md").read_text()
    assert "| e1 | sample | lags | 0.5000 | 0.1000 | yes |" in text
    assert text.count("No experiment used this finding yet.") == 1


def test_leak_check_hidden_baseline_and_adapted_code(tmp_path):
    caught = {"time": "2024-07-01T00:00:00Z", "experiment": None, "step": "check", "event": "planted leak caught",
              "planted": True, "detail": {"problems": [{"rule": "leak"}]}}
    (tmp_path / "events.jsonl").write_text(json.dumps(caught) + "\n")
    (tmp_path / "verdicts").mkdir()
    for name, best in (("a-full", None), ("b-full", {"experiment": "last_week", "wape_clean": 0.625})):
        verdict = {"kind": "final", "status": "scored", "experiment": name, "mean": {"wape_clean": 0.5},
                   "best_before": best}
        (tmp_path / f"verdicts/{name}-final.json").write_text(json.dumps(verdict))
    (tmp_path / "experiments/a-full").mkdir(parents=True)
    (tmp_path / "experiments/a-full/write_code.json").write_text('{"source": "adapted for full scope from a"}')
    (tmp_path / "lessons.jsonl").write_text('{"id": "a-full", "scope": "full", "outcome": "not better"}\n')
    run(tmp_path, "build")
    text = (tmp_path / "report/report.md").read_text()
    assert "given to the leak check, and the check rejected it." in text
    assert "Planted test" not in text and '"rule"' not in text
    assert "| a-full | 0.5000 | — | — | — | none saved |" in text
    assert "| b-full | 0.5000 | — | — | — | 0.6250 |" in text
    assert "Code: adapted for full scope from a" in text and "same code" not in text


def test_escaping_and_planted_lines(tmp_path):
    scores = {"mean": {"wape_clean": 0.5}, "gain": 0.1, "noise": 0.01,
              "best_before": {"experiment": "last_week", "wape_clean": 0.6}}
    real = {"id": "real", "scope": "sample", "outcome": "promoted", "scores": scores, "idea": "<script>x</script>"}
    fake = real | {"id": "fake", "outcome": "failed", "planted": True,
                   "scores": scores | {"mean": {"wape_clean": 0.001}}}
    (tmp_path / "lessons.jsonl").write_text(f"{json.dumps(real)}\n{json.dumps(fake)}\n{{\"id\": \"cut")
    event = {"time": "2024-07-01T00:00:00Z", "experiment": "real", "step": "train", "event": "crashed"}
    later = event | {"time": "2024-07-01T02:00:00Z"}
    (tmp_path / "events.jsonl").write_text(
        "".join(json.dumps(e) + "\n" for e in [event, later | {"planted": True}, later | {"event": "done"}]))
    run(tmp_path, "build")
    for name in ("report.md", "report.html"):
        text = (tmp_path / "report" / name).read_text()
        assert "<script" not in text and "&lt;script&gt;" in text
        assert "Job crashes: 1" in text and "Hours: 2.00" in text
        assert "Planted test in lessons.jsonl" in text
    text = (tmp_path / "report/report.md").read_text()
    assert "| sample | best unknown | real | 0.5000 |" in text
    assert "| failed |" not in text and "No failed or rejected" in text
