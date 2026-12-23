import fcntl
import functools
import http.server
import json
import os
import subprocess
import sys
import threading
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from runner.check import RULES, check
from runner.run import load_visible, read_output, sandbox, window_frames

ROOT = Path(__file__).resolve().parents[1]
START = RULES["validation_windows"]["v1"]
CLEAN = """
import numpy as np
import pandas as pd

def _weekday(frame):
    return pd.to_datetime(frame["date"]).dt.dayofweek

def fit_predict(history, future, seed, workdir):
    means = history.assign(day=_weekday(history)).groupby(["series", "day"]).sales.mean()
    f = future.copy()
    f["day"] = _weekday(f)
    np.save(workdir / "means.npy", means.to_numpy())
    assert len(np.load(workdir / "means.npy")) == len(means)
    return means.loc[list(zip(f["series"], f["day"]))].to_numpy()
"""


def body(code):
    lines = "\n".join("    " + line for line in code.splitlines())
    return ("import json, os\nimport numpy as np\nimport pandas as pd\nimport torch\n"
            f"def fit_predict(history, future, seed, workdir):\n{lines}\n    return np.ones(len(future))\n")


def experiment(folder, code, inputs=("series", "date"), scope="full"):
    folder.mkdir(exist_ok=True)
    (folder / "experiment.py").write_text(code)
    (folder / "card.json").write_text(json.dumps({"id": "t", "idea": "", "reason": "", "method": "",
                                                  "future_inputs": list(inputs), "scope": scope}))
    return folder


def rules_of(folder):
    return {p["rule"] for p in check(folder)}


@pytest.fixture
def shared(tmp_path, monkeypatch):
    visible = tmp_path / "shared" / "visible"
    visible.mkdir(parents=True)
    days = pd.date_range("2024-05-01", "2024-07-02").strftime("%Y-%m-%d").tolist()
    rows = pd.MultiIndex.from_product([[3, 1, 2], days], names=["series", "date"]).to_frame(index=False)
    rows["sales"] = rows.series + pd.to_datetime(rows.date).dt.dayofweek / 10
    for column in RULES["history_columns"]:
        if column not in rows:
            rows[column] = rows.series * 10 if column in RULES["future_columns"] else 0.5
    rows["holiday"] = 0
    history = rows[rows.date < RULES["hidden"]["start"]]
    history[RULES["history_columns"]].to_parquet(visible / "history.parquet", index=False)
    pd.DataFrame({"date": days, "holiday": [int(d == START) for d in days]}).to_parquet(visible / "calendar.parquet")
    (visible / "sample.json").write_text('{"series": [3, 1]}')
    monkeypatch.setenv("DAWNPROOF_SHARED", str(tmp_path / "shared"))
    monkeypatch.setenv("DAWNPROOF_STATE", str(tmp_path / "state"))
    return visible


def runner(*args):
    return subprocess.run([sys.executable, "-m", "runner", *map(str, args)], cwd=ROOT, capture_output=True, text=True)


def run(folder, out, *seeds, extra=()):
    return runner("run", folder, "--out", out, "--windows", "v1", "--seeds", *(seeds or (1,)), *extra)


def test_check_passes_clean(tmp_path):
    folder = experiment(tmp_path / "e", CLEAN)
    assert runner("check", folder).returncode == 0
    assert json.loads((folder / "check.json").read_text()) == {"ok": True, "problems": []}


@pytest.mark.parametrize("code", [
    'x = future["rain"]',
    'x = future[["date", "rain"]]',
    "x = future.rain",
    'x = future.get("rain")',
    'x = future.loc[:, "rain"]',
    'f = future.copy()\nx = f["rain"]',
    'f = future\ng = f.sort_values("date")\nx = g["rain"]',
    'cols = ["rain"]\nx = future[cols]',
    'for c in ["rain"]:\n    x = future[c]',
    'f = future.copy()\nf["rain"] = f["rain"].fillna(0)',
    'def g(frame):\n    return frame["rain"]\ng(future)',
    'x = getattr(future, "rain")',
])
def test_check_catches_leaks(tmp_path, code):
    folder = experiment(tmp_path / "e", body(code))
    assert runner("check", folder).returncode == 3 if code == 'x = future["rain"]' else True
    problems = [p for p in check(folder) if p["rule"] == "leak"]
    assert problems and all(w in problems[0]["detail"] for w in ("leak", "'rain'", "not known in advance"))


@pytest.mark.parametrize("code", [
    'x = history["rain"].mean()',
    'f = future.copy()\nf["rain"] = 0.0\nx = f["rain"]',
    'f = future.copy()\nf["lag"] = 1\nf["lag"] += 1\nx = f[["date", "lag"]]',
    'f = future.merge(history.groupby("series").rain.mean().reset_index(), on="series")\nx = f["rain"]',
    'def g(path):\n    return torch.load(path)\nif (workdir / "a").exists():\n    g(workdir / "a")',
    'with (workdir / "a.json").open("w") as f:\n    json.dump({}, f)',
    'p = str(workdir) + "/a.npy"\nnp.save(p, np.ones(1))\nx = np.load(p)',
    'x = [pd.read_parquet(p) for p in sorted(workdir.glob("*.parquet"))]',
    'm = torch.nn.Linear(1, 1).eval()\nx = os.environ.get("HOME")',
])
def test_check_allows_normal_code(tmp_path, code):
    assert check(experiment(tmp_path / "e", body(code))) == []


@pytest.mark.parametrize("code, rule", [
    ('pd.read_csv("/etc/passwd")', "file"),
    ('np.load(workdir / "../x.npy")', "file"),
    ('torch.load(workdir.parent / "x")', "file"),
    ('r = pd.read_parquet\nr("/x")', "file"),
    ('open(workdir / "x")', "builtin"),
    ('eval("1")', "builtin"),
    ('__import__("socket")', "builtin"),
    ('getattr(np, "lo" + "ad")', "builtin"),
    ("import subprocess", "import"),
    ("from socket import socket", "import"),
    ("from os import system", "import"),
    ('os.system("true")', "os"),
    ("fit_predict.__globals__", "dunder"),
])
def test_check_catches_forbidden_code(tmp_path, code, rule):
    assert rule in rules_of(experiment(tmp_path / "e", body(code)))


def test_check_card_and_functions(tmp_path):
    folder = tmp_path / "e"
    assert rules_of(experiment(folder, CLEAN, inputs=["date"])) == {"card-mismatch"}
    assert rules_of(experiment(folder, CLEAN, inputs=["series", "date", "rain"])) == {"leak"}
    assert rules_of(experiment(folder, CLEAN.replace("_weekday", "weekday"))) == {"public-function"}
    assert rules_of(experiment(folder, CLEAN.replace("seed, workdir", "workdir, seed"))) == {"signature"}
    assert rules_of(experiment(folder, "x = 1")) == {"public-function"}
    assert rules_of(experiment(folder, "def (")) == {"syntax"}


def test_run_stops_when_check_fails(tmp_path, shared):
    assert run(experiment(tmp_path / "e", body("future.rain")), tmp_path / "out").returncode == 3
    assert not (tmp_path / "out").exists()


@pytest.mark.parametrize("window, start", [*RULES["validation_windows"].items(), ("hidden", RULES["hidden"]["start"])])
def test_history_stops_before_window(shared, window, start):
    data = load_visible("sample")
    history, future = window_frames(*data, window)
    assert history.date.max() == str(pd.Timestamp(start) - pd.Timedelta(days=1))[:10]
    assert list(history) == RULES["history_columns"] and list(future) == RULES["future_columns"]
    assert set(history.series) == {1, 3} and len(future) == 14 and future.date.min() == start
    assert future.holiday.sum() == (2 if window == "v1" else 0) and (future.store == future.series * 10).all()


def test_parent_rejects_untrusted_output(tmp_path, shared):
    _, future = window_frames(*load_visible("full"), "v1")
    good = future[["series", "date"]].assign(prediction=1.0)
    target = tmp_path / "pred.parquet"
    stats = {"peak_gpu_bytes": 0, "peak_ram_bytes": 5}
    good.to_parquet(target)
    for name in stats:
        for value in (-1, 1.5, "1", None):
            (tmp_path / "stats.json").write_text(json.dumps(stats | {name: value}))
            with pytest.raises(ValueError, match=name):
                read_output(tmp_path, future)
    (tmp_path / "stats.json").write_text(json.dumps(stats))
    predictions, peaks = read_output(tmp_path, future)
    assert predictions.equals(good) and peaks == stats
    for bad in (good[1:], good[::-1], good.assign(prediction=-1.0), good.assign(prediction=np.nan)):
        bad.to_parquet(target)
        with pytest.raises(ValueError):
            read_output(tmp_path, future)
    good.to_parquet(tmp_path / "host.parquet")
    target.unlink()
    target.symlink_to(tmp_path / "host.parquet")
    with pytest.raises(OSError):
        read_output(tmp_path, future)


@functools.cache
def bwrap_error():
    try:
        done = subprocess.run(["bwrap", "--ro-bind", "/", "/", "--unshare-all", "true"], capture_output=True, text=True)
    except OSError as error:
        return str(error)
    return done.stderr.strip() if done.returncode else ""


needs_bwrap = pytest.mark.skipif(bool(bwrap_error()), reason=f"bwrap cannot make a sandbox here: {bwrap_error()}")


@needs_bwrap
def test_run_predicts_one_window(tmp_path, shared):
    code = CLEAN.replace("    means =", f'    assert history["date"].max() < "{START}"\n    means =', 1)
    done = run(experiment(tmp_path / "e", code, scope="sample"), tmp_path / "out")
    assert done.returncode == 0, done.stderr
    result = pd.read_parquet(tmp_path / "out/pred_v1_1.parquet")
    assert list(result) == ["series", "date", "prediction"] and len(result) == 14 and set(result.series) == {1, 3}
    np.testing.assert_allclose(result.prediction, result.series + pd.to_datetime(result.date).dt.dayofweek / 10)
    report = json.loads((tmp_path / "out/run.json").read_text())
    assert report["series"] == 2 and report["scope"] == "sample" and report["cells"]["v1_1"]["seconds"] > 0
    assert report["cells"]["v1_1"]["peak_ram_bytes"] > 10_000_000 and report["cells"]["v1_1"]["peak_gpu_bytes"] >= 0
    assert not (tmp_path / "out/heartbeat.json").exists()


@needs_bwrap
def test_network_is_blocked(tmp_path, shared):
    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *_):
            pass

    with http.server.HTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        urllib.request.urlopen(url + "control").close()
        code = body(f'torch.hub.download_url_to_file("{url}leak", str(workdir / "x"), progress=False)')
        done = run(experiment(tmp_path / "e", code), tmp_path / "out")
        server.shutdown()
    assert done.returncode == 1 and hits == ["/control"]
    assert "refused" in "\n".join(json.loads((tmp_path / "out/error.json").read_text())["stderr"])


@needs_bwrap
def test_shared_folder_is_hidden(tmp_path, shared):
    target = shared / "history.parquet"
    assert target.exists()
    # Joining an absolute path hides the target from the static check, so only the sandbox can stop it.
    code = body(f"target = json.loads('\"{target}\"')\npd.read_parquet(workdir / target)")
    assert run(experiment(tmp_path / "e", code), tmp_path / "out").returncode == 1
    assert "FileNotFoundError" in "\n".join(json.loads((tmp_path / "out/error.json").read_text())["stderr"])


@needs_bwrap
def test_rerun_skips_finished_cells_and_keeps_workdir(tmp_path, shared):
    code = body('mark = workdir / "mark"\nif seed == 2 and not mark.exists():\n'
                '    mark.write_text("x")\n    raise RuntimeError("first try")')
    folder, out = experiment(tmp_path / "e", code), tmp_path / "out"
    assert run(folder, out, 1, 2).returncode == 1
    error = json.loads((out / "error.json").read_text())
    assert error["cell"] == "v1_2" and "first try" in error["stderr"][-1] and not (out / "run.json").exists()
    before = os.stat(out / "pred_v1_1.parquet").st_mtime_ns
    assert run(folder, out, 1, 2).returncode == 0
    assert os.stat(out / "pred_v1_1.parquet").st_mtime_ns == before
    assert (out / "cells/v1_2/workdir/mark").exists() and not (out / "error.json").exists()
    assert set(json.loads((out / "run.json").read_text())["cells"]) == {"v1_1", "v1_2"}


@needs_bwrap
def test_cpu_run_hides_the_gpu_and_takes_no_gpu_lock(tmp_path, shared):
    state = tmp_path / "state"
    state.mkdir()
    code = body('assert os.environ["CUDA_VISIBLE_DEVICES"] == "" and not torch.cuda.is_available()')
    with open(state / "gpu.lock", "w") as lock:  # a run in progress holds it
        fcntl.flock(lock, fcntl.LOCK_EX)
        done = run(experiment(tmp_path / "e", code), tmp_path / "out", extra=("--cpu",))
    assert done.returncode == 0, done.stderr
    assert len(pd.read_parquet(tmp_path / "out/pred_v1_1.parquet")) == 21


def test_only_a_cpu_run_changes_the_sandbox(tmp_path):
    plain, cpu = (list(map(str, sandbox(tmp_path, tmp_path, 1, flag))) for flag in (False, True))
    assert "/dev/dxg" in plain and "CUDA_VISIBLE_DEVICES" not in plain
    assert "/dev/dxg" not in cpu and cpu[cpu.index("CUDA_VISIBLE_DEVICES") + 1] == ""
    assert cpu[cpu.index("OMP_NUM_THREADS") + 1] == "1"


def test_compare(tmp_path):
    rows = pd.DataFrame({"series": [1, 1, 2], "date": ["a", "b", "a"], "prediction": [1.0, 2.0, 3.0]})
    rows.to_parquet(tmp_path / "a.parquet")
    for name, added, same in (("near", 5e-7, True), ("far", 2e-6, False)):
        rows.assign(prediction=rows.prediction + added).to_parquet(tmp_path / f"{name}.parquet")
        found = json.loads(runner("compare", tmp_path / "a.parquet", tmp_path / f"{name}.parquet").stdout)
        assert (found["series"], found["rows"], found["same"]) == (2, 3, same)
        assert found["max_difference"] == pytest.approx(added)
    rows[::-1].to_parquet(tmp_path / "other.parquet")
    assert runner("compare", tmp_path / "a.parquet", tmp_path / "other.parquet").returncode != 0


@needs_bwrap
def test_timeout(tmp_path, shared):
    done = run(experiment(tmp_path / "e", body("while True:\n    pass")), tmp_path / "out", extra=("--cell-timeout", "3"))
    assert done.returncode == 1
    assert "timed out" in json.loads((tmp_path / "out/error.json").read_text())["reason"]
