// The panes for metrics: the list, and one metric with its charts.
"use strict";

const SECONDS = { s: 1, ms: 1e-3, us: 1e-6, "µs": 1e-6, ns: 1e-9, min: 60, h: 3600 };

/** A number short enough to read at a glance. */
function short(n) {
  const size = Math.abs(n);
  if (size >= 1e4) return Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  if (size && size < 1e-3) return n.toExponential(1);
  return String(Number(n.toPrecision(3)));
}

/** A value with its unit. OpenTelemetry writes "s", "By", "1" for none, and "{request}" for things. */
function quantity(n, unit, perSecond) {
  if (n === null || n === undefined) return "–";
  const each = perSecond ? "/s" : "";
  if (unit in SECONDS && !perSecond) return n ? (n < 0 ? "−" : "") + took(Math.abs(n) * SECONDS[unit] * 1e9) : "0";
  if (unit === "By") {
    const at = Math.min(4, Math.max(0, Math.floor(Math.log10(Math.max(1, Math.abs(n))) / 3)));
    return `${Number((n / 1000 ** at).toPrecision(3))} ${["B", "kB", "MB", "GB", "TB"][at]}${each}`;
  }
  const named = /^\{(.*)\}$/.exec(unit);
  if (unit === "1" || !unit || named) return short(n) + each;
  return `${short(n)} ${clean(unit)}${each}`;
}

const lastOf = values => { for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return values[i]; return null; };
const perSecond = m => m.shows === "per second";
const isLevel = m => m.kind === "gauge" || m.kind === "total" && !perSecond(m);

const svg = (tag, props, ...children) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props || {})) e.setAttribute(k, v);
  e.append(...children);
  return e;
};

/** The path through `values`, with gaps where nothing is known. `x` and `y` place them. */
function pathOf(values, x, y) {
  let d = "", drawing = false;
  values.forEach((v, i) => {
    if (v === null) { drawing = false; return; }
    d += `${drawing ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    drawing = true;
  });
  return d;
}
/** Values with nothing on either side, which a line cannot show. */
const lonely = values => values.flatMap((v, i) => v !== null && (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null ? [i] : []);

function smallLine(values) {
  const known = values.filter(v => v !== null), low = Math.min(0, ...known), high = Math.max(...known, low + 1e-12);
  const x = i => i / Math.max(1, values.length - 1) * 200, y = v => 22 - (v - low) / (high - low) * 20;
  const s = svg("svg", { viewBox: "0 0 200 24", preserveAspectRatio: "none", "aria-hidden": "true", class: "small-line" }, svg("path", { d: pathOf(values, x, y) }));
  // A line without length and with round ends is a dot, whatever the picture is stretched to.
  for (const i of lonely(values)) s.append(svg("path", { d: `M${x(i)} ${y(values[i])}h0`, class: "lonely" }));
  return s;
}

/** Round numbers from 0, or from below the lowest value, to above the highest one. */
function ticks(low, high) {
  low = Math.min(0, low);
  const rough = (high - low || 1) / 3, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find(m => m * power >= rough) * power;
  const out = [];
  for (let n = Math.floor(low / step); n * step < high + step * .999 || out.length < 2; n++) out.push(n * step);
  return out;
}

/** A chart of lines over time. Under the pointer, or with the arrow keys, it tells the values. */
class Chart {
  constructor(name) {
    this.svg = svg("svg", { tabindex: 0, role: "img" });
    this.legend = el("div", { className: "legend" });
    this.times = el("div", { className: "axis" });
    this.name = name;
    this.root = el("figure", { className: "lines" }, this.legend, this.svg, this.times);
    new ResizeObserver(() => { if (this.data && this.svg.clientWidth !== this.width) this.draw(); }).observe(this.svg);
    this.svg.addEventListener("pointermove", e => this.point(Math.round((e.clientX - this.svg.getBoundingClientRect().left - this.left) / this.wide * (this.data.steps - 1)), e.clientX, e.clientY, e.target.closest("a")?.example));
    this.svg.addEventListener("pointerleave", () => this.leave());
    this.svg.addEventListener("blur", () => this.leave());
    this.svg.addEventListener("keydown", e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const box = this.svg.getBoundingClientRect(), at = Math.max(0, Math.min(this.data.steps - 1, (this.at ?? this.data.steps - 1 - step) + step));
      this.point(at, box.left + this.x(at), box.top + 20);
    });
  }

  /** `lines` are `{ name, colour, values }`, `format` writes a value and `examples` have a trace. */
  take(data) { this.data = data; this.draw(); }

  draw() {
    const { from, step, steps, lines, format, examples = [], onexample } = this.data;
    const width = this.width = this.svg.clientWidth, height = 180, top = 8, bottom = 6;
    if (!width) return;
    const known = [...lines.flatMap(l => l.values), ...examples.map(e => e.value)].filter(v => v !== null);
    const marks = ticks(Math.min(0, ...known), Math.max(0, ...known)), low = marks[0], high = marks.at(-1);
    this.left = Math.max(60, 8 + Math.max(...marks.map(m => format(m).length)) * 7);
    this.wide = Math.max(1, width - this.left - 10);
    this.x = i => this.left + (steps < 2 ? .5 : i / (steps - 1)) * this.wide;
    this.y = v => top + (high - v) / (high - low) * (height - top - bottom);
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.setAttribute("aria-label", `${this.name}. ${lines.map(l => `${l.name || "now"}: ${format(lastOf(l.values))}`).join(", ")}. The arrow keys read the values.`);
    this.cross = svg("path", { class: "cross", d: "" });
    this.svg.replaceChildren(
      ...marks.flatMap(m => [svg("path", { class: m === 0 ? "zero" : "grid", d: `M${this.left} ${this.y(m)}H${width}` }),
        svg("text", { x: this.left - 6, y: this.y(m) + 4 }, format(m))]),
      this.cross,
      ...lines.flatMap(l => {
        const line = svg("path", { class: "line", d: pathOf(l.values, this.x, this.y) });
        line.style.stroke = l.colour;
        return [line, ...lonely(l.values).map(i => { const c = svg("circle", { cx: this.x(i), cy: this.y(l.values[i]), r: 4 }); c.style.fill = l.colour; return c; })];
      }),
      ...examples.map(e => {
        const at = this.left + Math.max(0, Math.min(1, (e.time_ms - from) / (step * steps))) * this.wide;
        const a = svg("a", { class: "example", href: "?trace=" + e.trace_id, tabindex: -1, "aria-label": `Trace with ${format(e.value)}` },
          svg("circle", { cx: at, cy: this.y(e.value), r: 12, class: "target" }), svg("circle", { cx: at, cy: this.y(e.value), r: 4 }));
        a.example = e;
        a.addEventListener("click", c => { c.preventDefault(); hideTip(); onexample(e, c.ctrlKey || c.metaKey); });
        return a;
      }));
    this.legend.replaceChildren(...(lines.length > 1 ? lines.map(l => keyed(l.colour, l.name)) : []),
      ...(examples.length ? [el("span", { className: "key of-trace", textContent: "one measurement, opens its trace" })] : []));
    this.legend.hidden = !this.legend.children.length;
    const when = f => { const d = new Date(from + step * steps * f); return el("span", { textContent: (step * steps > 864e5 ? dayBefore(d) : "") + seconds(d) }); };
    this.times.replaceChildren(when(0), when(.5), when(1));
    this.times.style.paddingLeft = this.left + "px";
  }

  point(at, x, y, example) {
    const { from, step, steps, lines, format } = this.data;
    if (at < 0 || at >= steps) return this.leave();
    this.at = at;
    this.cross.setAttribute("d", `M${this.x(at)} 0V180`);
    if (example) return showTip([el("b", { textContent: format(example.value) }), el("div", { textContent: `at ${clock(new Date(example.time_ms))}. Click to open the trace` })], x, y);
    const a = new Date(from + step * at), b = new Date(from + step * (at + 1));
    showTip([el("b", { textContent: `${dayBefore(a)}${seconds(a)} – ${seconds(b)}` }),
      ...lines.map(l => el("div", { className: "of-line" }, keyed(l.colour, l.name || this.name), el("span", { textContent: format(l.values[at]) })))], x, y);
  }

  leave() { this.at = null; this.cross?.setAttribute("d", ""); hideTip(); }
}

function keyed(colour, name) {
  const key = el("i");
  key.style.background = colour;
  return el("span", { className: "of-key" }, key, clean(name));
}

/** Loads a pane afresh, but one that takes long to read only now and then. */
function again(pane) {
  if (performance.now() < (pane.next || 0)) return;
  const began = performance.now();
  pane.load().then(() => { pane.next = performance.now() + (performance.now() - began) * 20; });
}

const metricAddress = m => `service:${quote(m.service)} ${m.name}`;

class MetricsPane {
  kind = "metrics";

  constructor(query) {
    this.query = query;
    this.input = el("input", {
      type: "search", value: query, spellcheck: false, autocomplete: "off", "aria-label": "Search metrics", placeholder: "Search: part of a name  service:api",
      oninput: () => { clearTimeout(this.typing); this.typing = setTimeout(() => this.search(this.input.value, false), 250); },
    });
    this.problem = el("p", { className: "problem", role: "alert", hidden: true });
    this.list = new List("Metrics", 38, (e, m) => this.drawRow(e, m));
    this.list.isChosen = m => metricAddress(m) === this.chosen;
    this.list.onpick = (m, e, byKey) => { this.chosen = metricAddress(m); this.list.draw(); if (!byKey) openPane(this, "metric", this.chosen, e.ctrlKey || e.metaKey); };
    this.list.root.addEventListener("keydown", e => { if (e.key === "Enter" && this.chosen) openPane(this, "metric", this.chosen, false); });
    this.empty = el("div", { className: "empty", hidden: true });
    this.root = el("section", { className: "pane metrics", "aria-label": "Metrics" },
      el("form", { className: "bar", role: "search", onsubmit: e => { e.preventDefault(); clearTimeout(this.typing); this.search(this.input.value); } },
        kindButtons(this), this.input, closePane(this), this.problem),
      el("div", { className: "row head" }, ...["Metric", "Service", "Over time", "Now", ""].map(t => el("span", { textContent: t }))),
      el("div", { className: "body" }, this.list.root, this.empty));
  }

  get address() { return this.query; }

  search(query, remember = true) {
    query = query.trim();
    if (this.input.value.trim() !== query) this.input.value = query;
    if (query === this.query) return;
    this.query = query;
    saveAddress(remember);
    this.load();
    drawServices();
  }

  async load() {
    this.asking?.abort();
    const { signal } = this.asking = new AbortController();
    const q = this.query;
    try {
      const { data } = await ask("metrics", { service: serviceIn(q) || "", name: drop(q, SERVICE), ...rangeParams() }, signal);
      this.problem.hidden = data.complete;
      this.problem.textContent = "There is more than could be read in a second. A shorter time or one service shows everything.";
      this.list.items = data.metrics;
      this.list.draw(true);
      this.empty.hidden = data.metrics.length > 0;
      this.empty.replaceChildren(el("h2", { textContent: q || range ? "No metrics match" : "No metrics yet" }),
        q || range || info.saved ? "" : `Programs that send OpenTelemetry metrics to ${info.receiver} appear here. Most send them once a minute.`);
    } catch (e) {
      if (e.name === "AbortError") return;
      this.problem.textContent = why(e);
      this.problem.hidden = false;
    }
  }

  tick() { again(this); }

  drawRow(e, m) {
    e.replaceChildren(el("span", { className: "text", textContent: clean(m.name), title: clean(m.description || m.name) }), serviceTag(m.service), smallLine(m.values),
      el("span", { className: "now", textContent: quantity(lastOf(m.values), m.unit, perSecond(m)) }),
      el("span", { className: "shows", textContent: [m.shows === "per second" ? "" : m.shows, m.series > 1 && `${compact(m.series)} series`].filter(Boolean).join(", ") }));
  }
}

// --- One metric ---

const QUANTILES = [["p50", "half take less", "var(--q1)"], ["p95", "95% take less", "var(--q2)"], ["p99", "99% take less", "var(--q3)"]];

class MetricPane {
  kind = "metric";

  constructor(address) {
    this.address = address;
    const service = SERVICE.exec(address);
    this.service = service ? unquoted(service[2]) : "";
    this.name = service ? address.slice(service.index + service[0].length).trim() : address;
    this.slots = new Map(); // the colour of each line, which it keeps while others come and go
    this.title = el("b", { textContent: clean(this.name) });
    this.facts = el("span", { className: "facts" });
    this.about = el("p", { className: "about" });
    this.sizes = new Chart(this.name);
    this.main = new Chart(this.name);
    this.sizesTitle = el("h3");
    this.mainTitle = el("h3");
    this.tables = el("div");
    this.scroller = el("div", { className: "metric-body", tabIndex: 0 }, this.about, this.sizesTitle, this.sizes.root, this.mainTitle, this.main.root, this.tables);
    this.list = { draw() {}, root: this.scroller };
    this.root = el("section", { className: "pane metric", "aria-label": "Metric" },
      el("div", { className: "bar" }, kindButtons(this), this.title, this.facts, closePane(this)), el("div", { className: "body" }, this.scroller));
  }

  /** The rail filters lists, so from here it leads to one. */
  get query() { return ""; }
  search(query) { openPane(this, "metrics", query, false); }

  async load() {
    this.asking?.abort();
    const { signal } = this.asking = new AbortController();
    try {
      const { data } = await ask("metric", { service: this.service, name: this.name, ...rangeParams() }, signal);
      this.take(data);
    } catch (e) {
      if (e.name !== "AbortError") { this.facts.textContent = why(e); this.facts.title = ""; }
    }
  }

  tick() { again(this); }

  /** Gives the first lines their colours. Those that had one before keep it. */
  colours(lines) {
    const keys = lines.map(l => JSON.stringify(l.attributes));
    for (const k of this.slots.keys()) if (!keys.includes(k)) this.slots.delete(k);
    for (const k of keys) if (!this.slots.has(k)) this.slots.set(k, [0, 1, 2, 3, 4, 5, 6, 7].find(n => ![...this.slots.values()].includes(n)));
    return keys.map(k => `var(--s${this.slots.get(k) + 1})`);
  }

  take(d) {
    const m = d.about, measured = d.rate.length > 0, lines = d.lines.filter(l => l.values), colour = this.colours(lines);
    const keys = [...new Set(d.lines.flatMap(l => Object.keys(l.attributes)))];
    const same = keys.filter(k => d.lines.every(l => show(l.attributes[k] ?? "") === show(d.lines[0].attributes[k] ?? "")));
    const label = l => keys.filter(k => !same.includes(k)).map(k => k in l.attributes ? `${k}=${show(l.attributes[k])}` : "").filter(Boolean).join("  ") || (d.lines.length > 1 ? "(no attributes)" : "");
    const frame = { from: d.from_ms, step: d.step_ms, steps: m.values.length };

    this.facts.textContent = [clean(m.service), m.kind, `now ${quantity(lastOf(m.values), m.unit, perSecond(m))}${measured && m.shows ? ` (${m.shows})` : ""}`, m.series > 1 && `${m.series} series`,
      ...same.map(k => `${clean(k)}=${show(d.lines[0].attributes[k])}`)].filter(Boolean).join("  ·  ");
    this.about.textContent = clean(m.description) + (d.complete ? "" : " There is more than could be read in a second, so some is missing here.");
    this.about.hidden = !this.about.textContent;

    const open = (e, beside) => openPane(this, "trace", `${e.trace_id}:${e.span_id}`, beside);
    const sized = measured && d.p50.some(v => v !== null), means = measured && !sized;
    this.sizesTitle.hidden = this.sizes.root.hidden = !measured;
    if (measured) {
      const time = m.unit in SECONDS;
      this.sizesTitle.textContent = means ? "Mean" : time ? "How long it takes" : "How large it is";
      this.sizes.take({ ...frame, format: v => quantity(v, m.unit), examples: d.examples, onexample: open,
        lines: means ? [{ name: "", colour: "var(--q2)", values: m.values }] : QUANTILES.map(([k, name, colour]) => ({ name: time ? name : name.replace("take", "are"), colour, values: d[k] })) });
    }
    this.mainTitle.textContent = isLevel(m) ? "Level" : measured ? "Measurements per second" : "Per second";
    this.main.take({ ...frame, format: v => quantity(v, measured ? "" : m.unit, measured || perSecond(m)), examples: m.kind === "gauge" ? d.examples : [], onexample: open,
      lines: lines.map((l, i) => ({ name: label(l), colour: colour[i], values: l.values })) });

    // Things come in whole numbers. The edges of the chart may cut through a report about them.
    const things = measured || !isLevel(m) && /^(1|\{.*\})?$/.test(m.unit);
    const total = l => things ? Math.round(l.total).toLocaleString("en") : quantity(l.total, m.unit);
    const cells = (tag, ...texts) => el("tr", {}, ...texts.map(t => el(tag, typeof t === "string" ? { textContent: t } : {}, typeof t === "string" ? null : t)));
    const place = this.scroller.scrollTop;
    this.tables.replaceChildren(
      el("h3", { textContent: m.series > d.lines.length ? `The ${d.lines.length} largest of ${m.series} series` : "In this time" }),
      el("table", {}, el("thead", {}, cells("th", "Attributes", isLevel(m) ? "Mean" : "Total", ...(measured ? ["Mean size", "95% below"] : []))),
        el("tbody", {}, ...d.lines.map((l, i) => cells("td", i < lines.length && d.lines.length > 1 ? keyed(colour[i], label(l)) : label(l) || "–", total(l), ...(measured ? [quantity(l.mean, m.unit), quantity(l.p95, m.unit)] : []))))),
      ...(d.examples.length ? [el("h3", { textContent: "Measurements with a trace" }), el("table", {}, el("thead", {}, cells("th", "Time", "Value", "")),
        el("tbody", {}, ...d.examples.slice(0, 20).map(e => cells("td", clock(new Date(e.time_ms)), quantity(e.value, m.unit), button("Open trace", c => open(e, c.ctrlKey || c.metaKey))))))] : []));
    this.scroller.scrollTop = place;
  }
}
