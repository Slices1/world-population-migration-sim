import { store, on, populationAt, lastHistoryYear } from "./store.js";
import { people, percent } from "./format.js";

const d3 = window.d3;
const W = 960;
const H = 500;

// Migration arcs: the same scales every year, so arcs visibly grow and shrink as the map plays.
const MIN_FLOW = 5000;       // smaller flows are not drawn
const MAX_ARCS = 400;
const FLOW_MAX = 800000;     // flows this large get the thickest, most opaque arcs
const arcWidth = d3.scaleSqrt().domain([MIN_FLOW, FLOW_MAX]).range([0.5, 9]).clamp(true);
const arcOpacity = d3.scaleSqrt().domain([MIN_FLOW, FLOW_MAX]).range([0.14, 0.92]).clamp(true);
const BANDED_ARCS = 90;      // the largest flows get soft bands drifting from origin to destination
const BAND = { length: 7, gap: 26, speed: 15 };   // in map units; speed per second
// Zooming in, arcs shrink relative to the map but grow on screen (by zoom^(1 - ARC_SHRINK)), so they
// stay easy to hover. ARC_SHRINK = 1 would keep them the same on-screen width at every zoom.
const MAX_ZOOM = 40;
const ARC_SHRINK = 0.6;
// Arcs always taper to fine points at both ends. Zoomed out the taper runs along the whole arc;
// zooming in, it squeezes up to the very ends, so the big flows stay thick (easy to spot and hover)
// right up to the country. TAPER is the exponent of the width profile: lower = sharper ends.
const TAPER_FADE = [1.5, 10];   // zoom where the taper starts to squeeze, and where it is fully squeezed
const TAPER = [0.9, 0.12];      // exponent zoomed out, and fully zoomed in
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Map colours chosen so the green arcs stand out: cool lavender-to-indigo for population,
// orange (shrinking) to purple (growing) for change.
const popColours = d3.interpolateRgbBasis(["#f4f2f8", "#cdd3ea", "#8e9fcf", "#4f62a3", "#26326b", "#141b3d"]);
const changeColours = (t) => d3.interpolatePuOr(1 - t);

export class MapView {
  constructor() {
    this.svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
    this.tooltip = d3.select("#map-tooltip");
    this.metric = "pop";
    this.projectionName = "equalEarth";
    this.year = 2023;
    this.showArcs = true;
    this.playing = null;

    this.zoomLayer = this.svg.append("g");
    this.sphere = this.zoomLayer.append("path").attr("class", "sphere");
    this.graticule = this.zoomLayer.append("path").attr("class", "graticule");
    this.countryLayer = this.zoomLayer.append("g");
    this.defs = this.svg.append("defs");
    this.defs.append("filter").attr("id", "soft-bands")
      .attr("x", "-20%").attr("y", "-20%").attr("width", "140%").attr("height", "140%")
      .append("feGaussianBlur").attr("stdDeviation", 1.1);
    this.arcLayer = this.zoomLayer.append("g").attr("class", "arcs");
    this.bandLayer = this.zoomLayer.append("g").attr("class", "bands").attr("filter", "url(#soft-bands)");
    this.zoomK = 1;
    this.zoom = d3.zoom().scaleExtent([1, MAX_ZOOM]).translateExtent([[0, 0], [W, H]])
      .on("zoom", (e) => {
        this.zoomLayer.attr("transform", e.transform);
        if (e.transform.k !== this.zoomK) {
          this.zoomK = e.transform.k;
          this.renderArcs();
        }
      });
    this.svg.call(this.zoom);

    this.paths = this.countryLayer.selectAll("path")
      .data(store.world.features)
      .join("path")
      .attr("class", (d) => "country" + (store.byId.has(d.id) ? "" : " nodata"))
      .on("mousemove", (e, d) => this.hoverCountry(e, d))
      .on("mouseleave", () => this.tooltip.attr("hidden", true))
      .on("click", (e, d) => {
        if (store.byId.has(d.id)) location.hash = `#/country/${d.id}`;
      });

    this.bindControls();
    this.setProjection("equalEarth");
    on("result", () => { if (this.visible) this.render(); });
  }

  bindControls() {
    d3.select("#map-metric").on("change", (e) => { this.metric = e.target.value; this.render(); });
    d3.selectAll("[data-projection]").on("click", (e) => {
      d3.selectAll("[data-projection]").classed("active", false);
      d3.select(e.currentTarget).classed("active", true);
      this.setProjection(e.currentTarget.dataset.projection);
    });
    d3.select("#show-arcs").on("change", (e) => { this.showArcs = e.target.checked; this.renderArcs(); });
    d3.select("#map-year").on("input", (e) => { this.stop(); this.setYear(+e.target.value); });
    d3.select("#map-play").on("click", () => (this.playing ? this.stop() : this.play()));
  }

  show() {
    this.visible = true;
    this.render();
  }

  hide() {
    this.visible = false;
    this.stop();
    this.tooltip.attr("hidden", true);
    this.renderArcs();
  }

  setProjection(name) {
    this.projectionName = name;
    const outline = { type: "Sphere" };
    if (name === "mercator") {
      this.projection = d3.geoMercator();
      const bounds = { type: "MultiPoint", coordinates: [[-179.9, -58], [179.9, 84], [0, -58], [0, 84]] };
      this.projection.fitExtent([[4, 4], [W - 4, H - 4]], bounds);
      this.sphere.attr("d", null);
    } else {
      this.projection = d3.geoEqualEarth().fitExtent([[4, 4], [W - 4, H - 4]], outline);
      this.sphere.attr("d", d3.geoPath(this.projection)(outline));
    }
    this.path = d3.geoPath(this.projection);
    this.graticule.attr("d", this.path(d3.geoGraticule10()));
    this.paths.attr("d", this.path);
    this.svg.call(this.zoom.transform, d3.zoomIdentity);
    this.renderArcs();
  }

  setYear(year) {
    this.year = year;
    d3.select("#map-year").property("value", year);
    d3.select("#map-year-label").text(year);
    this.render();
  }

  play() {
    if (this.year >= 2100) this.setYear(1950);
    d3.select("#map-play").text("❚❚").attr("aria-label", "Pause");
    this.playing = d3.interval(() => {
      if (this.year >= 2100) return this.stop();
      this.setYear(this.year + 1);
    }, 140);
  }

  stop() {
    if (!this.playing) return;
    this.playing.stop();
    this.playing = null;
    d3.select("#map-play").text("▶").attr("aria-label", "Play");
  }

  value(iso) {
    const p = populationAt(iso, this.year);
    if (this.metric === "pop") return p;
    const base = populationAt(iso, 2023);
    return p != null && base ? p / base - 1 : null;
  }

  colour() {
    if (this.metric === "pop") {
      return d3.scaleSequentialLog(popColours).domain([1e5, 1.5e9]).clamp(true);
    }
    return d3.scaleDiverging(changeColours).domain([-0.6, 0, 0.6]).clamp(true);
  }

  render() {
    if (!this.visible) return;
    const scale = this.colour();
    this.paths.attr("fill", (d) => {
      if (!store.byId.has(d.id)) return null;
      const v = this.value(d.id);
      return v == null ? "#e3e5e8" : scale(v);
    });
    this.renderLegend(scale);
    this.renderArcs();
    this.renderNote();
  }

  flowsForYear() {
    const y = this.year;
    const r = store.result;
    if (y <= lastHistoryYear() || !r || y < r.years[0]) {
      const list = store.flows && store.flows[y];
      if (!list) return [];
      return list.map(([o, d, v]) => [store.index.countries[o].id, store.index.countries[d].id, v]);
    }
    const t = y - r.years[0];
    if (!r.flows[t]) return [];
    return r.flows[t].map(([o, d, v]) => [store.meta.countries[o], store.meta.countries[d], v]);
  }

  renderArcs() {
    if (!this.path) return;
    const s = Math.pow(this.zoomK, -ARC_SHRINK);   // arc size in map units, relative to no zoom
    const [z0, z1] = TAPER_FADE;
    const u = Math.min(1, Math.max(0, Math.log(this.zoomK / z0) / Math.log(z1 / z0)));
    const taper = TAPER[0] + (TAPER[1] - TAPER[0]) * u * u * (3 - 2 * u);   // eases in and out, so no sudden change
    const flows = this.showArcs && this.visible
      ? this.flowsForYear().filter((f) => f[2] >= MIN_FLOW).sort((a, b) => b[2] - a[2]).slice(0, MAX_ARCS)
      : [];
    const items = [];
    for (const [o, d, v] of flows) {
      const a = store.byId.get(o), b = store.byId.get(d);
      if (!a || !b || !a.label || !b.label) continue;
      const p0 = this.projection(a.label), p1 = this.projection(b.label);
      if (!p0 || !p1) continue;
      const id = `arc-${o}-${d}`;
      const w = arcWidth(v) * s;
      items.push({ id, o, d, v, p0, p1, ...taperedArc(p0, p1, w, 0.35 * s, taper) });
    }
    items.reverse();   // small flows underneath, large ones on top

    // One gradient per arc, from pale mint at the origin to deep green at the destination.
    this.defs.selectAll("linearGradient")
      .data(items, (x) => x.id)
      .join((enter) => {
        const g = enter.append("linearGradient").attr("gradientUnits", "userSpaceOnUse");
        g.append("stop").attr("offset", "0%").attr("stop-color", "#c7efd6").attr("stop-opacity", 0.55);
        g.append("stop").attr("offset", "50%").attr("stop-color", "#4fbf85").attr("stop-opacity", 0.9);
        g.append("stop").attr("offset", "100%").attr("stop-color", "#13784a").attr("stop-opacity", 1);
        return g;
      })
      .attr("id", (x) => x.id)
      .attr("x1", (x) => x.p0[0]).attr("y1", (x) => x.p0[1])
      .attr("x2", (x) => x.p1[0]).attr("y2", (x) => x.p1[1]);

    this.arcLayer.selectAll("path")
      .data(items, (x) => x.id)
      .join("path")
      .attr("class", "arc")
      .attr("d", (x) => x.shape)
      .attr("fill", (x) => `url(#${x.id})`)
      .attr("fill-opacity", (x) => arcOpacity(x.v))
      .on("mousemove", (e, x) => {
        const from = store.byId.get(x.o).name, to = store.byId.get(x.d).name;
        this.showTooltip(e, `<strong>${from} → ${to}</strong><br>${people(x.v)} migrants in ${this.year}`);
      })
      .on("mouseleave", () => this.tooltip.attr("hidden", true));

    // Soft light bands drift along the larger arcs from origin to destination. Each band layer is
    // clipped to its arc's tapered shape, so the bands thin out towards the ends with the arc.
    const banded = reducedMotion ? [] : items.slice(-BANDED_ARCS);
    this.defs.selectAll("clipPath")
      .data(banded, (x) => x.id)
      .join((enter) => enter.append("clipPath").call((c) => c.append("path")))
      .attr("id", (x) => `clip-${x.id}`)
      .select("path").attr("d", (x) => x.shape);
    const period = (BAND.length + BAND.gap) * s;
    this.bandLayer.selectAll("path")
      .data(banded, (x) => x.id)
      .join((enter) => enter.append("path").attr("class", "band")
        .call((p) => p.append("animate").attr("attributeName", "stroke-dashoffset")
          .attr("repeatCount", "indefinite")))
      .attr("d", (x) => x.centre)
      .attr("clip-path", (x) => `url(#clip-${x.id})`)
      .attr("stroke-width", (x) => arcWidth(x.v) * s)
      .attr("stroke-dasharray", `${BAND.length * s} ${BAND.gap * s}`)
      .attr("stroke-opacity", (x) => 0.25 + 0.35 * arcOpacity(x.v))
      .select("animate")
      .attr("from", 0)
      .attr("to", -period)
      .attr("dur", `${((BAND.length + BAND.gap) / BAND.speed).toFixed(2)}s`)
      .attr("begin", (x) => `${(-((x.v * 7919) % 2000) / 1000).toFixed(2)}s`);
  }

  renderLegend(scale) {
    const el = d3.select("#map-legend");
    const title = this.metric === "pop" ? "Population" : "Change since 2023";
    const ticks = this.metric === "pop" ? [1e5, 1e6, 1e7, 1e8, 1e9] : [-0.6, -0.3, 0, 0.3, 0.6];
    const fmt = this.metric === "pop" ? (v) => d3.format("~s")(v).replace("G", "B") : (v) => percent(v);
    const w = 220, h = 10;
    const x = this.metric === "pop"
      ? d3.scaleLog().domain([1e5, 1.5e9]).range([0, w])
      : d3.scaleLinear().domain([-0.6, 0.6]).range([0, w]);
    el.html(`<div class="title">${title}</div>`);
    const svg = el.append("svg").attr("width", w + 36).attr("height", h + 18);
    const g = svg.append("g").attr("transform", "translate(18,0)");
    const n = 60;
    g.selectAll("rect").data(d3.range(n)).join("rect")
      .attr("x", (i) => (i * w) / n).attr("width", w / n + 1).attr("height", h)
      .attr("fill", (i) => scale(x.invert(((i + 0.5) * w) / n)));
    g.selectAll("text").data(ticks).join("text")
      .attr("x", (v) => x(v)).attr("y", h + 13).attr("text-anchor", "middle")
      .attr("font-size", 10).attr("fill", "#6b7380").text(fmt);
    if (this.showArcs) {
      el.append("div").attr("class", "title").style("margin-top", "4px")
        .html(`<span class="swatch" style="background:linear-gradient(90deg,#c7efd6,#13784a)"></span>Migration: thicker = more people, bands move from origin to destination; under ${d3.format(",")(MIN_FLOW)} a year not shown`);
    }
  }

  renderNote() {
    const meta = store.meta;
    let text;
    if (this.year <= lastHistoryYear()) {
      text = `${this.year}: UN estimates.`;
    } else if (!meta || !store.result) {
      text = `${this.year}: UN projection (the model is still loading).`;
    } else {
      const who = meta.mode === "team" ? "the team's model" : "the placeholder model";
      const how = store.mode === "un" ? "on UN assumptions plus your edits" : "on its own forecasts plus your edits";
      text = `${this.year}: central projection from ${who}, run ${how}. Countries without migration data show the UN projection.`;
    }
    d3.select("#map-note").text(text);
  }

  hoverCountry(event, d) {
    const c = store.byId.get(d.id);
    if (!c) {
      this.showTooltip(event, `<strong>${d.properties.name}</strong><br><span class="muted">No UN data</span>`);
      return;
    }
    const p = populationAt(d.id, this.year);
    const base = populationAt(d.id, 2023);
    const src = this.year <= lastHistoryYear() ? "UN estimate"
      : store.simIndex.has(d.id) && store.result ? "Model projection" : "UN projection";
    let html = `<strong>${c.name}</strong> <span class="muted">${this.year}</span><br>${people(p)}` +
      `<br><span class="muted">${src}</span>`;
    if (this.year > 2023) html += `<br><span class="muted">${percent(p / base - 1)} since 2023</span>`;
    this.showTooltip(event, html);
  }

  showTooltip(event, html) {
    const box = this.svg.node().parentNode.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    this.tooltip.attr("hidden", null).html(html)
      .style("left", `${Math.min(x + 14, box.width - 190)}px`).style("top", `${y + 14}px`);
  }
}

// Curved arc from p0 to p1, bowing to the left of the direction of travel, drawn as a filled
// shape that is thin at both ends and widest (maxWidth) in the middle. Lower taper = sharper ends.
function taperedArc([x0, y0], [x1, y1], maxWidth, minWidth, taper) {
  const dx = x1 - x0, dy = y1 - y0;
  const bend = 0.22;
  const cx = (x0 + x1) / 2 - dy * bend, cy = (y0 + y1) / 2 + dx * bend;
  const n = 48;
  const left = [], right = [];
  let length = 0, prev = null;
  for (let i = 0; i <= n; i++) {
    const t = (1 - Math.cos((Math.PI * i) / n)) / 2, u = 1 - t;   // points bunched near the ends
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
    const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
    const tx = 2 * u * (cx - x0) + 2 * t * (x1 - cx);
    const ty = 2 * u * (cy - y0) + 2 * t * (y1 - cy);
    const norm = Math.hypot(tx, ty) || 1;
    const half = (minWidth + (maxWidth - minWidth) * Math.pow(Math.sin(Math.PI * t), taper)) / 2;
    left.push([x - (ty / norm) * half, y + (tx / norm) * half]);
    right.push([x + (ty / norm) * half, y - (tx / norm) * half]);
    if (prev) length += Math.hypot(x - prev[0], y - prev[1]);
    prev = [x, y];
  }
  const pts = [...left, ...right.reverse()];
  const shape = "M" + pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join("L") + "Z";
  const centre = `M${x0},${y0}Q${cx},${cy} ${x1},${y1}`;
  return { shape, centre, length };
}
