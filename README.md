# Dawnproof

**Bring your data at night. Wake up to proof.**

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=scorp2006_Dawnproof&metric=alert_status)](https://sonarcloud.io/project/overview?id=scorp2006_Dawnproof)

Dawnproof is a data team that works while you sleep. It studies a sales dataset, has ideas for forecasting models, writes the code, trains the models and has them judged. In the morning you get a report where every number comes from a saved result, and every failure is listed next to the wins.

## The app

Four screens, from a raw file to a decision ([`app/`](app)):

1. **New project.** Drop in a sales CSV. It works out the date, the sales and the products, and you correct it.
2. **Data check.** It finds double rows, missing days and broken values, and locks away columns that give the answer away.
3. **Live night.** Watch the ideas come in. Every star is an experiment, higher means less error, and the sky gets light as the night goes on. You can also replay the real 6-hour run, step by step, from its log.
4. **Morning report.** Which ideas beat luck, what it learned about the shops, what to do next, and a forecast to download.

There are two ways to run a night:

| | Quick night | Full night |
| --- | --- | --- |
| Where | In your browser. The file never leaves your computer | On a Linux machine with a GPU |
| Data | Your own sales CSV | FreshRetailNet-50K, set up by hand |
| Ideas and code | 14 built-in ideas, each starting from the best so far | Claude has the ideas, Tirion writes the code |
| Judge | Three past periods, then one hidden period | Three weeks, two seeds, then one hidden week, as a separate Linux user |
| Pull the plug | The worker is killed, finished steps are kept | The engine is killed, Omega carries on |

    python -m http.server 4180 --directory app    # then open http://127.0.0.1:4180

## What a full night leaves behind

The morning report starts with the answer:

![The top of the report: the best model and how close it was, what happened, and a chart of every score in the run](docs/img/morning-report.png)

Below that: what went wrong, what needs your attention and what to try next. A second page has every detail. You can download the winning code with a training checkpoint, its forecasts, and a notebook that works out the score again so you can check it yourself.

The live page while a run is going:

![The live page: best scores so far, time running, the experiment being trained and the latest steps](docs/img/live.png)

Both pictures are from the run of 23 December. The report is the finished one ([all of it](runs/2026-12-23/report/report.md)). The live page was taken while the run was going.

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

## Results so far

From the run of 23 December, on all 50,000 series ([log](runs/2026-12-23), [report](runs/2026-12-23/report/report.md)). It ran for 6.26 hours with no restart and no gap, and nobody touched the engine. Lower is better.

| | Error (`wape_clean`) |
| --- | --- |
| Best simple baseline (average of the last four same weekdays) | 0.3834 |
| Best model of the night before, `e9-full` | 0.3052 |
| Best model now, `e70-full` | **0.3029** |

That is about 21% less error than the baseline, averaged over three test weeks and two seeds. The model is a small neural network. It estimates the coming discounts and looks at up to 12 related products, to see whether their stock-outs pushed buyers its way.

On the hidden week, which chose no model, it scored 0.2888. The night before, `e9-full` scored 0.2879 there, so the small step from 0.3052 to 0.3029 did not show up on that week. The baseline was not scored on it, so these numbers show that the models did not collapse, not how much they gained.

**About the discounts.** The model is never given the real discounts of the days it forecasts. It guesses them from past discounts only, then adjusts its forecast to that guess. The leak check rejects code that reads the real ones.

What did not go well:

- 25 of 29 experiments were not better. In the run of 22 December it was 59 of 66, and one failed.
- The best model won by a close call: a gain of 0.0023 against noise of 0.0022. Another one, `e66-full`, had a slightly lower average (0.3026) but was not promoted, because its gain did not beat the noise.
- The best model forecasts about 6% too little on days without stock-outs.
- On 22 December the laptop fell asleep after 5 of the 6 hours. That run carried on when it woke up, but it is not a 6-hour run ([details](runs/README.md)).

What keeps it going when nobody is there:

- **Jobs outlive the engine.** Training and coding run on their own. After a restart the engine finds them again, and a lock stops the same job from starting twice (`engine/job.mjs`).
- **Waiting is not failing.** When Claude is unavailable, the engine waits, until the reset time if the message names one. It never counts as a crash (`engine/job.mjs`).
- **The GPU stays busy.** While one experiment trains, up to three more are prepared (`engine/loop.mjs`).
- **It knows what fits.** Before a winner goes from 2,000 series to 50,000, the engine estimates time, memory and GPU. If that is too much, Tirion rewrites the code to fit (`engine/loop.mjs`).
- **One bad experiment can't block the night.** After five starts without progress it is given up, with the reason saved (`engine/loop.mjs`).
- **Generated code is never trusted.** Links, pipes, missing, infinite and negative forecasts are all refused (`runner/run.py`).
- **No free looks.** A look at the hidden week is written down before the score is worked out, so a crash can't give one away (`judge/serve.py`).

How we checked the system itself:

- **Rules first.** `rules.json` was committed at 18:35 UTC on 22 December (`7b1b341`), before any model was scored.
- **A cheat on purpose.** Before every run, the checker must catch an experiment that reads the answers. If it does not, the run refuses to start.
- **Killed at six points.** In one experiment, on an earlier version, we killed the engine while it was having an idea, writing code, checking, training (twice) and judging. It finished with every step done once and one verdict. The current version was killed once more, during training, in a separate folder with a stand-in for the judge: the three finished training runs were kept and only the other three were trained.
- **Claude offline.** We cut the connection to Claude in a test, for about 17 minutes. The engine waited, then carried on by itself. A real usage limit has not been tested.

## What each tool does

- **[Omega](https://github.com/future-agi/omega)** runs every experiment as a durable workflow (`engine/run.mjs`). It saves each finished step in SQLite and continues from there after a crash. An interrupted step starts again, so each step first looks for its own saved files and for a job that is still running.
- **[Tirion](https://www.tirioncode.com)** writes the code. It wrote most of this project, and during a run it writes every experiment and shrinks winning ones to fit the full data. It works in one folder. If it asks for a permission, the try ends, because nobody is there to say yes.
- **SonarQube Cloud** checks this project's own code on `main`, and winning code before a person merges it (see below). It does **not** check every experiment written during a run: they pass our leak check only, and the log says "not run" for their code quality.
- **Claude** has the ideas during a run and is the model behind Tirion.

**AI tools used besides Tirion:** Claude and Claude Code. Claude Code (Anthropic's coding agent) helped plan the project and wrote the instructions for Tirion. It reviewed Tirion's code, made small fixes, wrote a few scripts and tests, set up the services, ran the tests, wrote the app in `app/` and wrote most of this text. ElevenLabs made the voice and the music in the demo video.

### SonarQube before a winner is merged

This is for **winning code only**, and a person starts it. It was added after the long runs and was not part of them.

1. `engine/gate.mjs`, a durable Omega workflow, puts the winner's code on its own branch. `ops/publish_gate.sh` pushes the branch and opens a draft pull request.
2. The workflow waits until SonarQube Cloud has checked exactly that commit.
3. If SonarQube finds anything, even with a passing gate, Tirion gets the findings and fixes them. Comments that silence the check are refused.
4. Then the old and the new code are both trained, on the sample data, one test week, one seed and one CPU core. The fix only counts if every forecast is the same and the leak check still passes.
5. The fix goes back to SonarQube, for up to three rounds. When nothing is left, the pull request is marked ready. **It is never merged by itself.**

Tried on one real winner, `e9-full` from the run of 22 December ([pull request 1](https://github.com/scorp2006/Dawnproof-/pull/1), [saved files](runs/2026-12-23-sonarqube-e9-full/)). SonarQube found one issue. Tirion fixed it in one line, all 14,000 forecasts stayed exactly the same, and the second check found nothing.

An earlier try the same day was stopped: training on many CPU cores gave slightly different forecasts each time, even for unchanged code. That is why step 4 uses one core.

```bash
node engine/gate.mjs --id e9-full            # where the runs are
bash ops/publish_gate.sh ~/state/gates       # where git and gh are logged in
```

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
| `app/` | The four screens, the quick night and the replay of a real run |
| `engine/` | Runs the steps, survives crashes, waits when Claude is unavailable |
| `report/` | Business findings and the morning report |
| `web/` | Live page, on this computer only |
| `runs/` | Logs of real runs, unedited |
| `ops/` | Services that keep the loop and the live page running, and the log export |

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

    python -m pytest judge runner report ops
    node --test app/app.test.mjs
    node --test engine/engine.test.mjs engine/loop.test.mjs web/web.test.mjs

## Next

A full night on your own file, started from the New project screen. Today the full engine is set up by hand for one public dataset.

## Limits

- The dataset is public. The judge renames all IDs and training has no network, which lowers the chance that a model knows the answers. It does not remove it.
- 90 days of data cannot show yearly patterns.
- Sales are normalised units, not items or money, so we claim no savings.
- Findings are patterns in past data, not proof of cause.
- Only sales forecasting is tested.
- Many ideas are tried on the same three test weeks, so small wins can be luck. That is why a gain must beat the noise and why one week stays hidden.
- A real Claude usage limit during a run has not been tested, only a stand-in and a cut connection.

## Data and licence

Data: [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) by Dingdong-Inc, CC BY 4.0. It is not included here. The code is under the [MIT licence](LICENSE).
