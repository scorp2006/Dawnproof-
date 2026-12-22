import json
import os

import numpy as np
import pandas as pd
import pytest

from judge import serve as srv
from judge.common import RULES, START
from judge.prepare import RAW, prepare, verify

N = 4
DATES = pd.date_range("2024-05-01", RULES["hidden"]["end"]).strftime("%Y-%m-%d")
WINDOWS = RULES["validation_windows"]


def raw_frame():
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"store_id": np.repeat([10, 10, 20, 20], len(DATES)),
                       "product_id": np.repeat([5, 6, 5, 7], len(DATES)), "dt": np.tile(DATES, N)})
    for column in set(RAW) - set(df):
        df[column] = 1
    df["sale_amount"] = rng.uniform(1, 2, len(df))
    df["stock_hour6_22_cnt"] = rng.integers(0, 2, len(df))
    df["discount"] = rng.uniform(0.5, 1, len(df))
    return df


def write_raw(folder, df):
    folder.mkdir()
    df[df.dt < START].to_parquet(folder / "train.parquet")
    df[df.dt >= START].to_parquet(folder / "eval.parquet")


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("JUDGE_HOME", str(tmp_path / "private"))
    monkeypatch.setenv("NIGHTSHIFT_SHARED", str(tmp_path / "shared"))
    monkeypatch.setitem(RULES, "scopes", {"sample": 2, "full": N})
    (tmp_path / "shared/requests").mkdir(parents=True)
    write_raw(tmp_path / "raw", raw_frame())
    return tmp_path


@pytest.fixture
def judge(env):
    prepare(env / "raw")
    return srv.Judge()


def predictions(judge, window, factor):
    """The truth times `factor`, so wape_clean is exactly |factor - 1|."""
    first = judge.dates.index({**WINDOWS, "hidden": START}[window])
    return pd.DataFrame({"series": np.repeat(np.arange(N), 7), "date": np.tile(judge.dates[first:first + 7], N),
                         "prediction": judge.sales[:, first:first + 7].ravel() * factor})


def request(judge, rid, kind="validate", factors=1.0, edit=lambda df: df, **fields):
    """Write a full-scope request; `factors` is one number or one per file."""
    folder = judge.requests / rid
    folder.mkdir()
    windows = WINDOWS if kind == "validate" else ["hidden"]
    cells = [(w, s) for w in windows for s in RULES["seeds"]]
    for (w, s), factor in zip(cells, np.broadcast_to(factors, len(cells))):
        edit(predictions(judge, w, factor)).to_parquet(folder / f"pred_{w}_{s}.parquet", index=False)
    body = {"id": rid, "kind": kind, "experiment": rid, "scope": "full", "future_inputs": ["holiday"]} | fields
    (folder / "request.json").write_text(json.dumps(body))
    return folder


def verdict(judge, rid):
    return json.loads((judge.verdicts / f"{rid}.json").read_text())


def ask(judge, rid, *args, **kwargs):
    request(judge, rid, *args, **kwargs)
    judge.poll()
    return verdict(judge, rid)


def test_scores_by_hand():
    actual, stockout, predicted = np.array([2., 4., 4.]), np.array([0, 0, 3]), np.array([3., 2., 9.])
    assert srv.score(actual, stockout, predicted) == {
        "wape_clean": 3 / 6, "wape_all": 8 / 10, "bias_clean": -1 / 6, "bias_all": 4 / 10}


def test_baselines_by_hand():
    sales = np.repeat([[1., 2., 3., 6., 99.]], 7, axis=1) + np.tile(np.arange(7), 5)
    assert srv.baseline("last_week", sales, 28).tolist() == [[6, 7, 8, 9, 10, 11, 12]]
    assert srv.baseline("weekday_mean_4", sales, 28).tolist() == [[3, 4, 5, 6, 7, 8, 9]]


def replace(column, value):
    def edit(df):
        df.loc[0, column] = value
        return df
    return edit


@pytest.mark.parametrize("edit, problem", [
    (lambda df: df[1:], "has missing rows"),
    (lambda df: pd.concat([df, df[:1]]), "has duplicated rows"),
    (lambda df: pd.concat([df, df[:1].assign(series=99)]), "has extra rows"),
    (lambda df: pd.concat([df, df[:1].assign(date="2024-01-01")]), "has extra rows"),
    (lambda df: pd.concat([df] * 3), "far too many rows"),
    (replace("prediction", np.nan), "missing, infinite or negative"),
    (replace("prediction", np.inf), "missing, infinite or negative"),
    (replace("prediction", -0.1), "missing, infinite or negative"),
    (replace("date", None), "without a series or date"),
    (lambda df: df.assign(extra=1), "exactly the columns"),
    (lambda df: df.astype({"series": str}), "needs integer series"),
])
def test_bad_predictions_rejected(judge, edit, problem):
    v = ask(judge, "bad", edit=edit)
    assert v["status"] == "rejected" and len(v["problems"]) == 6
    assert all(problem in p for p in v["problems"])


def test_row_order_does_not_matter(judge):
    v = ask(judge, "shuffled", factors=1.1, edit=lambda df: df.sample(frac=1, random_state=0))
    assert v["mean"]["wape_clean"] == pytest.approx(0.1)


def test_leaky_future_inputs_rejected(judge):
    v = ask(judge, "leaky", future_inputs=["holiday", "discount"])
    assert v["status"] == "rejected" and len(v["problems"]) == 1
    assert "leak" in v["problems"][0] and "discount" in v["problems"][0]


def test_promotion(judge):
    first = json.loads((judge.verdicts / "best_full.json").read_text())
    assert first["experiment"] in RULES["baselines"]
    v = ask(judge, "good", factors=1.1)
    assert v["promoted"] and v["best_before"]["experiment"] == first["experiment"]
    assert json.loads((judge.verdicts / "best_full.json").read_text())["experiment"] == "good"

    v = ask(judge, "noisy", factors=[1.0, 1.0, 1.1, 1.1, 1.18, 1.18])  # d = .1, 0, -.08
    assert v["gain"] == pytest.approx(0.02 / 3) and v["noise"] == pytest.approx(np.std([.1, 0, -.08], ddof=1))
    assert not v["promoted"]
    v = ask(judge, "seed-noise", factors=[1.0, 1.18] * 3)  # d = .1, -.08 in every window
    assert v["gain"] == pytest.approx(0.01) and v["noise"] == pytest.approx(np.std([.1, -.08], ddof=1))
    assert not v["promoted"]
    v = ask(judge, "worse", factors=1.2)
    assert v["gain"] == pytest.approx(-0.1) and not v["promoted"]
    assert json.loads((judge.verdicts / "best_sample.json").read_text())["experiment"] in RULES["baselines"]


def test_promotion_survives_crash_before_verdict(judge, monkeypatch):
    request(judge, "good", factors=1.1)
    with monkeypatch.context() as m:
        m.setattr(srv, "write_json", crash_on("good.json", srv.write_json))
        with pytest.raises(KeyboardInterrupt):
            judge.poll()
    judge.poll()
    assert verdict(judge, "good")["promoted"]


def crash_on(name, write):
    def wrapped(path, *args):
        if path.name == name:
            raise KeyboardInterrupt
        write(path, *args)
    return wrapped


def test_symlinks_and_odd_names(judge, env):
    secret = env / "secret"
    secret.write_text("SECRET")
    folder = request(judge, "link")
    (folder / "request.json").rename(folder / "real.json")
    (folder / "request.json").symlink_to(secret)
    (judge.requests / "dirlink").symlink_to(folder)
    os.mkfifo(request(judge, "pipe") / "x")
    (judge.requests / "pipe/request.json").rename(judge.requests / "pipe/real.json")
    (judge.requests / "pipe/x").rename(judge.requests / "pipe/request.json")
    (judge.requests / "Bad_Name").mkdir()
    judge.poll()
    for rid in ("link", "dirlink", "pipe"):
        assert verdict(judge, rid)["status"] == "rejected"
        assert "SECRET" not in json.dumps(verdict(judge, rid))
    assert not (judge.verdicts / "Bad_Name.json").exists()


def test_hidden_looks(judge, monkeypatch):
    assert ask(judge, "early", "final")["status"] == "rejected"
    for i in range(4):
        assert ask(judge, f"m{i}", factors=1.1 - i / 50)["promoted"]
    assert ask(judge, "f0-bad", "final", experiment="m0", edit=lambda df: df[1:])["looks_used"] == 0

    request(judge, "f0", "final", experiment="m0", factors=[1.1, 1.3])
    with monkeypatch.context() as m:
        def killed(*_):
            raise KeyboardInterrupt
        m.setattr(srv, "score", killed)
        with pytest.raises(KeyboardInterrupt):
            judge.poll()
    assert len(judge.ledger()) == 1 and not (judge.verdicts / "f0.json").exists()
    judge.poll()
    v = verdict(judge, "f0")
    assert v["looks_used"] == 1 and v["mean"]["wape_clean"] == pytest.approx(0.2)

    again = ask(judge, "f0-again", "final", experiment="m0", factors=9)
    assert again["scores"] == v["scores"] and again["looks_used"] == 1
    assert ask(judge, "f1", "final", experiment="m1")["looks_used"] == 2
    assert ask(judge, "f2", "final", experiment="m2")["looks_used"] == 3
    v = ask(judge, "f3", "final", experiment="m3")
    assert v["problems"] == ["no hidden looks left"] and v["scores"] == {} and v["looks_used"] == 3
    assert ask(judge, "f0-third", "final", experiment="m0")["scores"] == again["scores"]
    assert (judge.verdicts / "ledger.jsonl").read_text() == (judge.home / "ledger.jsonl").read_text()


def test_visible_files_hold_no_hidden_rows(judge, env):
    visible = env / "shared/visible"
    history = pd.read_parquet(visible / "history.parquet")
    assert history.date.max() < START and list(history) == RULES["history_columns"]
    assert list(pd.read_parquet(visible / "calendar.parquet")) == ["date", "holiday"]
    assert (env / "private").stat().st_mode & 0o777 == 0o700
    assert (env / "private/truth.parquet").stat().st_mode & 0o777 == 0o600
    assert (visible / "history.parquet").stat().st_mode & 0o777 == 0o644
    assert verify() == []

    truth = pd.read_parquet(env / "private/truth.parquet")
    truth.to_parquet(visible / "history.parquet", index=False)
    assert verify() == ["history.parquet has rows from the hidden start onward"]
    # A hidden value hidden under a visible date.
    history.loc[0, "sales"] = truth.sales.iloc[-1]
    history.to_parquet(visible / "history.parquet", index=False)
    assert verify() == ["history.parquet differs from the rows before the hidden start"]


def test_renaming_keeps_every_row(judge, env):
    ids = json.loads((env / "private/ids.json").read_text())
    raw = raw_frame().assign(store=lambda d: d.store_id.astype(str).map(ids["store"]),
                             product=lambda d: d.product_id.astype(str).map(ids["product"]))
    truth = pd.read_parquet(env / "private/truth.parquet")
    both = truth.merge(raw, left_on=["store", "product", "date"], right_on=["store", "product", "dt"])
    assert len(both) == len(raw) and (both.sales == both.sale_amount).all()


def test_holiday_must_be_national(env):
    df = raw_frame()
    df.loc[0, "holiday_flag"] = 0
    write_raw(env / "varying", df)
    with pytest.raises(SystemExit, match="holiday flag differs.*2024-05-01"):
        prepare(env / "varying")


def test_error_does_not_stop_the_loop(judge, monkeypatch):
    real = srv.compare
    monkeypatch.setattr(srv, "compare", lambda best, new: 1 / 0 if new["v1_1"]["wape_all"] > 1 else real(best, new))
    request(judge, "a-breaks", factors=5)
    folder = request(judge, "b-garbage")
    (folder / "request.json").write_text("[" * 100_000)
    (request(judge, "c-garbage") / "pred_v1_1.parquet").write_bytes(b"PAR1 nonsense PAR1")
    request(judge, "d-good", factors=1.1)
    judge.poll()
    assert verdict(judge, "a-breaks")["problems"] == ["internal error"]
    assert "ZeroDivisionError" in (judge.home / "errors.log").read_text()
    assert verdict(judge, "b-garbage")["problems"] == ["request.json is not valid JSON"]
    assert verdict(judge, "c-garbage")["problems"] == ["pred_v1_1.parquet is not a readable prediction file"]
    assert verdict(judge, "d-good")["status"] == "scored"

    before = (judge.verdicts / "a-breaks.json").stat().st_mtime_ns
    judge.poll()
    assert (judge.verdicts / "a-breaks.json").stat().st_mtime_ns == before
