# Logs of real runs

The files are copies of what the engine wrote while it ran. No line was edited. Times are UTC.

## 2026-12-23

**This run is still finishing its last training. These files are a copy made at 15:34 UTC; the full log replaces them when it ends.**

Started 23 Dec 09:30:51, planned for 6 hours, and took no new work after 15:30:51. Nobody touched the engine while it ran. So far the log covers 6.01 hours, with no restart and no gap in `heartbeat.log` (one line every 10 seconds).

29 experiments got a result: 25 on the small sample, 4 on the full data. What is still running is the one look at the hidden week with the best model.

## 2026-12-22

Started 22 Dec 20:14, planned for 6 hours. Nobody touched the engine while it ran.

- It worked for about 5 hours, until 01:12. Then the laptop, running on battery, had its lid closed and went to sleep. It was awake again for a moment at 03:12 and properly at 09:23. `heartbeat.log` (one line every 10 seconds) shows the gap.
- After waking, it finished the experiment it was training, took its one look at the hidden week and ended at 09:29. One coding job was cut off by the sleep and was left for the next run.
- So this is **not** a 6-hour unattended run. It is a 5-hour run, a long sleep and 6 more minutes of work.

66 experiments got a result: 63 on the small sample, 3 on the full data.

| Result | Count |
| --- | --- |
| Promoted on the sample | 3 |
| Promoted on the full data | 3 |
| Not better | 59 |
| Failed (training crashed three times) | 1 |

Tirion stopped twice because it asked for a permission it does not have. Both times the engine started it again and it finished.

| File | What it is |
| --- | --- |
| `events.jsonl` | Every step of the run |
| `lessons.jsonl` | Idea, method, result and cause of each experiment |
| `heartbeat.log` | Proof of when the machine was awake |
| `best-full.json` | The judge's verdict on the best full-data model |
| `hidden-week.json` | The judge's verdict on the hidden week |
| `best-full-experiment.py.txt` | The code of that model, as Tirion wrote it |

## `2026-12-23-sonarqube-e9-full/`

Not a run of the loop. These are the saved files of one check of winning code with SonarQube Cloud, made after that winner's run: what SonarQube found before and after Tirion's fix, the comparison of the forecasts, and the times of every step (UTC).
