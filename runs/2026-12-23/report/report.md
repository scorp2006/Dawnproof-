# Morning report

2026-12-23, this run: from 15:00 to 21:16 IST.

Hello. During this run I finished 29 experiments. 4 beat the best so far. The other 25 did not: 19 scored worse, and 6 did a little better, but the gain was too small to trust.

Our best model makes about 21% less error than the simple forecast (0.3029 against 0.3834, lower is better, on all 50,000 shop-and-product pairs).

On the hidden week, which chose no model, its error score was 0.2888.

A close call: it gained 0.0023, and noise (how much a score moves by chance from week to week and run to run) was 0.0022.

In the log this model is called e70-full. Its idea is on the details page.

## What happened

- The run covers 6.3 hours.
- 29 experiments got a result. 3 won on the sample data and 1 on the full data.
- Tirion's session for e66-full, which an earlier run had started, ended early. The engine tried again by itself, and that worked.
- Tirion's session for e86 ended early. The engine tried again by itself, and that worked.
- The engine started 1 step again after a stop.
- A planted cheating experiment was caught before the start.

![Chart of the scores in this run](scores.svg)

## What went wrong

- Job attempts that crashed: 2 while writing code. The last cause saved: Tirion was blocked by its own permission check.
- 25 of 29 results did not beat the best of their time. The weakest sample one was e90, score 0.3330: A standalone LightGBM that treats the coming discount as uncertain.

## Needs your attention

- The best full model won by a close call: a gain of 0.0023 with noise of 0.0022.
- e66-full has a lower (better) average score than the best model, 0.3026 against 0.3029, but was not promoted: its gain did not beat the noise.
- The best full model forecasts about 6% too little on days without stock-outs. The worst was the week from 2024-06-19: about 12% too little.
- The hidden week has been looked at 2 of 3 allowed times.
- SonarQube did not check the experiments' code. Only the leak check did.

## Try next

- Test e73 (sample) with more random starts (seeds): it gained 0.0013, not above the noise of 0.0014. Idea: Build on e70 (its experiment.py) and change only how the network is trained: update its hidden weight matrices with Muon, which orthogonalises each gradient step, and keep AdamW for everything else.
- Test e66-full (full) with more random starts (seeds): it gained 0.0026, not above the noise of 0.0028. Idea: Stop choosing the training length of the e52 network on the single week T-7.
- Train what is already prepared: e93, e94, e95.
- Build on a finding that held, used by 14 experiments so far: Watch the availability of the best-selling series most closely.

## Downloads

For e70-full:

- predictions.csv.gz (22.3 MB): its forecasts for the three test weeks.
- model.zip (110.3 MB): the code, the judge's verdict and the training checkpoint of one week.
- notebook.ipynb (4 KB): a notebook that checks the score for you.

[All the details](details.md)
