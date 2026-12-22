import json
import secrets
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from .common import RULES, RULES_SHA256, START, home, public_folder, write_atomic, write_json

RAW = {
    "city_id": "city", "store_id": "store", "management_group_id": "group",
    "first_category_id": "cat1", "second_category_id": "cat2", "third_category_id": "cat3",
    "product_id": "product", "dt": "date", "sale_amount": "sales",
    "stock_hour6_22_cnt": "stockout_hours", "discount": "discount", "holiday_flag": "holiday",
    "activity_flag": "activity", "precpt": "rain", "avg_temperature": "temperature",
    "avg_humidity": "humidity", "avg_wind_level": "wind",
}
IDS = ["series", "store", "product", "city", "group", "cat1", "cat2", "cat3"]


def _rng():
    return np.random.default_rng(secrets.randbits(128))


def _parquet(df: pd.DataFrame) -> bytes:
    return df.to_parquet(index=False)


def _calendar(df: pd.DataFrame) -> pd.DataFrame:
    return df[["date", "holiday"]].drop_duplicates().sort_values("date", ignore_index=True)


def _meta(history: pd.DataFrame) -> dict:
    return {"rules_sha256": RULES_SHA256, "series": history.series.nunique(),
            "first_date": history.date.min(), "last_date": history.date.max()}


def prepare(raw: Path):
    private = home()
    if (private / "truth.parquet").exists():
        raise SystemExit("already prepared: new IDs would invalidate every earlier score")
    df = pd.concat([pd.read_parquet(raw / f"{part}.parquet", columns=list(RAW)) for part in ("train", "eval")],
                   ignore_index=True).rename(columns=RAW)

    calendar = _calendar(df)
    varying = calendar.date[calendar.date.duplicated()].unique()
    if len(varying):
        raise SystemExit(f"holiday flag differs between series on: {', '.join(varying)}")
    measured = df[["sales", "stockout_hours"]]
    if not ((measured >= 0) & (measured < np.inf)).all(axis=None):
        raise SystemExit("sales or stockout_hours has missing, infinite or negative values")

    df["series"] = df.store * (df["product"].max() + 1) + df["product"]
    ids = {}
    for name in IDS:
        original, codes = np.unique(df[name], return_inverse=True)
        renamed = _rng().permutation(len(original))
        df[name] = renamed[codes]
        ids[name] = dict(zip(original.tolist(), renamed.tolist()))
    df = df[RULES["history_columns"]].sort_values(["series", "date"], ignore_index=True)

    n = len(ids["series"])
    if n != RULES["scopes"]["full"]:
        raise SystemExit(f"expected {RULES['scopes']['full']} series, found {n}")
    dates = pd.date_range(df.date.min(), RULES["hidden"]["end"]).strftime("%Y-%m-%d").to_numpy()
    if len(df) != n * len(dates) or not (df.date.to_numpy() == np.tile(dates, n)).all():
        raise SystemExit("every series must have exactly one row for every date")

    sample = {"series": np.sort(_rng().choice(n, RULES["scopes"]["sample"], replace=False)).tolist()}
    history = df[df.date < START]
    visible = public_folder("visible")
    write_json(private / "ids.json", ids, 0o600)
    write_json(private / "sample.json", sample, 0o600)
    write_atomic(visible / "history.parquet", _parquet(history), 0o644)
    write_atomic(visible / "calendar.parquet", _parquet(calendar), 0o644)
    write_json(visible / "sample.json", sample, 0o644)
    write_json(visible / "meta.json", _meta(history), 0o644)
    # Last, so that its existence means everything above is complete.
    write_atomic(private / "truth.parquet", _parquet(df), 0o600)


def verify() -> list[str]:
    """Problems found in the visible files; empty when nothing hidden is in them."""
    private, visible = home(), public_folder("visible")
    problems = []
    names = {p.name for p in visible.iterdir()}
    expected = {"history.parquet", "calendar.parquet", "sample.json", "meta.json"}
    if names != expected:
        return [f"unexpected or missing files: {sorted(names ^ expected)}"]

    truth = pd.read_parquet(private / "truth.parquet")
    past = truth[truth.date < START].reset_index(drop=True)
    if pq.read_schema(visible / "history.parquet").names != RULES["history_columns"]:
        problems.append("history.parquet has the wrong columns")
    else:
        history = pd.read_parquet(visible / "history.parquet")
        if (history.date >= START).any():
            problems.append("history.parquet has rows from the hidden start onward")
        elif not history.equals(past):
            problems.append("history.parquet differs from the rows before the hidden start")
    if not pd.read_parquet(visible / "calendar.parquet").equals(_calendar(truth)):
        problems.append("calendar.parquet is not exactly the dates and the holiday flag")
    if (visible / "sample.json").read_bytes() != (private / "sample.json").read_bytes():
        problems.append("sample.json differs from the judge's sample")
    if json.loads((visible / "meta.json").read_text()) != _meta(past):
        problems.append("meta.json has unexpected content")
    return problems
