"""World population and migration simulator. numpy only, since it also runs in the browser.

params keys, written by fit_models.ipynb. add new keys here first so both sides agree.

    countries     (C,)       iso3 codes, the order of every country axis
    start_year    ()         first projected year, population is on 1 january of it

    fertility
    tfr0          (C,)       tfr in the year before start_year
    tfr_target    ()         tfr* that ln tfr reverts to
    tfr_theta     ()         reversion speed per year
    tfr_sigma     ()         noise of the ou process
    fert_shape    (C, 101)   share of births by mother's age, rows sum to 1
    srb           (C,)       boys born per girl
"""
import numpy as np


def load_params(path):
    with np.load(path) as f:
        return {k: f[k] for k in f.files}


def override_paths(params, overrides, key, years):
    # {country index: values at years} for one key of the app's overrides
    out = {}
    if overrides:
        index = {c: i for i, c in enumerate(params["countries"])}
        for iso, series in overrides.items():
            if key in series and iso in index:
                yrs, values = series[key]
                out[index[iso]] = np.interp(years, yrs, values)
    return out


def tfr_paths(params, years, rng=None, overrides=None):
    # ln tfr is an ou process, stepped with its exact yearly solution:
    #   x[t+1] - m[t+1] = b (x[t] - m[t]) + eps,   b = exp(-theta)
    # an override replaces the target m, so tfr wobbles around the drawn path.
    # rng=None turns the noise off. returns (years + 1, C), the first row is start_year
    sim_years = params["start_year"] + np.arange(years + 1)
    C = len(params["countries"])
    m = np.full((years + 1, C), np.log(params["tfr_target"]))
    for c, path in override_paths(params, overrides, "tfr", sim_years).items():
        m[:, c] = np.log(np.maximum(path, 0.05))  # dragging to 0 would give log(0)

    theta = params["tfr_theta"]
    b = np.exp(-theta)
    sd = params["tfr_sigma"] * np.sqrt((1 - b**2) / (2 * theta))

    x = np.empty((years + 1, C))
    dev = np.log(params["tfr0"]) - m[0]
    for t in range(years + 1):
        dev = b * dev
        if rng is not None:
            dev += sd * rng.standard_normal(C)
        x[t] = m[t] + dev
    return np.exp(x)


def births(params, tfr, n_female):
    # births per year by sex (C, 2) from one year's tfr (C,) and women by age (C, 101)
    total = (tfr[:, None] * params["fert_shape"] * n_female).sum(axis=1)
    boys = params["srb"] / (1 + params["srb"])
    return np.stack([total * boys, total * (1 - boys)], axis=1)
