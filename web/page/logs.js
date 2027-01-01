// A pane with logs: search, histogram and the live list.
"use strict";

const KEEP = 20000; // logs a pane holds; older ones are loaded again when somebody scrolls there
const PAGE = 300;
const LEVELS = [["", "All"], ["info", "Info+"], ["warn", "Warn+"], ["error", "Error+"]];
const idOf = cursor => Number(cursor.split("-")[1] || 0);

class LogPane {
  kind = "logs";

  constructor(query) {
    this.query = query;
    this.cursor = "";
    this.last = 0; // the newest log ID this pane has taken account of
    this.more = false; // whether older logs are stored
    this.follow = true;
    this.end = 0; // where the list was when it last went to its end
    this.unread = 0;
    this.behind = false; // whether so much is unread that it was not kept
    this.chosen = 0;

    this.input = el("input", {
      type: "search", value: query, spellcheck: false, autocomplete: "off", "aria-label": "Search logs",
      placeholder: 'Search: words  "a phrase"  /regex/  level>=warn  service:api  @http.status_code>=500',
      oninput: () => { clearTimeout(this.typing); this.typing = setTimeout(() => this.search(this.input.value, false), 250); },
    });
    this.levels = LEVELS.map(([value, name]) => button(name, () => {
      const rest = drop(this.query, LEVEL);
      this.search(value ? add(rest, "level>=" + value) : rest);
    }));
    this.problem = el("p", { className: "problem", role: "alert", hidden: true });
    this.chart = new Histogram();
    this.list = new List("Logs", 24, (e, r) => this.drawRow(e, r)); // rows are oldest first; one with `gap` stands for logs that were not sent
    this.list.isChosen = r => !r.gap && r.id === this.chosen;
    this.list.onpick = (r, e, byKey) => r.gap ? this.fill(r).catch(() => {}) : choose(!byKey && r.id === this.chosen ? null : this, r);
    this.list.onscroll = () => this.scrolled();
    this.list.onresize = () => { if (this.follow) this.toEnd(); };
    this.list.onend = () => this.goLive();
    this.pill = button("", () => this.goLive(), { className: "pill", hidden: true });
    this.empty = el("div", { className: "empty", hidden: true });
    this.root = el("section", { className: "pane", "aria-label": "Logs" },
      el("form", { className: "bar", role: "search", onsubmit: e => { e.preventDefault(); clearTimeout(this.typing); this.search(this.input.value); } },
        kindButtons(this), this.input, el("span", { className: "group" }, ...this.levels), closePane(this), this.problem),
      this.chart.root, el("div", { className: "body" }, this.list.root, this.empty, this.pill));
  }

  get rows() { return this.list.items; }
  get address() { return this.query; }

  search(query, remember = true) {
    query = query.trim();
    if (this.input.value.trim() !== query) this.input.value = query;
    if (query === this.query) return;
    this.query = query;
    saveAddress(remember);
    this.load().then(connect);
    drawServices();
  }

  /** Starts over with the newest logs. */
  async load() {
    this.asking?.abort();
    const { signal } = this.asking = new AbortController();
    this.list.root.classList.add("stale");
    try {
      const { data } = await ask("logs", { q: this.query, limit: PAGE, ...rangeParams() }, signal);
      this.problem.hidden = true;
      this.input.removeAttribute("aria-invalid");
      this.list.items = data.rows.reverse();
      this.more = data.more;
      this.cursor = data.cursor;
      this.last = idOf(data.cursor);
      this.follow = true;
      this.unread = 0;
      this.behind = false;
      this.marker = marker(this.query);
      this.list.root.classList.remove("stale");
      this.toEnd();
      this.draw(true);
      this.count(signal);
    } catch (e) {
      if (e.name === "AbortError") return;
      // The old result stays in view, dimmed, while somebody is still typing.
      this.problem.textContent = why(e);
      this.problem.hidden = false;
      this.cursor = "";
      if (e instanceof Refused) this.input.setAttribute("aria-invalid", "true");
    }
  }

  get refused() { return this.input.hasAttribute("aria-invalid"); }

  /** Counts all logs up to the newest one here. Those that follow are added one by one. */
  async count(signal) {
    const from = this.last;
    this.counted = Date.now();
    this.miscounted = false;
    try {
      const { data } = await ask("histogram", { q: this.query, before: from + 1, ...rangeParams() }, signal);
      this.chart.set(data);
      for (const r of this.rows) if (!r.gap && r.id > from) this.chart.add(r);
    } catch {}
  }

  /** New logs from the stream, which reach up to `cursor`. */
  take(news, cursor) {
    const fresh = news.rows.filter(r => r.id > this.last);
    // Those that were skipped are older than the ones sent, and known if one of these is.
    const missed = news.skipped && fresh.length === news.rows.length;
    this.cursor = cursor;
    this.last = Math.max(this.last, idOf(cursor));
    if (!fresh.length) return;
    for (const r of fresh) this.chart.add(r);
    if (missed) this.miscounted = true;
    if (this.miscounted && Date.now() - this.counted > 5000) this.count(this.asking.signal);
    if (!this.follow) this.unread += fresh.length;
    if (!this.follow && this.rows.length > KEEP) this.behind = true;
    if (this.behind) return this.drawPill();
    if (missed && this.rows.length) this.rows.push({ gap: true, after: this.rows.at(-1).id, before: fresh[0].id });
    else if (missed) this.more = true;
    for (const r of fresh) this.rows.push(r);
    if (this.follow && this.rows.length > KEEP) {
      const at = this.rows.length - KEEP * 3 / 4;
      this.rows.splice(0, this.rows[at].gap ? at + 1 : at);
      this.more = true;
    }
    if (this.follow) this.toEnd();
    this.draw();
  }

  async loadOlder() {
    if (!this.more || this.older || !this.rows.length) return;
    const query = this.query, first = this.rows[0];
    this.older = true;
    try {
      const { data } = await ask("logs", { q: query, limit: 500, before: first.id, ...rangeParams() });
      if (query !== this.query || this.rows[0] !== first) return;
      this.more = data.more;
      this.rows.unshift(...data.rows.reverse());
      const top = this.list.root.scrollTop + data.rows.length * this.list.height;
      this.list.size();
      this.list.root.scrollTop = top;
      this.draw();
    } catch {} finally { this.older = false; }
  }

  async fill(gap) {
    const { data } = await ask("logs", { q: this.query, limit: 1000, after: gap.after, before: gap.before, ...rangeParams() });
    const at = this.rows.indexOf(gap);
    if (at < 0) return;
    const found = data.rows.reverse();
    // What is still missing lies before the rows that were just found.
    this.rows.splice(at, 1, ...(data.more ? [{ ...gap, before: found[0].id }] : []), ...found);
    this.draw();
  }

  toEnd() {
    this.list.size();
    this.list.root.scrollTop = this.list.root.scrollHeight;
    this.end = this.list.root.scrollTop;
  }

  goLive() {
    this.unread = 0;
    if (this.chosen) choose(null);
    if (this.behind) { this.load().then(connect); return; }
    this.follow = true;
    this.toEnd();
    this.draw();
    this.list.root.focus();
  }

  scrolled() {
    const s = this.list.root;
    // A list that only became shorter, as when the chart appears, was not scrolled away from its end.
    const atEnd = s.scrollTop + s.clientHeight >= s.scrollHeight - this.list.height / 2 || (this.follow && s.scrollTop >= this.end);
    this.follow = atEnd && !this.behind && !this.chosen;
    if (atEnd && !this.behind) this.unread = 0;
    if (s.scrollTop < this.list.height * 40) this.loadOlder();
    if (!atEnd) syncTime(this);
    this.drawPill();
    drawStatus();
  }

  /** The time of the row in the middle of the view. */
  middle() {
    const s = this.list.root;
    const at = Math.floor((s.scrollTop + s.clientHeight / 2) / this.list.height);
    const row = this.rows[at]?.gap ? this.rows[at + 1] : this.rows[at];
    return row && Date.parse(row.time);
  }

  /** Brings the last log before `time` to the middle. */
  goTo(time) {
    let lo = 0, hi = this.rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, row = this.rows[mid].gap ? this.rows[mid - 1] : this.rows[mid];
      if (Date.parse(row.time) <= time) lo = mid + 1; else hi = mid;
    }
    this.list.root.scrollTop = lo * this.list.height - this.list.root.clientHeight / 2;
  }

  draw(afresh = false) {
    this.list.draw(afresh);
    this.root.classList.toggle("one-service", !!serviceIn(this.query));
    const m = /(?:^|\s)level>=([a-z]+)(?=\s|$)/i.exec(this.query);
    const level = m ? m[1].toLowerCase() : LEVEL.test(this.query) ? null : "";
    this.levels.forEach((b, i) => b.setAttribute("aria-pressed", level === LEVELS[i][0]));
    this.drawPill();
    this.drawEmpty();
    drawStatus();
  }

  drawRow(e, r) {
    if (r.gap) {
      e.classList.add("gap");
      e.replaceChildren("Logs came in faster than they can be shown. Click to load what is missing here");
      return;
    }
    e.classList.add(levelClass(r.severity));
    const d = new Date(r.time);
    e.replaceChildren(el("time", { textContent: dayBefore(d) + clock(d) }), levelChip(r.severity), serviceTag(r.service), logText(r, this.marker));
  }

  drawPill() {
    this.pill.hidden = this.follow || !this.rows.length;
    this.pill.textContent = this.unread ? `↓ ${compact(this.unread)} new ${this.unread === 1 ? "log" : "logs"}` : "↓ Newest logs";
  }

  drawEmpty() {
    this.empty.hidden = this.rows.length > 0 || !this.cursor;
    if (this.empty.hidden) return;
    if (services.length || info.saved) {
      this.empty.replaceChildren(el("h2", { textContent: "No logs match" }), info.saved ? "" : el("p", { textContent: "New ones that match appear here as they arrive." }),
        button("Clear search", () => { if (range) setRange(null); this.search(""); }));
      return;
    }
    const code = text => el("pre", { textContent: text });
    this.empty.replaceChildren(
      el("h2", { textContent: "Waiting for the first logs" }),
      "Pipe a program into blood-lens:", code("my-app 2>&1 | blood-lens --service my-app"),
      "Or let blood-lens run it:", code("blood-lens --wrap my-app -- npm run dev"),
      "Or send OpenTelemetry from its SDK:", code(`OTEL_EXPORTER_OTLP_ENDPOINT=${info.receiver}\nOTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`));
  }
}

/** The first line of a log and its attributes, with the words of the search marked. */
function logText(r, marked) {
  const text = el("span", { className: "text" });
  const lines = r.body.split("\n");
  const body = clean(lines[0]);
  if (marked) body.split(marked).forEach((part, i) => text.append(i % 2 ? el("mark", { textContent: part }) : part));
  else text.append(body);
  const extra = Object.entries(r.attributes).map(([k, v]) => `${clean(k)}=${show(v)}`).join("  ").slice(0, 500);
  const rest = lines.length > 1 ? `  +${count(lines.length - 1, "line")}` : "";
  if (extra || rest) text.append(el("i", { textContent: `${rest}  ${extra}` }));
  return text;
}

// --- The histogram ---

const STEPS = [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 10800, 21600, 43200, 86400, 604800];
const MAX_BARS = 120, MIN_SLOTS = 40;
const SERIES = [["errors", "error"], ["warnings", "warning"], ["others", "other"]];

/** Logs over time. Click a bar or drag over several to see only those. */
class Histogram {
  constructor() {
    this.bars = new Map(); // by start in seconds: [errors, warnings, others]
    this.step = 1;
    this.plot = el("div", { className: "plot", tabIndex: 0, role: "group", "aria-label": "Logs over time. Arrow keys move, Enter shows only that time" });
    this.picked = el("div", { className: "picked", hidden: true });
    this.axis = el("div", { className: "axis" });
    this.legend = el("div", { className: "legend" });
    this.root = el("div", { className: "chart", hidden: true }, this.plot, this.axis, this.legend);
    this.plot.addEventListener("pointerdown", e => {
      if (e.button) return;
      this.plot.setPointerCapture(e.pointerId);
      this.from = this.slotAt(e.clientX);
      this.mark(this.from, this.from);
    });
    this.plot.addEventListener("pointermove", e => {
      const at = this.slotAt(e.clientX);
      if (this.from !== undefined) this.mark(this.from, at);
      this.tell(at, e.clientX);
    });
    this.plot.addEventListener("pointerup", e => {
      if (this.from === undefined) return;
      const at = this.slotAt(e.clientX), from = Math.min(at, this.from), to = Math.max(at, this.from);
      this.stop();
      this.zoom(from, to);
    });
    this.plot.addEventListener("pointercancel", () => this.stop());
    this.plot.addEventListener("pointerleave", hideTip);
    this.plot.addEventListener("blur", () => { this.stop(); hideTip(); });
    this.plot.addEventListener("keydown", e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) {
        e.preventDefault();
        this.at = Math.max(0, Math.min(this.slots - 1, (this.at ?? this.slots) + step));
        this.mark(this.at, this.at);
        this.tell(this.at, this.plot.getBoundingClientRect().left + (this.at + .5) * this.plot.clientWidth / this.slots);
      } else if (e.key === "Enter" && this.at !== undefined) { const at = this.at; this.stop(); this.zoom(at, at); }
    });
    new ResizeObserver(() => this.drawNow()).observe(this.root);
  }

  set({ step_s, bars, complete, outside }) {
    this.step = step_s;
    this.bars = new Map(bars.map(([start, ...counts]) => [start, counts]));
    this.note = !complete ? "Older logs are not counted" : outside ? `${count(outside, "log")} with a clock far off not shown` : "";
    this.draw();
  }

  add(r) {
    const start = Math.floor(Date.parse(r.time) / 1000 / this.step) * this.step;
    if (!this.bars.has(start)) {
      this.bars.set(start, [0, 0, 0]);
      const all = [...this.bars.keys()], span = Math.max(...all) - Math.min(...all);
      while (!range?.to && span / this.step >= MAX_BARS && this.step < STEPS.at(-1)) this.widen();
      return this.add(r);
    }
    this.bars.get(start)[{ bad: 0, warn: 1, quiet: 2 }[levelClass(r.severity)]]++;
    this.draw();
  }

  widen() {
    this.step = STEPS[STEPS.indexOf(this.step) + 1];
    const wide = new Map();
    for (const [start, counts] of this.bars) {
      const s = Math.floor(start / this.step) * this.step;
      wide.set(s, (wide.get(s) || [0, 0, 0]).map((n, i) => n + counts[i]));
    }
    this.bars = wide;
  }

  draw() { this.timer ||= setTimeout(() => { this.timer = 0; this.drawNow(); }, 100); }

  drawNow() {
    this.root.hidden = !this.bars.size;
    if (!this.bars.size || !this.plot.clientWidth) return;
    const starts = [...this.bars.keys()];
    let first = Math.min(...starts), last = Math.max(...starts);
    if (range?.to) {
      first = Math.min(first, Math.floor(range.from / 1000 / this.step) * this.step);
      last = Math.max(last, Math.floor((range.to - 1) / 1000 / this.step) * this.step);
    } else first = Math.min(first, last - (MIN_SLOTS - 1) * this.step);
    this.first = first;
    this.slots = (last - first) / this.step + 1;
    const highest = Math.max(...[...this.bars.values()].map(c => c[0] + c[1] + c[2]));
    const slot = this.plot.clientWidth / this.slots, height = this.plot.clientHeight;
    const totals = [0, 0, 0], parts = [];
    for (const [start, counts] of this.bars) {
      let bottom = 0;
      const top = counts.findLastIndex(n => n);
      counts.forEach((n, i) => {
        totals[i] += n;
        if (!n) return;
        // One error among thousands of logs must still be seen.
        const h = Math.max(2, n / highest * (height - 4));
        const part = el("div", { className: SERIES[i][0] + (i === top ? " top" : "") });
        const width = Math.max(1, Math.min(24, slot - (slot > 4 ? 2 : 1)));
        part.style.cssText = `left:${((start - first) / this.step + .5) * slot - width / 2}px;width:${width}px;bottom:${bottom}px;height:${h}px`;
        bottom += h + 1;
        parts.push(part);
      });
    }
    this.plot.replaceChildren(...parts, this.picked);
    const ticks = Math.max(2, Math.min(6, Math.floor(this.plot.clientWidth / 140)));
    this.axis.replaceChildren(...Array.from({ length: ticks }, (_, i) => el("span", { textContent: this.label(this.first + Math.round(i * this.slots / (ticks - 1)) * this.step) })));
    this.legend.replaceChildren(...SERIES.map(([name, one], i) => el("span", { className: "key " + name, textContent: i === 2 ? `${totals[i].toLocaleString("en")} other` : count(totals[i], one) })),
      this.note ? el("span", { textContent: this.note }) : "", range ? button("Show all times", () => setRange(null)) : "");
  }

  label(s) { const d = new Date(s * 1000); return this.step >= 86400 ? day(d) : dayBefore(d) + (this.step >= 60 ? seconds(d).slice(0, 5) : seconds(d)); }

  slotAt(x) {
    const box = this.plot.getBoundingClientRect();
    return Math.max(0, Math.min(this.slots - 1, Math.floor((x - box.left) / box.width * this.slots)));
  }

  mark(a, b) {
    const from = Math.min(a, b), to = Math.max(a, b) + 1;
    this.picked.hidden = false;
    this.picked.style.left = from / this.slots * 100 + "%";
    this.picked.style.width = (to - from) / this.slots * 100 + "%";
  }

  stop() { this.from = this.at = undefined; this.picked.hidden = true; }

  tell(at, x) {
    const start = this.first + at * this.step, counts = this.bars.get(start) || [0, 0, 0];
    showTip([el("b", { textContent: `${this.label(start)} – ${this.label(start + this.step)}` }),
      ...SERIES.map(([name], i) => el("div", { className: "key " + name, textContent: `${counts[i].toLocaleString("en")} ${i === 2 ? "other" : name}` }))],
      x, this.root.getBoundingClientRect().bottom - 20);
  }

  zoom(from, to) {
    hideTip();
    setRange({ from: (this.first + from * this.step) * 1000, to: (this.first + (to + 1) * this.step) * 1000 });
  }
}
