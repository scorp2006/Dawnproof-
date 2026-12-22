# How the parts talk to each other

Two Linux users. `builder` runs the engine, Tirion and training. `judge` owns the hidden data and the scorer. Neither has sudo. They share only `/srv/nightshift` (override with env `NIGHTSHIFT_SHARED`, for tests).

    /srv/nightshift/visible/    judge writes, builder reads
        history.parquet         rules.history_columns, dates before the hidden start, all series, IDs renamed
        calendar.parquet        date, holiday for every date including the hidden week
        sample.json             {"series": [2000 ints]}
        meta.json               {"rules_sha256":..., "series": 50000, "first_date":..., "last_date":...}
    /srv/nightshift/requests/   builder writes: one folder per request
    /srv/nightshift/verdicts/   judge writes, builder reads: one JSON per request, plus ledger.jsonl

`date` is a string YYYY-MM-DD everywhere. `series` and the other IDs are integers.

## Experiment
A folder with `experiment.py` and `card.json`.

`card.json`: {"id": str, "idea": str, "reason": str, "method": str, "future_inputs": [column names used from the forecast days], "scope": "sample"|"full"}

`experiment.py` defines exactly one public function:

    def fit_predict(history, future, seed, workdir):
        # history: pandas DataFrame, rules.history_columns, only days before the window
        # future:  pandas DataFrame, rules.future_columns, the 7 forecast days, one row per series and date
        # seed: int. workdir: pathlib.Path that survives a crash; save checkpoints here.
        # returns: 1-D array of len(future), same row order, finite and >= 0

Allowed imports: numpy, pandas, lightgbm, sklearn, torch, and the standard library modules math, json, pathlib, dataclasses, collections, itertools, functools, warnings, os (os only for environment variables and os.replace). File access only inside `workdir`.

## Runner (builder)
    python -m runner check <experiment_dir>
        exit 0 clean, exit 3 leak or forbidden code. Writes check.json: {"ok": bool, "problems": [{"rule","line","detail"}]}
    python -m runner run <experiment_dir> --out <run_dir> --windows v1 v2 v3 --seeds 1 2
        Each (window, seed) runs as its own process in a bubblewrap sandbox: no network, no home folder, no /srv/nightshift. It sees only the Python environment, the GPU, the experiment folder (read-only), its own input folder (read-only) and its workdir and output folder (writable).
        Finished cells are skipped on a rerun, so a killed run continues.
        Writes <run_dir>/pred_<window>_<seed>.parquet (series, date, prediction), <run_dir>/run.json when all cells finish, heartbeat.json while running.
        `--windows hidden` uses all visible history and forecasts the hidden week.
        One GPU lock: <NIGHTSHIFT_STATE>/gpu.lock (default ~/state).

## Judge request
Folder name = request id, characters [a-z0-9-] only, max 80. Write to `requests/.tmp-<id>/`, then rename to `requests/<id>/`.
`request.json`: {"id", "kind": "validate"|"final", "experiment": str, "scope", "future_inputs": [...]} plus the prediction files:
- validate: pred_v1_1.parquet ... pred_v3_2.parquet (all 6)
- final: pred_hidden_1.parquet, pred_hidden_2.parquet (scored separately, then averaged)

## Verdict: `verdicts/<id>.json`, written atomically, never changed
    {"id","kind","experiment","scope","status":"scored"|"rejected","problems":[str],
     "scores":{"v1_1":{"wape_clean","wape_all","bias_clean","bias_all"},...},
     "mean":{same four}, "best_before":{"experiment","wape_clean"},
     "gain","noise","promoted":bool,"looks_used":int,"looks_max":3,"rules_sha256"}
`best_<scope>.json` in the same folder names the current best. Before any model is promoted it is the stronger baseline.
Problem messages say what is wrong with the request and never contain hidden values.
