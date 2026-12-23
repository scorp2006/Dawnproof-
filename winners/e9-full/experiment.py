"""e9: discount-aware baseline plus a 5-member batched network."""
import os

import numpy as np
import pandas as pd
import torch

_CATS = ["store", "product", "city", "group", "cat1", "cat2", "cat3"]
_MEMBERS, _SEQ, _BATCH, _EPOCHS, _HIDDEN = 5, 28, 4096, 8, 128
_ORIGINS = 120
_CHUNK = 8192  # series per block in the ridge; rows per block in the data hash is 25 times this


def _roll(a, n):
    """Trailing sum over up to n days along dim 1 (S x D)."""
    c = torch.nn.functional.pad(a.cumsum(1), (1, 0))
    end = torch.arange(1, a.shape[1] + 1, device=a.device)
    return c[:, end] - c[:, (end - n).clamp(min=0)]


def _div(a, b, other):
    return torch.where(b > 0, a / b.clamp(min=1e-9), other)


def _sums(index, values, n):
    return torch.zeros((n,) + values.shape[1:], dtype=values.dtype, device=values.device).index_add_(0, index, values)


def fit_predict(history, future, seed, workdir):
    start = pd.Timestamp.now()
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    # ---- dense series x date tensors ----
    hdate, fdate = pd.to_datetime(history["date"]), pd.to_datetime(future["date"])
    d0, last = hdate.min(), hdate.max()
    D = (last - d0).days + 1
    T = D - 1
    code, names = pd.factorize(pd.concat([history["series"], future["series"]], ignore_index=True))
    S, N = len(names), len(history)
    # first row of each series (static columns), without copying the frames
    at = np.empty(S, "int64")
    at[code[::-1]] = np.arange(len(code) - 1, -1, -1)
    first = {col: pd.concat([history[col].iloc[at[at < N]], future[col].iloc[at[at >= N] - N]]) for col in _CATS}
    cats, cards = [], []
    for col in _CATS:
        c, u = pd.factorize(first[col], use_na_sentinel=False)
        cats.append(torch.tensor(c, device=dev))
        cards.append(len(u))
    cat = dict(zip(_CATS, cats))
    hs = torch.tensor(code[: len(history)], device=dev)
    hd = torch.tensor((hdate - d0).dt.days.to_numpy(), device=dev)
    fs = torch.tensor(code[len(history):], device=dev)
    fd = torch.tensor((fdate - d0).dt.days.to_numpy(), device=dev)
    if int(fd.min()) <= T or int(fd.max()) > T + 7:
        raise ValueError("future dates must lie in the 7 days after the last history date")

    del hdate, fdate, code, at

    def dense(values, fill=0.0):
        out = torch.full((S, D), fill, device=dev)
        out[hs, hd] = torch.nan_to_num(torch.tensor(np.asarray(values, "float32"), device=dev), nan=fill)
        return out

    y = dense(history["sales"])
    obs = torch.zeros((S, D), device=dev)
    obs[hs, hd] = 1
    clean = obs * (dense(history["stockout_hours"]) == 0)
    x = dense(np.clip(1 - np.asarray(history["discount"], "float32"), -0.1, 1))
    hol = torch.zeros((S, D + 7), device=dev)
    hol[hs, hd] = dense(history["holiday"])[hs, hd]
    hol[fs, fd] = torch.tensor(np.nan_to_num(future["holiday"].to_numpy("float32")), device=dev)
    wd = (torch.arange(D + 7, device=dev) + d0.dayofweek) % 7
    days = torch.arange(D, device=dev)
    ylong = torch.nn.functional.pad(y, (0, 7))
    xlong = torch.nn.functional.pad(x, (0, 7))
    obslong = torch.nn.functional.pad(obs, (0, 7))
    cleanlong = torch.nn.functional.pad(clean, (0, 7))
    n1, cat1 = cards[_CATS.index("cat1")], cat["cat1"]

    # ---- discount features that do not depend on the cutoff ----
    def group_mean(key, window):
        _, g = torch.unique(key, return_inverse=True, dim=0)
        n = int(g.max()) + 1
        num, den = _sums(g, x * obs, n), _sums(g, obs, n)
        return _div(_roll(num, window), _roll(den, window), torch.zeros_like(num))[g]

    count = _roll(torch.ones_like(x), _SEQ)
    x28 = _roll(x, 28) / count
    run, streak = torch.zeros(S, device=dev), torch.zeros_like(x)
    for t in range(D):
        run = (run + 1) * (x[:, t] > 0.05)
        streak[:, t] = run.clamp(max=28) / 28
    product_city = cat["product"] * cards[_CATS.index("city")] + cat["city"]
    base_feats = [x, _roll(x, 3) / _roll(torch.ones_like(x), 3), _roll(x, 7) / _roll(torch.ones_like(x), 7), x28,
                  group_mean(product_city, 1), group_mean(product_city, 7), group_mean(cat["store"], 1), streak]

    def ridge_features(h, i):
        """Features of the series block i (a slice)."""
        back = days[:, None] + h - 7 * torch.arange(1, 5, device=dev)  # D x 4, all <= o
        ok = (back >= 0).float()
        same = (x[i][:, back.clamp(min=0)] * ok).sum(-1) / ok.sum(-1).clamp(min=1)
        return torch.stack([f[i] for f in base_feats] + [same, hol[i][:, days + h]], -1)

    def discount_lift(C):
        rows = (clean * (y > 0) * (hol[:, :D] == 0)).bool()
        rows[:, C + 1:] = False
        s, d = rows.nonzero(as_tuple=True)
        beta = torch.zeros(n1, device=dev)
        if len(s) == 0:
            return beta
        key = s * 7 + wd[d]
        v = torch.stack([torch.log(y[s, d].double()), x[s, d].double()], 1)
        num = _sums(key, v, S * 7)
        den = _sums(key, torch.ones_like(v[:, 0]), S * 7).clamp(min=1)
        r, xr = (v - (num / den[:, None])[key]).unbind(1)
        xx_all, n_all = (xr * xr).sum(), len(s)
        glob = (xr * r).sum() / (xx_all * (1 + 200 / n_all)).clamp(min=1e-12)
        g = cat1[s]
        xy, xx = _sums(g, xr * r, n1), _sums(g, xr * xr, n1)
        lam = 200 * xx / _sums(g, torch.ones_like(xr), n1).clamp(min=1)
        return _div(xy + lam * glob, xx + lam, glob.expand(n1)).clamp(-3, 3).float()

    def expected_discount(C):
        xhat = torch.empty((S, D, 7), device=dev)
        blocks = [slice(a, a + _CHUNK) for a in range(0, S, _CHUNK)]
        for h in range(1, 8):
            n = C - h + 1  # origins with target o+h <= C
            lo = min(_SEQ - 1, max(n - 1, 0))
            count, total, cross = 0, 0.0, 0.0  # moments of [features, target]
            for i in blocks if n > 0 else []:
                rows = torch.cat([ridge_features(h, i)[:, lo:n], x[i, lo + h:C + 1, None]], -1)
                rows = rows[obs[i, lo + h:C + 1].bool()].double()
                count, total, cross = count + len(rows), total + rows.sum(0), cross + rows.T @ rows
            if not count:
                xhat[..., h - 1] = x
                continue
            mean = total / count
            G = cross - count * torch.outer(mean, mean)  # centred, so the constant is not penalised
            mu, sd = mean[:-1], (G.diagonal()[:-1].clamp(min=0) / count).sqrt()
            sd = torch.where(sd > 1e-4, sd, torch.ones_like(sd))
            pen = torch.eye(len(sd), dtype=torch.float64, device=dev)
            w = torch.linalg.solve(G[:-1, :-1] / torch.outer(sd, sd) + pen, G[:-1, -1] / sd)
            for i in blocks:
                pred = ((ridge_features(h, i).double() - mu) / sd) @ w + mean[-1]
                xhat[i, :, h - 1] = pred.float().clamp(-0.1, 1)
        return xhat

    # ---- e5 baseline, built from deflated sales ----
    def baseline(C, gamma, beta, xhat):
        b = beta[cat1]
        z = y / torch.exp(gamma * b[:, None] * x)
        upto = (days <= C).float()
        raw_all = (y * obs * upto).sum() / (obs * upto).sum().clamp(min=1)
        raw = _div(_roll(y * obs, D), _roll(obs, D), raw_all.expand(S, D))
        m = _div(_roll(z * clean, D), _roll(clean, D), raw)
        mC = m[:, min(C, T)].clamp(min=1e-3)
        rows = (clean * upto).bool()
        s, d = rows.nonzero(as_tuple=True)
        ratio, holiday = z[s, d] / mC[s], hol[s, d] > 0
        key = cat1[s] * 7 + wd[d]
        num = _sums(key, ratio * ~holiday, n1 * 7).view(n1, 7)
        den = _sums(key, (~holiday).float(), n1 * 7).view(n1, 7)
        F = _div(num, den, torch.ones_like(num))
        F = (F / F.mean(1, keepdim=True).clamp(min=1e-3)).clamp(0.2, 5)
        adj = ratio / F[cat1[s], wd[d]]
        g, one = cat1[s], torch.ones_like(adj)
        on = _div(_sums(g, adj * holiday, n1), _sums(g, one * holiday, n1), torch.zeros(n1, device=dev))
        off = _div(_sums(g, adj * ~holiday, n1), _sums(g, one * ~holiday, n1), torch.zeros(n1, device=dev))
        H = torch.where((on > 0) & (off > 0), on / off.clamp(min=1e-3), torch.ones_like(on)).clamp(0.3, 3)
        fac = F[cat1][:, wd] * torch.where(hol > 0, H[cat1][:, None], torch.ones_like(hol))
        za = z / fac[:, :D]
        L = _div(_roll(za * clean, 28), _roll(clean, 28), m)
        L7 = _div(_roll(za * clean, 7), _roll(clean, 7), L)
        ahead = days[:, None] + torch.arange(1, 8, device=dev)  # D x 7
        c = L[..., None] * fac[:, ahead] * torch.exp(gamma * b[:, None, None] * xhat)
        return {"za": za, "m": m.clamp(min=1e-3), "L": L, "L7": L7, "beta": b, "xhat": xhat,
                "c": torch.maximum(c, 0.05 * m[..., None])}

    # ---- gamma, chosen on the pure baseline ----
    gammas = [0.0, 0.25, 0.5, 0.75, 1.0]
    err, tot = [0.0] * 5, 0.0
    for o in (T - 14, T - 7):
        if o < 0:
            continue
        beta, xhat = discount_lift(o), expected_discount(o)
        target, mask = y[:, o + 1:o + 8], clean[:, o + 1:o + 8]
        tot += float((target * mask).sum())
        for i, gamma in enumerate(gammas):
            err[i] += float((mask * (target - baseline(o, gamma, beta, xhat)["c"][:, o]).abs()).sum())
        if o == T - 7:
            seen = obs[:, o + 1:o + 8].bool()
            truth = x[:, o + 1:o + 8][seen]
            print(f"ridge MAE T-7: xhat {float((xhat[:, o][seen] - truth).abs().mean()):.4f} "
                  f"constant x_o {float((x[:, o, None].expand(-1, 7)[seen] - truth).abs().mean()):.4f}")
    if tot > 0:
        gamma = gammas[int(np.argmin(err))]
        print("gamma WAPE: " + ", ".join(f"{g}: {e / tot:.4f}" for g, e in zip(gammas, err)), "-> gamma", gamma)
    else:
        gamma = 0.0
        print("gamma: no clean sales on the validation origins, not selected; using 0")

    # ---- network inputs ----
    def covariates(C):
        # standardisation statistics come from rows up to C only
        upto = (hd <= C)
        out = [obs, dense(history["stockout_hours"]) / 24, dense(history["discount"], 1.0), x,
               dense(history["activity"]), hol[:, :D]]
        for col in ["rain", "temperature", "humidity", "wind"]:
            v = history[col].to_numpy("float32")[upto.cpu().numpy()]
            v = v[np.isfinite(v)]
            mu, sd = (v.mean(), v.std()) if len(v) else (0.0, 1.0)
            out.append(torch.nan_to_num((dense(history[col], float("nan")) - float(mu)) / (float(sd) + 1e-6)))
        return torch.stack(out, -1)

    def inputs(st, cov, s, o):
        """Sequence and static features for sample arrays s, o of any shape."""
        t = o[..., None] + torch.arange(1 - _SEQ, 1, device=dev)
        inside = (t >= 0).float()
        t = t.clamp(min=0)
        si, scale = s[..., None], st["m"][s, o]
        sales = (st["za"][si, t] / scale[..., None]).clamp(0, 10)
        seq = torch.cat([sales[..., None], cov[si, t]], -1) * inside[..., None]
        ahead = o[..., None] + torch.arange(1, 8, device=dev)
        hf = hol[si, ahead]
        c, xh = st["c"][s, o], st["xhat"][s, o]
        static = torch.cat([
            torch.log1p(scale)[..., None], (st["L"][s, o] / scale).clamp(0, 10)[..., None],
            (st["L7"][s, o] / scale).clamp(0, 10)[..., None], torch.log((c / scale[..., None]).clamp(min=1e-3)),
            torch.nn.functional.one_hot(wd[o], 7).float(), hf, xh, xh - x28[s, o][..., None],
            st["beta"][s][..., None]], -1)
        return torch.cat([seq.flatten(-2), static], -1), c, hf, scale

    def forward(p, feats, s, gens=None):
        member = torch.arange(_MEMBERS, device=dev)[:, None]
        h = torch.cat([feats] + [p[f"emb{i}"][member, cats[i][s]] for i in range(len(_CATS))], -1)
        for layer in (0, 1):
            h = torch.relu(h @ p[f"w{layer}"] + p[f"b{layer}"])
            if gens is not None:
                keep = torch.stack([torch.rand(h.shape[1:], generator=g, device=dev) for g in gens]) > 0.1
                h = h * keep / 0.9
        return h @ p["w2"] + p["b2"]  # 7 values g_h and 1 value k

    def predict_yhat(p, feats, c, hf, s, gens=None):
        with torch.autocast(dev.type, enabled=dev.type == "cuda"):
            out = forward(p, feats, s, gens)
        out = out.float()
        return c * torch.exp((out[..., :7] + hf * out[..., 7:]).clamp(-2, 2))

    def train(C, st, cov, epochs, validate):
        gens = [torch.Generator(device=dev).manual_seed(seed * 100 + i) for i in range(_MEMBERS)]
        width = _SEQ * (cov.shape[-1] + 1) + 3 + 7 * 5 + 1
        emb = [min(16, (n + 1) // 2) for n in cards]
        sizes = [width + sum(emb), _HIDDEN, _HIDDEN, 8]

        def normal(shape, std):
            return torch.stack([torch.randn(shape, generator=g, device=dev) * std for g in gens])

        p = {f"emb{i}": normal((cards[i], emb[i]), 0.05) for i in range(len(_CATS))}
        for i in range(3):
            p[f"w{i}"] = normal((sizes[i], sizes[i + 1]), 0.0 if i == 2 else sizes[i] ** -0.5)
            p[f"b{i}"] = torch.zeros((_MEMBERS, 1, sizes[i + 1]), device=dev)
        for v in p.values():
            v.requires_grad_(True)
        opt = torch.optim.AdamW(p.values(), lr=2e-3, weight_decay=0.01)
        scaler = torch.amp.GradScaler(dev.type, enabled=dev.type == "cuda")

        origins = torch.arange(max(0, C - _ORIGINS), max(0, C), device=dev)
        ahead = origins[:, None] + torch.arange(1, 8, device=dev)
        usable = (cleanlong[:, ahead] > 0) & (ahead <= C)
        ss, oi = usable.any(-1).nonzero(as_tuple=True)
        so = origins[oi]
        scores = []
        for _ in range(epochs):
            if len(ss):
                order = torch.stack([torch.randperm(len(ss), generator=g, device=dev) for g in gens])
                for b in range(0, len(ss), _BATCH):
                    idx = order[:, b:b + _BATCH]
                    s, o = ss[idx], so[idx]
                    feats, c, hf, scale = inputs(st, cov, s, o)
                    d = o[..., None] + torch.arange(1, 8, device=dev)
                    mask = cleanlong[s[..., None], d] * (d <= C)
                    yhat = predict_yhat(p, feats, c, hf, s, gens)
                    num = (mask * (ylong[s[..., None], d] - yhat).abs()).sum((1, 2))
                    den = (mask * scale[..., None]).sum((1, 2)).clamp(min=1e-6)
                    opt.zero_grad(set_to_none=True)
                    scaler.scale((num / den).sum()).backward()
                    scaler.step(opt)
                    scaler.update()
            if validate:
                pred = predict(p, C, st, cov)
                mask, target = clean[:, C + 1:C + 8], y[:, C + 1:C + 8]
                total = float((target * mask).sum())
                scores.append(float((mask * (target - pred[:, :mask.shape[1]]).abs()).sum()) / total
                              if total > 0 else float("inf"))
        return p, scores

    @torch.no_grad()
    def predict(p, o, st, cov):
        out = []
        for chunk in torch.arange(S, device=dev).split(_BATCH):
            s = chunk.expand(_MEMBERS, -1)
            feats, c, hf, _ = inputs(st, cov, s, torch.full_like(s, o))
            out.append(predict_yhat(p, feats, c, hf, s))
        return torch.cat(out, 1).median(0).values

    # ---- E selection, final fit, checkpoints ----
    def digest(frame):
        step = 25 * _CHUNK
        return sum(int(pd.util.hash_pandas_object(frame.iloc[a:a + step], index=False).to_numpy().sum())
                   for a in range(0, len(frame), step))

    stamp = digest(history) ^ digest(future)
    path = workdir / f"e9_{seed}_{stamp & 0xFFFFFFFFFFFFFFFF:x}.pt"
    state = torch.load(path, weights_only=True) if path.exists() else {}

    def save():
        workdir.mkdir(parents=True, exist_ok=True)
        torch.save(state, str(path) + ".tmp")
        os.replace(str(path) + ".tmp", path)

    def stage(C):
        beta = discount_lift(C)
        print(f"C=T-{T - C} beta per cat1: " + ", ".join(
            f"{name}={float(v):.3f}" for name, v in zip(pd.factorize(first["cat1"], use_na_sentinel=False)[1], beta)))
        return baseline(C, gamma, beta, expected_discount(C)), covariates(C)

    if "pred" not in state:
        if "E" not in state:
            C = max(T - 7, 0)
            st, cov = stage(C)
            _, scores = train(C, st, cov, _EPOCHS, validate=True)
            state["E"] = int(np.argmin(scores)) + 1
            print("selection WAPE per epoch: " + ", ".join(f"{v:.4f}" for v in scores))
            save()
        st, cov = stage(T)
        p, _ = train(T, st, cov, state["E"], validate=False)
        state["pred"] = predict(p, T, st, cov).cpu()
        save()
    pred = state["pred"].numpy()[fs.cpu().numpy(), (fd - T - 1).cpu().numpy()]
    print(f"E={state['E']} wall time {(pd.Timestamp.now() - start).total_seconds():.1f}s")
    return np.clip(np.nan_to_num(pred.astype("float64"), posinf=0.0), 0, None)
