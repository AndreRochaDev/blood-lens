// Puts the page together: panes, services, details, the live stream and the address.
"use strict";

const KINDS = { logs: LogPane, traces: TracesPane, trace: TracePane, metrics: MetricsPane, metric: MetricPane };
const MAX_PANES = 4;
let panes = [], active = null, services = [], info = { receiver: "http://127.0.0.1:4318" };

// --- Panes ---

function kindButtons(pane) {
  const to = (kind, name) => button(name, () => {
    if (pane.kind === kind) return;
    // What all lists understand goes along.
    const service = serviceIn(pane.query);
    openPane(pane, kind, service ? "service:" + quote(service) : "", false);
  }, { "aria-pressed": pane.kind === kind });
  return el("span", { className: "group" }, to("logs", "Logs"), to("traces", "Traces"), to("metrics", "Metrics"));
}

const closePane = pane => button("×", () => {
  if (panes.length < 2) return;
  choose(null);
  panes.splice(panes.indexOf(pane), 1);
  if (active === pane) active = panes[0];
  pane.asking?.abort();
  arrange();
}, { className: "close", title: "Close this pane", "aria-label": "Close this pane" });

/** Shows something else in place of `pane`, or beside it. */
function openPane(pane, kind, address, beside) {
  choose(null);
  const next = new KINDS[kind](address);
  if (beside && panes.length < MAX_PANES) panes.splice(panes.indexOf(pane) + 1, 0, next);
  else { panes[panes.indexOf(pane)] = next; pane.asking?.abort(); }
  active = next;
  arrange();
  next.load().then(connect);
}

function arrange(remember = true) {
  $("panes").replaceChildren(...panes.map(p => p.root));
  document.body.classList.toggle("split", panes.length > 1);
  $("split").disabled = panes.length >= MAX_PANES;
  $("sync").hidden = panes.filter(p => p.kind === "logs").length < 2;
  if (remember) { saveAddress(true); connect(); }
  drawServices();
}

let syncing = false;
/** Scrolls the other logs to the time that `pane` shows, if that is wanted. */
function syncTime(pane) {
  if ($("sync").hidden || $("sync").getAttribute("aria-pressed") !== "true" || syncing) return;
  const time = pane.middle();
  if (!time) return;
  syncing = true;
  for (const p of panes) if (p !== pane && p.kind === "logs") { p.follow = false; p.goTo(time); }
  // Scrolling tells about itself in the next frame.
  requestAnimationFrame(() => requestAnimationFrame(() => { syncing = false; }));
}

function setRange(to) {
  range = to;
  drawRange();
  saveAddress(true);
  choose(null);
  start();
}

function drawRange() {
  const custom = $("time").querySelector("[value=range]");
  custom.hidden = !range?.to;
  if (range?.to) { const [a, b] = [new Date(range.from), new Date(range.to)]; custom.textContent = `${dayBefore(a)}${seconds(a)} – ${dayBefore(b)}${seconds(b)}`; }
  $("time").value = !range ? "" : range.to ? "range" : String(range.minutes);
}

// --- Details ---

let detailsOf = 0;

function showDetails(content) {
  $("details").replaceChildren(...content.filter(Boolean));
  $("details").hidden = false;
  $("details").scrollTop = 0;
}

const closeButton = () => button("Close", () => choose(null), { title: "Escape" });

/** Opens the details of a log, or closes them. An open log stays put while new ones arrive. */
async function choose(pane, row, close = true) {
  detailsOf = pane ? row.id : 0;
  for (const p of panes) { p.chosen = p === pane ? row.id : /^(traces|metrics)$/.test(p.kind) ? p.chosen : 0; p.chosenSpan = null; p.list.draw(); }
  if (!pane) {
    if (close) $("details").hidden = true;
    for (const p of panes) if (p.kind === "logs") p.scrolled();
    return;
  }
  pane.follow = false;
  active = pane;
  try {
    const { text, data } = await ask("logs/" + row.id);
    if (detailsOf === row.id) showDetails(logDetails(pane, data, text));
  } catch (e) {
    if (detailsOf === row.id) showDetails([el("header", {}, el("span", { textContent: why(e) }), closeButton())]);
  }
}

/** Buttons that add `term` to the search. */
function pickers(pane, term) {
  if (pane?.kind !== "logs") return el("span");
  const pick = (sign, name, t) => button(sign, () => pane.search(add(pane.query, t)), { title: name, "aria-label": `${name}: ${term}` });
  return el("span", { className: "pick" }, pick("+", "Only logs with this", term), pick("−", "Hide logs with this", "-" + term));
}

function table(title, attributes, pane, always = false) {
  const entries = Object.entries(attributes).filter(([, v]) => pane || v !== "");
  if (!entries.length && !always) return [];
  return [el("h3", { textContent: title }), el("dl", {}, ...entries.map(([k, v]) => el("div", {}, el("dt", { textContent: clean(k) }), el("dd", { textContent: show(v) }),
    (typeof v !== "object" || v instanceof Big) && String(v) !== "" ? pickers(pane, `@${quoteKey(k)}:${quote(String(v))}`) : el("span"))))];
}

function logDetails(pane, d, text) {
  const l = d.log, when = new Date(l.time);
  const fact = (name, value, term) => value && el("div", {}, el("dt", { textContent: name }), el("dd", { textContent: value }), pickers(pane, term));
  const trace = l.trace_id && `${l.trace_id}:${l.span_id || ""}`;
  return [
    el("header", {}, levelChip(l.severity), el("time", { textContent: `${day(when)} ${clock(when)}`, dateTime: l.time, title: l.time }), closeButton()),
    el("pre", { textContent: clean(l.body), tabIndex: 0 }),
    el("div", { className: "actions" },
      trace && pane.kind !== "trace" && button("Open trace", () => openPane(pane, "trace", trace, false)),
      trace && pane.kind !== "trace" && panes.length < MAX_PANES && button("Open trace beside", () => openPane(pane, "trace", trace, true)),
      copyButton("Copy message", l.body), copyButton("Copy as JSON", text)),
    el("h3", { textContent: "Origin" }),
    el("dl", {}, fact("service", clean(l.service), "service:" + quote(l.service)), fact("trace", l.trace_id, "trace:" + l.trace_id), fact("span", l.span_id, "span:" + l.span_id)),
    ...table("Attributes", l.attributes, pane),
    ...table("Resource", d.resource, null),
  ];
}

// --- Services ---

const rates = new Map(); // by service: how much arrived in each of the last seconds
const RATE_POINTS = 40;

function sparkline(service) {
  const points = rates.get(service)?.points || [], highest = Math.max(1, ...points);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  svg.setAttribute("viewBox", `0 0 ${RATE_POINTS - 1} 14`);
  svg.setAttribute("aria-hidden", "true");
  line.setAttribute("points", points.map((n, i) => `${RATE_POINTS - points.length + i},${13 - n / highest * 12}`).join(" "));
  svg.append(line);
  return svg;
}

function drawServices() {
  if (!active) return;
  const chosen = serviceIn(active.query)?.toLowerCase();
  $("find-service").hidden = services.length < 8;
  const letters = [...$("find-service").value.toLowerCase().replace(/\s/g, "")];
  // The letters in this order, with anything in between.
  const fits = name => { let at = -1; return letters.every(c => (at = name.toLowerCase().indexOf(c, at + 1)) >= 0); };
  const item = (name, pressed, lead, line, n, errors, query) => el("li", {}, el("button", { type: "button", "aria-pressed": pressed, onclick: () => active.search(query()) },
    lead, el("span", { className: "name", textContent: clean(name), title: clean(name) }), line,
    errors ? el("span", { className: "errors", textContent: compact(errors), title: count(errors, "error") }) : el("span"),
    el("span", { className: "count", textContent: compact(n), title: `${count(n, "record")}: logs and spans` })));
  const at = [...$("services").children].indexOf(document.activeElement?.closest("#services li"));
  $("services").replaceChildren(
    item("All services", !chosen, el("span"), el("span"), services.reduce((n, s) => n + s.logs + s.spans, 0), 0, () => drop(active.query, SERVICE)),
    ...services.filter(s => fits(s.service)).map(s => {
      const on = chosen === s.service.toLowerCase();
      return item(s.service, on, dot(s.service), sparkline(s.service), s.logs + s.spans, s.error_logs + s.error_spans,
        () => { const rest = drop(active.query, SERVICE); return on ? rest : add(rest, "service:" + quote(s.service)); });
    }));
  if (at >= 0) $("services").children[at]?.firstChild.focus();
}

function takeServices(list) {
  const first = !services.length && list.length > 0;
  services = list;
  for (const s of list) {
    ranks.set(s.service, s.rank);
    const n = s.logs + s.spans, r = rates.get(s.service);
    if (r) r.now = n; else rates.set(s.service, { now: n, before: n, points: [] });
  }
  drawServices();
  for (const p of panes) { p.renew?.(); if (first) p.draw?.(true); }
}

setInterval(() => {
  let moved = false;
  for (const r of rates.values()) {
    r.points.push(r.now - r.before);
    if (r.points.length > RATE_POINTS) r.points.shift();
    r.before = r.now;
    moved ||= r.points.some(n => n);
  }
  if (moved && !document.hidden) drawServices();
}, 2000);

// Metrics arrive now and then, and a chart of the last minutes moves on without them too.
setInterval(() => { if (!document.hidden && !range?.to) for (const p of panes) p.tick?.(); }, 5000);

// --- The live stream ---

let stream = null, state = "lost";

/** Follows every pane over one connection, since a browser opens only six to one address. */
function connect() {
  stream?.close();
  stream = null;
  const logs = panes.filter(p => p.kind === "logs");
  if (logs.some(p => !p.cursor)) return drawStatus();
  const url = new URL("/api/v1/stream/logs", location.origin);
  for (const p of logs) url.searchParams.append("q", p.query);
  if (range?.to) for (const [k, v] of Object.entries(rangeParams())) url.searchParams.set(k, v);
  if (logs.length) url.searchParams.set("after", logs.reduce((a, p) => idOf(p.cursor) < idOf(a) ? p.cursor : a, logs[0].cursor));
  const s = stream = new EventSource(url);
  s.onopen = () => { state = "live"; drawStatus(); };
  s.onerror = () => {
    state = "lost";
    drawStatus();
    // The browser retries by itself, except after an answer that was not a stream.
    if (s.readyState === EventSource.CLOSED) setTimeout(() => { if (stream === s) connect(); }, 3000);
  };
  const works = () => { if (state === "stuck") { state = "live"; drawStatus(); } };
  s.addEventListener("logs", e => { works(); const d = parse(e.data); logs.forEach((p, i) => p.take(d.panes[i], e.lastEventId)); });
  s.addEventListener("services", e => { works(); takeServices(parse(e.data)); });
  // Another run of blood-lens, with a database of its own.
  s.addEventListener("reset", () => { if (logs.length) { choose(null); start(); } });
  s.addEventListener("stuck", () => { state = "stuck"; drawStatus(); });
  s.addEventListener("parked", () => { s.close(); state = "parked"; drawStatus(); });
}

function drawStatus() {
  if (info.saved && state === "live") {
    $("status").textContent = "Saved: " + clean(info.saved);
    $("status").className = "";
    return;
  }
  const paused = panes.some(p => p.kind === "logs" && !p.follow);
  const e = $("status");
  const text = state === "live" ? (paused ? "Paused" : "Live") : state === "parked" ? "Too many tabs are open. Follow here instead" : state === "stuck" ? "New logs cannot be read" : "Not connected. Is blood-lens running?";
  if (e.textContent !== text) e.textContent = text;
  e.className = state === "live" ? (paused ? "" : "live") : state === "parked" ? "parked" : "lost";
}

// --- The address, so that a view can be bookmarked and shared ---

function saveAddress(remember) {
  const url = new URL(location.pathname, location.origin);
  for (const p of panes) if (panes.length > 1 || p.kind !== "logs" || p.address) url.searchParams.append(p.kind, p.address);
  if (range?.to) { url.searchParams.set("from", range.from); url.searchParams.set("to", range.to); }
  else if (range) url.searchParams.set("minutes", range.minutes);
  if (url.href !== location.href) history[remember ? "pushState" : "replaceState"](null, "", url);
}

function readAddress() {
  const params = [...new URL(location).searchParams];
  const { from, to, minutes } = Object.fromEntries(params);
  range = Number(to) > Number(from) ? { from: Number(from), to: Number(to) } : Number(minutes) > 0 ? { minutes: Number(minutes) } : null;
  drawRange();
  const wanted = params.filter(([k]) => Object.hasOwn(KINDS, k)).slice(0, MAX_PANES);
  for (const p of panes) p.asking?.abort();
  panes = (wanted.length ? wanted : [["logs", ""]]).map(([kind, address]) => new KINDS[kind](address));
  active = panes[0];
  arrange(false);
}

async function start() {
  await Promise.all(panes.map(p => p.load()));
  const waiting = panes.filter(p => p.kind === "logs" && !p.cursor);
  if (!waiting.length) return connect();
  drawStatus();
  // A bad search waits to be corrected. Without an answer, try again.
  if (waiting.some(p => !p.refused)) setTimeout(start, 3000);
}

async function open() {
  try { const [a, b] = await Promise.all([ask("info"), ask("services")]); info = a.data; takeServices(b.data); } catch {}
  if (info.saved) {
    $("save").hidden = true;
    // Nothing in a file is from the last minutes.
    for (const o of [...$("time").options]) if (Number(o.value) > 0) o.remove();
    document.title = clean(info.saved) + " · blood-lens";
  }
  readAddress();
  start();
}

$("save").addEventListener("click", async () => {
  const e = $("save");
  e.disabled = true;
  e.textContent = "Saving…";
  try {
    const answer = await fetch("/api/v1/snapshot");
    if (!answer.ok) throw new Error((await answer.json()).error);
    const now = new Date(), link = el("a", { href: URL.createObjectURL(await answer.blob()), download: `blood-lens-${day(now)}-${clock(now).slice(0, 8).replaceAll(":", "")}.sqlite` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  } catch (error) {
    showDetails([el("header", {}, el("span", { textContent: "This session cannot be saved: " + error.message }), closeButton())]);
  }
  e.disabled = false;
  e.textContent = "Save";
});
$("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});
$("time").addEventListener("change", () => setRange($("time").value ? { minutes: Number($("time").value) } : null));
$("split").addEventListener("click", () => openPane(active, { trace: "logs", metric: "metrics" }[active.kind] || active.kind, "", true));
$("sync").addEventListener("click", () => { $("sync").setAttribute("aria-pressed", $("sync").getAttribute("aria-pressed") !== "true"); });
$("find-service").addEventListener("input", drawServices);
$("status").addEventListener("click", () => { if (state !== "live") start(); else if (active.kind === "logs") active.goLive(); });
for (const type of ["focusin", "pointerdown"]) $("panes").addEventListener(type, e => {
  const pane = panes.find(p => p.root.contains(e.target));
  if (pane && pane !== active) { active = pane; drawServices(); }
});
addEventListener("popstate", () => { choose(null); readAddress(); start(); });
addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("details").hidden) { choose(null); active.list.root.focus(); }
  else if (e.key === "/" && active.input && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); active.input.select(); }
});
open();
