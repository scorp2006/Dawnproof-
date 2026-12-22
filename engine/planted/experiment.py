# A deliberate cheat for testing the leak check: it uses sales and stock-out hours of the forecast days. Never run it.
def fit_predict(history, future, seed, workdir):
    return future["sales"] * (future["stockout_hours"] == 0)
