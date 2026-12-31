// The page of blood-lens: what every part of it uses. Everything shown was written by other
// programs, so text only ever enters the document as text, never as HTML.
"use strict";

// Before the first paint, so that the page does not flash in the wrong colours.
try { const t = localStorage.getItem("theme"); if (t) document.documentElement.dataset.theme = t; } catch {}

const $ = id => document.getElementById(id);

function el(tag, props, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "role") e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return e;
}
const button = (text, onclick, props) => el("button", { type: "button", textContent: text, onclick, ...props });

// JavaScript rounds integers beyond 2^53, which IDs often are. Keep those as they were written.
class Big { constructor(text) { this.text = text; } toString() { return this.text; } }
const parse = text => JSON.parse(text, (_, v, c) =>
  typeof v === "number" && !Number.isSafeInteger(v) && c && /^-?\d+$/.test(c.source) ? new Big(c.source) : v);

// Control characters and marks that reorder text can make a line read as something it is not.
const clean = text => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "\ufffd");

const show = v => typeof v === "string" ? clean(v) : v instanceof Big ? v.text : v !== null && typeof v === "object"
  ? "[" + Object.values(v).map(show).join(", ") + "]" : String(v);

class Refused extends Error {}
const why = e => e instanceof Refused ? e.message : "blood-lens does not answer";

async function ask(path, params, signal) {
  const url = new URL("/api/v1/" + path, location.origin);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== "" && v !== false) url.searchParams.set(k, v);
  const answer = await fetch(url, { signal });
  const text = await answer.text();
  if (!answer.ok) { let e; try { e = JSON.parse(text).error; } catch {} throw new Refused(e || text); }
  return { text, data: parse(text) };
}

// --- Times and numbers ---

const two = n => String(n).padStart(2, "0");
const seconds = d => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
const clock = d => `${seconds(d)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
const day = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const dayBefore = d => day(d) === day(new Date()) ? "" : day(d) + " ";
const compact = n => n < 10000 ? String(n) : Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const count = (n, one, many = one + "s") => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
// A request that failed often has both an error log and a failed span, and is still one failure.
const failures = t => Math.max(t.error_logs, t.error_spans);

function took(ns) {
  ns = Number(ns);
  const [n, unit] = ns < 1e3 ? [ns, "ns"] : ns < 1e6 ? [ns / 1e3, "µs"] : ns < 1e9 ? [ns / 1e6, "ms"] : [ns / 1e9, "s"];
  return (n >= 100 || unit === "ns" ? Math.round(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + " " + unit;
}

const levelClass = s => s === "ERROR" || s === "FATAL" ? "bad" : s === "WARN" ? "warn" : "quiet";
const levelChip = s => el("span", { className: "level " + levelClass(s), textContent: s });

// --- Services ---

// Each service has a colour of its own, by the order in which blood-lens first saw it. There are
// eight; more would look alike.
const ranks = new Map();
function colourOf(service) {
  if (!ranks.has(service)) ranks.set(service, ranks.size);
  const n = ranks.get(service);
  return n < 8 ? `var(--s${n + 1})` : "var(--calm)";
}
function dot(service) {
  const d = el("span", { className: "dot" });
  d.style.background = colourOf(service);
  return d;
}
const serviceTag = service => el("span", { className: "service" }, dot(service), el("span", { textContent: clean(service), title: clean(service) }));

// --- Editing a search ---

const escaped = v => '"' + v.replace(/[\\"]/g, "\\$&") + '"';
const quote = v => /^[^\s()"]+$/.test(v) ? v : escaped(v);
const quoteKey = k => /^[^\s():=!<>"]+$/.test(k) ? k : escaped(k);
const VALUE = String.raw`(?:"(?:\\.|[^"\\])*"|[^\s()]+)`;
const SERVICE = new RegExp(String.raw`(^|\s)service[:=](${VALUE})(?=\s|$)`, "i");
const LEVEL = /(^|\s)level(?:[<>!]?=|[<>:])[a-z0-9]+(?=\s|$)/i;

function add(query, term) {
  const q = query.trim();
  if (!q) return term;
  // Beside an OR the new term would belong to one side only.
  return (/(^|[\s)])OR([\s(]|$)/.test(q) ? `(${q})` : q) + " " + term;
}
const drop = (query, pattern) => query.replace(pattern, "$1").replace(/\s+/g, " ").trim();
const unquoted = v => v[0] === '"' ? v.slice(1, -1).replace(/\\(["\\])/g, "$1") : v;
const serviceIn = query => { const m = SERVICE.exec(query); return m ? unquoted(m[2]) : null; };

/** A pattern for the plain words and phrases of a search, to mark them in the text. */
function marker(query) {
  const words = [];
  const bare = query.replace(/(^|[\s(])[-!]\S+/g, " ").replace(new RegExp(String.raw`(?:@${VALUE}|\b(?:level|service|trace|span)(?:[<>!]?=|[<>:])${VALUE})`, "gi"), " ");
  for (const m of bare.matchAll(/"((?:\\.|[^"\\])*)"|[^\s()"]+/g)) {
    const w = m[1] ?? m[0];
    if (w && !/^(AND|OR|NOT)$/.test(w) && !/^\/.*\/i?$/.test(w)) words.push(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  }
  return words.length ? new RegExp(`(${words.join("|")})`, "gi") : null;
}

// --- The time range, which all panes share ---

/** `null` for everything, `{ minutes }` up to now, or `{ from, to }` in milliseconds. */
let range = null;
const rangeParams = () => !range ? {} : range.minutes ? { since_ms: Date.now() - range.minutes * 60000 } : { since_ms: range.from, until_ms: range.to - 1 };

// --- A long list of rows, of which only those in view exist as elements ---

class List {
  constructor(label, height, drawRow) {
    this.height = height;
    this.drawRow = drawRow;
    this.items = [];
    this.elements = [];
    this.isChosen = () => false;
    this.rows = el("div", { className: "rows" });
    this.sizer = el("div");
    this.root = el("div", { className: "scroll", tabIndex: 0, role: "listbox", "aria-label": label }, this.sizer, this.rows);
    this.root.style.setProperty("--row", height + "px");
    this.root.addEventListener("scroll", () => { this.onscroll?.(); this.draw(); }, { passive: true });
    // The list moves while logs stream in. What counts is the row under the pointer when it went down.
    this.root.addEventListener("pointerdown", e => { this.pressed = e.target.closest(".row")?.item; });
    this.root.addEventListener("click", e => {
      const item = this.pressed ?? e.target.closest(".row")?.item;
      this.pressed = null;
      if (item && getSelection().isCollapsed) this.onpick(item, e);
    });
    this.root.addEventListener("keydown", e => this.key(e));
    new ResizeObserver(() => { this.onresize?.(); this.draw(); }).observe(this.root);
  }

  size() { this.sizer.style.height = this.items.length * this.height + "px"; }

  draw(afresh = false) {
    if (afresh) for (const e of this.elements) e.item = null;
    this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.drawNow(); });
  }

  drawNow() {
    const s = this.root;
    this.size();
    const first = Math.max(0, Math.floor(s.scrollTop / this.height) - 5);
    const shown = Math.max(0, Math.min(this.items.length - first, Math.ceil(s.clientHeight / this.height) + 10));
    while (this.elements.length < shown) { const e = el("div", { role: "option" }); this.elements.push(e); this.rows.append(e); }
    this.rows.style.transform = `translateY(${first * this.height}px)`;
    this.elements.forEach((e, i) => {
      e.hidden = i >= shown;
      if (e.hidden) return;
      const item = this.items[first + i];
      e.setAttribute("aria-selected", this.isChosen(item));
      if (e.item === item) return;
      e.item = item;
      e.className = "row";
      this.drawRow(e, item);
    });
  }

  reveal(at) {
    const s = this.root, top = at * this.height;
    this.size();
    if (top < s.scrollTop) s.scrollTop = top;
    else if (top + this.height > s.scrollTop + s.clientHeight) s.scrollTop = top + this.height - s.clientHeight;
  }

  key(e) {
    const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[e.key];
    if (e.key === "End" && this.onend) { e.preventDefault(); this.onend(); return; }
    if (!step || e.ctrlKey || e.metaKey || e.altKey || e.target !== this.root) return;
    e.preventDefault();
    let at = this.items.findIndex(i => this.isChosen(i));
    if (at < 0) at = this.onend ? this.items.length - (step < 0 ? 0 : 1) : -1;
    do at += step; while (this.items[at]?.gap);
    if (!this.items[at]) return;
    this.reveal(at);
    this.onpick(this.items[at], e, true);
  }
}

// --- Small things ---

function copyButton(name, text) {
  const b = button(name, async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { b.textContent = "Cannot copy"; }
    setTimeout(() => { b.textContent = name; }, 1500);
  });
  return b;
}

/** Shows `lines` beside the pointer or an element. The first line is the strong one. */
function showTip(lines, x, y) {
  const tip = $("tip");
  tip.replaceChildren(...lines);
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  tip.style.left = Math.max(4, Math.min(x - box.width / 2, innerWidth - box.width - 4)) + "px";
  tip.style.top = (y + box.height + 16 > innerHeight ? y - box.height - 12 : y + 14) + "px";
}
const hideTip = () => { $("tip").hidden = true; };
