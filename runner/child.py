"""Runs one cell inside the sandbox: child.py <experiment> <input> <workdir> <output> <seed>"""
import importlib.util
import json
import os
import random
import resource
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

experiment, inputs, workdir, output = map(Path, sys.argv[1:5])
seed = int(sys.argv[5])
history = pd.read_parquet(inputs / "history.parquet")
future = pd.read_parquet(inputs / "future.parquet")
result = future[["series", "date"]].copy()

random.seed(seed)
np.random.seed(seed)
torch.manual_seed(seed)
spec = importlib.util.spec_from_file_location("experiment", experiment / "experiment.py")
module = sys.modules["experiment"] = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

prediction = np.asarray(module.fit_predict(history, future, seed, workdir), dtype=float)
if prediction.shape != (len(result),):
    raise ValueError(f"prediction has shape {prediction.shape}, expected ({len(result)},)")
if not (np.isfinite(prediction).all() and (prediction >= 0).all()):
    raise ValueError("prediction has missing, infinite or negative values")

peak = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else 0
ram = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024  # KiB on Linux
(output / "stats.json").write_text(json.dumps({"peak_gpu_bytes": peak, "peak_ram_bytes": ram}))
result.assign(prediction=prediction).to_parquet(output / "pred.tmp", index=False)
os.replace(output / "pred.tmp", output / "pred.parquet")
