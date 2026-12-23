# Dawnproof details

[Back to the morning report](report.md)

## The best full model

e70-full: Build on e66 and let its network look at related series through a small learned attention. For each series and origin, it reads the recent stock-outs, stock-out habit, sales surprise and discount of up to 12 sibling series, mainly in the same store and category. A sibling that was often out of stock may have pushed its buyers to this series and inflated the recent level. If that sibling's stock-outs are likely to repeat, or it has just come back, the coming week will differ. The attention learns which siblings matter. Earlier experiments used a series' own stock-outs or fixed group averages, not a learned sibling-by-sibling view.

## The run

- Start: 2026-12-23 15:00:51 IST (UTC+0530)
- End (last saved event): 2026-12-23 21:16:40 IST (UTC+0530)
- Hours: 6.26

| outcome | experiments |
| --- | --- |
| not better | 25 |
| promoted | 4 |
| without a saved outcome | 3 |

- Job crashes: 2
- Restarts (steps started again): 3
- Waits for Claude: 0, planned waiting hours: 0.00

### Before this run

- e001: failed
- e002: failed
- e003: promoted
- e004: not better
- e003-full: promoted
- e5: promoted
- e6: not better
- e7: not better
- e8: not better
- e5-full: promoted
- e9: promoted
- e10: not better
- e11: not better
- e12: not better
- e9-full: promoted
- e13: not better
- e14: not better
- e15: not better
- e16: not better
- e17: not better
- e18: not better
- e19: not better
- e20: not better
- e21: not better
- e22: not better
- e23: not better
- e24: not better
- e25: not better
- e26: not better
- e27: not better
- e28: not better
- e29: not better
- e30: not better
- e31: not better
- e32: not better
- e33: not better
- e34: not better
- e35: not better
- e36: not better
- e37: not better
- e38: not better
- e39: not better
- e40: not better
- e41: not better
- e42: not better
- e43: not better
- e44: not better
- e45: not better
- e46: not better
- e47: not better
- e48: not better
- e49: not better
- e50: not better
- e51: not better
- e52: not better
- e53: not better
- e54: not better
- e55: not better
- e56: not better
- e57: not better
- e58: not better
- e59: not better
- e60: not better
- e61: not better
- e62: failed
- e63: not better
- e64: not better
- e65: not better
- e66: promoted
- e67: not better

## Scoring rule

- Each model forecasts 7 days in each of 3 time windows with 2 seeds, and its main score wape\_clean is the total absolute error divided by total sales over days without stock-outs (lower is better).
- The gain is the current best's score minus the new model's score, averaged over all windows and seeds, and the noise is the square root of the variance across windows plus the variance across seeds.
- A model is promoted only if its gain is above zero and larger than the noise.

## Leak check

On 2026-12-23 15:00:51 IST (UTC+0530) an experiment that cheats on purpose was given to the leak check, and the check rejected it.

## Models

| scope | model | experiment | mean wape\_clean | gain | noise | promoted | zero volume wape\_clean | low volume wape\_clean | middle volume wape\_clean | high volume wape\_clean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sample | stronger baseline | weekday\_mean\_4 | 0.3886 | — | — | — | — | — | — | — |
| sample | best lightgbm | e28 | 0.3217 | -0.0056 | 0.0039 | no | — | 0.4495 | 0.3855 | 0.2719 |
| sample | best deep | e73 | 0.3056 | 0.0013 | 0.0014 | no | — | 0.4360 | 0.3729 | 0.2540 |
| sample | best combination | e89 | 0.3053 | 0.0002 | 0.0002 | yes | — | 0.4358 | 0.3726 | 0.2536 |
| sample | best statistical | e51 | 0.3161 | 0.0001 | 0.0063 | no | — | 0.4414 | 0.3775 | 0.2675 |
| sample | best unknown | e003 | 0.3277 | 0.0609 | 0.0020 | yes | — | 0.4486 | 0.3901 | 0.2798 |
| full | stronger baseline | weekday\_mean\_4 | 0.3834 | — | — | — | — | — | — | — |
| full | best lightgbm | none tried yet | — | — | — | — | — | — | — | — |
| full | best deep | e66-full | 0.3026 | 0.0026 | 0.0028 | no | — | 0.4259 | 0.3659 | 0.2519 |
| full | best combination | e84-full | 0.3030 | -0.0001 | 0.0035 | no | — | 0.4249 | 0.3652 | 0.2531 |
| full | best statistical | none tried yet | — | — | — | — | — | — | — | — |
| full | best unknown | e003-full | 0.3153 | 0.0682 | 0.0025 | yes | — | 0.4329 | 0.3732 | 0.2679 |

Gain and noise are against the best at the time of judging. A dash means that nothing is saved.

## Hidden week

Looks used: 2 of 3 allowed.

| experiment | wape\_clean | wape\_all | bias\_clean | bias\_all | baseline wape\_clean |
| --- | --- | --- | --- | --- | --- |
| e70-full | 0.2888 | 0.3447 | 0.0170 | 0.0583 | none saved |
| e9-full | 0.2879 | 0.3442 | -0.0072 | 0.0366 | none saved |

## What failed and why

- e001 (sample, failed): Tirion was blocked by its own permission check
- e002 (sample, failed): Tirion was blocked by its own permission check
- e62 (sample, failed): Training failed: exit code 1; v1\_1: exit code 1

## Lessons

### e001: failed

- Scope: sample, family: unknown
- Idea: Global direct LightGBM that predicts each day's sales as a ratio to the series' recent stock-out-free level, trained with a scale-weighted L1 loss that matches WAPE. It uses the weekday-mean baseline, recent level and trend, calendar and holiday, and pooled store/product/category signals.
- Cause: Tirion was blocked by its own permission check
- Retest when: The failure named in the cause is fixed.

### e002: failed

- Scope: sample, family: unknown
- Idea: Deterministic decomposition forecast: each series' exponentially weighted, stock-out-free level times a shrunk weekday factor times a pooled holiday factor. It is blended with weekday\_mean\_4, and the few settings are chosen by rolling backtests inside history using clean-day WAPE.
- Cause: Tirion was blocked by its own permission check
- Retest when: The failure named in the cause is fixed.

### e003: promoted

- Scope: sample, family: unknown
- Idea: A small global PyTorch network that forecasts all 7 days at once as a learned correction to the weekday\_mean\_4 baseline. It reads each series' daily history as a sequence, including stock-out hours, discount and activity, and is trained directly on a clean-day WAPE loss. A 5-member ensemble reduces seed noise.
- Cause: Gain 0.06088529326973968 against noise 0.0019817910498481097
- Retest when: The scoring rules or the data change.

### e004: not better

- Scope: sample, family: combination
- Idea: Blend the current best network (e003) with a LightGBM model that predicts only the correction to a calendar-adjusted baseline. That baseline is the series' deseasonalised recent level times a pooled, shrunk weekday factor and a holiday factor.
- Cause: Gain 0.0034875110326635836 against noise 0.007032632935974147
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e003-full: promoted

- Scope: full, family: unknown
- Idea: A small global PyTorch network that forecasts all 7 days at once as a learned correction to the weekday\_mean\_4 baseline. It reads each series' daily history as a sequence, including stock-out hours, discount and activity, and is trained directly on a clean-day WAPE loss. A 5-member ensemble reduces seed noise.
- Code: adapted for full scope from e003
- Cause: Gain 0.06815039503889596 against noise 0.0025240448995337583
- Retest when: The scoring rules or the data change.

### e5: promoted

- Scope: sample, family: deep
- Idea: A calendar-factored GPU network. It forecasts a multiplicative correction to a baseline built from a deseasonalised, holiday-free recent level times weekday and same-weekday holiday factors. A separate head learns how strongly each series reacts to a holiday. It replaces e003's additive correction to the raw weekday mean.
- Cause: Gain 0.005427338941254865 against noise 0.004964088387447023
- Retest when: The scoring rules or the data change.

### e6: not better

- Scope: sample, family: deep
- Idea: Holiday-neutral e003 network: estimate how much holidays lift sales against the same weekday, remove that lift from the sales history, and add it back only on forecast days flagged as holidays. The network's baseline, scale and input sequence then no longer mix holiday spikes into ordinary-day levels.
- Cause: Gain -0.013721813761256243 against noise 0.013540079416944106
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e7: not better

- Scope: sample, family: deep
- Idea: Holiday-neutral version of the e003 network. Past holiday sales are divided by a pooled holiday factor before the recent level, weekday baseline and input sequence are built. The factor is multiplied back onto forecast days that are holidays, so the network only learns the remaining correction. Training is rewritten to run entirely on the GPU, with the 5 members trained in parallel.
- Cause: Gain -0.011196728901178121 against noise 0.005181806087294395
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e8: not better

- Scope: sample, family: lightgbm
- Idea: A holiday-neutral LightGBM. Holiday uplift is measured against the same weekday, pooled and shrunk, and divided out of the history. Levels, weekday profiles and training targets are then built on ordinary-day sales, and the uplift is multiplied back only for forecast days flagged as holidays. This stops past holidays inflating the recent level and lets rare holidays borrow strength across series.
- Cause: Gain -0.005369603367629834 against noise 0.013062287996809016
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e5-full: promoted

- Scope: full, family: deep
- Idea: A calendar-factored GPU network. It forecasts a multiplicative correction to a baseline built from a deseasonalised, holiday-free recent level times weekday and same-weekday holiday factors. A separate head learns how strongly each series reacts to a holiday. It replaces e003's additive correction to the raw weekday mean.
- Code: adapted for full scope from e5
- Cause: Gain 0.0019378244102000268 against noise 0.0017676000032002602
- Retest when: The scoring rules or the data change.

### e9: promoted

- Scope: sample, family: deep
- Idea: Discount-aware version of e5. Past sales are cleared of the estimated discount lift before the level and weekday factors are built. Each forecast day's discount is predicted from history only, and the matching lift is put back into the baseline. The network also sees the predicted discounts, so it can tell a passing promotion from a lasting change in demand.
- Cause: Gain 0.00610628956079821 against noise 0.0026667553918017315
- Retest when: The scoring rules or the data change.

### e10: not better

- Scope: sample, family: combination
- Idea: A two-view GPU ensemble that is aware of discounts. Half the members use e5's calendar-factored baseline and half use e003's additive weekday baseline. All members forecast each series' coming discount from history as an auxiliary task and correct sales by how far that expected discount differs from the discount level behind the recent sales.
- Cause: Gain -0.0207083513465789 against noise 0.012799781134077814
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e11: not better

- Scope: sample, family: deep
- Idea: Extend the e5 network with a promotion-plan head. It learns from history to predict each target day's discount and activity, and a learned per-series discount sensitivity turns the expected change from the recent discount level into a multiplicative sales correction. The forecast days' real discount and activity are never used as inputs.
- Cause: Gain -0.008415944439964768 against noise 0.00449675943164636
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e12: not better

- Scope: sample, family: deep
- Idea: Discount-neutral version of the e5 network. A pooled, within-series discount response is estimated from history and divided out of past sales, so recent promotions no longer distort the level and weekday factors. A small forecaster, fitted only on history, predicts each target day's discount from the series' past discount pattern, and the matching uplift is multiplied back into the baseline. The network receives the predicted discount and still learns the remaining correction.
- Cause: Gain -0.029820332302222575 against noise 0.004065216049097239
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e9-full: promoted

- Scope: full, family: deep
- Idea: Discount-aware version of e5. Past sales are cleared of the estimated discount lift before the level and weekday factors are built. Each forecast day's discount is predicted from history only, and the matching lift is put back into the baseline. The network also sees the predicted discounts, so it can tell a passing promotion from a lasting change in demand.
- Code: adapted for full scope from e9
- Cause: Gain 0.008191036391854756 against noise 0.008090988394123793
- Retest when: The scoring rules or the data change.

### e13: not better

- Scope: sample, family: combination
- Idea: Blend the current best network (e9) with a small LightGBM that corrects e9's own discount-aware calendar baseline and also sees each series' stock-out risk: how often, how long and on which weekdays it has run out over a long and a recent window. The blend weight is fixed, so no single noisy validation week can choose it.
- Cause: Gain -0.013768360193304602 against noise 0.003725657364336378
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e14: not better

- Scope: sample, family: deep
- Idea: A stock-out-aware version of e9. The network gets each series' persistent stock-out profile, estimated from history. It also learns from stock-out days as censored targets: those sales are only a lower bound on demand, so it is penalised only for forecasting below them. The weight of this censored term is chosen on the last history week, and 0 is allowed.
- Cause: Gain -0.006419960720800959 against noise 0.008348564625219951
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e15: not better

- Scope: sample, family: deep
- Idea: Stock-out-profile version of e9. Each series gets a long-run and same-weekday stock-out profile, plus two extra recent levels that treat stock-out days as censored observations instead of dropping them. The network learns, per series and horizon, how far to move the e9 baseline toward these levels.
- Cause: Gain 0.00033327920520729676 against noise 0.009526622620027589
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e16: not better

- Scope: sample, family: deep
- Idea: Stock-out-history-aware version of e9. Stock-out days that already sold more than the clean-day level are used as evidence of higher demand when the recent level is built. The network also gets each series' long-run and weekday stock-out propensity, so it can correct series whose clean days are a selected, low-selling subset.
- Cause: Gain 0.0012928099516949694 against noise 0.0052585926699905035
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e17: not better

- Scope: sample, family: combination
- Idea: Average the unchanged e9 discount-aware network with a vectorised e003 additive network, then set the blend weight and a small level correction separately for the top-volume, middle and low-volume series. Both settings come from last week's held-out predictions and are shrunk heavily toward fixed defaults.
- Cause: Gain -0.008601189557584035 against noise 0.0026423743508174995
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e18: not better

- Scope: sample, family: deep
- Idea: Volume-gated experts on top of e9. The shared trunk is kept, but the single correction head becomes three expert heads for low, middle and high volume series. A soft gate picks between them using each series' volume rank, sales variability and share of its store's sales, all measured from history. High-volume series can then learn a different reaction to the recent level, holidays and predicted discounts than the long tail.
- Cause: Gain -0.00845932964086806 against noise 0.0048706417257013
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e19: not better

- Scope: sample, family: deep
- Idea: Weather-history version of e9. The network has never seen weather, so add a small, bounded side branch that reads each city's past temperature, humidity, rain and wind. It also estimates whether the recent sales level was formed in unusually hot or cool weather, and whether that is likely to persist over the next 7 days. The branch starts at zero and is kept only if it beats plain e9 on the last history week.
- Cause: Gain -0.006576093886491487 against noise 0.006567806464015311
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e20: not better

- Scope: sample, family: deep
- Idea: Multi-scale weekday gate on top of e9. e9 builds each series' weekday shape from one 56-day window with fixed shrinkage. This version also computes recent, long-run, store-category and product-wide weekday profiles. The network learns, for each series and forecast day, how far to move the e9 baseline toward each one.
- Cause: Gain -0.006170688000839271 against noise 0.0032905187074861366
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e21: not better

- Scope: sample, family: combination
- Idea: Keep the e9 network and add a statistical calibration of its level for each weekday. The correction factors come from e9's own out-of-sample errors on the last three history weeks and are shrunk hard toward one overall factor. This targets e9's persistent under-forecasting (clean bias about -0.08 on the sample) and any weekday pattern it leaves behind.
- Cause: Gain -0.010401656397215011 against noise 0.003970178176803267
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e22: not better

- Scope: sample, family: deep
- Idea: Market-momentum version of e9. The network now sees only each series' own history. Add 56-day channels showing how demand has moved in the same store, product, city-category and city after weekday, holiday and discount effects are removed. This lets it spot a shared rise or fall that one noisy series cannot show, and may reduce e9's persistent under-forecasting.
- Cause: Gain -0.0028158135050838176 against noise 0.0043500962197240145
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e23: not better

- Scope: sample, family: combination
- Idea: A fixed equal-weight ensemble of three versions of the discount-aware network that differ only in how they treat stock-out history. The first is plain e9, the second is e16 (stock-out sales can raise the recent level in the baseline), and the third is e15 (the network gates toward censored recent levels). All three are trained side by side and averaged.
- Cause: Gain -0.011419392170135776 against noise 0.0025043136198951515
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e24: not better

- Scope: sample, family: combination
- Idea: An equal-weight ensemble of the three strongest sample networks: e9, e16 (censored stock-out level) and e15 (stock-out profile with gated censored levels). All three share e9's discount-aware baseline but treat stock-out history differently, so some of their errors should cancel. The blends in e10 and e17 used a different additive network as partner, whereas here each partner scored about as well as e9 or slightly better on its own.
- Cause: Gain -0.005234526659299632 against noise 0.0055686652061765
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e25: not better

- Scope: sample, family: deep
- Idea: A drift-aware version of e9. The discount association fell from about 50% to 34% between the two periods, but e9 gives old and new rows equal weight when it estimates the discount lift and trains the network. This version lets both favour recent data, with 'no decay' (plain e9) still available. It also doubles the ensemble to 10 members to reduce seed noise.
- Cause: Gain -0.012999773321391869 against noise 0.005711976492962884
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e26: not better

- Scope: sample, family: deep
- Idea: Analog-day retrieval on top of e9. For each forecast day, the network looks back over the series' own last 56 days, gives more weight to clean days with a similar discount depth, the same weekday and the same holiday status, and reads how far sales on those days sat above or below e9's expectation. It also gets a shrunk series-specific discount slope. A zero-initialised gate decides how much of each to apply, so the model starts as exactly e9.
- Cause: Gain -0.001524101291858963 against noise 0.011955569619684359
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e27: not better

- Scope: sample, family: deep
- Idea: Add a weekday-aligned, horizon-shared branch to e9. For each forecast day, one small set of weights reads the same weekday 1 to 8 weeks back, with the stock-out, holiday, discount and activity conditions of each of those days. It judges which past weekdays are comparable to the target day. e9 currently flattens the 56 days into one dense layer, so it must learn this separately for every lag and horizon.
- Cause: Gain -0.005780862787222581 against noise 0.0064633393474136675
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e28: not better

- Scope: sample, family: lightgbm
- Idea: A standalone LightGBM that forecasts the multiplier on e9's discount-aware calendar baseline, with each row weighted by that baseline so the training loss matches the WAPE error in sales units. It adds leave-one-out demand momentum from the same product, city and store. The round count is chosen on two held-out weeks instead of one.
- Cause: Gain -0.005577590654759139 against noise 0.003940618316514017
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e29: not better

- Scope: sample, family: deep
- Idea: Holiday-context version of e9. e9 treats every holiday flag alike. This version tells apart holidays on weekdays and on weekends, the first, middle, last or only day of a run of days off, and the ordinary days just before and after a holiday. A pooled, shrunk correction for each context goes into the baseline, and the network learns how strongly each series reacts.
- Cause: Gain -0.021153143714299577 against noise 0.004272940545943748
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e30: not better

- Scope: sample, family: deep
- Idea: A finer holiday effect for e9. The holiday lift in the baseline will depend on whether the holiday falls on a busy or a quiet weekday, and on the category and store, with strong shrinkage toward the pooled lift. The network also learns where each target day sits within a holiday block.
- Cause: Gain -0.016730278204391436 against noise 0.008606376903611797
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e31: not better

- Scope: sample, family: deep
- Idea: Basket-mixing augmentation for e9. During training only, a share of the samples are virtual series made by adding two real related series at the same origin: their sales, baselines and scales are summed. The network gets many more histories across the volume range, with smoother demand and known composition. This should teach a correction that depends less on one series' noise. Forecasting is exactly as in e9, on real series only.
- Cause: Gain -0.00859341316711254 against noise 0.009659981957948498
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e32: not better

- Scope: sample, family: combination
- Idea: A second-stage LightGBM that learns the errors e9 makes on weeks it was not trained on, and corrects e9's final forecast. Unlike the fixed weekday and category factors of e21, the correction can differ by series volume, recent error, stock-out history and predicted discount. Its strength is tested on the last history week, and zero correction (plain e9) is allowed.
- Cause: Gain -0.010895258634304017 against noise 0.00960335537869066
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e33: not better

- Scope: sample, family: deep
- Idea: Multi-task version of e9. During training only, the shared trunk also learns to predict whether each target day will stock out, and for how many hours. These are extra labels taken from past target days, never inputs. Stock-outs repeat within a series, so this gives the trunk a second, learnable signal about demand pressure and supply limits that the clean-day sales loss throws away. The sales forecast formula stays exactly as in e9.
- Cause: Gain -0.0007748450302555165 against noise 0.0036697332244615684
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e34: not better

- Scope: sample, family: deep
- Idea: Drop e9's choice of epoch count on a single history week. Train the unchanged e9 network on all history up to the forecast start with three fixed schedule lengths, and average the three forecasts. The most recent week then counts as training data for every forecast, and no one week's conditions decide how far the network moves from its baseline.
- Cause: Gain 0.00014529359815671863 against noise 0.005790620130922064
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e35: not better

- Scope: sample, family: combination
- Idea: A fixed blend of the unchanged e9 network and the e28 LightGBM, which forecasts a multiplier on the same discount-aware baseline with row weights that match the error in sales units. The two learners fit corrections in very different ways (a smooth network on the 56-day sequence, trees on engineered ratios and cross-series momentum), so part of their errors should cancel.
- Cause: Gain -0.003769662401254851 against noise 0.0026650448062560945
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e36: not better

- Scope: sample, family: deep
- Idea: Censored-target training for e9. e9 throws away every target day with a stock-out, yet the sales on such a day are a valid lower bound on demand. Keep the e9 network, inputs and baseline unchanged, and add a one-sided loss on stock-out target days that penalises a forecast only when it falls below what was actually sold.
- Cause: Gain -0.005244168441936037 against noise 0.011588020930654232
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e37: not better

- Scope: sample, family: deep
- Idea: Keep e9's data, baseline and loss, and change only how the network reads its numeric inputs and how it ensembles. Each continuous input gets a quantile-based piecewise-linear embedding, so the correction can bend differently for small and large series. Each of 3 networks also carries 8 lightweight submodels that share weights (TabM-mini style), giving 24 predictions for the median.
- Cause: Gain 0.0037431700435328528 against noise 0.006396883995004903
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e38: not better

- Scope: sample, family: deep
- Idea: Censored-target version of e9. e9 drops stock-out target days from its loss entirely. This version also learns from them as lower bounds on demand: it penalises a forecast only when it falls below what was actually sold on a stock-out day, never when it is above. Baseline, inputs and forecast formula stay as in e9. Unlike e15 and e16 (censored history levels) and e33 (auxiliary stock-out heads), this changes what the sales forecast itself is trained against.
- Cause: Gain -0.0036301168052713293 against noise 0.011450602412467746
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e39: not better

- Scope: sample, family: combination
- Idea: A fixed equal-weight blend of three networks that each scored close to or slightly above e9 alone and change different parts of it: e16 (stock-out sales can raise the recent level), e33 (auxiliary stock-out prediction) and e26 (analog-day retrieval). None selects an epoch count on the last week. Each trains on all history up to the forecast start with a fixed schedule, as in e34.
- Cause: Gain -0.001735817681977216 against noise 0.004063938466007177
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e40: not better

- Scope: sample, family: deep
- Idea: e37 without the one-week epoch selection. Keep e37's piecewise-linear numeric embeddings and weight-sharing submodels, train them on all history up to the forecast start with three fixed schedule lengths, and take the median of all their predictions. e37 and e34 each changed one thing from e9 and neither cleared the noise. e37 gained 0.0037 and e34 was about even, and the two have not been combined.
- Cause: Gain -0.002472011607149318 against noise 0.007941128945859846
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e41: not better

- Scope: sample, family: deep
- Idea: Combine e37's network (piecewise-linear input embeddings and weight-sharing submodels) with e34's selection-free training. e37 is the best sample score so far, but its gain over e9 is smaller than the noise, and it still picks its epoch count on one history week. Here the e37 network is trained on all history up to the forecast start with three fixed schedule lengths, and the three forecasts are averaged. The aim is to keep e37's gain, add the latest week to every fit, and lower the spread between windows and seeds.
- Cause: Gain -0.002857995943844995 against noise 0.003026445520577332
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e42: not better

- Scope: sample, family: deep
- Idea: Keep e37's inputs, baseline, loss and forecast formula, and change only how the network is optimised. The hidden weight matrices are updated with Muon (orthogonalised momentum) instead of AdamW, and forecasts come from an exponential moving average of the weights. e37 is the best sample network, and neither change has been tried.
- Cause: Gain -0.005523676203930915 against noise 0.009013524563411819
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e43: not better

- Scope: sample, family: combination
- Idea: Average two e37 networks that split the weekday pattern differently. Arm A is e37 unchanged, with its pooled weekday factors. Arm B rebuilds the baseline and the deflated history with a weekday profile for each series, shrunk toward its store-category profile and then toward the pooled factor. The networks then correct two different starting forecasts, so part of their errors may cancel.
- Cause: Gain -0.004330723250060435 against noise 0.004446868567806441
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e44: not better

- Scope: sample, family: deep
- Idea: Integrate over the unknown discount instead of plugging in one predicted value. e9 puts a single discount forecast (xhat) into its baseline and trains as if that were the discount. This version trains the network's discount response on the discounts actually seen on past target days. At forecast time it spreads over the discount depths that history says are plausible, and takes the median of the resulting demand distribution.
- Cause: Gain -0.012187829222189417 against noise 0.011062965285082391
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e45: not better

- Scope: sample, family: deep
- Idea: Give the e37 network a view of what comparable series did recently. It gets 56-day histories of how far sales of the other series in the same store, the same product in the same city, and the whole city ran above or below expectation on each day. A shift shared by many series (weather, a local event, a store-wide slowdown) is much less noisy when pooled than when read from one series. e9 and e37 forecast each series mostly from its own past.
- Cause: Gain -0.004602650984394052 against noise 0.006788862847402365
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e46: not better

- Scope: sample, family: deep
- Idea: Cross-series pooling inside the e37 network. Each series' correction also sees the average learned representation of its sibling series at the same forecast origin: same store, same product in the city, and same category in the city. The network can then separate a demand shift shared by neighbours, including a shared weekday pattern, from one series' noise.
- Cause: Gain -0.010066982316125054 against noise 0.007987349269407858
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e47: not better

- Scope: sample, family: combination
- Idea: Top-down reconciliation of e37. A small LightGBM forecasts daily demand for groups of series (store, product within city, category within city), where noise averages out. Each e37 series forecast is then nudged part of the way toward what its groups imply. Only relative differences between groups and days are passed down, so e37's overall level is unchanged.
- Cause: Gain -0.004420287864115348 against noise 0.008229209040286258
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e48: not better

- Scope: sample, family: deep
- Idea: Run e37's network (piecewise-linear numeric embeddings and weight-sharing submodels) on e16's stock-out-aware recent level, baseline and stock-out propensity inputs. e37 changed only how the network reads its inputs and ensembles. e16 changed only what the baseline and inputs know about stock-outs. The two have not been joined in one model.
- Cause: Gain -0.00014278029253972369 against noise 0.005038209078627738
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e49: not better

- Scope: sample, family: deep
- Idea: Censoring augmentation for the e37 network. During training only, extra stock-outs are painted onto a series' 56-day history, using the real stock-out pattern of a donor series. The sales on those days are cut down, and every level and baseline is recomputed from the altered history. The past target stays the same. The network sees each target behind many different histories, and learns how far to trust a recent level that stock-outs have thinned or pulled down. This differs from e15, e16, e36 and e38, which change how real stock-out days are used, and from e31, which mixes whole series.
- Cause: Gain -0.005735448701004842 against noise 0.0049530541704628775
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e50: not better

- Scope: sample, family: deep
- Idea: Give e37 a discount response that differs by product and series. e9 and e37 use one discount lift per top category, both to deflate past sales and to scale the baseline. Here each series gets its own lift, shrunk toward its product's lift and then toward the category lift, with recent days weighted more. The network also sees how reliable that lift is.
- Cause: Gain -0.004427146301775746 against noise 0.004189981770495756
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e51: not better

- Scope: sample, family: statistical
- Idea: A pooled robust regression in place of a network: it forecasts a multiplier on e9's discount-aware calendar baseline by least absolute deviations in sales units. Coefficients are fitted for all series together, then allowed to differ by volume tier and category, with shrinkage toward the pooled values. The inputs are a bank of fast and slow smoothed demand levels, recent demand of related series and stock-out history. It trains on all history up to the forecast start, with no epoch choice on one week.
- Cause: Gain 0.00008212087073101541 against noise 0.006345770530948527
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e52: not better

- Scope: sample, family: deep
- Idea: Give e37 a holiday effect that depends on where the holiday falls and what is sold. e9 and e37 scale the baseline by one pooled holiday factor h. A holiday on a working day probably adds more over a normal same weekday than a holiday that falls on a weekend, and categories and stores probably react differently. Estimate these differences with strong shrinkage, use them in the baseline and the deflated history, and tell the network each target day's position in its holiday block.
- Cause: Gain 0.003827926908661655 against noise 0.005287104281027358
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e53: not better

- Scope: sample, family: combination
- Idea: A fixed equal-weight blend of the two strongest and most different sample models: e37, a network with piecewise-linear embeddings and weight-sharing submodels, and e51, a pooled least-absolute-deviation regression with volume-tier and category coefficients on the same discount-aware baseline. No earlier blend has paired these two.
- Cause: Gain -0.006067240385497376 against noise 0.004357921744843645
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e54: not better

- Scope: sample, family: deep
- Idea: Replace the ridge discount forecast (xhat) behind e52's baseline with a small GPU network that reads how discount campaigns run. It uses how long the current discount has lasted, how long past campaigns lasted, weekday discount habits and what the same product is discounted at in other stores. The sales network is also told how likely a discount is on each target day. The xhat used in sales training is cross-fitted, so the network learns how far to trust a forecast discount of realistic quality.
- Cause: Gain -0.007294844513868924 against noise 0.007303571050583157
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e55: not better

- Scope: sample, family: deep
- Idea: Take the weather's effect out of e37's past sales and put back only what can be expected for the coming week. A hot or rainy recent week can push the levels L and L7 up or down, and the baseline then carries that into days whose weather may differ. The effect is estimated from past city-day demand. Forecast-day weather is predicted from earlier weather only.
- Cause: Gain -0.012622273162979286 against noise 0.011784397828455884
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e56: not better

- Scope: sample, family: deep
- Idea: Give the e52 network a sequence encoder that is first pretrained to reconstruct hidden days of each series' own history. The hidden days include a forecast-like final week whose calendar is known. The encoder can learn weekday shape, level shifts and recovery after gaps from every clean day, not only from the 7-day sales targets. Its embedding is then added to e52's inputs.
- Cause: Gain -0.0008557386372925099 against noise 0.006851126985454388
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e57: not better

- Scope: sample, family: combination
- Idea: Blend e52's network, which has the holiday table, with a LightGBM that corrects the same holiday-aware baseline. The LightGBM gets explicit holiday-position and holiday-history features, is trained by absolute error in sales units on all history up to the forecast start, and picks nothing on a validation week. A tree model splits on holiday, store and category interactions differently from the network, so part of the two errors should cancel.
- Cause: Gain -0.008350280268683452 against noise 0.002690731550252198
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e58: not better

- Scope: sample, family: deep
- Idea: Add a learned per-target-day attention over the last 84 days to the e52 network. For each forecast day, the network chooses which past days of the same series to learn from (same weekday, past holidays, similar discount depth, recent days) and reads how far sales on those days ran above or below expectation. e26 retrieved analog days with a fixed kernel and gate on e9. Here the similarity itself is learned jointly, from pairwise day features, on the holiday-aware e52 baseline.
- Cause: Gain 0.0005578621948148973 against noise 0.004591889828217337
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e59: not better

- Scope: sample, family: deep
- Idea: Extend e52's holiday table so the holiday lift can also differ by product and by series. e52 varies it only by day type, cat1 and store, so two products in the same category get the same holiday jump in a given store. Product and series multipliers are added with strong shrinkage. For training targets they are computed without the target's own holiday block, so the network sees a holiday factor of the same quality it will get at forecast time.
- Cause: Gain -0.010674962506635058 against noise 0.003315326419409141
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e60: not better

- Scope: sample, family: deep
- Idea: A level-and-shape output head for e52. Each correction is split into one level shared by all 7 forecast days and small day-by-day deviations that sum to zero and are penalised. The three ensemble members use different penalty strengths. This keeps the calendar baseline's weekday and holiday shape unless the data clearly argue against it, and lets all clean target days of a week inform one level estimate.
- Cause: Gain 0.0015144974849448378 against noise 0.00515108221993295
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e61: not better

- Scope: sample, family: statistical
- Idea: Run e51's pooled least-absolute-deviation regression on e52's holiday-aware baseline, and let the regression correct the holiday effect by block position, category, volume tier and store. e51 matched e9 with no network but knew only one pooled holiday factor. e52's finer holiday table is the best sample result so far, though its gain was within noise. The two have not been combined.
- Cause: Gain -0.006374164556973816 against noise 0.00485983858480082
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e62: failed

- Scope: sample, family: deep
- Idea: Keep e52's holiday table, inputs and network, but forecast a full distribution of the sales-to-baseline ratio y/c\_h for each target day instead of one multiplier. The forecast is the median of the pooled distribution. The median is what minimises absolute error. A histogram loss gives steadier gradients than the sign-only gradient of MAE, which may reduce the spread between seeds and windows. It can also represent skewed and near-zero demand in small series, while volume weighting keeps the large series in charge of the fit.
- Cause: Training failed: exit code 1; v1\_1: exit code 1
- Retest when: The failure named in the cause is fixed.

### e63: not better

- Scope: sample, family: deep
- Idea: Add cross-series analog forecasting to the e52 network. For each series and origin, find past 28-day windows of other series with a similar recent path and a similar coming calendar. Then read how their following 7 days actually turned out against the holiday-aware baseline, and give the network that as evidence for each forecast day. e26 and e58 looked only at the series' own past days, and e45 and e46 pooled neighbours by store, product or city rather than by similarity of behaviour.
- Cause: Gain -0.007972580998105078 against noise 0.005890833783897576
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e64: not better

- Scope: sample, family: deep
- Idea: Train e52's three ensemble members with different amounts of forgetting. One samples all past forecast origins evenly, one favours recent origins with a 90-day half-life, and one with a 30-day half-life. e52 treats the latest 120 origins as equally relevant and ignores older ones, although some demand relationships change over time. Mixing long and short memory hedges against that drift without choosing a half-life on one noisy validation week.
- Cause: Gain -0.006193557151582457 against noise 0.0046307166441458695
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e65: not better

- Scope: sample, family: combination
- Idea: A mixed-arm ensemble of the three best network variants, each with a different view of holidays or of the weekly correction. Arm A is e37, with one pooled holiday factor. Arm B is e52, with the holiday table by day type, category and store. Arm C is e60's level-and-shape head on the e52 baseline. The forecast is a fixed equal-weight average of the three arms. All three train side by side as the three batched members, so the cost stays close to one e52 run.
- Cause: Gain -0.011796243209094124 against noise 0.0060561617487824085
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e66: promoted

- Scope: sample, family: deep
- Idea: Stop choosing the training length of the e52 network on the single week T-7. Train once on all history up to the forecast start, on a fixed cyclic learning-rate schedule, and take the median over snapshots saved at the end of each cycle. A week with a holiday, or without one, can push the epoch choice (including E=0) the wrong way for the next week. A fixed schedule also lets the final model learn from the latest week without a separate selection run.
- Cause: Gain 0.008382999556405804 against noise 0.0038763016900893173
- Retest when: The scoring rules or the data change.

### e67: not better

- Scope: sample, family: deep
- Idea: Multi-task version of the e52 network. While learning sales, the shared trunk also learns to predict what happened on each past target day: its discount depth, whether it had a stock-out, and how many hours the stock-out lasted. These outcomes are only extra training labels, never inputs, and the extra heads are dropped at forecast time. The aim is a representation that reflects each series' promotion and availability habits, which the clean-day sales loss alone learns weakly.
- Cause: Gain -0.026228760269309388 against noise 0.005966996715271513
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e66-full: not better

- Scope: full, family: deep
- Idea: Stop choosing the training length of the e52 network on the single week T-7. Train once on all history up to the forecast start, on a fixed cyclic learning-rate schedule, and take the median over snapshots saved at the end of each cycle. A week with a holiday, or without one, can push the epoch choice (including E=0) the wrong way for the next week. A fixed schedule also lets the final model learn from the latest week without a separate selection run.
- Code: adapted for full scope from e66
- Cause: Gain 0.002589865033709051 against noise 0.0028426501467429845
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e68: not better

- Scope: sample, family: combination
- Idea: Combine e66's network with a separate group-level forecast of the common demand multiplier (builds on e66 and e51). e66 learns row by row and under-forecasts by 4-11% across the three windows. Part of that miss may be a shift shared by a whole city and category, which pooled group-day data show with much less noise than single series do. A small robust regression forecasts this shared multiplier for each of the next 7 days, and e66's forecasts are moved halfway toward it. No row-level blend or validation-week choice is involved.
- Cause: Gain -0.00311248391817584 against noise 0.0038517982251817257
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e69: not better

- Scope: sample, family: deep
- Idea: Build on e66 and give its network a second view of history: a week-by-weekday grid of the last 12 weeks, read by a small 2D convolutional encoder. One axis of the grid compares the same weekday across weeks, and the other compares neighbouring days within a week. Each forecast day gets the features of its own weekday column, so the network can learn how that weekday's level and shape are drifting for this series. It keeps e66's holiday table, baseline, fixed cyclic schedule and snapshot median.
- Cause: Gain -0.0010877547787393287 against noise 0.0008508110154060042
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e70: promoted

- Scope: sample, family: deep
- Idea: Build on e66 and let its network look at related series through a small learned attention. For each series and origin, it reads the recent stock-outs, stock-out habit, sales surprise and discount of up to 12 sibling series, mainly in the same store and category. A sibling that was often out of stock may have pushed its buyers to this series and inflated the recent level. If that sibling's stock-outs are likely to repeat, or it has just come back, the coming week will differ. The attention learns which siblings matter. Earlier experiments used a series' own stock-outs or fixed group averages, not a learned sibling-by-sibling view.
- Cause: Gain 0.0008236212965795816 against noise 0.0007790139590442479
- Retest when: The scoring rules or the data change.

### e71: not better

- Scope: sample, family: combination
- Idea: Build on e66 (its experiment.py) and add a second stage: a small, shrunk LightGBM that learns the errors e66 makes on weeks it was not trained on. An auxiliary e66 network is trained only up to T-28 and forecasts the daily origins of the following weeks. The LightGBM learns from those out-of-sample errors where the network is currently too low or too high, especially around discount habits, and corrects the final e66 forecast. Unlike e57, it is not a second forecaster blended at fixed weights. It only models what e66 gets wrong on recent unseen data.
- Cause: Gain -0.007037369209578879 against noise 0.002468015566140711
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e70-full: promoted

- Scope: full, family: deep
- Idea: Build on e66 and let its network look at related series through a small learned attention. For each series and origin, it reads the recent stock-outs, stock-out habit, sales surprise and discount of up to 12 sibling series, mainly in the same store and category. A sibling that was often out of stock may have pushed its buyers to this series and inflated the recent level. If that sibling's stock-outs are likely to repeat, or it has just come back, the coming week will differ. The attention learns which siblings matter. Earlier experiments used a series' own stock-outs or fixed group averages, not a learned sibling-by-sibling view.
- Code: adapted for full scope from e70
- Cause: Gain 0.0023099163900528 against noise 0.0022392067425877882
- Retest when: The scoring rules or the data change.

### e72: not better

- Scope: sample, family: deep
- Idea: Build on e70 and train on stock-out target days as censored observations instead of discarding them. Sales on a day that ran out are a lower bound on demand, so the network is penalised only when it forecasts below them and never for forecasting above. Clean days keep the exact absolute-error loss. The three members use different fixed weights for the censored term, which hedges against pushing the forecast too high.
- Cause: Gain -0.0006321414039893539 against noise 0.0022170387186952927
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e73: not better

- Scope: sample, family: deep
- Idea: Build on e70 (its experiment.py) and change only how the network is trained: update its hidden weight matrices with Muon, which orthogonalises each gradient step, and keep AdamW for everything else. Model, data, features, loss, schedule and snapshot median stay the same. So far the experiments have changed inputs, heads, targets, sampling or blends, and none has changed the optimiser.
- Cause: Gain 0.001322082190338636 against noise 0.0014103366756411427
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e74: not better

- Scope: sample, family: combination
- Idea: Build on e69 and e70 (their experiment.py files) and average their forecasts with fixed equal weights. Both add one correction to e66 from a different source of information. e69 reads each series' own week-by-weekday grid, and e70 reads the recent state of sibling series in the same store. The two views have never been used together, and their errors should differ in part. Each arm trains with 2 members instead of 3 to limit run time.
- Cause: Gain -0.0012418110015117816 against noise 0.0017856952803703375
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e75: not better

- Scope: sample, family: deep
- Idea: Build on e70 (its experiment.py) and add a factorised calendar response. Each product, store and series learns a small vector that says how its demand moves between weekdays and holidays compared with the average. The vector is multiplied with a learned code of each target day. Only the shape within the forecast week is changed, so the level stays with e70. Series with little data are pulled toward their product and store.
- Cause: Gain -0.008925333208473015 against noise 0.0021779558331932874
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e76: not better

- Scope: sample, family: deep
- Idea: Build on e70 (its experiment.py) and treat the unknown discount of each forecast day as a set of scenarios instead of one point guess. The network learns how sales respond to the target day's discount, using past target days where the discount is known. At forecast time it evaluates several discount depths that history says are plausible, and takes the median of the resulting mixture of sales outcomes. Earlier experiments plugged in the single ridge forecast xhat or used past discounts as extra inputs or labels. None has integrated over the uncertainty about the coming discount.
- Cause: Gain -0.003620117553963511 against noise 0.0016657622502913067
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e77: not better

- Scope: sample, family: combination
- Idea: Merge e73 and e72 (their experiment.py files) into one network on the e70 base. It is trained with Muon on the hidden weight matrices, as in e73, and also learns from stock-out target days as one-sided lower bounds, as in e72, with lighter censoring weights. This is one model trained once, not an average of forecasts.
- Cause: Gain 0.0011659226622297663 against noise 0.0016426720496960964
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e78: not better

- Scope: sample, family: deep
- Idea: Build on e70 (its experiment.py) and remove weather surprises from the training labels. A past week's weather often differed from what could be expected at its forecast origin, and that shift moves many series in a city together. A small robust regression estimates how much sales moved with each surprise, and the network is trained on sales with that part divided out. The network, its inputs and the forecast path stay as in e70. Unlike e67 and e76, weather or discount is neither predicted nor integrated over. Past weather only cleans the labels.
- Cause: Gain -0.00002975702923270947 against noise 0.001290670554113277
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e79: not better

- Scope: sample, family: deep
- Idea: Build on e70 (its experiment.py) and add a history encoder that is first pretrained without any sales-forecast labels. It learns to fill in hidden weeks of a series' own past from the days before them, over all available history, including older weeks that e70's 120 training origins never target. Its frozen summary of the last 84 days at each origin then enters a small zero-initialised correction to e70. Unlike e69, the encoder is not trained through the clean-day forecast loss. Unlike e67, it learns by hiding and rebuilding history rather than by adding extra labels to the forecast network.
- Cause: Gain -0.008115816990305178 against noise 0.004405855034617553
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e80: not better

- Scope: sample, family: combination
- Idea: Build on e73 (its experiment.py) and stack a small LightGBM inside the network instead of blending or correcting afterwards. The LightGBM forecasts each series-day's ratio to the baseline c\_h from tabular history features. Its cross-fitted, out-of-fold forecast then enters the e73 network as an input and as a learned, zero-initialised shift of the output. The network decides for each row and horizon how far to trust the trees. Unlike e71, no weaker auxiliary network or after-the-fact correction is involved. Unlike e65 and e74, no fixed blend weights are used.
- Cause: Gain 0.0007027553086953001 against noise 0.0024009581320540594
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e81: not better

- Scope: sample, family: deep
- Idea: Build on e73 (its experiment.py, e70 trained with Muon) and replace only the tabular front end and trunk. Piecewise-linear input embeddings become learned periodic embeddings, a learnable per-feature scale is added at the input, and the shallow trunk becomes a deeper gated residual trunk. The e73 trunk was sized and tuned around AdamW-era choices, and Muon may let a deeper network with smoother, richer numeric encodings fit interactions that the current one misses. No experiment so far has changed the numeric embedding or the trunk architecture as its test.
- Cause: Gain -0.0037372833156642713 against noise 0.002275566809091851
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e82: not better

- Scope: sample, family: deep
- Idea: Build on e73 (its experiment.py, e70 trained with Muon) and replace the single fixed baseline c\_h with a learned, per-row mix of several level anchors. The network chooses for each series, origin and horizon how much to rely on the usual baseline, a very recent level, a long level, a same-weekday level or a product-wide trend, and then applies its usual multiplier. So far every network since e52 has corrected one hand-built anchor and could only undo a poor level through the multiplier.
- Cause: Gain 0.0009888781817856036 against noise 0.0012350122316468887
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e83: not better

- Scope: sample, family: combination
- Idea: Build on e73 (its experiment.py) and let LightGBM decide where the network's numeric inputs are cut. The piecewise-linear embeddings now place their 16 bins at quantiles of each feature, whatever its relation to sales. Instead, a tiny one-feature LightGBM tree per input finds the thresholds where the ratio of sales to baseline actually changes, and those thresholds become the bin edges. The trees only set the edges. None of their forecasts enters the network or the output, unlike e71 and e80. The embedding type and trunk stay as they are, unlike e81.
- Cause: Gain 0.0006054375635099843 against noise 0.00147051107637031
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e84: promoted

- Scope: sample, family: combination
- Idea: Build on e73 (its experiment.py) and give the network a much better guess of each forecast day's discount. A small LightGBM forecasts the discount itself, not sales, from promotion-spell history. Its inputs include how long the current discount has run, how long past spells lasted, and whether the same product is being discounted in other stores and cities. The gap between this guess and the ridge guess xhat enters the network as an input and as a zero-initialised output shift.
- Cause: Gain 0.0014529066638850712 against noise 0.0012892946648121139
- Retest when: The scoring rules or the data change.

### e85: not better

- Scope: sample, family: lightgbm
- Idea: A standalone LightGBM that forecasts each series-day's ratio to a simple level baseline and can discount levels that were built in unusually warm or cool weather. The heat response is re-estimated on rolling recent windows for each city and category, not assumed to be constant. It tells the trees how far the recent level may have been pushed by temperature and whether that response has lately been stable. No forecast-day weather is used, and there is no neural network or blend.
- Cause: Gain -0.020023640446953667 against noise 0.009759271955915015
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e84-full: not better

- Scope: full, family: combination
- Idea: Build on e73 (its experiment.py) and give the network a much better guess of each forecast day's discount. A small LightGBM forecasts the discount itself, not sales, from promotion-spell history. Its inputs include how long the current discount has run, how long past spells lasted, and whether the same product is being discounted in other stores and cities. The gap between this guess and the ridge guess xhat enters the network as an input and as a zero-initialised output shift.
- Code: adapted for full scope from e84
- Cause: Gain -0.00014678020377869214 against noise 0.0034964697059284016
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e86: not better

- Scope: sample, family: combination
- Idea: Build on e73 (its experiment.py) and add analog retrieval. For each series and origin, find past windows from other series whose last four weeks looked alike, and read what actually happened in the week after them. Neighbours are matched to each forecast day's holiday status. The median and spread of their outcomes relative to their own baseline enter the network as inputs and as a zero-initialised output shift. The current networks only carry past outcomes in their weights and never look up comparable cases directly.
- Cause: Gain -0.0009133347217455123 against noise 0.0010580664453576439
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e87: not better

- Scope: sample, family: deep
- Idea: Build on e73 (its experiment.py, e70 trained with Muon) and change only which training rows each batch holds. Rows are drawn more often when they carry more expected sales, and each drawn row's loss is divided by how much it was over-drawn, so the objective stays the same WAPE-like loss. The big series that dominate the score then give a less noisy gradient, and small series are still seen. Model, inputs, loss target, schedule and snapshot median are unchanged.
- Cause: Gain -0.00045096706968863104 against noise 0.0011108057170692977
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e88: not better

- Scope: sample, family: combination
- Idea: Build on e84 (its experiment.py) and let each forecast day look up comparable days in the same series' own past. These are earlier days with the same holiday status, the same weekday or a similar discount, including days older than the 84-day view. A small attention reads how far sales on those days departed from the usual expectation and passes that into the network and a zero-initialised output shift. Unlike e86, nothing is retrieved from other series or from whole past weeks, and unlike e69 the days are chosen by likeness to the target day rather than laid out on a fixed recent grid.
- Cause: Gain -0.0008046223174047092 against noise 0.0010363234546323838
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e89: promoted

- Scope: sample, family: combination
- Idea: Build on e84 (its experiment.py) and add a short anchored fine-tune on the most recent weeks to adapt to drift. After each of the three snapshots, a copy of the network keeps training for a few steps on the latest 21 origins only, with a penalty that holds its weights near the snapshot. The final forecast is the median over both the original and the adapted predictions. Inputs, architecture, LightGBM discount forecast and main training schedule stay the same. Unlike e71, there is no auxiliary model or after-the-fact correction: the network's own weights move toward how demand behaves now.
- Cause: Gain 0.00024033944568631801 against noise 0.00019793429416932817
- Retest when: The scoring rules or the data change.

### e90: not better

- Scope: sample, family: lightgbm
- Idea: A standalone LightGBM that treats the coming discount as uncertain. One set of boosted quantile models forecasts the distribution of each forecast day's discount from promotion-spell history. A second set learns how sales depend on the target day's discount, using past days where it is known, with a monotone constraint. The final forecast is the median of the sales mixture over the discount scenarios. There is no neural network and no blend. Unlike e76, the discount distribution is learned per row from spell features rather than taken from grouped ridge residuals, and trees model the discount response and its interactions. Unlike e85, the target day's discount is modelled explicitly.
- Cause: Gain -0.02768094970986314 against noise 0.016015684770345824
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e89-full: not better

- Scope: full, family: combination
- Idea: Build on e84 (its experiment.py) and add a short anchored fine-tune on the most recent weeks to adapt to drift. After each of the three snapshots, a copy of the network keeps training for a few steps on the latest 21 origins only, with a penalty that holds its weights near the snapshot. The final forecast is the median over both the original and the adapted predictions. Inputs, architecture, LightGBM discount forecast and main training schedule stay the same. Unlike e71, there is no auxiliary model or after-the-fact correction: the network's own weights move toward how demand behaves now.
- Code: adapted for full scope from e89
- Cause: Gain -0.0007961921918992476 against noise 0.002693142725439635
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e91: not better

- Scope: sample, family: combination
- Idea: Build on e84 (its experiment.py) and add a forecast of the shared movement of groups of series. A small LightGBM predicts how far the pooled sales of a whole store, a product in a city and a city-category will be above or below their summed baselines on each forecast day. These pooled ratios are much less noisy than single series. The network receives them as inputs and as a zero-initialised output shift, and learns how strongly each series follows its groups. Unlike e80, the trees never forecast an individual series. Unlike e70, what enters is a forecast of the coming week, not the recent state of siblings. Unlike e86 and e88, nothing is retrieved.
- Cause: Gain -0.00043514251264195614 against noise 0.0007572173151705056
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

### e92: not better

- Scope: sample, family: combination
- Idea: Build on e84 (its experiment.py) and have the network forecast the whole distribution of each day's sales ratio instead of a single multiplier. Each horizon gets a histogram head over fixed bins of sales divided by the baseline c\_h, trained with smoothed cross-entropy, and the forecast is the median read from that histogram. It is one network with the same inputs and discount stage, with no blend, retrieval or later correction. Unlike e76, nothing is integrated over discount scenarios and no parametric noise shape is assumed.
- Cause: Gain -0.0012309945939830147 against noise 0.0031266691276962064
- Retest when: The best model changes, the method changes in substance, or a larger scope is tried.

## Findings about the shops

### How much more sells on the best weekday than the worst?

Verdict: held

Idea: Plan stock and staff higher for Sunday than for Thursday.

| number | found on | tested on |
| --- | --- | --- |
| best weekday | Sunday | Sunday |
| worst weekday | Thursday | Thursday |
| best weekday mean units per series day | 1.1249 | 1.2891 |
| worst weekday mean units per series day | 0.8191 | 0.9208 |
| effect percent | 37.3301 | 40.0046 |
| interval 95 low percent | 36.8324 | 39.2536 |
| interval 95 high percent | 37.9006 | 40.8102 |
| rows | 700000 | 600000 |
| series | 50000 | 50000 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. The best and worst weekday were chosen on the first period and the same two were compared later. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. Holidays and promotions are not removed from the weekdays.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e004 | sample | Blend the current best network (e003) with a LightGBM model that predicts only the correction to a calendar-adjusted baseline. That baseline is the series' deseasonalised recent level times a pooled, shrunk weekday factor and a holiday factor. | 0.3242 | 0.0035 | no |
| e20 | sample | Multi-scale weekday gate on top of e9. e9 builds each series' weekday shape from one 56-day window with fixed shrinkage. This version also computes recent, long-run, store-category and product-wide weekday profiles. The network learns, for each series and forecast day, how far to move the e9 baseline toward each one. | 0.3223 | -0.0062 | no |
| e21 | sample | Keep the e9 network and add a statistical calibration of its level for each weekday. The correction factors come from e9's own out-of-sample errors on the last three history weeks and are shrunk hard toward one overall factor. This targets e9's persistent under-forecasting (clean bias about -0.08 on the sample) and any weekday pattern it leaves behind. | 0.3266 | -0.0104 | no |
| e22 | sample | Market-momentum version of e9. The network now sees only each series' own history. Add 56-day channels showing how demand has moved in the same store, product, city-category and city after weekday, holiday and discount effects are removed. This lets it spot a shared rise or fall that one noisy series cannot show, and may reduce e9's persistent under-forecasting. | 0.3190 | -0.0028 | no |
| e27 | sample | Add a weekday-aligned, horizon-shared branch to e9. For each forecast day, one small set of weights reads the same weekday 1 to 8 weeks back, with the stock-out, holiday, discount and activity conditions of each of those days. It judges which past weekdays are comparable to the target day. e9 currently flattens the 56 days into one dense layer, so it must learn this separately for every lag and horizon. | 0.3220 | -0.0058 | no |
| e43 | sample | Average two e37 networks that split the weekday pattern differently. Arm A is e37 unchanged, with its pooled weekday factors. Arm B rebuilds the baseline and the deflated history with a weekday profile for each series, shrunk toward its store-category profile and then toward the pooled factor. The networks then correct two different starting forecasts, so part of their errors may cancel. | 0.3205 | -0.0043 | no |
| e46 | sample | Cross-series pooling inside the e37 network. Each series' correction also sees the average learned representation of its sibling series at the same forecast origin: same store, same product in the city, and same category in the city. The network can then separate a demand shift shared by neighbours, including a shared weekday pattern, from one series' noise. | 0.3262 | -0.0101 | no |
| e47 | sample | Top-down reconciliation of e37. A small LightGBM forecasts daily demand for groups of series (store, product within city, category within city), where noise averages out. Each e37 series forecast is then nudged part of the way toward what its groups imply. Only relative differences between groups and days are passed down, so e37's overall level is unchanged. | 0.3206 | -0.0044 | no |
| e56 | sample | Give the e52 network a sequence encoder that is first pretrained to reconstruct hidden days of each series' own history. The hidden days include a forecast-like final week whose calendar is known. The encoder can learn weekday shape, level shifts and recovery after gaps from every clean day, not only from the 7-day sales targets. Its embedding is then added to e52's inputs. | 0.3170 | -0.0009 | no |
| e60 | sample | A level-and-shape output head for e52. Each correction is split into one level shared by all 7 forecast days and small day-by-day deviations that sum to zero and are penalised. The three ensemble members use different penalty strengths. This keeps the calendar baseline's weekday and holiday shape unless the data clearly argue against it, and lets all clean target days of a week inform one level estimate. | 0.3147 | 0.0015 | no |
| e63 | sample | Add cross-series analog forecasting to the e52 network. For each series and origin, find past 28-day windows of other series with a similar recent path and a similar coming calendar. Then read how their following 7 days actually turned out against the holiday-aware baseline, and give the network that as evidence for each forecast day. e26 and e58 looked only at the series' own past days, and e45 and e46 pooled neighbours by store, product or city rather than by similarity of behaviour. | 0.3241 | -0.0080 | no |
| e69 | sample | Build on e66 and give its network a second view of history: a week-by-weekday grid of the last 12 weeks, read by a small 2D convolutional encoder. One axis of the grid compares the same weekday across weeks, and the other compares neighbouring days within a week. Each forecast day gets the features of its own weekday column, so the network can learn how that weekday's level and shape are drifting for this series. It keeps e66's holiday table, baseline, fixed cyclic schedule and snapshot median. | 0.3089 | -0.0011 | no |
| e74 | sample | Build on e69 and e70 (their experiment.py files) and average their forecasts with fixed equal weights. Both add one correction to e66 from a different source of information. e69 reads each series' own week-by-weekday grid, and e70 reads the recent state of sibling series in the same store. The two views have never been used together, and their errors should differ in part. Each arm trains with 2 members instead of 3 to limit run time. | 0.3082 | -0.0012 | no |
| e75 | sample | Build on e70 (its experiment.py) and add a factorised calendar response. Each product, store and series learns a small vector that says how its demand moves between weekdays and holidays compared with the average. The vector is multiplied with a learned code of each target day. Only the shape within the forecast week is changed, so the level stays with e70. Series with little data are pulled toward their product and store. | 0.3159 | -0.0089 | no |
| e81 | sample | Build on e73 (its experiment.py, e70 trained with Muon) and replace only the tabular front end and trunk. Piecewise-linear input embeddings become learned periodic embeddings, a learnable per-feature scale is added at the input, and the shallow trunk becomes a deeper gated residual trunk. The e73 trunk was sized and tuned around AdamW-era choices, and Muon may let a deeper network with smoother, richer numeric encodings fit interactions that the current one misses. No experiment so far has changed the numeric embedding or the trunk architecture as its test. | 0.3107 | -0.0037 | no |

### What is the holiday effect against the same weekday?

Verdict: held

Idea: Plan more stock for holidays.

| number | found on | tested on |
| --- | --- | --- |
| holiday rows compared | 550000 | 50000 |
| effect percent | 26.2211 | 28.1915 |
| interval 95 low percent | 25.4537 | 27.2495 |
| interval 95 high percent | 27.1624 | 29.3766 |
| rows | 1350000 | 300000 |
| series | 50000 | 50000 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Holiday sales are compared with non-holiday sales of the same store and weekday; weekdays that lack either kind of day are left out. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. Holidays differ from each other and only a few fall in each period.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e5 | sample | A calendar-factored GPU network. It forecasts a multiplicative correction to a baseline built from a deseasonalised, holiday-free recent level times weekday and same-weekday holiday factors. A separate head learns how strongly each series reacts to a holiday. It replaces e003's additive correction to the raw weekday mean. | 0.3223 | 0.0054 | yes |
| e6 | sample | Holiday-neutral e003 network: estimate how much holidays lift sales against the same weekday, remove that lift from the sales history, and add it back only on forecast days flagged as holidays. The network's baseline, scale and input sequence then no longer mix holiday spikes into ordinary-day levels. | 0.3360 | -0.0137 | no |
| e7 | sample | Holiday-neutral version of the e003 network. Past holiday sales are divided by a pooled holiday factor before the recent level, weekday baseline and input sequence are built. The factor is multiplied back onto forecast days that are holidays, so the network only learns the remaining correction. Training is rewritten to run entirely on the GPU, with the 5 members trained in parallel. | 0.3335 | -0.0112 | no |
| e8 | sample | A holiday-neutral LightGBM. Holiday uplift is measured against the same weekday, pooled and shrunk, and divided out of the history. Levels, weekday profiles and training targets are then built on ordinary-day sales, and the uplift is multiplied back only for forecast days flagged as holidays. This stops past holidays inflating the recent level and lets rare holidays borrow strength across series. | 0.3276 | -0.0054 | no |
| e5-full | full | A calendar-factored GPU network. It forecasts a multiplicative correction to a baseline built from a deseasonalised, holiday-free recent level times weekday and same-weekday holiday factors. A separate head learns how strongly each series reacts to a holiday. It replaces e003's additive correction to the raw weekday mean. | 0.3134 | 0.0019 | yes |
| e29 | sample | Holiday-context version of e9. e9 treats every holiday flag alike. This version tells apart holidays on weekdays and on weekends, the first, middle, last or only day of a run of days off, and the ordinary days just before and after a holiday. A pooled, shrunk correction for each context goes into the baseline, and the network learns how strongly each series reacts. | 0.3373 | -0.0212 | no |
| e30 | sample | A finer holiday effect for e9. The holiday lift in the baseline will depend on whether the holiday falls on a busy or a quiet weekday, and on the category and store, with strong shrinkage toward the pooled lift. The network also learns where each target day sits within a holiday block. | 0.3329 | -0.0167 | no |
| e52 | sample | Give e37 a holiday effect that depends on where the holiday falls and what is sold. e9 and e37 scale the baseline by one pooled holiday factor h. A holiday on a working day probably adds more over a normal same weekday than a holiday that falls on a weekend, and categories and stores probably react differently. Estimate these differences with strong shrinkage, use them in the baseline and the deflated history, and tell the network each target day's position in its holiday block. | 0.3123 | 0.0038 | no |
| e57 | sample | Blend e52's network, which has the holiday table, with a LightGBM that corrects the same holiday-aware baseline. The LightGBM gets explicit holiday-position and holiday-history features, is trained by absolute error in sales units on all history up to the forecast start, and picks nothing on a validation week. A tree model splits on holiday, store and category interactions differently from the network, so part of the two errors should cancel. | 0.3245 | -0.0084 | no |
| e58 | sample | Add a learned per-target-day attention over the last 84 days to the e52 network. For each forecast day, the network chooses which past days of the same series to learn from (same weekday, past holidays, similar discount depth, recent days) and reads how far sales on those days ran above or below expectation. e26 retrieved analog days with a fixed kernel and gate on e9. Here the similarity itself is learned jointly, from pairwise day features, on the holiday-aware e52 baseline. | 0.3156 | 0.0006 | no |
| e59 | sample | Extend e52's holiday table so the holiday lift can also differ by product and by series. e52 varies it only by day type, cat1 and store, so two products in the same category get the same holiday jump in a given store. Product and series multipliers are added with strong shrinkage. For training targets they are computed without the target's own holiday block, so the network sees a holiday factor of the same quality it will get at forecast time. | 0.3268 | -0.0107 | no |
| e61 | sample | Run e51's pooled least-absolute-deviation regression on e52's holiday-aware baseline, and let the regression correct the holiday effect by block position, category, volume tier and store. e51 matched e9 with no network but knew only one pooled holiday factor. e52's finer holiday table is the best sample result so far, though its gain was within noise. The two have not been combined. | 0.3225 | -0.0064 | no |
| e65 | sample | A mixed-arm ensemble of the three best network variants, each with a different view of holidays or of the weekly correction. Arm A is e37, with one pooled holiday factor. Arm B is e52, with the holiday table by day type, category and store. Arm C is e60's level-and-shape head on the e52 baseline. The forecast is a fixed equal-weight average of the three arms. All three train side by side as the three batched members, so the cost stays close to one e52 run. | 0.3280 | -0.0118 | no |
| e66 | sample | Stop choosing the training length of the e52 network on the single week T-7. Train once on all history up to the forecast start, on a fixed cyclic learning-rate schedule, and take the median over snapshots saved at the end of each cycle. A week with a holiday, or without one, can push the epoch choice (including E=0) the wrong way for the next week. A fixed schedule also lets the final model learn from the latest week without a separate selection run. | 0.3078 | 0.0084 | yes |
| e66-full | full | Stop choosing the training length of the e52 network on the single week T-7. Train once on all history up to the forecast start, on a fixed cyclic learning-rate schedule, and take the median over snapshots saved at the end of each cycle. A week with a holiday, or without one, can push the epoch choice (including E=0) the wrong way for the next week. A fixed schedule also lets the final model learn from the latest week without a separate selection run. | 0.3026 | 0.0026 | no |
| e86 | sample | Build on e73 (its experiment.py) and add analog retrieval. For each series and origin, find past windows from other series whose last four weeks looked alike, and read what actually happened in the week after them. Neighbours are matched to each forecast day's holiday status. The median and spread of their outcomes relative to their own baseline enter the network as inputs and as a zero-initialised output shift. The current networks only carry past outcomes in their weights and never look up comparable cases directly. | 0.3064 | -0.0009 | no |
| e88 | sample | Build on e84 (its experiment.py) and let each forecast day look up comparable days in the same series' own past. These are earlier days with the same holiday status, the same weekday or a similar discount, including days older than the 84-day view. A small attention reads how far sales on those days departed from the usual expectation and passes that into the network and a zero-initialised output shift. Unlike e86, nothing is retrieved from other series or from whole past weeks, and unlike e69 the days are chosen by likeness to the target day rather than laid out on a fixed recent grid. | 0.3063 | -0.0008 | no |
| e91 | sample | Build on e84 (its experiment.py) and add a forecast of the shared movement of groups of series. A small LightGBM predicts how far the pooled sales of a whole store, a product in a city and a city-category will be above or below their summed baselines on each forecast day. These pooled ratios are much less noisy than single series. The network receives them as inputs and as a zero-initialised output shift, and learns how strongly each series follows its groups. Unlike e80, the trees never forecast an individual series. Unlike e70, what enters is a forecast of the coming week, not the recent state of siblings. Unlike e86 and e88, nothing is retrieved. | 0.3057 | -0.0004 | no |

### How do sales differ on discounted days within the same series?

Verdict: held

Idea: Stock more when a discount is planned, and trial discounts to measure what they add.

| number | found on | tested on |
| --- | --- | --- |
| flagged rows compared | 456355 | 476632 |
| sales on flagged days units | 427840.8560 | 538126.3290 |
| expected from other days units | 284665.9613 | 401700.0389 |
| rows with factor 1 percent | 51.1243 | 45.4351 |
| rows with factor below 1 percent | 48.8746 | 54.5645 |
| rows with factor above 1 percent | 0.0011 | 0.0004 |
| lowest factor | 0.0000 | 0.0000 |
| highest factor | 1.0880 | 1.0880 |
| effect percent | 50.2958 | 33.9622 |
| interval 95 low percent | 49.1497 | 33.0175 |
| interval 95 high percent | 51.1653 | 35.0521 |
| rows | 948803 | 950704 |
| series | 36478 | 37710 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Sales on flagged clean days are compared with the other clean days of the same series. Discounted means a factor below 1. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. Shops may discount because sales are slow or stock is high, so this is not the effect of a discount. Checked in the first period: the factor runs from 0.0 to 1.088, 51.1243% of rows are 1.0 and 0.0011% are above 1.0, which does not fully fit a price factor where 1.0 means no discount.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e9 | sample | Discount-aware version of e5. Past sales are cleared of the estimated discount lift before the level and weekday factors are built. Each forecast day's discount is predicted from history only, and the matching lift is put back into the baseline. The network also sees the predicted discounts, so it can tell a passing promotion from a lasting change in demand. | 0.3162 | 0.0061 | yes |
| e10 | sample | A two-view GPU ensemble that is aware of discounts. Half the members use e5's calendar-factored baseline and half use e003's additive weekday baseline. All members forecast each series' coming discount from history as an auxiliary task and correct sales by how far that expected discount differs from the discount level behind the recent sales. | 0.3369 | -0.0207 | no |
| e11 | sample | Extend the e5 network with a promotion-plan head. It learns from history to predict each target day's discount and activity, and a learned per-series discount sensitivity turns the expected change from the recent discount level into a multiplicative sales correction. The forecast days' real discount and activity are never used as inputs. | 0.3246 | -0.0084 | no |
| e12 | sample | Discount-neutral version of the e5 network. A pooled, within-series discount response is estimated from history and divided out of past sales, so recent promotions no longer distort the level and weekday factors. A small forecaster, fitted only on history, predicts each target day's discount from the series' past discount pattern, and the matching uplift is multiplied back into the baseline. The network receives the predicted discount and still learns the remaining correction. | 0.3460 | -0.0298 | no |
| e9-full | full | Discount-aware version of e5. Past sales are cleared of the estimated discount lift before the level and weekday factors are built. Each forecast day's discount is predicted from history only, and the matching lift is put back into the baseline. The network also sees the predicted discounts, so it can tell a passing promotion from a lasting change in demand. | 0.3052 | 0.0082 | yes |
| e25 | sample | A drift-aware version of e9. The discount association fell from about 50% to 34% between the two periods, but e9 gives old and new rows equal weight when it estimates the discount lift and trains the network. This version lets both favour recent data, with 'no decay' (plain e9) still available. It also doubles the ensemble to 10 members to reduce seed noise. | 0.3292 | -0.0130 | no |
| e26 | sample | Analog-day retrieval on top of e9. For each forecast day, the network looks back over the series' own last 56 days, gives more weight to clean days with a similar discount depth, the same weekday and the same holiday status, and reads how far sales on those days sat above or below e9's expectation. It also gets a shrunk series-specific discount slope. A zero-initialised gate decides how much of each to apply, so the model starts as exactly e9. | 0.3177 | -0.0015 | no |
| e44 | sample | Integrate over the unknown discount instead of plugging in one predicted value. e9 puts a single discount forecast (xhat) into its baseline and trains as if that were the discount. This version trains the network's discount response on the discounts actually seen on past target days. At forecast time it spreads over the discount depths that history says are plausible, and takes the median of the resulting demand distribution. | 0.3284 | -0.0122 | no |
| e50 | sample | Give e37 a discount response that differs by product and series. e9 and e37 use one discount lift per top category, both to deflate past sales and to scale the baseline. Here each series gets its own lift, shrunk toward its product's lift and then toward the category lift, with recent days weighted more. The network also sees how reliable that lift is. | 0.3206 | -0.0044 | no |
| e54 | sample | Replace the ridge discount forecast (xhat) behind e52's baseline with a small GPU network that reads how discount campaigns run. It uses how long the current discount has lasted, how long past campaigns lasted, weekday discount habits and what the same product is discounted at in other stores. The sales network is also told how likely a discount is on each target day. The xhat used in sales training is cross-fitted, so the network learns how far to trust a forecast discount of realistic quality. | 0.3235 | -0.0073 | no |
| e67 | sample | Multi-task version of the e52 network. While learning sales, the shared trunk also learns to predict what happened on each past target day: its discount depth, whether it had a stock-out, and how many hours the stock-out lasted. These outcomes are only extra training labels, never inputs, and the extra heads are dropped at forecast time. The aim is a representation that reflects each series' promotion and availability habits, which the clean-day sales loss alone learns weakly. | 0.3340 | -0.0262 | no |
| e71 | sample | Build on e66 (its experiment.py) and add a second stage: a small, shrunk LightGBM that learns the errors e66 makes on weeks it was not trained on. An auxiliary e66 network is trained only up to T-28 and forecasts the daily origins of the following weeks. The LightGBM learns from those out-of-sample errors where the network is currently too low or too high, especially around discount habits, and corrects the final e66 forecast. Unlike e57, it is not a second forecaster blended at fixed weights. It only models what e66 gets wrong on recent unseen data. | 0.3140 | -0.0070 | no |
| e76 | sample | Build on e70 (its experiment.py) and treat the unknown discount of each forecast day as a set of scenarios instead of one point guess. The network learns how sales respond to the target day's discount, using past target days where the discount is known. At forecast time it evaluates several discount depths that history says are plausible, and takes the median of the resulting mixture of sales outcomes. Earlier experiments plugged in the single ridge forecast xhat or used past discounts as extra inputs or labels. None has integrated over the uncertainty about the coming discount. | 0.3106 | -0.0036 | no |
| e79 | sample | Build on e70 (its experiment.py) and add a history encoder that is first pretrained without any sales-forecast labels. It learns to fill in hidden weeks of a series' own past from the days before them, over all available history, including older weeks that e70's 120 training origins never target. Its frozen summary of the last 84 days at each origin then enters a small zero-initialised correction to e70. Unlike e69, the encoder is not trained through the clean-day forecast loss. Unlike e67, it learns by hiding and rebuilding history rather than by adding extra labels to the forecast network. | 0.3151 | -0.0081 | no |
| e83 | sample | Build on e73 (its experiment.py) and let LightGBM decide where the network's numeric inputs are cut. The piecewise-linear embeddings now place their 16 bins at quantiles of each feature, whatever its relation to sales. Instead, a tiny one-feature LightGBM tree per input finds the thresholds where the ratio of sales to baseline actually changes, and those thresholds become the bin edges. The trees only set the edges. None of their forecasts enters the network or the output, unlike e71 and e80. The embedding type and trunk stay as they are, unlike e81. | 0.3064 | 0.0006 | no |
| e84 | sample | Build on e73 (its experiment.py) and give the network a much better guess of each forecast day's discount. A small LightGBM forecasts the discount itself, not sales, from promotion-spell history. Its inputs include how long the current discount has run, how long past spells lasted, and whether the same product is being discounted in other stores and cities. The gap between this guess and the ridge guess xhat enters the network as an input and as a zero-initialised output shift. | 0.3055 | 0.0015 | yes |
| e84-full | full | Build on e73 (its experiment.py) and give the network a much better guess of each forecast day's discount. A small LightGBM forecasts the discount itself, not sales, from promotion-spell history. Its inputs include how long the current discount has run, how long past spells lasted, and whether the same product is being discounted in other stores and cities. The gap between this guess and the ridge guess xhat enters the network as an input and as a zero-initialised output shift. | 0.3030 | -0.0001 | no |
| e90 | sample | A standalone LightGBM that treats the coming discount as uncertain. One set of boosted quantile models forecasts the distribution of each forecast day's discount from promotion-spell history. A second set learns how sales depend on the target day's discount, using past days where it is known, with a monotone constraint. The final forecast is the median of the sales mixture over the discount scenarios. There is no neural network and no blend. Unlike e76, the discount distribution is learned per row from spell features rather than taken from grouped ridge residuals, and trees model the discount response and its interactions. Unlike e85, the target day's discount is modelled explicitly. | 0.3330 | -0.0277 | no |
| e92 | sample | Build on e84 (its experiment.py) and have the network forecast the whole distribution of each day's sales ratio instead of a single multiplier. Each horizon gets a histogram head over fixed bins of sales divided by the baseline c\_h, trained with smoothed cross-entropy, and the forecast is the median read from that histogram. It is one network with the same inputs and discount stage, with no blend, retrieval or later correction. Unlike e76, nothing is integrated over discount scenarios and no parametric noise shape is assumed. | 0.3065 | -0.0012 | no |

### How many sales may be lost to stock-outs?

Verdict: did not hold

Idea: Trial earlier or larger refills in series that run out.

| number | found on | tested on |
| --- | --- | --- |
| estimate lost low units | 144047.9367 | 57026.9151 |
| estimate lost high units | 333485.0295 | 226111.1329 |
| estimate lost low percent of recorded | 7.0359 | 2.8613 |
| estimate lost high percent of recorded | 16.2888 | 11.3448 |
| stockout rows compared | 1057064 | 803947 |
| effect percent | 7.0359 | 2.8613 |
| interval 95 low percent | 6.6236 | 2.6522 |
| interval 95 high percent | 7.5438 | 3.0987 |
| rows | 2245787 | 1874136 |
| series | 49712 | 49741 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Stock-out days are compared with the clean-day mean of the same series and weekday. The low value nets all differences, the high value counts only days below that mean; the verdict uses the low value. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. This is an estimate. A high-demand day can itself cause the stock-out, and real demand was not seen.

No experiment used this finding yet.

### Do stock-outs repeat in the same series from one period to the next?

Verdict: held

Idea: Review refill settings first for series that ran out often recently.

| number | found on | tested on |
| --- | --- | --- |
| stockout days in second half after many percent | 51.7457 | 50.4938 |
| stockout days in second half after few percent | 37.6396 | 37.0351 |
| effect points | 14.1061 | 13.4587 |
| interval 95 low points | 13.6480 | 13.0462 |
| interval 95 high points | 14.4866 | 13.9097 |
| rows | 2400000 | 2100000 |
| series | 50000 | 50000 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Each period is cut in two halves; series above the average stock-out rate in the first half are compared with the rest in the second half. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. It does not say why a series runs out.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e13 | sample | Blend the current best network (e9) with a small LightGBM that corrects e9's own discount-aware calendar baseline and also sees each series' stock-out risk: how often, how long and on which weekdays it has run out over a long and a recent window. The blend weight is fixed, so no single noisy validation week can choose it. | 0.3299 | -0.0138 | no |
| e14 | sample | A stock-out-aware version of e9. The network gets each series' persistent stock-out profile, estimated from history. It also learns from stock-out days as censored targets: those sales are only a lower bound on demand, so it is penalised only for forecasting below them. The weight of this censored term is chosen on the last history week, and 0 is allowed. | 0.3226 | -0.0064 | no |
| e15 | sample | Stock-out-profile version of e9. Each series gets a long-run and same-weekday stock-out profile, plus two extra recent levels that treat stock-out days as censored observations instead of dropping them. The network learns, per series and horizon, how far to move the e9 baseline toward these levels. | 0.3158 | 0.0003 | no |
| e16 | sample | Stock-out-history-aware version of e9. Stock-out days that already sold more than the clean-day level are used as evidence of higher demand when the recent level is built. The network also gets each series' long-run and weekday stock-out propensity, so it can correct series whose clean days are a selected, low-selling subset. | 0.3149 | 0.0013 | no |
| e23 | sample | A fixed equal-weight ensemble of three versions of the discount-aware network that differ only in how they treat stock-out history. The first is plain e9, the second is e16 (stock-out sales can raise the recent level in the baseline), and the third is e15 (the network gates toward censored recent levels). All three are trained side by side and averaged. | 0.3276 | -0.0114 | no |
| e24 | sample | An equal-weight ensemble of the three strongest sample networks: e9, e16 (censored stock-out level) and e15 (stock-out profile with gated censored levels). All three share e9's discount-aware baseline but treat stock-out history differently, so some of their errors should cancel. The blends in e10 and e17 used a different additive network as partner, whereas here each partner scored about as well as e9 or slightly better on its own. | 0.3214 | -0.0052 | no |
| e33 | sample | Multi-task version of e9. During training only, the shared trunk also learns to predict whether each target day will stock out, and for how many hours. These are extra labels taken from past target days, never inputs. Stock-outs repeat within a series, so this gives the trunk a second, learnable signal about demand pressure and supply limits that the clean-day sales loss throws away. The sales forecast formula stays exactly as in e9. | 0.3169 | -0.0008 | no |
| e36 | sample | Censored-target training for e9. e9 throws away every target day with a stock-out, yet the sales on such a day are a valid lower bound on demand. Keep the e9 network, inputs and baseline unchanged, and add a one-sided loss on stock-out target days that penalises a forecast only when it falls below what was actually sold. | 0.3214 | -0.0052 | no |
| e38 | sample | Censored-target version of e9. e9 drops stock-out target days from its loss entirely. This version also learns from them as lower bounds on demand: it penalises a forecast only when it falls below what was actually sold on a stock-out day, never when it is above. Baseline, inputs and forecast formula stay as in e9. Unlike e15 and e16 (censored history levels) and e33 (auxiliary stock-out heads), this changes what the sales forecast itself is trained against. | 0.3198 | -0.0036 | no |
| e39 | sample | A fixed equal-weight blend of three networks that each scored close to or slightly above e9 alone and change different parts of it: e16 (stock-out sales can raise the recent level), e33 (auxiliary stock-out prediction) and e26 (analog-day retrieval). None selects an epoch count on the last week. Each trains on all history up to the forecast start with a fixed schedule, as in e34. | 0.3179 | -0.0017 | no |
| e48 | sample | Run e37's network (piecewise-linear numeric embeddings and weight-sharing submodels) on e16's stock-out-aware recent level, baseline and stock-out propensity inputs. e37 changed only how the network reads its inputs and ensembles. e16 changed only what the baseline and inputs know about stock-outs. The two have not been joined in one model. | 0.3163 | -0.0001 | no |
| e49 | sample | Censoring augmentation for the e37 network. During training only, extra stock-outs are painted onto a series' 56-day history, using the real stock-out pattern of a donor series. The sales on those days are cut down, and every level and baseline is recomputed from the altered history. The past target stays the same. The network sees each target behind many different histories, and learns how far to trust a recent level that stock-outs have thinned or pulled down. This differs from e15, e16, e36 and e38, which change how real stock-out days are used, and from e31, which mixes whole series. | 0.3219 | -0.0057 | no |
| e70 | sample | Build on e66 and let its network look at related series through a small learned attention. For each series and origin, it reads the recent stock-outs, stock-out habit, sales surprise and discount of up to 12 sibling series, mainly in the same store and category. A sibling that was often out of stock may have pushed its buyers to this series and inflated the recent level. If that sibling's stock-outs are likely to repeat, or it has just come back, the coming week will differ. The attention learns which siblings matter. Earlier experiments used a series' own stock-outs or fixed group averages, not a learned sibling-by-sibling view. | 0.3070 | 0.0008 | yes |
| e70-full | full | Build on e66 and let its network look at related series through a small learned attention. For each series and origin, it reads the recent stock-outs, stock-out habit, sales surprise and discount of up to 12 sibling series, mainly in the same store and category. A sibling that was often out of stock may have pushed its buyers to this series and inflated the recent level. If that sibling's stock-outs are likely to repeat, or it has just come back, the coming week will differ. The attention learns which siblings matter. Earlier experiments used a series' own stock-outs or fixed group averages, not a learned sibling-by-sibling view. | 0.3029 | 0.0023 | yes |
| e72 | sample | Build on e70 and train on stock-out target days as censored observations instead of discarding them. Sales on a day that ran out are a lower bound on demand, so the network is penalised only when it forecasts below them and never for forecasting above. Clean days keep the exact absolute-error loss. The three members use different fixed weights for the censored term, which hedges against pushing the forecast too high. | 0.3076 | -0.0006 | no |
| e77 | sample | Merge e73 and e72 (their experiment.py files) into one network on the e70 base. It is trained with Muon on the hidden weight matrices, as in e73, and also learns from stock-out target days as one-sided lower bounds, as in e72, with lighter censoring weights. This is one model trained once, not an average of forecasts. | 0.3058 | 0.0012 | no |
| e82 | sample | Build on e73 (its experiment.py, e70 trained with Muon) and replace the single fixed baseline c\_h with a learned, per-row mix of several level anchors. The network chooses for each series, origin and horizon how much to rely on the usual baseline, a very recent level, a long level, a same-weekday level or a product-wide trend, and then applies its usual multiplier. So far every network since e52 has corrected one hand-built anchor and could only undo a poor level through the multiplier. | 0.3060 | 0.0010 | no |

### What share of sales do the top 10% of series make?

Verdict: held

Idea: Watch the availability of the best-selling series most closely.

| number | found on | tested on |
| --- | --- | --- |
| share of sales of top series percent | 33.1765 | 33.2219 |
| share of rows of top series percent | 10.0000 | 10.0000 |
| top series | 5000 | 5000 |
| effect points | 23.1765 | 23.2219 |
| interval 95 low points | 22.6754 | 22.6265 |
| interval 95 high points | 23.6487 | 23.8904 |
| rows | 2400000 | 2100000 |
| series | 50000 | 50000 |
| stores | 898 | 898 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. The top series were chosen on the first period; their later share is measured. The effect is their share of sales minus their share of rows. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. Sales are normalised units, not money, so this is not a share of revenue or profit.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e17 | sample | Average the unchanged e9 discount-aware network with a vectorised e003 additive network, then set the blend weight and a small level correction separately for the top-volume, middle and low-volume series. Both settings come from last week's held-out predictions and are shrunk heavily toward fixed defaults. | 0.3248 | -0.0086 | no |
| e18 | sample | Volume-gated experts on top of e9. The shared trunk is kept, but the single correction head becomes three expert heads for low, middle and high volume series. A soft gate picks between them using each series' volume rank, sales variability and share of its store's sales, all measured from history. High-volume series can then learn a different reaction to the recent level, holidays and predicted discounts than the long tail. | 0.3246 | -0.0085 | no |
| e28 | sample | A standalone LightGBM that forecasts the multiplier on e9's discount-aware calendar baseline, with each row weighted by that baseline so the training loss matches the WAPE error in sales units. It adds leave-one-out demand momentum from the same product, city and store. The round count is chosen on two held-out weeks instead of one. | 0.3217 | -0.0056 | no |
| e31 | sample | Basket-mixing augmentation for e9. During training only, a share of the samples are virtual series made by adding two real related series at the same origin: their sales, baselines and scales are summed. The network gets many more histories across the volume range, with smoother demand and known composition. This should teach a correction that depends less on one series' noise. Forecasting is exactly as in e9, on real series only. | 0.3248 | -0.0086 | no |
| e32 | sample | A second-stage LightGBM that learns the errors e9 makes on weeks it was not trained on, and corrects e9's final forecast. Unlike the fixed weekday and category factors of e21, the correction can differ by series volume, recent error, stock-out history and predicted discount. Its strength is tested on the last history week, and zero correction (plain e9) is allowed. | 0.3271 | -0.0109 | no |
| e35 | sample | A fixed blend of the unchanged e9 network and the e28 LightGBM, which forecasts a multiplier on the same discount-aware baseline with row weights that match the error in sales units. The two learners fit corrections in very different ways (a smooth network on the 56-day sequence, trees on engineered ratios and cross-series momentum), so part of their errors should cancel. | 0.3199 | -0.0038 | no |
| e37 | sample | Keep e9's data, baseline and loss, and change only how the network reads its numeric inputs and how it ensembles. Each continuous input gets a quantile-based piecewise-linear embedding, so the correction can bend differently for small and large series. Each of 3 networks also carries 8 lightweight submodels that share weights (TabM-mini style), giving 24 predictions for the median. | 0.3124 | 0.0037 | no |
| e51 | sample | A pooled robust regression in place of a network: it forecasts a multiplier on e9's discount-aware calendar baseline by least absolute deviations in sales units. Coefficients are fitted for all series together, then allowed to differ by volume tier and category, with shrinkage toward the pooled values. The inputs are a bank of fast and slow smoothed demand levels, recent demand of related series and stock-out history. It trains on all history up to the forecast start, with no epoch choice on one week. | 0.3161 | 0.0001 | no |
| e53 | sample | A fixed equal-weight blend of the two strongest and most different sample models: e37, a network with piecewise-linear embeddings and weight-sharing submodels, and e51, a pooled least-absolute-deviation regression with volume-tier and category coefficients on the same discount-aware baseline. No earlier blend has paired these two. | 0.3222 | -0.0061 | no |
| e62 | sample | Keep e52's holiday table, inputs and network, but forecast a full distribution of the sales-to-baseline ratio y/c\_h for each target day instead of one multiplier. The forecast is the median of the pooled distribution. The median is what minimises absolute error. A histogram loss gives steadier gradients than the sign-only gradient of MAE, which may reduce the spread between seeds and windows. It can also represent skewed and near-zero demand in small series, while volume weighting keeps the large series in charge of the fit. | — | — | no |
| e68 | sample | Combine e66's network with a separate group-level forecast of the common demand multiplier (builds on e66 and e51). e66 learns row by row and under-forecasts by 4-11% across the three windows. Part of that miss may be a shift shared by a whole city and category, which pooled group-day data show with much less noise than single series do. A small robust regression forecasts this shared multiplier for each of the next 7 days, and e66's forecasts are moved halfway toward it. No row-level blend or validation-week choice is involved. | 0.3109 | -0.0031 | no |
| e73 | sample | Build on e70 (its experiment.py) and change only how the network is trained: update its hidden weight matrices with Muon, which orthogonalises each gradient step, and keep AdamW for everything else. Model, data, features, loss, schedule and snapshot median stay the same. So far the experiments have changed inputs, heads, targets, sampling or blends, and none has changed the optimiser. | 0.3056 | 0.0013 | no |
| e80 | sample | Build on e73 (its experiment.py) and stack a small LightGBM inside the network instead of blending or correcting afterwards. The LightGBM forecasts each series-day's ratio to the baseline c\_h from tabular history features. Its cross-fitted, out-of-fold forecast then enters the e73 network as an input and as a learned, zero-initialised shift of the output. The network decides for each row and horizon how far to trust the trees. Unlike e71, no weaker auxiliary network or after-the-fact correction is involved. Unlike e65 and e74, no fixed blend weights are used. | 0.3063 | 0.0007 | no |
| e87 | sample | Build on e73 (its experiment.py, e70 trained with Muon) and change only which training rows each batch holds. Rows are drawn more often when they carry more expected sales, and each drawn row's loss is divided by how much it was over-drawn, so the objective stays the same WAPE-like loss. The big series that dominate the score then give a less noisy gradient, and small series are still seen. Model, inputs, loss target, schedule and snapshot median are unchanged. | 0.3060 | -0.0005 | no |

### Do hot days change sales within the same series?

Verdict: unclear

Idea: Add stock ahead of forecast hot days.

| number | found on | tested on |
| --- | --- | --- |
| flagged rows compared | 229349 | 14503 |
| sales on flagged days units | 225188.4700 | 15119.1090 |
| expected from other days units | 207781.6095 | 15039.0150 |
| temperature limit in source units | 21.2400 | 21.2400 |
| effect percent | 8.3775 | 0.5326 |
| interval 95 low percent | 7.8508 | -3.7108 |
| interval 95 high percent | 8.9016 | 5.5986 |
| rows | 1130976 | 15076 |
| series | 43451 | 520 |
| stores | 757 | 19 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Sales on flagged clean days are compared with the other clean days of the same series. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. The limit is the 75th percentile of the first period and season and weather move together, so other changes over time can cause the difference.

| experiment | scope | idea | mean wape\_clean | gain | promoted |
| --- | --- | --- | --- | --- | --- |
| e19 | sample | Weather-history version of e9. The network has never seen weather, so add a small, bounded side branch that reads each city's past temperature, humidity, rain and wind. It also estimates whether the recent sales level was formed in unusually hot or cool weather, and whether that is likely to persist over the next 7 days. The branch starts at zero and is kept only if it beats plain e9 on the last history week. | 0.3227 | -0.0066 | no |
| e34 | sample | Drop e9's choice of epoch count on a single history week. Train the unchanged e9 network on all history up to the forecast start with three fixed schedule lengths, and average the three forecasts. The most recent week then counts as training data for every forecast, and no one week's conditions decide how far the network moves from its baseline. | 0.3160 | 0.0001 | no |
| e40 | sample | e37 without the one-week epoch selection. Keep e37's piecewise-linear numeric embeddings and weight-sharing submodels, train them on all history up to the forecast start with three fixed schedule lengths, and take the median of all their predictions. e37 and e34 each changed one thing from e9 and neither cleared the noise. e37 gained 0.0037 and e34 was about even, and the two have not been combined. | 0.3186 | -0.0025 | no |
| e41 | sample | Combine e37's network (piecewise-linear input embeddings and weight-sharing submodels) with e34's selection-free training. e37 is the best sample score so far, but its gain over e9 is smaller than the noise, and it still picks its epoch count on one history week. Here the e37 network is trained on all history up to the forecast start with three fixed schedule lengths, and the three forecasts are averaged. The aim is to keep e37's gain, add the latest week to every fit, and lower the spread between windows and seeds. | 0.3190 | -0.0029 | no |
| e42 | sample | Keep e37's inputs, baseline, loss and forecast formula, and change only how the network is optimised. The hidden weight matrices are updated with Muon (orthogonalised momentum) instead of AdamW, and forecasts come from an exponential moving average of the weights. e37 is the best sample network, and neither change has been tried. | 0.3217 | -0.0055 | no |
| e45 | sample | Give the e37 network a view of what comparable series did recently. It gets 56-day histories of how far sales of the other series in the same store, the same product in the same city, and the whole city ran above or below expectation on each day. A shift shared by many series (weather, a local event, a store-wide slowdown) is much less noisy when pooled than when read from one series. e9 and e37 forecast each series mostly from its own past. | 0.3208 | -0.0046 | no |
| e55 | sample | Take the weather's effect out of e37's past sales and put back only what can be expected for the coming week. A hot or rainy recent week can push the levels L and L7 up or down, and the baseline then carries that into days whose weather may differ. The effect is estimated from past city-day demand. Forecast-day weather is predicted from earlier weather only. | 0.3288 | -0.0126 | no |
| e64 | sample | Train e52's three ensemble members with different amounts of forgetting. One samples all past forecast origins evenly, one favours recent origins with a 90-day half-life, and one with a 30-day half-life. e52 treats the latest 120 origins as equally relevant and ignores older ones, although some demand relationships change over time. Mixing long and short memory hedges against that drift without choosing a half-life on one noisy validation week. | 0.3224 | -0.0062 | no |
| e78 | sample | Build on e70 (its experiment.py) and remove weather surprises from the training labels. A past week's weather often differed from what could be expected at its forecast origin, and that shift moves many series in a city together. A small robust regression estimates how much sales moved with each surprise, and the network is trained on sales with that part divided out. The network, its inputs and the forecast path stay as in e70. Unlike e67 and e76, weather or discount is neither predicted nor integrated over. Past weather only cleans the labels. | 0.3070 | -0.0000 | no |
| e85 | sample | A standalone LightGBM that forecasts each series-day's ratio to a simple level baseline and can discount levels that were built in unusually warm or cool weather. The heat response is re-estimated on rolling recent windows for each city and category, not assumed to be constant. It tells the trees how far the recent level may have been pushed by temperature and whether that response has lately been stable. No forecast-day weather is used, and there is no neural network or blend. | 0.3255 | -0.0200 | no |
| e89 | sample | Build on e84 (its experiment.py) and add a short anchored fine-tune on the most recent weeks to adapt to drift. After each of the three snapshots, a copy of the network keeps training for a few steps on the latest 21 origins only, with a penalty that holds its weights near the snapshot. The final forecast is the median over both the original and the adapted predictions. Inputs, architecture, LightGBM discount forecast and main training schedule stay the same. Unlike e71, there is no auxiliary model or after-the-fact correction: the network's own weights move toward how demand behaves now. | 0.3053 | 0.0002 | yes |
| e89-full | full | Build on e84 (its experiment.py) and add a short anchored fine-tune on the most recent weeks to adapt to drift. After each of the three snapshots, a copy of the network keeps training for a few steps on the latest 21 origins only, with a penalty that holds its weights near the snapshot. The final forecast is the median over both the original and the adapted predictions. Inputs, architecture, LightGBM discount forecast and main training schedule stay the same. Unlike e71, there is no auxiliary model or after-the-fact correction: the network's own weights move toward how demand behaves now. | 0.3037 | -0.0008 | no |

### Do rainy days change sales within the same series?

Verdict: did not hold

Idea: Trim stock ahead of forecast rain.

| number | found on | tested on |
| --- | --- | --- |
| flagged rows compared | 285913 | 533993 |
| sales on flagged days units | 250771.8020 | 592889.5500 |
| expected from other days units | 257104.1786 | 549474.2686 |
| rain limit in source units | 3.1938 | 3.1938 |
| effect percent | -2.4630 | 7.9012 |
| interval 95 low percent | -3.0965 | 7.2594 |
| interval 95 high percent | -1.7374 | 8.4186 |
| rows | 1151623 | 1187891 |
| series | 44489 | 46988 |
| stores | 785 | 864 |

Test: Found on 2024-03-28 to 2024-05-14, tested on 2024-05-15 to 2024-06-25. Sales on flagged clean days are compared with the other clean days of the same series. Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at least half the size, and the 95% interval of a bootstrap over stores (200 draws, seed 0) excludes zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.

Caution: An association in past data, not proof of cause. The limit is the 75th percentile of the first period and season and weather move together, so other changes over time can cause the difference.

No experiment used this finding yet.

## SonarQube

SonarQube did not check the code of these 100 experiments. They passed the leak check only. 2 more did not get as far as this step.

## Limits

- The dataset is public, so renaming IDs lowers but does not remove the risk that a model knows it.
- Data: FreshRetailNet-50K by Dingdong-Inc, CC BY 4.0.
- Findings are associations in past data and never proof of cause.
- A few months of data cannot show yearly patterns. Sales are normalised units, not items or money.
- Sample results are not full results.
