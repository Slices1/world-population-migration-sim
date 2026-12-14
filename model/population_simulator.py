"""World population and migration simulator. numpy only, since it also runs in the browser.

params keys, written by fit_models.ipynb. add new keys here first so both sides agree.

    countries           (C,)       iso3 codes, the order of every country axis
    start_year          ()         first simulated year, population is on 1 january of it

    fertility rate F = children per woman
    fertility_start     (C,)       F in the year before start_year
    fertility_change    (C,)       change in ln F over that year
    fertility_target    ()         F*, the rate every country is pulled towards
    fertility_momentum  ()         phi, share of last year's change that carries on
    fertility_pull      ()         kappa, how hard ln F is pulled towards ln F*
    fertility_noise     ()         sd of the yearly random shock to the change in ln F
    birth_shape         (C, 101)   share of births by mother's age, rows sum to 1
    boys_per_girl       (C,)       at birth
"""
import numpy as np


def load_params(path):
    with np.load(path) as f:
        return {k: f[k] for k in f.files}


def dragged_paths(params, overrides, key, years):
    # the app's dragged values for one key, as {country index: value in each year}
    out = {}
    for iso, series in (overrides or {}).items():
        if key in series:
            out[list(params["countries"]).index(iso)] = np.interp(years, *series[key])
    return out


def fertility_paths(params, years, rng=None, overrides=None):
    # (years + 1, C), first row is start_year. rng=None turns the randomness off.
    # works on the gap between ln F and the target, so a dragged path (which replaces the target)
    # is followed with the same momentum and wobble
    sim_years = params["start_year"] + np.arange(years + 1)
    target = np.full((years + 1, len(params["countries"])), np.log(params["fertility_target"]))
    for c, path in dragged_paths(params, overrides, "fertility", sim_years).items():
        target[:, c] = np.log(np.maximum(path, 0.05))

    phi, kappa = params["fertility_momentum"], params["fertility_pull"]
    gap = np.log(params["fertility_start"]) - target[0]
    change = params["fertility_change"]
    out = np.empty_like(target)
    for t in range(years + 1):
        change = phi * change - kappa * gap
        if rng is not None:
            change = change + params["fertility_noise"] * rng.standard_normal(gap.shape)
        gap = gap + change
        out[t] = np.exp(target[t] + gap)
    return out


def births(params, fertility, women):
    # births per year by sex (C, 2) from one year's fertility rate (C,) and women by age (C, 101)
    total = (fertility[:, None] * params["birth_shape"] * women).sum(axis=1)
    boys = params["boys_per_girl"] / (1 + params["boys_per_girl"])
    return np.stack([total * boys, total * (1 - boys)], axis=1)


def simulate(params, years, seed=None, stochastic=True, dt=0.25, overrides=None):
    # one run from start_year for `years` years. rk4 steps of dt within each year,
    # then everyone ages up on 1 january and that year's births become age 0.
    # stochastic=False turns the randomness off. overrides are the app's dragged paths, see dragged_paths.
    # returns, with T = years + 1 and the first row start_year:
    #     years          (T,)            calendar years
    #     N              (T, C, 2, 101)  population on 1 january, sex 0 male / 1 female, age 100 = 100+
    #     flows          (T, C, C)       migrants from country i to country j during the year
    #     fertility      (T, C)          children per woman the run used
    #     life_exp       (T, C)          life expectancy at birth the run used, both sexes
    #     net_migration  (T, C)          people per year the run used
    raise NotImplementedError("simulate is not written yet")


def run_ensemble(params, n_runs, years, seed=None, overrides=None):
    # n_runs stochastic runs of simulate, summarised for the app. returns:
    #     years            (T,)
    #     total_quantiles  (5, T, C)  2.5, 10, 50, 90 and 97.5% of each country's total population
    raise NotImplementedError("run_ensemble is not written yet")
