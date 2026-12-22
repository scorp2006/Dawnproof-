# Scoring rules (version 1)

Fixed and committed before any score was computed. `rules.json` holds the same values for the code. Agents may not change either file.

## Task
Forecast daily `sales` for each store-product series for the next 7 days. Units are the dataset's normalised sales, not items or money.

## Time split
- Hidden: 2024-06-26 to 2024-07-02. Only the judge has these rows.
- Validation: three 7-day windows starting 2024-06-05, 2024-06-12 and 2024-06-19. For each one a model sees only days before the window starts.
- Two seeds (1, 2) per window, so 6 runs per experiment.

## What a model may use
- History, before the window starts: every column in `history_columns`.
- The 7 days being forecast: only `future_columns`, which are the calendar, the holiday flag and fixed series attributes.
- NOT known in advance, so using them for the forecast days is a leak and is rejected: sales, stock-out hours, weather, discount, activity. We do not assume promotions are planned.

## Scores
- Main score: `wape_clean` = sum(|actual - predicted|) / sum(actual), over days with no stock-out hours. On stock-out days recorded sales are lower than real demand.
- Always shown beside it: `wape_all` (all days) and `bias_clean`, `bias_all` = sum(predicted - actual) / sum(actual). Positive bias means over-forecasting.

## Baselines
- `last_week`: the same weekday one week earlier.
- `weekday_mean_4`: the mean of the same weekday over the previous 4 weeks.
- The one with the lower mean main score over the three windows is the first bar to beat.

## When a new model becomes the best
For window w and seed s, d[w,s] = best's score - new model's score (positive means the new model is better).
- gain = mean of all d
- window_var = sample variance (n-1) across windows of the seed-averaged d
- seed_var = mean across windows of the sample variance (n-1) of d across seeds
- noise = sqrt(window_var + seed_var)

The new model is promoted only if gain > 0 and gain > noise. Otherwise the best stays.

## Hidden test
- Only a promoted, full-scope model can be scored on hidden data.
- At most 3 looks in total, each written to the judge's ledger before the score is computed. Asking again for the same experiment returns the saved answer and uses no look.
- Hidden scores never choose a model.

## Scopes
- `sample`: a fixed random 2,000 series, for speed. `full`: all 50,000.
- Each scope has its own best. Results always state their scope, and sample results are never reported as full results.

## Prediction file checks
Rejected if any (series, date) is missing, extra or duplicated, or any prediction is missing, infinite or negative.

## Limits we state openly
- The dataset is public. The judge renames IDs and experiments run with no network, which lowers the chance of peeking but does not remove it.
- 90 days cannot show yearly patterns.
