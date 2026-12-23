"""Compares the predictions of two runs for the same rows: python -m runner compare <a.parquet> <b.parquet>"""
import json

import pandas as pd

TOLERANCE = 1e-6


def compare(first, second):
    a, b = pd.read_parquet(first), pd.read_parquet(second)
    if not a[["series", "date"]].equals(b[["series", "date"]]):
        raise ValueError("the two files do not have the same rows")
    difference = float((a.prediction - b.prediction).abs().max())
    print(json.dumps({"series": int(a.series.nunique()), "rows": len(a), "max_difference": difference,
                      "same": difference <= TOLERANCE}))
    return 0
