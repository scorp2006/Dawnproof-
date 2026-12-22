# Dawnproof

**Bring your data at night. Wake up to proof.**

Dawnproof is a data team that works while you sleep. It studies a sales dataset, has ideas for forecasting models, writes the code, trains the models and has them judged. In the morning you get a report where every number comes from a saved result, and every failure is listed next to the wins.

## Why

An AI that builds models and also marks its own work can fool itself, and you. It can peek at the answers, change the metric, or keep trying until luck looks like skill. Dawnproof splits the two jobs: the agents never see the hidden days, and they cannot change the rules or the scores.

## How a night runs

    findings -> idea -> code -> leak check -> training -> judge -> lesson -> next idea

1. **Findings.** Plain code looks for patterns in the sales data, then tests each one on later days. Some patterns do not hold, and the report says so.
2. **Idea.** Claude proposes one experiment, knowing the earlier results and lessons.
3. **Code.** Tirion writes the experiment.
4. **Check.** A checker rejects code that uses anything nobody would know in advance, such as tomorrow's weather or stock-outs.
5. **Training.** Six runs (three weeks, two seeds), each in a sandbox with no network and no access to the rest of the machine.
6. **Judge.** A separate Linux user scores the forecasts. A model is promoted only if its gain is larger than the noise between weeks and seeds.
7. **Lesson.** The result and its cause are saved for the next idea.

Omega runs these steps as a durable workflow. Every step is saved before the next begins, so after a crash or a power cut the same command carries on.

## The rules

The metric, the test weeks and the promotion rule are in [rules.json](rules.json) and [docs/RULES.md](docs/RULES.md). They were committed before the first score existed. In short:

- Forecast 7 days of sales for each store and product.
- Main score: `wape_clean`, the total absolute error divided by total sales, on days without stock-outs. Lower is better.
- The bar to beat is the stronger of two simple baselines: last week's sales, or the average of the last four same weekdays.
- One more week stays hidden. It can be looked at three times at most, and it never chooses a model.

## Parts

| Folder | What it does |
| --- | --- |
| `judge/` | Owns the hidden data, computes the scores, keeps a ledger of every hidden look |
| `runner/` | Checks code for leaks and trains it in a sandbox |
| `engine/` | Runs the steps, survives crashes, waits when Claude is unavailable |
| `report/` | Business findings and the morning report |
| `web/` | Live page, on this computer only |

How they talk to each other: [docs/CONTRACT.md](docs/CONTRACT.md).

## Run it

You need Linux or WSL2, Python 3.12 with `uv`, Node 24, `bubblewrap`, Claude Code and Tirion, both signed in. An NVIDIA GPU helps with neural networks.

    uv sync
    npm ci
    python -m judge prepare                     # once, as the separate judge user
    node engine/run.mjs --id e1 --scope sample  # one experiment
    node engine/loop.mjs --hours 6              # a whole night
    python -m report findings && python -m report build
    node web/server.mjs                         # http://127.0.0.1:4173

Tests:

    python -m pytest judge runner report
    node --test engine/engine.test.mjs engine/loop.test.mjs web/web.test.mjs

## Limits

- The dataset is public. The judge renames all IDs and training has no network, which lowers the chance that a model knows the answers. It does not remove it.
- 90 days of data cannot show yearly patterns.
- Sales are normalised units, not items or money, so we claim no savings.
- Findings are patterns in past data, not proof of cause.
- Only sales forecasting is tested.

## Data and licence

Data: [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) by Dingdong-Inc, CC BY 4.0. It is not included here. The code is under the [MIT licence](LICENSE).
