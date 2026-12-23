"""Runs every (window, seed) cell of an experiment in its own bubblewrap sandbox."""
import fcntl
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import threading
import time
from contextlib import nullcontext
from datetime import UTC, date, datetime, timedelta
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from .check import RULES, check, write_json

LIBRARIES = ["numpy", "pandas", "pyarrow", "lightgbm", "scikit-learn", "torch"]
STATIC = [c for c in RULES["future_columns"] if c not in ("series", "date", "holiday")]
HEARTBEAT_SECONDS = 5


def source_hashes(experiment):
    files = [experiment / "experiment.py", experiment / "card.json", Path(__file__).resolve().parents[1] / "rules.json"]
    return {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in files}


def load_visible(scope):
    visible = Path(os.environ.get("DAWNPROOF_SHARED", "/srv/dawnproof")) / "visible"
    history = pd.read_parquet(visible / "history.parquet", columns=RULES["history_columns"])
    if scope == "sample":
        series = json.loads((visible / "sample.json").read_text())["series"]
        history = history[history.series.isin(series)]
    else:
        series = history.series.unique()
    calendar = pd.read_parquet(visible / "calendar.parquet", columns=["date", "holiday"])
    return history.sort_values(["series", "date"], ignore_index=True), sorted(series), calendar


def window_frames(history, series, calendar, window):
    start = RULES["hidden"]["start"] if window == "hidden" else RULES["validation_windows"][window]
    days = [str(date.fromisoformat(start) + timedelta(d)) for d in range(RULES["horizon_days"])]
    history = history[history.date < start].reset_index(drop=True)
    static = history.drop_duplicates("series", keep="last")[["series", *STATIC]]
    holidays = calendar[calendar.date.isin(days)]
    if set(static.series) != set(series) or sorted(holidays.date) != days:
        raise ValueError(f"{window}: a series has no history before {start}, or the calendar lacks a day")
    future = pd.MultiIndex.from_product([series, days], names=["series", "date"]).to_frame(index=False)
    future = future.merge(holidays, on="date", how="left").merge(static, on="series", how="left")
    return history, future[RULES["future_columns"]]


def sandbox(experiment, cell, seed, cpu=False):
    venv, base = Path(sys.prefix).resolve(), Path(sys.base_prefix)
    interpreter = [] if base.resolve().is_relative_to("/usr") else [
        arg for target in {base, base.resolve()} for arg in ("--ro-bind", base.resolve(), target)]
    # /tmp here is a new, private tmpfs that only this one process can see, not the shared folder of the machine.
    environment = {"HOME": "/tmp", "PATH": "/usr/bin", "LD_LIBRARY_PATH": "/usr/lib/wsl/lib",  # NOSONAR
                   "CUBLAS_WORKSPACE_CONFIG": ":4096:8", "PYTHONHASHSEED": "0", "PYTHONDONTWRITEBYTECODE": "1"}
    if cpu:
        # One thread: with more, sums are added in another order each time and two trainings of the same code differ.
        environment |= {"CUDA_VISIBLE_DEVICES": "", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1", "MKL_CBWR": "COMPATIBLE"}
    gpu = [] if cpu else ["--dev-bind-try", "/dev/dxg", "/dev/dxg"]
    return ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
            *(arg for k, v in environment.items() for arg in ("--setenv", k, v)),
            "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home",  # NOSONAR
            *(arg for p in ("/usr", "/lib", "/lib64", "/bin", "/etc/ld.so.cache") for arg in ("--ro-bind", p, p)),
            *gpu, "--ro-bind-try", "/usr/lib/wsl", "/usr/lib/wsl",
            *interpreter, "--ro-bind", venv, venv,
            "--ro-bind", Path(__file__).with_name("child.py"), "/child.py",
            "--ro-bind", experiment, "/experiment", "--ro-bind", cell / "input", "/input",
            "--bind", cell / "workdir", "/workdir", "--bind", cell / "output", "/output", "--chdir", "/workdir",
            venv / "bin/python", "/child.py", "/experiment", "/input", "/workdir", "/output", str(seed)]


def open_untrusted(path):
    """The child could leave a link to a host file, or a pipe that blocks; accept only a regular file."""
    file = os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")
    if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
        file.close()
        raise ValueError(f"{path.name} is not a regular file")
    return file


def read_output(output, future):
    with open_untrusted(output / "pred.parquet") as file:
        parquet = pq.ParquetFile(file)
        if parquet.metadata.num_rows != len(future):
            raise ValueError(f"{parquet.metadata.num_rows} predictions, expected {len(future)}")
        table = parquet.read(columns=["series", "date", "prediction"]).to_pandas(ignore_metadata=True)
    keys = ["series", "date"]
    if not (table[keys].to_numpy(object) == future[keys].to_numpy(object)).all():
        raise ValueError("series and date differ from the input rows")
    prediction = table.prediction.to_numpy(float)
    if not (np.isfinite(prediction).all() and (prediction >= 0).all()):
        raise ValueError("prediction has missing, infinite or negative values")
    with open_untrusted(output / "stats.json") as file:
        stats = json.loads(file.read(4096))
    peaks = {name: stats[name] for name in ("peak_gpu_bytes", "peak_ram_bytes")}
    for name, peak in peaks.items():
        if type(peak) is not int or peak < 0:
            raise ValueError(f"{name} is not a valid number")
    return future[keys].assign(prediction=prediction), peaks


def run_cell(experiment, cell, frames, seed, timeout, cpu):
    """Returns (predictions, stats, None) or (None, None, reason)."""
    for name in ("input", "output"):
        shutil.rmtree(cell / name, ignore_errors=True)
        (cell / name).mkdir(parents=True)
    (cell / "workdir").mkdir(exist_ok=True)
    for name, frame in zip(("history", "future"), frames):
        frame.to_parquet(cell / "input" / f"{name}.parquet", index=False)
    began = time.monotonic()
    with open(cell / "stdout.log", "wb") as out, open(cell / "stderr.log", "wb") as err:
        try:
            code = subprocess.run(sandbox(experiment, cell, seed, cpu), stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                                  timeout=timeout).returncode
        except subprocess.TimeoutExpired:
            return None, None, f"timed out after {timeout:g} seconds"
    seconds = round(time.monotonic() - began, 2)
    if code:
        return None, None, f"exit code {code}"
    try:
        predictions, peaks = read_output(cell / "output", frames[1])
    except Exception as error:  # untrusted file: any parse failure is a rejection
        return None, None, f"output rejected: {type(error).__name__}: {error}"
    shutil.rmtree(cell / "input")
    return predictions, {"seconds": seconds} | peaks, None


def last_lines(path, count=40):
    with open(path, "rb") as file:
        file.seek(max(0, path.stat().st_size - 100_000))
        return file.read().decode(errors="replace").splitlines()[-count:]


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


class Heartbeat:
    def __init__(self, path):
        self.path, self.state, self.stop = path, {}, threading.Event()
        self.thread = threading.Thread(target=self.beat, daemon=True)

    def cell(self, name):
        self.state = {"pid": os.getpid(), "cell": name, "started": now()}
        if not self.thread.is_alive():
            self.thread.start()

    def beat(self):
        while True:
            write_json(self.path, self.state | {"updated": now()})
            if self.stop.wait(HEARTBEAT_SECONDS):
                return

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.stop.set()
        if self.thread.is_alive():
            self.thread.join()
        self.path.unlink(missing_ok=True)


def run(experiment, out, windows, seeds, timeout, cpu=False):
    source = source_hashes(experiment)
    if problems := check(experiment):
        print(*(f"{p['rule']} (line {p['line']}): {p['detail']}" for p in problems), sep="\n", file=sys.stderr)
        return 3
    state = Path(os.environ.get("DAWNPROOF_STATE", Path.home() / "state"))
    state.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    with nullcontext() if cpu else open(state / "gpu.lock", "w") as lock:
        if lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
        with Heartbeat(out / "heartbeat.json") as heartbeat:
            return run_cells(experiment, out, windows, seeds, timeout, source, heartbeat, cpu)


def run_cells(experiment, out, windows, seeds, timeout, source, heartbeat, cpu):
    for name in ("run.json", "error.json"):
        (out / name).unlink(missing_ok=True)
    stamp = out / "cells" / "source.json"
    if not stamp.exists() or json.loads(stamp.read_text()) != source:
        # Results and checkpoints of other code must not be mixed into this run.
        for old in out.glob("pred_*.parquet"):
            old.unlink()
        shutil.rmtree(stamp.parent, ignore_errors=True)
        stamp.parent.mkdir()
        write_json(stamp, source)

    scope = json.loads((experiment / "card.json").read_text())["scope"]
    history, series, calendar = load_visible(scope)
    stats = {}
    for window in windows:
        frames = window_frames(history, series, calendar, window)
        for seed in seeds:
            name = f"{window}_{seed}"
            cell, target = out / "cells" / name, out / f"pred_{name}.parquet"
            if not target.exists():
                heartbeat.cell(name)
                predictions, result, reason = run_cell(experiment, cell, frames, seed, timeout, cpu)
                if source_hashes(experiment) != source:
                    reason = "experiment.py, card.json or rules.json changed during the run"
                if reason:
                    write_json(out / "error.json",
                               {"cell": name, "reason": reason, "stderr": last_lines(cell / "stderr.log")})
                    print(f"{name}: {reason}", file=sys.stderr)
                    return 1
                write_json(cell / "cell.json", result)
                predictions.to_parquet(cell / "pred.tmp", index=False)
                os.replace(cell / "pred.tmp", target)
            stats[name] = json.loads((cell / "cell.json").read_text())
    write_json(out / "run.json", {
        "cells": stats, "scope": scope, "series": len(series), "sha256": source,
        "versions": {"python": platform.python_version()} | {name: version(name) for name in LIBRARIES}})
    return 0
