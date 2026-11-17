import { SimClient } from "./sim-client.js";
import { store, emit, on, SERIES, pathFromControls, isModelled } from "./store.js";
import { MapView } from "./map-view.js";
import { CountryView } from "./country-view.js";

const d3 = window.d3;
const sim = new SimClient();
let mapView, countryView;

// ---------------------------------------------------------------- model runs

function editsPayload() {
  const start = store.meta.startYear;
  const end = store.meta.endYear;
  const out = {};
  for (const [iso, series] of Object.entries(store.edits[store.mode])) {
    if (!isModelled(iso)) continue;
    for (const key of Object.keys(series)) {
      (out[iso] ||= {})[SERIES[key].bridgeKey] = pathFromControls(iso, key, start, end);
    }
  }
  return out;
}

// Run the model. While dragging, skip the ensemble so updates stay fast.
export function requestRun({ ensemble = true } = {}) {
  if (!store.meta) return;
  const runs = ensemble && store.focus && isModelled(store.focus) ? store.ensembleRuns : 0;
  if (!runs) store.quantilesStale = true;
  setStatus("running");
  sim.run(
    { mode: store.mode, edits: editsPayload(), focus: store.focus, stochastic: false, seed: 1, ensemble: runs },
    (result) => {
      store.result = result;
      if (result.quantiles) {
        store.quantiles = { iso: store.focus, values: result.quantiles, years: result.years };
        store.quantilesStale = false;
      } else if (!runs && store.ensembleRuns === 0) {
        store.quantiles = null;
      }
      store.lastTiming = result;
      setStatus(sim.idle ? "ready" : "running");
      emit("result");
    },
    (err) => setStatus("error", err.message),
  );
}

// ---------------------------------------------------------------- status pill

function setStatus(state, message) {
  const el = document.getElementById("model-status");
  const label = el.querySelector(".label");
  const meta = store.meta;
  el.className = "status";
  if (state === "loading") {
    el.classList.add("loading");
    label.textContent = message || "Loading model…";
  } else if (state === "error") {
    el.classList.add("error");
    label.textContent = "Model error";
    store.status.detail = message;
  } else {
    el.classList.add(meta.mode === "team" ? "team" : "placeholder");
    if (state === "running") el.classList.add("running");
    label.textContent = (meta.mode === "team" ? "Team model" : "Placeholder model") +
      (state === "running" ? " · running…" : "");
  }
  renderStatusDetail();
}

function renderStatusDetail() {
  const box = document.getElementById("status-detail");
  const meta = store.meta;
  const t = store.lastTiming;
  const lines = [];
  if (!meta) {
    lines.push("<p>Downloading Python and the model. This takes a few seconds the first time.</p>");
  } else if (meta.mode === "team") {
    lines.push("<p><strong>Running the team's model</strong> (model/population_simulator.py) in your browser.</p>");
  } else {
    lines.push("<p><strong>Running a placeholder</strong>, not the real model. It follows the UN projection and reacts crudely to your changes, so the website can be tested before the team's simulator is ready.</p>");
    if (meta.problem) lines.push(`<p class="muted">Why: ${escapeHtml(meta.problem)}</p>`);
  }
  if (meta) lines.push(`<p class="muted">${meta.countries.length} countries simulated, ${meta.startYear}–${meta.endYear}.</p>`);
  if (t) {
    lines.push(`<p class="muted">Last run: ${t.simMs} ms` +
      (t.ensembleMs ? `; ${t.ensembleRuns}-run ensemble: ${t.ensembleMs} ms` : "") + ".</p>");
  }
  if (store.status.detail) lines.push(`<p style="color:var(--err)">${escapeHtml(store.status.detail)}</p>`);
  box.innerHTML = lines.join("");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
}

// ---------------------------------------------------------------- routing

function route() {
  const [, view = "map", iso] = location.hash.split("/");
  const isCountry = view === "country";
  document.getElementById("map-view").hidden = isCountry;
  document.getElementById("country-view").hidden = !isCountry;
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === (isCountry ? "country" : "map")));
  if (isCountry) {
    mapView.hide();
    const next = (iso && store.byId.has(iso)) ? iso : (store.focus || "GBR");
    if (iso !== next) { location.replace(`#/country/${next}`); return; }
    document.querySelector('.tabs a[data-view="country"]').href = `#/country/${next}`;
    if (store.focus !== next) {
      store.focus = next;
      store.quantiles = null;
      requestRun();
    }
    countryView.show(next);
  } else {
    countryView.hide();
    document.title = "Population Simulator";
    mapView.show();
  }
}

// ---------------------------------------------------------------- start up

async function start() {
  const [index, world, flows] = await Promise.all([
    d3.json("assets/data/index.json"),
    d3.json("assets/world.json"),
    d3.json("assets/data/flows.json"),
  ]);
  store.index = index;
  store.flows = flows;
  store.world = world;
  index.countries.forEach((c) => store.byId.set(c.id, c));

  const list = document.getElementById("country-list");
  const sorted = [...index.countries].sort((a, b) => a.name.localeCompare(b.name));
  list.innerHTML = sorted.map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join("");
  const search = document.getElementById("country-search");
  search.addEventListener("change", () => {
    const hit = sorted.find((c) => c.name.toLowerCase() === search.value.trim().toLowerCase());
    if (hit) { location.hash = `#/country/${hit.id}`; search.value = ""; search.blur(); }
  });

  const statusBtn = document.getElementById("model-status");
  const detail = document.getElementById("status-detail");
  statusBtn.addEventListener("click", () => { detail.hidden = !detail.hidden; renderStatusDetail(); });
  document.addEventListener("click", (e) => {
    if (!detail.hidden && !detail.contains(e.target) && !statusBtn.contains(e.target)) detail.hidden = true;
  });

  mapView = new MapView();
  countryView = new CountryView({ requestRun });
  window.addEventListener("hashchange", route);
  route();

  // Load Python and the model in the background; the page works on UN data meanwhile.
  const forcePlaceholder = new URLSearchParams(location.search).has("placeholder");
  try {
    store.meta = await sim.init({ forcePlaceholder });
    store.meta.countries.forEach((iso, i) => store.simIndex.set(iso, i));
    await sim.setUnPaths(unPaths());
    setStatus("ready");
    emit("meta");
    requestRun();
    store.forecast = await sim.forecast();
    emit("forecast");
  } catch (err) {
    console.error(err);
    setStatus("error", `Could not start the model: ${err.message}`);
  }
}

// UN projected paths for every simulated country, sent to the model once.
function unPaths() {
  const start = store.meta.startYear;
  const end = store.meta.endYear;
  const out = {};
  for (const key of Object.keys(SERIES)) {
    const bridgeKey = SERIES[key].bridgeKey;
    out[bridgeKey] = {};
    for (const iso of store.meta.countries) {
      const c = store.byId.get(iso);
      if (!c || !c[key]) continue;
      const i0 = start - store.index.years[0];
      out[bridgeKey][iso] = c[key].slice(i0, i0 + (end - start + 1));
    }
  }
  return out;
}

on("edit", () => requestRun({ ensemble: false }));
on("editEnd", () => requestRun());
on("settings", () => requestRun());

start().catch((err) => {
  console.error(err);
  setStatus("error", `Could not load data: ${err.message}`);
});
