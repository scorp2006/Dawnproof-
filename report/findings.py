"""Finds each pattern on one period and tests it on the next one. Every statistic is made of sums per store,
so a bootstrap over stores only has to add those sums up again."""
import json
import os

import numpy as np
import pandas as pd

FOUND, LATER = ("2024-03-28", "2024-05-14"), ("2024-05-15", "2024-06-25")
DRAWS, SEED = 200, 0
DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
CAUSE = "An association in past data, not proof of cause. "
RULE = (f"Verdict rule, fixed before the later data was read: 'held' if the later effect has the same direction, at "
        f"least half the size, and the 95% interval of a bootstrap over stores ({DRAWS} draws, seed {SEED}) excludes "
        "zero; 'unclear' if the interval includes zero; otherwise 'did not hold'.")


def verdict(found, later, low, high):
    if not np.isfinite([found, later, low, high]).all() or low <= 0 <= high:
        return "unclear"
    return "held" if found * later > 0 and abs(later) >= abs(found) / 2 else "did not hold"


def load(path):
    frame = pd.read_parquet(path, columns=["series", "date", "sales", "stockout_hours", "discount", "holiday",
                                           "rain", "temperature", "store"])
    day, days = pd.factorize(frame.date, sort=True)
    frame["weekday"] = pd.to_datetime(np.asarray(days, dtype=str)).dayofweek.to_numpy()[day]
    frame["series"] = pd.factorize(frame.series)[0]
    frame["store"] = pd.factorize(frame.store)[0]
    return frame


def per_store(rows, *values):
    size = int(rows.store.max()) + 1 if len(rows) else 0
    return np.column_stack([np.bincount(rows.store, np.asarray(v, float), size) for v in values])


def total(series, values, size):
    return np.bincount(series, np.asarray(values, float), size)


# Each measure returns (rows used, sums per store, effect from summed columns, further evidence from the sums).

def weekday(p, chosen):
    best, worst = chosen
    b, w = p.weekday == best, p.weekday == worst
    sums = per_store(p, p.sales * b, b, p.sales * w, w)
    return b | w, sums, lambda t: 100 * ((t[0] / t[1]) / (t[2] / t[3]) - 1), lambda t: {
        "best_weekday": DAY_NAMES[best], "worst_weekday": DAY_NAMES[worst],
        "best_weekday_mean_units_per_series_day": t[0] / t[1],
        "worst_weekday_mean_units_per_series_day": t[2] / t[3]}


def choose_weekday(p):
    mean = p.groupby("weekday").sales.mean()
    return int(mean.idxmax()), int(mean.idxmin())


def holiday(p, _):
    h = p.holiday > 0
    sums = per_store(p, *(v for d in range(7) for on in [p.weekday == d]
                          for v in (p.sales * (on & h), on & h, p.sales * (on & ~h), on & ~h)))

    def effect(t):
        sales_h, days_h, sales_n, days_n = (t[i::4] for i in range(4))
        ok = (days_h > 0) & (days_n > 0)
        expected = np.where(ok, days_h * sales_n / days_n, 0).sum(0)
        return 100 * (np.where(ok, sales_h, 0).sum(0) / expected - 1)

    both = p.groupby("weekday").holiday.agg(["min", "max"])
    used = p.weekday.isin(both.index[(both["min"] == 0) & (both["max"] > 0)])
    return used, sums, effect, lambda t: {"holiday_rows_compared": int((used & h).sum())}


def within(p, flag):
    """Clean days with the flag against clean days without it, inside each series that has both."""
    clean = p.stockout_hours == 0
    size = int(p.series.max()) + 1 if len(p) else 0
    on, off = clean & flag, clean & ~flag
    n_on, n_off = total(p.series, on, size), total(p.series, off, size)
    both = (n_on > 0) & (n_off > 0)
    used = clean & both[p.series]
    mean_off = total(p.series, p.sales * off, size) / np.where(n_off > 0, n_off, 1)
    # Summed over rows: actual sales on flagged days, and what the same series sold on its other days.
    sums = per_store(p, p.sales * (on & used), mean_off[p.series] * (on & used))
    return used, sums, lambda t: 100 * (t[0] / t[1] - 1), lambda t: {
        "flagged_rows_compared": int((on & used).sum()), "sales_on_flagged_days_units": t[0],
        "expected_from_other_days_units": t[1]}


def discount(p, _):
    d = p.discount
    used, sums, effect, info = within(p, d < 1 - 1e-6)
    share = {"rows_with_factor_1_percent": 100 * ((d - 1).abs() <= 1e-6).mean(),
             "rows_with_factor_below_1_percent": 100 * (d < 1 - 1e-6).mean(),
             "rows_with_factor_above_1_percent": 100 * (d > 1 + 1e-6).mean(),
             "lowest_factor": d.min(), "highest_factor": d.max()}
    return used, sums, effect, lambda t: info(t) | share


def above(column):
    """A day is flagged when it is above the 75th percentile of the first period; the same limit is used later."""
    def measure(p, limit):
        used, sums, effect, info = within(p, p[column] > limit)
        return used, sums, effect, lambda t: info(t) | {f"{column}_limit_in_source_units": limit}
    return lambda p: float(p[column].quantile(0.75)), measure


def lost(p, _):
    key = (p.series * 7 + p.weekday).to_numpy()
    size = int(key.max()) + 1 if len(p) else 0
    clean = (p.stockout_hours == 0).to_numpy()
    n_clean, n_out = total(key, clean, size), total(key, ~clean, size)
    used = ((n_clean > 0) & (n_out > 0))[key]
    mean = total(key, p.sales * clean, size) / np.where(n_clean > 0, n_clean, 1)
    gap = np.where(used & ~clean, mean[key] - p.sales, 0)
    sums = per_store(p, gap, gap.clip(0), p.sales * used)
    return used, sums, lambda t: 100 * t[0] / t[2], lambda t: {
        "estimate_lost_low_units": t[0], "estimate_lost_high_units": t[1],
        "estimate_lost_low_percent_of_recorded": 100 * t[0] / t[2],
        "estimate_lost_high_percent_of_recorded": 100 * t[1] / t[2],
        "stockout_rows_compared": int((used & ~clean).sum())}


def repeat(p, _):
    days = np.sort(p.date.unique())
    second = p.date >= days[len(days) // 2] if len(p) else p.date == ""
    first, out = ~second, p.stockout_hours > 0
    size = int(p.series.max()) + 1 if len(p) else 0
    n_first = total(p.series, first, size)
    rate = total(p.series, first & out, size) / np.where(n_first > 0, n_first, 1)
    often = (rate > out[first].mean())[p.series] & (n_first > 0)[p.series]
    rarely = ~often & (n_first > 0)[p.series]
    a, b = second & often, second & rarely
    sums = per_store(p, out & a, a, out & b, b)
    return a | b | (first & (n_first > 0)[p.series]), sums, lambda t: 100 * (t[0] / t[1] - t[2] / t[3]), lambda t: {
        "stockout_days_in_second_half_after_many_percent": 100 * t[0] / t[1],
        "stockout_days_in_second_half_after_few_percent": 100 * t[2] / t[3]}


def choose_top(p):
    sales = p.groupby("series").sales.sum().sort_values(ascending=False, kind="stable")
    return sales.index[:int(np.ceil(len(sales) / 10))].to_numpy()


def top(p, chosen):
    in_top = p.series.isin(chosen)
    sums = per_store(p, p.sales * in_top, p.sales, in_top, np.ones(len(p)))
    return np.ones(len(p), bool), sums, lambda t: 100 * (t[0] / t[1] - t[2] / t[3]), lambda t: {
        "share_of_sales_of_top_series_percent": 100 * t[0] / t[1],
        "share_of_rows_of_top_series_percent": 100 * t[2] / t[3], "top_series": int(p.series[in_top].nunique())}


def tidy(value):
    if isinstance(value, str):
        return value
    if isinstance(value, (int, np.integer)):
        return int(value)
    return round(float(value), 4) if np.isfinite(value) else None


def evaluate(p, chosen, measure, unit):
    used, sums, effect, info = measure(p, chosen)
    used = np.asarray(used)
    sums = sums[np.unique(p.store[used])]
    n = len(sums)
    point, interval, evidence = np.nan, [np.nan, np.nan], {}
    if n:
        weights = np.random.default_rng(SEED).multinomial(n, np.full(n, 1 / n), size=DRAWS)
        totals = sums.sum(0)
        point = effect(totals)
        interval = np.percentile(effect((weights @ sums).T), [2.5, 97.5])
        evidence = info(totals)
    evidence |= {f"effect_{unit}": point, f"interval_95_low_{unit}": interval[0],
                 f"interval_95_high_{unit}": interval[1], "rows": int(used.sum()),
                 "series": int(p.series[used].nunique()), "stores": n}
    return (point, *interval), {key: tidy(value) for key, value in evidence.items()}


# id, question, choose on the first period, measure, unit, idea if the effect is up, if down, test, caution
def questions():
    nothing = lambda p: None  # noqa: E731
    hot, hot_measure = above("temperature")
    rain, rain_measure = above("rain")
    same = "Sales on flagged clean days are compared with the other clean days of the same series. "
    weather = ("The limit is the 75th percentile of the first period and season and weather move together, so other "
               "changes over time can cause the difference.")
    return [
        ("weekday", "How much more sells on the best weekday than the worst?", choose_weekday, weekday, "percent",
         "Plan stock and staff higher for {best_weekday} than for {worst_weekday}.", None,
         "The best and worst weekday were chosen on the first period and the same two were compared later.",
         "Holidays and promotions are not removed from the weekdays."),
        ("holiday", "What is the holiday effect against the same weekday?", nothing, holiday, "percent",
         "Plan more stock for holidays.", "Plan less stock for holidays.",
         "Holiday sales are compared with non-holiday sales of the same store and weekday; weekdays that lack either "
         "kind of day are left out.", "Holidays differ from each other and only a few fall in each period."),
        ("discount", "How do sales differ on discounted days within the same series?", nothing, discount, "percent",
         "Stock more when a discount is planned, and trial discounts to measure what they add.",
         "Check why discounted days sell less before discounting more.", same + "Discounted means a factor below 1.",
         "Shops may discount because sales are slow or stock is high, so this is not the effect of a discount."),
        ("lost-sales", "How many sales may be lost to stock-outs?", nothing, lost, "percent",
         "Trial earlier or larger refills in series that run out.",
         "Do not assume that refills would add sales: stock-out days sold no less than clean days.",
         "Stock-out days are compared with the clean-day mean of the same series and weekday. The low value nets all "
         "differences, the high value counts only days below that mean; the verdict uses the low value.",
         "This is an estimate. A high-demand day can itself cause the stock-out, and real demand was not seen."),
        ("stockout-repeat", "Do stock-outs repeat in the same series from one period to the next?", nothing, repeat,
         "points", "Review refill settings first for series that ran out often recently.",
         "Do not target refills by past stock-outs alone.",
         "Each period is cut in two halves; series above the average stock-out rate in the first half are compared "
         "with the rest in the second half.", "It does not say why a series runs out."),
        ("top-share", "What share of sales do the top 10% of series make?", choose_top, top, "points",
         "Watch the availability of the best-selling series most closely.", None,
         "The top series were chosen on the first period; their later share is measured. The effect is their share "
         "of sales minus their share of rows.",
         "Sales are normalised units, not money, so this is not a share of revenue or profit."),
        ("hot", "Do hot days change sales within the same series?", hot, hot_measure, "percent",
         "Add stock ahead of forecast hot days.", "Trim stock ahead of forecast hot days.", same, weather),
        ("rain", "Do rainy days change sales within the same series?", rain, rain_measure, "percent",
         "Add stock ahead of forecast rain.", "Trim stock ahead of forecast rain.", same, weather),
    ]


def cards(frame):
    periods = [frame[(frame.date >= a) & (frame.date <= b)].reset_index(drop=True) for a, b in (FOUND, LATER)]
    result = []
    for name, question, choose, measure, unit, up, down, test, caution in questions():
        if len(periods[0]):
            chosen = choose(periods[0])
            (found, _, _), evidence = evaluate(periods[0], chosen, measure, unit)
            (later, low, high), holdout = evaluate(periods[1], chosen, measure, unit)
        else:
            found = later = low = high = np.nan
            evidence, holdout = {}, {}
        if not np.isfinite(found):
            idea = "Nothing to act on: the data could not measure this."
        else:
            text = up if found > 0 or down is None else down
            idea = text.format(**evidence)
        if "lowest_factor" in evidence:
            caution += (f" Checked in the first period: the factor runs from {evidence['lowest_factor']} to "
                        f"{evidence['highest_factor']}, {evidence['rows_with_factor_1_percent']}% of rows are 1.0 and "
                        f"{evidence['rows_with_factor_above_1_percent']}% are above 1.0, ")
            caution += ("which fits a price factor where 1.0 means no discount."
                        if evidence["rows_with_factor_above_1_percent"] == 0 and (evidence["lowest_factor"] or 0) >= 0
                        else "which does not fully fit a price factor where 1.0 means no discount.")
        result.append({
            "id": name, "question": question, "evidence": evidence, "idea": idea,
            "experiment": f"Found on {FOUND[0]} to {FOUND[1]}, tested on {LATER[0]} to {LATER[1]}. {test} {RULE}",
            "holdout": holdout, "verdict": verdict(found, later, low, high), "caution": CAUSE + caution})
    return result


def findings(shared, state):
    with np.errstate(divide="ignore", invalid="ignore"):
        result = cards(load(shared / "visible" / "history.parquet"))
    state.mkdir(parents=True, exist_ok=True)
    (state / "findings.json.tmp").write_text(json.dumps(result, indent=1, allow_nan=False))
    os.replace(state / "findings.json.tmp", state / "findings.json")
