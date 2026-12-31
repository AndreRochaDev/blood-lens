// The panes for traces: the list, and one trace as a waterfall.
"use strict";

const STATUS = /(^|\s)status[:=]error(?=\s|$)/i;
const DURATION = /(^|\s)duration>=?(\d+(?:\.\d+)?)(ms|s)?(?=\s|$)/i;

class TracesPane {
  kind = "traces";

  constructor(query) {
    this.query = query;
    this.input = el("input", {
      type: "search", value: query, spellcheck: false, autocomplete: "off", "aria-label": "Search traces",
      placeholder: "Search: part of a name  service:api  duration>500ms  status:error",
      oninput: () => { clearTimeout(this.typing); this.typing = setTimeout(() => this.search(this.input.value, false), 250); },
    });
    this.failed = [button("All", () => this.search(drop(this.query, STATUS))), button("Errors", () => this.search(add(drop(this.query, STATUS), "status:error")))];
    this.problem = el("p", { className: "problem", role: "alert", hidden: true });
    this.list = new List("Traces, the newest first", 30, (e, t) => this.drawRow(e, t));
    this.list.isChosen = t => t.trace_id === this.chosen;
    this.list.onpick = (t, e, byKey) => { this.chosen = t.trace_id; this.list.draw(); if (!byKey) openPane(this, "trace", t.trace_id, e.ctrlKey || e.metaKey); };
    this.list.root.addEventListener("keydown", e => { if (e.key === "Enter" && this.chosen) openPane(this, "trace", this.chosen, false); });
    this.empty = el("div", { className: "empty", hidden: true });
    this.root = el("section", { className: "pane traces", "aria-label": "Traces" },
      el("form", { className: "bar", role: "search", onsubmit: e => { e.preventDefault(); clearTimeout(this.typing); this.search(this.input.value); } },
        kindButtons(this), this.input, el("span", { className: "group" }, ...this.failed), closePane(this), this.problem),
      el("div", { className: "row head" }, ...["Start", "Service", "Name", "Spans", "Logs", "Errors", "Duration"].map(t => el("span", { textContent: t }))),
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
    const q = this.query, slow = DURATION.exec(q);
    try {
      const { data } = await ask("traces", {
        service: serviceIn(q) || "", errors: STATUS.test(q), min_ms: slow ? Math.round(slow[2] * (slow[3] === "s" ? 1000 : 1)) : "",
        name: [SERVICE, STATUS, DURATION].reduce(drop, q), ...rangeParams(),
      }, signal);
      this.problem.hidden = true;
      this.list.items = data;
      this.longest = Math.max(1, ...data.map(t => t.duration_ns));
      this.list.draw(true);
      this.failed.forEach((b, i) => b.setAttribute("aria-pressed", STATUS.test(q) === !!i));
      this.empty.hidden = data.length > 0;
      this.empty.replaceChildren(el("h2", { textContent: q || range ? "No traces match" : "No traces yet" }),
        q || range || info.saved ? "" : `Programs that send OpenTelemetry traces to ${info.receiver} appear here.`);
    } catch (e) {
      if (e.name === "AbortError") return;
      this.problem.textContent = why(e);
      this.problem.hidden = false;
    }
  }

  /** Something new was stored. A list that somebody has scrolled stays as it is. */
  renew() { if (!this.list.root.scrollTop) this.load(); }

  drawRow(e, t) {
    const d = new Date(t.start), errors = t.error_spans + t.error_logs;
    if (errors) e.classList.add("bad");
    const bar = el("span", { className: "bar-of" });
    bar.style.width = Math.max(1, t.duration_ns / this.longest * 100) + "%";
    e.replaceChildren(el("time", { textContent: dayBefore(d) + clock(d) }), serviceTag(t.service),
      el("span", { className: "text", textContent: t.name ? clean(t.name) : "(first span not received)" }),
      el("span", { textContent: compact(t.spans) }), el("span", { textContent: compact(t.logs) }),
      el("span", {}, errors ? el("span", { className: "errors", textContent: compact(errors) }) : ""),
      el("span", { className: "duration" }, el("span", { textContent: t.spans ? took(t.duration_ns) : "–" }), el("span", { className: "track" }, bar)));
  }
}

// --- One trace ---

class TracePane {
  kind = "trace";

  constructor(address) {
    [this.id, this.wanted] = address.split(":");
    this.closed = new Set(); // spans whose children are hidden
    this.focus = null; // the span whose subtree fills the view
    this.withLogs = true;
    this.title = el("b");
    this.facts = el("span", { className: "facts" });
    this.logsButton = button("Logs", () => { this.withLogs = !this.withLogs; this.arrange(); });
    this.unfocus = button("Whole trace", () => { this.focus = null; this.arrange(); }, { hidden: true });
    this.axis = el("span", { className: "axis" });
    this.list = new List("Spans", 26, (e, r) => this.drawRow(e, r));
    this.list.isChosen = r => r.span ? r.span.id === this.chosenSpan : r.log.id === this.chosen;
    this.list.onpick = (r, e, byKey) => {
      if (e.target.closest?.(".fold")) return this.fold(r.span);
      if (r.span) this.pickSpan(r.span); else choose(this, r.log);
    };
    this.list.root.addEventListener("keydown", e => {
      const s = this.spans?.find(s => s.id === this.chosenSpan);
      if (s && (e.key === "ArrowLeft") !== this.closed.has(s.id) && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); this.fold(s); }
    });
    this.root = el("section", { className: "pane trace", "aria-label": "Trace" },
      el("div", { className: "bar" }, kindButtons(this), this.title, this.facts, el("span", { className: "group" }, this.unfocus, this.logsButton,
        button("Show in logs", () => openPane(this, "logs", "trace:" + this.id, false))), closePane(this)),
      el("div", { className: "row head" }, el("span", {}, el("span", { textContent: "Span" }), el("span", { className: "key-critical", textContent: "decides how long the trace takes", title: "The critical path: making these spans faster makes the whole trace faster" })), el("span", { className: "took", textContent: "Duration" }), this.axis),
      el("div", { className: "body" }, this.list.root));
  }

  get address() { return this.id; }
  /** The rail filters lists, so from here it leads to one. */
  get query() { return ""; }
  search(query) { openPane(this, "traces", query, false); }

  async load() {
    try {
      const { data } = await ask("traces/" + encodeURIComponent(this.id));
      this.take(data);
    } catch (e) {
      this.title.textContent = why(e);
    }
  }

  /** Spans arrive when they end, so a young trace may still grow. */
  renew() { if (this.spans && Date.now() - this.end < 60000) this.load(); }

  take(t) {
    this.spans = t.spans;
    this.start = BigInt(t.start_ns);
    const byId = new Map(t.spans.map(s => [s.id, s]));
    for (const s of t.spans) { s.children = []; s.logs = []; s.end = s.offset_ns + s.duration_ns; }
    for (const s of t.spans) byId.get(s.parent)?.children.push(s);
    this.loose = [];
    for (const l of t.logs) {
      l.offset = Number((BigInt(Date.parse(l.time)) * 1000000n + BigInt((/\.(\d+)/.exec(l.time)?.[1] || "").padEnd(9, "0").slice(3)) - this.start));
      (byId.get(l.span_id)?.logs || this.loose).push(l);
    }
    // A span whose parent never arrived starts a tree of its own, and so does one of any that are
    // each other's parents.
    const seen = new Set();
    const visit = s => { const todo = [s]; while (todo.length) { const n = todo.pop(); if (!seen.has(n)) { seen.add(n); todo.push(...n.children); } } };
    this.roots = t.spans.filter(s => !byId.has(s.parent));
    this.roots.forEach(visit);
    for (const s of t.spans) if (!seen.has(s)) { this.roots.push(s); visit(s); }
    this.critical = criticalPath(this.roots);
    this.end = Date.parse(t.start) + Math.max(0, ...t.spans.map(s => s.end)) / 1e6;
    if (this.focus) this.focus = byId.get(this.focus.id) || null;

    const top = this.roots[0], errors = t.spans.filter(s => s.status === "error").length, d = new Date(t.start);
    this.title.textContent = top ? clean(top.name) || "(no name)" : "The spans of this trace have not arrived";
    this.facts.textContent = [dayBefore(d) + clock(d), top && took(Math.max(...t.spans.map(s => s.end))), count(t.spans.length, "span"), errors && count(errors, "error")].filter(Boolean).join("  ·  ");
    this.logsButton.textContent = count(t.logs.length, "log");
    this.logsButton.hidden = !t.logs.length;
    this.arrange();
    const wanted = this.wanted && byId.get(this.wanted);
    this.wanted = "";
    if (wanted) { this.list.reveal(this.list.items.findIndex(r => r.span === wanted)); this.pickSpan(wanted); }
  }

  /** Lists the rows in view: spans in the order of the tree, each followed by its logs. */
  arrange() {
    const rows = [], seen = new Set();
    const put = (roots, depth) => {
      const todo = roots.map(span => ({ span, depth })).reverse();
      while (todo.length) {
        const r = todo.pop();
        if (seen.has(r.span)) continue;
        seen.add(r.span);
        rows.push(r);
        if (this.withLogs) for (const log of r.span.logs) rows.push({ log, depth: r.depth + 1 });
        if (!this.closed.has(r.span.id)) for (const c of [...r.span.children].reverse()) todo.push({ span: c, depth: r.depth + 1 });
      }
    };
    put(this.focus ? [this.focus] : this.roots, 0);
    if (this.withLogs && !this.focus) for (const log of this.loose) rows.push({ log, depth: 0 });
    // The time from the first start to the last end of what is in view.
    const spans = [...seen], times = spans.length ? spans : this.loose.map(l => ({ offset_ns: l.offset, end: l.offset }));
    this.from = Math.min(...times.map(s => s.offset_ns));
    this.width = Math.max(1, Math.max(...times.map(s => s.end)) - this.from);
    this.axis.replaceChildren(...(spans.length ? [0, .25, .5, .75, 1] : []).map(f => { const t = el("span", { textContent: took(this.width * f) }); t.style.left = f * 100 + "%"; return t; }));
    this.unfocus.hidden = !this.focus;
    this.logsButton.setAttribute("aria-pressed", this.withLogs);
    this.list.items = rows;
    this.list.draw(true);
  }

  fold(s) { if (!this.closed.delete(s.id)) this.closed.add(s.id); this.arrange(); }

  place(offset) { return Math.max(0, Math.min(100, (offset - this.from) / this.width * 100)); }

  drawRow(e, r) {
    const name = el("span", { className: "label" });
    name.style.paddingLeft = Math.min(r.depth, 24) * 14 + "px";
    const lane = el("span", { className: "lane" });
    const point = (offset, className, title) => { const p = el("span", { className: "point " + className, title }); p.style.left = this.place(offset) + "%"; lane.append(p); };
    if (r.log) {
      e.classList.add("log", levelClass(r.log.severity));
      name.append(el("span", { className: "fold" }), levelChip(r.log.severity), logText(r.log));
      point(r.log.offset, "of-log", took(r.log.offset));
      e.replaceChildren(name, el("span", { className: "took" }), lane);
      return;
    }
    const s = r.span, failed = s.status === "error";
    if (failed) e.classList.add("bad");
    name.append(s.children.length ? button(this.closed.has(s.id) ? "▸" : "▾", null, { className: "fold", tabIndex: -1, "aria-label": this.closed.has(s.id) ? "Show its spans" : "Hide its spans" }) : el("span", { className: "fold" }),
      serviceTag(s.service), el("span", { className: "text", textContent: clean(s.name) || "(no name)", title: clean(s.name) }));
    const from = this.place(s.offset_ns), to = this.place(s.end);
    const bar = el("span", { className: "span" + (this.critical.has(s) ? " critical" : "") });
    bar.style.cssText = `left:${from}%;width:max(3px,${to - from}%);background:${colourOf(s.service)}`;
    lane.append(bar);
    for (const v of s.events) point(Number(BigInt(String(v.time_ns)) - this.start), "of-event", clean(v.name));
    e.replaceChildren(name, el("span", { className: "took", textContent: (failed ? "⚠ " : "") + took(s.duration_ns) }), lane);
  }

  pickSpan(s) {
    choose(null, null, false);
    this.chosenSpan = s.id;
    active = this;
    this.list.draw();
    showDetails([
      el("header", {}, dot(s.service), el("b", { textContent: clean(s.name) || "(no name)" }), closeButton()),
      s.status === "error" && el("pre", { className: "problem", textContent: clean(s.message || "This span failed without a message") }),
      el("div", { className: "actions" },
        s.children.length > 0 && button("Focus on this", () => { this.focus = s; this.arrange(); this.list.root.scrollTop = 0; }),
        s.logs.length > 0 && button("Its logs", () => openPane(this, "logs", "span:" + s.id, false)),
        copyButton("Copy as JSON", JSON.stringify({ ...s, trace_id: this.id, children: undefined, logs: undefined, end: undefined }, (_, v) => v instanceof Big ? (JSON.rawJSON ? JSON.rawJSON(v.text) : v.text) : v, 2))),
      ...table("Span", { service: s.service, kind: s.kind || "unspecified", started: "+" + took(s.offset_ns), took: `${took(s.duration_ns)}, ${(s.duration_ns / Math.max(1, ...this.roots.map(r => r.duration_ns)) * 100).toFixed(1)}% of the trace`, library: s.scope, id: s.id, parent: s.parent || "" }),
      ...table("Attributes", s.attributes),
      ...s.events.flatMap(v => table(`Event at +${took(BigInt(String(v.time_ns)) - this.start)}: ${clean(v.name)}`, v.attributes, null, true)),
      ...(s.links.length ? [el("h3", { textContent: "Links" }), ...s.links.map(l => button(`Trace ${l.trace_id}`, () => openPane(this, "trace", `${l.trace_id}:${l.span_id}`, false)))] : []),
      s.cut && el("p", { textContent: "This trace is so large that the attributes of this span were left out." }),
    ]);
  }
}

/** The spans that decided how long the trace took: from the end backwards, always the one that finished last. */
function criticalPath(roots) {
  const path = new Set(), todo = [];
  const last = roots.reduce((a, s) => !a || s.end > a.end ? s : a, null);
  if (last) todo.push(last);
  while (todo.length) {
    const s = todo.pop();
    if (path.has(s)) continue;
    path.add(s);
    let until = s.end;
    for (const c of [...s.children].sort((a, b) => b.end - a.end)) {
      if (c.offset_ns >= until || c.end <= s.offset_ns) continue;
      if (c.end <= until || until === s.end) { todo.push(c); until = c.offset_ns; }
    }
  }
  return path;
}
