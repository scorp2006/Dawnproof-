"""The morning report, its chart and its downloads, on made-up results."""
import gzip
import json
import zipfile
from xml.etree import ElementTree

import numpy as np
import pandas as pd

from report.test_report import run, write_lines

WINDOWS = {"v1": "2024-06-05", "v2": "2024-06-12", "v3": "2024-06-19"}


def event(minute, experiment, name, step="train", **detail):
    return {"time": f"2024-07-01T05:{minute:02}:00Z", "experiment": experiment, "step": step, "event": name,
            "detail": detail}


def lesson(minute, name, scope, outcome, wape=None, gain=None, noise=None, **more):
    before = {"experiment": "last_week", "wape_clean": 0.6}
    scores = wape and {"mean": {"wape_clean": wape}, "gain": gain, "noise": noise, "best_before": before}
    return {"id": name, "time": f"2024-07-01T05:{minute:02}:00Z", "scope": scope, "outcome": outcome,
            "scores": scores, "idea": f"Idea of {name}. More words.", **more}


def best(tmp_path, experiment, wape, bias=0.0):
    (tmp_path / "verdicts").mkdir(exist_ok=True)
    scores = {f"{w}_{s}": {"wape_clean": wape, "bias_clean": bias * (3 if w == "v3" else 0)}
              for w in WINDOWS for s in (1, 2)}
    (tmp_path / "verdicts/best_full.json").write_text(
        json.dumps({"experiment": experiment, "scope": "full", "wape_clean": wape, "scores": scores}))


def handover(tmp_path):
    run(tmp_path, "build")
    text = (tmp_path / "report/report.md").read_text()
    page = (tmp_path / "report/report.html").read_text()
    ElementTree.fromstring((tmp_path / "report/scores.svg").read_text())
    assert "<script" not in page and "<svg" in page and 'href="details.html"' in page
    assert "![Chart of the scores in this run](scores.svg)" in text and "(details.md)" in text
    assert 'href="report.html"' in (tmp_path / "report/details.html").read_text()
    return text


def test_a_run_with_a_failure_a_near_miss_and_an_improvement(tmp_path):
    best(tmp_path, "e2-full", 0.48, bias=-0.05)
    write_lines(tmp_path / "events.jsonl", [
        event(0, None, "started", "loop", end="x"), event(1, "e1", "started"), event(2, "e1", "crashed"),
        event(3, "e3", "claude unavailable", "propose"), event(50, "e2-full", "started")])
    write_lines(tmp_path / "lessons.jsonl", [
        lesson(5, "e1", "sample", "failed", cause="exit code 1"),
        lesson(10, "e2", "sample", "promoted", 0.5, 0.1, 0.01),
        lesson(20, "e3", "sample", "not better", 0.501, 0.004, 0.005),
        lesson(30, "e<4>", "sample", "not better", 0.55, -0.05, 0.01),
        lesson(40, "e5-full", "full", "not better", 0.47, 0.001, 0.02),
        lesson(45, "e2-full", "full", "promoted", 0.48, 0.011, 0.01)])
    (tmp_path / "heartbeat.log").write_text("".join(f"{1719810000 + t} x\n" for t in (0, 10, 310, 320)))
    for name in ("e2", "e9"):
        (tmp_path / "experiments" / name).mkdir(parents=True)
    (tmp_path / "experiments/e9/code_quality.json").write_text('{"status": "not run"}')
    text = handover(tmp_path)
    for sentence in [
            "about 20% less error than the simple forecast (0.4800 against 0.6000", "A close call: it gained 0.0110",
            "The run covers 0.8 hours.", "5 experiments got a result. 1 won on the sample data and 1 on the full",
            "The training job for e1 ended early. The engine tried again by itself, and that is not finished yet.", "e1 (sample) failed: exit code 1",
            "Job attempts that crashed: 1 while training. The last cause saved: none saved.", "had not finished when this report was made", "wait for Claude 1 time.", "was 5 minutes.",
            "3 of 5 results did not beat", "The weakest sample one was e&lt;4&gt;, score 0.5500: Idea of e&lt;4&gt;.",
            "e5-full has a lower (better) average score than the best model, 0.4700 against 0.4800",
            "about 5% too little", "from 2024-06-19: about 15% too little", "has no score for the hidden week",
            "SonarQube did not check", "Test e3 (sample) with more random starts", "Train what is already prepared: e9.",
            "predictions.csv.gz could not be made."]:
        assert sentence in text.replace("\\", ""), sentence
    assert "More words" not in text and "did not improve" not in text and text.count("how much a score moves") == 1
    svg = (tmp_path / "report/scores.svg").read_text()
    assert "e&lt;4&gt;" in svg and "e<4>" not in svg and "passed the test" in svg
    assert svg.count('class="won"') == 2 and svg.count('class="lost"') == 3


def test_a_run_without_any_of_that(tmp_path):
    best(tmp_path, "e1-full", 0.5)
    write_lines(tmp_path / "events.jsonl", [event(0, None, "started", "loop", end="x"), event(9, "e2", "started")])
    write_lines(tmp_path / "lessons.jsonl", [lesson(5, "e2", "sample", "promoted", 0.5, 0.1, 0.01)])
    text = handover(tmp_path)
    assert "No experiment failed or was rejected, and no job crashed." in text
    assert "This run did not improve the best full model." in text and "close call" not in text
    assert "No step had to be started again" in text and "too little" not in text
    assert "These won on the sample but have no full result: e2." in text
    assert "No full-data result in this run" in (tmp_path / "report/scores.svg").read_text()


def test_empty_state(tmp_path):
    (tmp_path / "report/downloads").mkdir(parents=True)
    (tmp_path / "report/downloads/model.zip").write_text("old")
    text = handover(tmp_path)
    for sentence in ["No full-data result is saved yet.", "No run has been recorded yet.", "nothing to download yet",
                     "Nothing needs your attention.", "suggests no next step"]:
        assert sentence in text
    assert not list((tmp_path / "report/downloads").iterdir())


def test_downloads_leave_out_the_hidden_week_and_the_notebook_agrees(tmp_path, monkeypatch):
    best(tmp_path, "e1-full", 0.25)
    folder = tmp_path / "experiments/e1-full"
    for part in ("code", "run/cells/v3_1/workdir", "run/cells/hidden_1/workdir", "hidden", "hidden-job"):
        (folder / part).mkdir(parents=True)
    for path in ("run/cells/hidden_1/workdir/h.pt", "hidden/secret.json", "hidden-job/secret.json"):
        (folder / path).write_text("HIDDEN")
    (folder / "run/cells/v3_1/workdir/w.pt").write_bytes(b"weights")
    (folder / "run/cells/v3_1/workdir/link.json").symlink_to(folder / "hidden/secret.json")
    (folder / "code/experiment.py").write_text("def fit_predict(history, future, seed, workdir): pass\n")
    (folder / "code/card.json").write_text('{"idea": "Lags."}')
    # Sales are 10 each day. Seed 1 is 2 too high and seed 2 is 3 too low: wape_clean is (0.2 + 0.3) / 2.
    sales, cells = [], {}
    for window, start in {**WINDOWS, "hidden": "2024-06-26"}.items():
        days = [str(d.date()) for d in pd.date_range(start, periods=7)]
        rows = pd.MultiIndex.from_product([[1, 2], days], names=["series", "date"]).to_frame(index=False)
        sales.append(rows.assign(sales=10.0, stockout_hours=np.where(rows.date == start, 5, 0)))
        for seed, value in ((1, 12.0), (2, 7.0)):
            out = folder / ("hidden" if window == "hidden" else "run")
            name = f"pred_hidden_{seed}" if window == "hidden" else f"pred_{window}_{seed}"
            rows.assign(prediction=value).to_parquet(out / f"{name}.parquet", index=False)
            if window != "hidden":
                cells[f"{window}_{seed}"] = {"wape_clean": 0.2 if seed == 1 else 0.3}
    (folder / "judge.json").write_text(json.dumps({"verdict": {"scores": cells}}))
    history = tmp_path / "history.parquet"
    pd.concat(sales).to_parquet(history)
    text = handover(tmp_path)
    assert "could not be made" not in text and "model.zip (" in text and "](downloads" not in text
    out = tmp_path / "report/downloads"
    with gzip.open(out / "predictions.csv.gz", "rt") as file:
        table = pd.read_csv(file)
    assert list(table.columns) == ["window", "series", "date", "seed_1", "seed_2"]
    assert len(table) == 42 and table.date.max() < "2024-06-26"
    with zipfile.ZipFile(out / "model.zip") as archive:
        assert sorted(archive.namelist()) == ["README.txt", "card.json", "checkpoints/w.pt", "experiment.py",
                                              "verdict.json"]
        assert not any(b"HIDDEN" in archive.read(name) for name in archive.namelist())
    notebook = json.loads((out / "notebook.ipynb").read_text())
    assert (notebook["nbformat"], notebook["nbformat_minor"]) == (4, 5)
    monkeypatch.chdir(out)
    scope = {}
    for cell in notebook["cells"]:
        assert cell["id"] and not cell.get("outputs")
        if cell["cell_type"] == "code":
            source = "".join(cell["source"]).replace("/srv/dawnproof/visible/history.parquet", history.as_posix())
            exec(source, scope)
    assert scope["average"] == 0.25 and scope["table"].loc["average"].tolist() == [0.25, 0.25]

    # A file that cannot be made leaves nothing old behind and does not stop the report.
    (folder / "run/pred_v1_1.parquet").write_text("broken")
    assert "predictions.csv.gz could not be made." in handover(tmp_path).replace("\\", "")
    assert sorted(p.name for p in out.iterdir()) == ["model.zip", "notebook.ipynb"]


def test_greeting_and_retry_say_what_the_log_says(tmp_path):
    crash = event(1, "e1", "crashed", "write_code") | {"detail": {"attempt": 1}}
    rows = [event(0, None, "started", "loop", end="x"), event(0, "e1", "started", "write_code"), crash,
            event(2, "e1", "launching", "write_code") | {"detail": {"attempt": 2}}, event(3, "e1", "done", "write_code")]
    write_lines(tmp_path / "events.jsonl", rows)
    write_lines(tmp_path / "lessons.jsonl", [
        lesson(10, "e1", "sample", "promoted", 0.5, 0.1, 0.01), lesson(20, "e2", "sample", "not better", 0.6, -0.1, 0.01),
        lesson(30, "e3", "sample", "not better", 0.49, 0.01, 0.02), lesson(40, "e4", "sample", "failed", cause="x")])
    text = handover(tmp_path)
    assert ("finished 4 experiments. 1 beat the best so far. The other 3 did not: 1 scored worse, and 1 did a little "
            "better, but the gain was too small to trust, and 1 failed or broke the rules.") in text
    assert ("Tirion's session for e1, which an earlier run had started, ended early. "
            "The engine tried again by itself, and that worked.") in text
