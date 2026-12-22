import fcntl
import json
import os
import re
import stat
import time
import traceback
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from .common import RULES, RULES_SHA256, START, home, public_folder, shared, write_atomic, write_json

MAX_BYTES = 64 * 1024 * 1024
MAX_PROBLEMS = 20
DAYS = RULES["horizon_days"]
SEEDS = RULES["seeds"]
MAX_LOOKS = RULES["hidden"]["max_looks"]
METRICS = ["wape_clean", "wape_all", "bias_clean", "bias_all"]


class Reject(Exception):
    """Each argument is a problem that is safe to show to the requester."""


def score(actual, stockout, predicted) -> dict:
    error, clean = predicted - actual, stockout == 0
    total, total_clean = actual.sum(), actual[clean].sum()
    values = (np.abs(error[clean]).sum() / total_clean, np.abs(error).sum() / total,
              error[clean].sum() / total_clean, error.sum() / total)
    return dict(zip(METRICS, map(float, values)))


def mean_scores(cells: dict) -> dict:
    return {m: float(np.mean([c[m] for c in cells.values()])) for m in METRICS}


def baseline(name: str, sales, start: int):
    """Forecast for the DAYS columns from `start`, using only earlier columns."""
    weeks = {"last_week": 1, "weekday_mean_4": 4}[name]
    return np.mean([sales[:, start - 7 * k:start - 7 * k + DAYS] for k in range(1, weeks + 1)], axis=0)


def compare(best: dict, new: dict) -> tuple[float, float, bool]:
    main = RULES["main_metric"]
    d = np.array([[best[f"{w}_{s}"][main] - new[f"{w}_{s}"][main] for s in SEEDS]
                  for w in RULES["validation_windows"]])
    gain = float(d.mean())
    noise = float(np.sqrt(d.mean(axis=1).var(ddof=1) + d.var(axis=1, ddof=1).mean()))
    return gain, noise, gain > 0 and gain > noise


def read_file(folder: int, name: str) -> bytes:
    try:
        # O_NONBLOCK: opening a named pipe must not hang the judge.
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
    except FileNotFoundError:
        raise Reject(f"{name} is missing")
    except OSError:
        raise Reject(f"{name} cannot be opened as a regular file")
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise Reject(f"{name} is not a regular file")
        with open(fd, "rb", closefd=False) as f:
            data = f.read(MAX_BYTES + 1)
    finally:
        os.close(fd)
    if len(data) > MAX_BYTES:
        raise Reject(f"{name} is larger than 64 MB")
    return data


def parse_predictions(data: bytes, name: str, series, dates: list[str]):
    """Predictions as an array [series, day]; `series` is sorted."""
    size = len(series) * len(dates)
    try:
        # Dates stay dictionary-encoded so a small file cannot expand into huge strings.
        file = pq.ParquetFile(pa.BufferReader(data), read_dictionary=["date"])
        schema = file.schema_arrow
        if sorted(schema.names) != ["date", "prediction", "series"]:
            raise Reject(f"{name} must have exactly the columns series, date, prediction")
        date_type = schema.field("date").type
        if pa.types.is_dictionary(date_type):
            date_type = date_type.value_type
        if not (pa.types.is_integer(schema.field("series").type)
                and pa.types.is_floating(schema.field("prediction").type)
                and (pa.types.is_string(date_type) or pa.types.is_large_string(date_type))):
            raise Reject(f"{name} needs integer series, string date and float prediction")
        if sum(file.metadata.row_group(i).num_rows for i in range(file.metadata.num_row_groups)) > 2 * size:
            raise Reject(f"{name} has far too many rows")
        table = file.read(use_threads=False)
        if table["series"].null_count or table["date"].null_count:
            raise Reject(f"{name} has rows without a series or date")
        ids = table["series"].cast(pa.int64()).to_numpy()
        day = pc.index_in(table["date"], value_set=pa.array(dates, date_type)).fill_null(-1).to_numpy()
        values = table["prediction"].to_numpy().astype(np.float64)
    except (pa.ArrowException, OSError, ValueError):
        raise Reject(f"{name} is not a readable prediction file")

    row = np.searchsorted(series, ids).clip(max=len(series) - 1)
    known = (series[row] == ids) & (day >= 0)
    position = (row * len(dates) + day)[known]
    counts = np.bincount(position, minlength=size)
    problems = [text for bad, text in [
        (not known.all(), "has extra rows outside the requested series and dates"),
        ((counts > 1).any(), "has duplicated rows"),
        ((counts == 0).any(), "has missing rows"),
        (not (np.isfinite(values) & (values >= 0)).all(), "has missing, infinite or negative predictions"),
    ] if bad]
    if problems:
        raise Reject(*(f"{name} {p}" for p in problems))
    predicted = np.empty(size)
    predicted[position] = values
    return predicted.reshape(len(series), len(dates))


class Judge:
    def __init__(self):
        self.home, self.requests = home(), shared() / "requests"
        if not self.requests.is_dir():
            raise SystemExit("the requests folder is missing; it must be writable by the requester")
        self.verdicts = public_folder("verdicts")
        # Held for the life of the process: two judges could spend the same look twice.
        self.lock = open(self.home / "lock", "w")
        fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

        truth = pd.read_parquet(self.home / "truth.parquet", columns=["series", "date", "sales", "stockout_hours"])
        n = truth.series.iloc[-1] + 1  # rows are a full grid sorted by series 0..n-1, then date
        self.dates = truth.date.iloc[:len(truth) // n].tolist()
        self.sales = truth.sales.to_numpy(np.float64).reshape(n, -1)
        self.stockout = truth.stockout_hours.to_numpy().reshape(n, -1)
        sample = json.loads((self.home / "sample.json").read_text())["series"]
        self.scopes = {"sample": np.array(sample), "full": np.arange(n)}

        self.start_baselines()
        self.publish_ledger()

    # state.json: best per scope, promoted full-scope experiments, saved hidden scores and
    # the last promoting verdict. One file, so a crash cannot leave them disagreeing.
    def state(self) -> dict:
        path = self.home / "state.json"
        return json.loads(path.read_text()) if path.exists() else {
            "best": {}, "promoted": [], "finals": {}, "last_promotion": None}

    def save_state(self, state: dict):
        write_json(self.home / "state.json", state, 0o600)

    def ledger(self) -> list[dict]:
        path = self.home / "ledger.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def publish_ledger(self):
        path = self.home / "ledger.jsonl"
        if path.exists():
            write_atomic(self.verdicts / "ledger.jsonl", path.read_bytes(), 0o644)

    def publish_best(self, scope: str):
        write_json(self.verdicts / f"best_{scope}.json", self.state()["best"][scope], 0o644)

    def score_window(self, scope: str, start: str, predicted) -> dict:
        rows, first = self.scopes[scope], self.dates.index(start)
        days = slice(first, first + DAYS)
        return score(self.sales[rows, days], self.stockout[rows, days], predicted)

    def start_baselines(self):
        state = self.state()
        for scope, rows in self.scopes.items():
            results = {}
            for name in RULES["baselines"]:
                cells = {}
                for window, start in RULES["validation_windows"].items():
                    predicted = baseline(name, self.sales[rows], self.dates.index(start))
                    result = self.score_window(scope, start, predicted)
                    cells |= {f"{window}_{seed}": result for seed in SEEDS}
                results[name] = cells
                print(f"baseline {name} {scope}: {mean_scores(cells)}", flush=True)
            if scope not in state["best"]:
                name = min(results, key=lambda b: mean_scores(results[b])[RULES["main_metric"]])
                state["best"][scope] = self.best_entry(name, scope, results[name])
        self.save_state(state)
        for scope in self.scopes:
            self.publish_best(scope)

    @staticmethod
    def best_entry(experiment: str, scope: str, cells: dict) -> dict:
        return {"experiment": experiment, "scope": scope, "wape_clean": mean_scores(cells)["wape_clean"],
                "scores": cells}

    def read_request(self, folder: int, verdict: dict):
        """Check request.json and copy its valid fields into the verdict."""
        try:
            request = json.loads(read_file(folder, "request.json"))
        except (ValueError, RecursionError):
            raise Reject("request.json is not valid JSON")
        if not isinstance(request, dict):
            raise Reject("request.json must be an object")
        problems = []
        if request.get("id") != verdict["id"]:
            problems.append("id must equal the folder name")
        experiment = request.get("experiment")
        for key, ok, text in [
            ("kind", request.get("kind") in ("validate", "final"), "validate or final"),
            ("scope", request.get("scope") in tuple(self.scopes), "sample or full"),
            ("experiment", isinstance(experiment, str) and 0 < len(experiment) <= 200, "a text of 1 to 200 characters"),
        ]:
            if ok:
                verdict[key] = request[key]
            else:
                problems.append(f"{key} must be {text}")
        inputs = request.get("future_inputs")
        if isinstance(inputs, list):
            problems += [f"leak: future_inputs has {str(c)[:80]!r}, which is not known for the forecast days"
                         for c in inputs if c not in RULES["future_columns"]]
        else:
            problems.append("future_inputs must be a list")
        if problems:
            raise Reject(*problems[:MAX_PROBLEMS])

    def read_predictions(self, folder: int, scope: str, windows: dict) -> dict:
        predictions, problems = {}, []
        for window, start in windows.items():
            first = self.dates.index(start)
            for seed in SEEDS:
                name = f"pred_{window}_{seed}.parquet"
                try:
                    predictions[f"{window}_{seed}"] = start, parse_predictions(
                        read_file(folder, name), name, self.scopes[scope], self.dates[first:first + DAYS])
                except Reject as e:
                    problems += e.args
        if problems:
            raise Reject(*problems[:MAX_PROBLEMS])
        return predictions

    def score_all(self, scope: str, predictions: dict) -> dict:
        return {cell: self.score_window(scope, start, p) for cell, (start, p) in predictions.items()}

    def validate(self, folder: int, verdict: dict) -> dict:
        scope, experiment = verdict["scope"], verdict["experiment"]
        cells = self.score_all(scope, self.read_predictions(folder, scope, RULES["validation_windows"]))
        state = self.state()
        best = state["best"][scope]
        gain, noise, promoted = compare(best["scores"], cells)
        scored = verdict | {"status": "scored", "scores": cells, "mean": mean_scores(cells),
                            "best_before": {k: best[k] for k in ("experiment", "wape_clean")},
                            "gain": gain, "noise": noise, "promoted": promoted}
        if promoted:
            state["best"][scope] = self.best_entry(experiment, scope, cells)
            if scope == "full":
                state["promoted"].append(experiment)
            state["last_promotion"] = scored
            self.save_state(state)
        return scored

    def final(self, folder: int, verdict: dict) -> dict:
        experiment, state = verdict["experiment"], self.state()
        if verdict["scope"] != "full" or experiment not in state["promoted"]:
            raise Reject("final needs an experiment promoted by a validate request with scope full")
        if experiment not in state["finals"]:
            ledger = self.ledger()
            counted = any(line["experiment"] == experiment for line in ledger)
            if not counted and len(ledger) >= MAX_LOOKS:
                raise Reject("no hidden looks left")
            predictions = self.read_predictions(folder, "full", {"hidden": START})
            if not counted:
                ledger.append({"look": len(ledger) + 1, "experiment": experiment, "request": verdict["id"],
                               "time": datetime.now(timezone.utc).isoformat(timespec="seconds")})
                write_atomic(self.home / "ledger.jsonl",
                             "".join(json.dumps(line) + "\n" for line in ledger).encode(), 0o600)
                self.publish_ledger()
            state["finals"][experiment] = self.score_all("full", predictions)
            self.save_state(state)
        cells = state["finals"][experiment]
        return verdict | {"status": "scored", "scores": cells, "mean": mean_scores(cells),
                          "looks_used": len(self.ledger())}

    def process(self, requests: int, request_id: str):
        verdict = {"id": request_id, "kind": None, "experiment": None, "scope": None, "status": "rejected",
                   "problems": [], "scores": {}, "mean": None, "best_before": None, "gain": None, "noise": None,
                   "promoted": False, "looks_used": len(self.ledger()), "looks_max": MAX_LOOKS,
                   "rules_sha256": RULES_SHA256}
        last = self.state()["last_promotion"]
        if last and last["id"] == request_id:
            verdict = last  # promoted, then stopped before the verdict was written
        else:
            try:
                try:
                    folder = os.open(request_id, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=requests)
                except OSError:
                    raise Reject("the request is not a readable folder")
                try:
                    self.read_request(folder, verdict)
                    verdict = (self.validate if verdict["kind"] == "validate" else self.final)(folder, verdict)
                finally:
                    os.close(folder)
            except Reject as e:
                verdict["problems"] = list(e.args)
            except Exception:
                self.log_error()
                verdict |= {"problems": ["internal error"], "looks_used": len(self.ledger())}
        write_json(self.verdicts / f"{request_id}.json", verdict, 0o644)
        if verdict["promoted"]:
            self.publish_best(verdict["scope"])
        print(f"{request_id}: {verdict['status']}", flush=True)

    def log_error(self):
        fd = os.open(self.home / "errors.log", os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with open(fd, "w") as f:
            f.write(f"{datetime.now(timezone.utc).isoformat()}\n{traceback.format_exc()}\n")

    def poll(self):
        """Judge every waiting request, oldest first."""
        requests = os.open(self.requests, os.O_RDONLY | os.O_DIRECTORY)
        try:
            waiting = [(os.stat(name, dir_fd=requests, follow_symlinks=False).st_mtime_ns, name)
                       for name in os.listdir(requests)
                       if re.fullmatch(r"[a-z0-9-]{1,80}", name) and not (self.verdicts / f"{name}.json").exists()]
            for _, name in sorted(waiting):
                try:
                    self.process(requests, name)
                except Exception:
                    self.log_error()
        finally:
            os.close(requests)


def serve(once: bool):
    judge = Judge()
    while True:
        try:
            judge.poll()
        except Exception:
            judge.log_error()
        if once:
            return
        time.sleep(2)
