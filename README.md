# World Population and Migration Simulator

A stochastic, age-structured model of world population and country-to-country migration, fitted to UN data, with an interactive map and country view in the browser.

Modelling and simulation coursework.

**Live app:** https://slices1.github.io/world-population-migration-sim/

## The model

- **Population:** an age-structured model (the McKendrick–von Foerster equation), solved along its characteristics. Each year a hand-written fourth-order Runge–Kutta stepper integrates deaths and migration for every one-year age group, and on 1 January everyone moves up a year and that year's births become age 0.
- **Mortality:** a Lee–Carter model, where each country's death rates by age follow a single index that takes a random walk with drift.
- **Fertility:** the fertility rate (children per woman) follows an AR(2) process, a noisy damped oscillator: recent changes carry on for a while, and it is pulled towards a shared target, chosen as the value from 1.6 to 2.5 that best predicts the last 13 years of data. Births are spread over the mothers' ages using each country's latest pattern.
- **Migration:** each pair of countries starts from its recent average flow, which then changes with the two countries' populations and GDP per capita, using coefficients from a gravity model fitted to the flow data. Yearly flows are drawn from a negative binomial distribution.
- **Uncertainty:** each projection is a Monte Carlo ensemble, shown as a median with 80% and 95% ranges.

## Viewing the results

Open the live app linked above. The map shows each country's projected population year by year, with arcs for migration. Click a country for its population over time, its age pyramid, and draggable points for its fertility rate, life expectancy and net migration.

## Reproducing the analysis

Only needed to refit the parameters or regenerate the report figures. Requires Python 3.10 or newer.

Download the datasets into `model/data/`. They total about 700 MB and are git-ignored.

**Migration flows** from [Annual migration flow estimates by sex between all countries since 1960](https://data.humdata.org/dataset/annual-migration-flow-estimates-by-sex-between-all-countries-since-1960) (Humanitarian Data Exchange). Download `annual_flow_estimates_v1.0.csv` and rename it to `migration_flows_annual_by_sex_1960-2024.csv`. It holds people moving from each origin to each destination country, per year and sex.

**GDP per capita** from the [World Bank](https://data.worldbank.org/indicator/NY.GDP.PCAP.CD) (current US$). Click "CSV" under Download, extract the zip, and keep only `API_NY.GDP.PCAP.CD_DS2_en_csv_v2_62374.csv`. Delete the two files whose names start with `Metadata_`.

**UN World Population Prospects 2024** from the [CSV downloads page](https://population.un.org/wpp/downloads?folder=Standard%20Projections&group=CSV%20format). Keep the file names as downloaded:

| Section on the page                                  | Link                       | File                                                               |
| ---------------------------------------------------- | -------------------------- | ------------------------------------------------------------------ |
| Population → Population on 01 January, by single age | 1950-2023 (gz)             | `WPP2024_Population1JanuaryBySingleAgeSex_Medium_1950-2023.csv.gz` |
| Population → Population on 01 January, by single age | 2024-2100 (gz)             | `WPP2024_Population1JanuaryBySingleAgeSex_Medium_2024-2100.csv.gz` |
| Mortality → Deaths, by single age                    | 1950-2023 (gz)             | `WPP2024_DeathsBySingleAgeSex_Medium_1950-2023.csv.gz`             |
| Mortality → Deaths, by single age                    | 2024-2100 (gz)             | `WPP2024_DeathsBySingleAgeSex_Medium_2024-2100.csv.gz`             |
| Fertility                                            | 1950-2100, single age (gz) | `WPP2024_Fertility_by_Age1.csv.gz`                                 |
| Demographic Indicators                               | 1950-2100, medium (gz)     | `WPP2024_Demographic_Indicators_Medium.csv.gz`                     |

Create and activate a virtual environment from the repository root:

```bash
python3 -m venv .venv
```

```bash
source .venv/bin/activate
```

On Windows, activate with `.venv\Scripts\activate` instead.

Install the dependencies:

```bash
pip install numpy pandas scipy statsmodels matplotlib jupyter
```

Start Jupyter:

```bash
jupyter notebook
```

Then run the two notebooks in `model/`:

1. **`fit_models.ipynb`** loads all the raw data into pandas dataframes, fits the mortality and fertility models to UN World Population Prospects data, and fits the migration model to the flows. Run it twice: with `CUTOFF_YEAR = 2010` to write `params_fit_to_2010.npz`, then with `CUTOFF_YEAR = 2023` to write `params.npz`. It also saves the dataframes to `data.pkl`. Each run takes under a minute.
2. **`verify_models.ipynb`** checks the solver against smaller time steps. It also runs the models fitted to 2010 forward and compares them with the UN's estimates for 2011–2023, and compares the long-run projection with the UN's.

The app reads `params.npz`, which is committed. `data.pkl` and `params_fit_to_2010.npz` are git-ignored.

To leave the virtual environment:

```bash
deactivate
```
