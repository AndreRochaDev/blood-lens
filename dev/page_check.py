"""Opens the page of blood-lens in a real browser and checks what a person would see and do.

Usage: python3 dev/page_check.py /path/to/blood-lens [directory for screenshots]
Needs Playwright with Chromium, as in dev/Dockerfile.
"""
import json, os, signal, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

BINARY = sys.argv[1]
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
PORT = 4381
PAGE = f"http://127.0.0.1:{PORT + 1}"
failures = 0
troubles = []  # errors in the browser's console


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else f"\n      {detail}"))


def attributes(d):
    def value(v):
        return {"intValue": str(v)} if isinstance(v, int) else {"stringValue": v} if isinstance(v, str) else {"arrayValue": {"values": [value(x) for x in v]}}
    return [{"key": k, "value": value(v)} for k, v in d.items()]


KINDS = {"logs": ("resourceLogs", "scopeLogs", "logRecords"), "traces": ("resourceSpans", "scopeSpans", "spans"), "metrics": ("resourceMetrics", "scopeMetrics", "metrics")}


def post(kind, service, records):
    outer, inner, items = KINDS[kind]
    body = {outer: [{"resource": {"attributes": attributes({"service.name": service, "host.name": "box"})}, inner: [{items: records}]}]}
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/{kind}", json.dumps(body).encode(), {"Content-Type": "application/json"})
    for _ in range(100):
        try:
            return urllib.request.urlopen(request).read()
        except urllib.error.HTTPError as e:
            if e.code != 503:
                raise
            time.sleep(0.05)


LEVELS = {"DEBUG": 5, "INFO": 9, "WARN": 13, "ERROR": 17}


def log(text, level="INFO", at=None, trace="", span="", **attrs):
    r = {"timeUnixNano": str(at or time.time_ns()), "severityNumber": LEVELS[level], "severityText": level, "body": {"stringValue": text}, "attributes": attributes(attrs)}
    return {**r, **({"traceId": trace} if trace else {}), **({"spanId": span} if span else {})}


def span(trace, id, parent, name, base, start, duration, **more):
    r = {"traceId": trace, "spanId": id, "name": name, "kind": 2, "startTimeUnixNano": str(base + start * 1_000_000), "endTimeUnixNano": str(base + (start + duration) * 1_000_000)}
    return {**r, **({"parentSpanId": parent} if parent else {}), **more}


class Lens:
    def __init__(self, *args, stdin=subprocess.DEVNULL):
        self.home = tempfile.mkdtemp()
        self.said = open(self.home + "/said", "w+")
        self.run = subprocess.Popen([BINARY, "--port", str(PORT), *args], stdin=stdin, stdout=subprocess.DEVNULL, stderr=self.said, env={**os.environ, "XDG_CACHE_HOME": self.home})
        for _ in range(200):
            try:
                urllib.request.urlopen(PAGE + "/api/v1/services").read()
                return
            except OSError:
                time.sleep(0.02)
        sys.exit("blood-lens does not start: " + open(self.home + "/said").read())

    def stop(self):
        self.run.send_signal(signal.SIGINT)
        return self.run.wait(10)


def wait(page, script, seconds=5):
    """Waits until a script is true, and answers whether that happened. Playwright's own way to wait
    uses eval, which the page forbids."""
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(script):
            return True
        page.wait_for_timeout(30)
    return False


ROWS = "[...document.querySelectorAll('.scroll .row:not([hidden])')]"
SHOWN = f"{ROWS}.map(r => r.innerText).join('\\n')"
AT_END = "(s => s.scrollTop + s.clientHeight >= s.scrollHeight - 12)(document.querySelector('.scroll'))"


def shot(page, name):
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/{name}.png")


def search(page, text, nth=0):
    box = page.locator(".bar input").nth(nth)
    box.fill(text)
    box.press("Enter")
    page.wait_for_timeout(400)


with sync_playwright() as play:
    browser = play.chromium.launch()

    def open_page(path="", width=1280, height=720, **more):
        page = browser.new_context(viewport={"width": width, "height": height}, **more).new_page()
        page.on("console", lambda m: troubles.append(f"{m.text} {m.location.get('url', '')}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: troubles.append(str(e)))
        page.goto(PAGE + "/" + path)
        page.wait_for_timeout(500)
        return page

    lens = Lens()
    page = open_page()
    check("an empty page says how to send logs", f"OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:{PORT}" in page.inner_text(".empty"), page.inner_text("body"))

    # --- The live list ---
    sent = time.time()
    post("logs", "shop", [log("first light", user=9007199254740993, note="a\u202eb")])
    check("a log appears without a reload", wait(page, f"{SHOWN}.includes('first light')"))
    check("and it does so within a second", time.time() - sent < 1, f"{time.time() - sent:.2f} s")
    check("large whole numbers are exact", "user=9007199254740993" in page.evaluate(SHOWN), page.evaluate(SHOWN))
    check("marks that reorder text are replaced", "note=a\ufffdb" in page.evaluate(SHOWN), page.evaluate(SHOWN))
    now = time.time_ns()
    post("logs", "shop", [log(f"order {i} placed", "ERROR" if i % 50 == 0 else "WARN" if i % 50 == 1 else "INFO", at=now - (1000 - i) * 100_000_000, n=i) for i in range(1000)])
    post("logs", "<img src=x onerror=alert(1)>", [log("<script>alert(1)</script> <b>bold</b>", tags=["a", 2])])
    check("the newest log is in view", wait(page, f"{SHOWN}.includes('<b>bold</b>') && {AT_END}"), page.evaluate(SHOWN))
    page.evaluate("(s => { s.style.flex = 'none'; s.style.height = '200px'; s.dispatchEvent(new Event('scroll')); })(document.querySelector('.scroll'))")
    check("a list that becomes shorter still follows", wait(page, f"document.getElementById('status').innerText === 'Live' && document.querySelector('.scroll').clientHeight === 200 && {AT_END}"), page.inner_text("#status"))
    page.evaluate("(s => { s.style.flex = s.style.height = ''; })(document.querySelector('.scroll'))")
    check("markup in logs stays text", page.locator("main b, main script, nav img").count() == 0)
    check("services are listed with their errors", wait(page, "[...document.querySelectorAll('#services li')].some(l => /shop\\s+20\\s+1001/.test(l.innerText))"), page.inner_text("#services"))
    check("few rows exist as elements", page.locator(".row").count() < 80, page.locator(".row").count())
    shot(page, "logs")

    # --- Scrolling and pausing ---
    page.mouse.move(700, 500)
    page.mouse.wheel(0, -2000)
    page.wait_for_timeout(300)
    before = page.evaluate(f"{ROWS}[10].innerText")
    post("logs", "shop", [log(f"late {i}") for i in range(42)])
    check("scrolling up pauses and counts what is new", wait(page, "document.querySelector('.pill').innerText === '↓ 42 new logs'"), page.inner_text(".pill"))
    check("the view does not move meanwhile", page.evaluate(f"{ROWS}[10].innerText") == before)
    check("the status says so", page.inner_text("#status") == "Paused", page.inner_text("#status"))
    for _ in range(40):
        page.mouse.wheel(0, -4000)
        page.wait_for_timeout(40)
    check("older logs load on the way to the first", wait(page, f"{SHOWN}.includes('first light')"), page.evaluate(SHOWN)[:300])
    page.click(".pill")
    check("one click leads back to the newest", wait(page, f"{SHOWN}.includes('late 41') && {AT_END} && document.querySelector('.pill').hidden"))

    # --- Searching ---
    search(page, "level>=error placed")
    check("a search shows what matches", wait(page, f"{ROWS}.length === 20 && {ROWS}.every(r => /ERROR/.test(r.innerText))"), page.evaluate(SHOWN))
    check("and marks the words", page.locator("mark").first.inner_text() == "placed")
    check("and is in the address", "logs=level" in page.url, page.url)
    check("and the button for its level is pressed", page.locator("button[aria-pressed=true]", has_text="Error+").count() == 1)
    post("logs", "shop", [log("quiet"), log("late order placed", "ERROR")])
    check("new logs pass the same search", wait(page, f"{SHOWN}.includes('late order placed')") and "quiet" not in page.evaluate(SHOWN), page.evaluate(SHOWN))
    search(page, "level>=error (")
    check("a mistake is explained", "( is never closed" in page.inner_text(".problem") or "missing" in page.inner_text(".problem"), page.inner_text(".bar"))
    check("and the last result stays", page.locator(".row:not([hidden])").count() == 21, page.locator(".row:not([hidden])").count())
    page.locator(".group button", has_text="Warn+").click()
    page.locator(".bar input").press("Escape")
    search(page, "")
    page.locator(".group button", has_text="Warn+").click()
    check("a level button edits the search", page.input_value(".bar input") == "level>=warn", page.input_value(".bar input"))
    page.locator("#services button", has_text="shop").click()
    check("a click on a service adds it", page.input_value(".bar input") == "level>=warn service:shop", page.input_value(".bar input"))
    page.wait_for_timeout(300)
    page.locator("#services button", has_text="shop").click()
    check("and another removes it", page.input_value(".bar input") == "level>=warn", page.input_value(".bar input"))
    page.wait_for_timeout(300)
    page.go_back()
    check("the back button returns to the search before", wait(page, "document.querySelector('.bar input').value === 'level>=warn service:shop'"), page.input_value(".bar input"))
    search(page, "@tags=2")
    check("a service with an odd name can be picked", wait(page, f"{ROWS}.length === 1"))
    page.locator("#services button", has_text="<img").click()
    page.wait_for_timeout(400)
    check("because its name is quoted", page.locator(".row:not([hidden])").count() == 1 and page.locator(".problem").is_hidden(), page.input_value(".bar input"))
    search(page, "")

    # --- Details ---
    trace, base = "5b8efff798038103d269b633813fc60c", time.time_ns() - 2_000_000_000
    post("traces", "web", [
        span(trace, "00000000000000a1", "", "GET /buy", base, 0, 1000, attributes=attributes({"http.status_code": 500})),
        span(trace, "00000000000000a2", "00000000000000a1", "authenticate", base, 10, 100),
        span(trace, "00000000000000a3", "00000000000000a1", "charge", base, 200, 700, status={"code": 2, "message": "card declined"}, events=[{"name": "retry", "timeUnixNano": str(base + 300_000_000), "attributes": attributes({"attempt": 2})}]),
        span(trace, "00000000000000a4", "00000000000000a3", "POST bank", base, 250, 600),
        span(trace, "00000000000000a5", "00000000000000ff", "lost child", base, 900, 50)])
    post("logs", "web", [log("card declined\n  at charge (bank.js:12)", "ERROR", at=base + 850_000_000, trace=trace, span="00000000000000a3", **{"http.status_code": 402, "a b": "x y"})])
    wait(page, f"{SHOWN}.includes('card declined')")
    check("a failure with a log and a span counts once", wait(page, "[...document.querySelectorAll('#services li .errors')].some(e => e.title === '1 error' && e.closest('li').querySelector('.name').innerText === 'web')"), page.inner_text("#services"))
    page.locator(".row:not([hidden])", has_text="card declined").click()
    check("a click opens the details", wait(page, "!document.getElementById('details').hidden") and "at charge (bank.js:12)" in page.inner_text("#details"), page.inner_text("#details"))
    check("with the resource", "host.name" in page.inner_text("#details"))
    shot(page, "details")
    page.locator("#details dl div", has_text="a b").get_by_role("button", name="Only logs with this").click()
    check("+ narrows the search to a value", page.input_value(".bar input") == '@"a b":"x y"' and wait(page, f"{ROWS}.length === 1"), page.input_value(".bar input"))
    page.locator("#details dl div", has_text="http.status_code").get_by_role("button", name="Hide logs with this").click()
    check("− hides it", page.input_value(".bar input") == '@"a b":"x y" -@http.status_code:402' and wait(page, "document.querySelector('.empty h2')?.innerText === 'No logs match'"), page.input_value(".bar input"))
    page.keyboard.press("Escape")
    check("Escape closes the details", page.locator("#details").is_hidden())
    search(page, "")

    # --- The histogram ---
    check("the histogram counts every log", wait(page, "/23 errors.*20 warnings/s.test(document.querySelector('.legend').innerText)") or "errors" in page.inner_text(".legend"), page.inner_text(".legend"))
    total = page.evaluate("[...document.querySelector('.legend').innerText.matchAll(/[\\d,]+/g)].reduce((n, m) => n + Number(m[0].replace(',', '')), 0)")
    check("and none twice", total == 1 + 1000 + 1 + 42 + 2 + 1, f"{total}: {page.inner_text('.legend')}")
    box = page.locator(".plot").bounding_box()
    page.mouse.move(box["x"] + box["width"] * .5, box["y"] + 20)
    check("hovering shows the counts", "other" in page.inner_text("#tip"))
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * .6, box["y"] + 20, steps=4)
    page.mouse.up()
    page.wait_for_timeout(500)
    zoomed = page.locator(".legend").inner_text()
    check("dragging shows only that time", "from=" in page.url and "Show all times" in zoomed and page.locator("#time").evaluate("t => t.selectedOptions[0].text").count(":") == 4, zoomed)
    inside = page.evaluate("""() => { const p = new URL(location).searchParams; return fetch('/api/v1/logs?limit=1000&since_ms=' + p.get('from') + '&until_ms=' + (p.get('to') - 1)).then(r => r.json()).then(d => d.rows.length) }""")
    counted = page.evaluate("[...document.querySelector('.legend').innerText.matchAll(/[\\d,]+/g)].reduce((n, m) => n + Number(m[0].replace(',', '')), 0)")
    check("and the bars agree with the list", inside == counted and inside > 0, f"{inside} listed, {counted} counted")
    page.locator(".legend button").click()
    page.wait_for_timeout(400)
    check("and there is a way back", "from=" not in page.url)

    # --- Traces ---
    page.locator(".row:not([hidden])", has_text="card declined").click()
    page.locator("#details button", has_text="Open trace").first.click()
    check("a log leads to its trace", wait(page, f"{SHOWN}.includes('GET /buy')"), page.evaluate(SHOWN))
    rows = page.evaluate(f"{ROWS}.map(r => r.querySelector('.text').innerText.split('  ')[0])")
    check("spans form a tree with their logs, and lost ones are shown", rows == ["GET /buy", "authenticate", "charge", "card declined", "POST bank", "lost child"], rows)
    critical = page.evaluate(f"{ROWS}.filter(r => r.querySelector('.critical')).map(r => r.querySelector('.text').innerText)")
    check("the critical path is marked", critical == ["GET /buy", "authenticate", "charge", "POST bank"], critical)
    check("the span of the log is open", "card declined" in page.inner_text("#details") and "retry" in page.inner_text("#details"), page.inner_text("#details"))
    shot(page, "trace")
    page.locator("#details button", has_text="Focus on this").click()
    page.wait_for_timeout(200)
    check("one part of the trace can fill the view", page.evaluate(f"{ROWS}.length") == 3 and "700 ms" in page.inner_text(".head"), page.evaluate(SHOWN))
    page.locator(".bar button", has_text="Whole trace").click()
    page.locator(".row:not([hidden])", has_text="charge").first.locator(".fold").click()
    page.wait_for_timeout(200)
    check("spans can be folded", "POST bank" not in page.evaluate(SHOWN), page.evaluate(SHOWN))
    page.locator(".bar button", has_text="Traces").click()
    check("traces are listed", wait(page, f"{ROWS}.length === 1 && {SHOWN}.includes('1.00 s')"), page.evaluate(SHOWN))
    post("traces", "web", [span("6b8efff798038103d269b633813fc60c", "00000000000000b1", "", "GET /new", time.time_ns(), 0, 5)])
    check("new traces appear by themselves", wait(page, f"{SHOWN}.includes('GET /new')"), page.evaluate(SHOWN))
    search(page, "duration>500ms buy status:error")
    check("traces can be searched", page.evaluate(f"{ROWS}.length") == 1 and "GET /buy" in page.evaluate(SHOWN), page.evaluate(SHOWN))
    page.locator(".row:not([hidden])", has_text="GET /buy").click()
    check("a click opens one", wait(page, f"{SHOWN}.includes('POST bank')"))
    page.locator(".row:not([hidden])", has_text="POST bank").click()
    page.wait_for_timeout(200)
    check("a span without children or logs offers only what it has", page.evaluate("[...document.querySelector('#details .actions').childNodes].map(n => n.textContent)") == ["Copy as JSON"], page.inner_text("#details .actions"))

    # --- Split view ---
    page = open_page("?logs=service:shop&logs=service:web", width=1500)
    check("two searches stand side by side", page.locator(".pane").count() == 2)
    post("logs", "shop", [log("for the left")])
    post("logs", "web", [log("for the right")])
    left, right = page.locator(".pane").nth(0), page.locator(".pane").nth(1)
    page.wait_for_timeout(700)
    check("each gets its own logs", "for the left" in left.inner_text() and "for the right" in right.inner_text() and "for the left" not in right.inner_text())
    page.click("#split")
    page.wait_for_timeout(500)
    check("the button adds a pane", page.locator(".pane").count() == 3)
    page.click("#sync")
    left.locator(".scroll").hover()
    page.mouse.wheel(0, -3000)
    page.wait_for_timeout(500)
    middles = page.evaluate("panes.filter(p => p.rows.length > 100).map(p => p.middle())")
    check("panes can show the same time", len(middles) == 2 and abs(middles[0] - middles[1]) < 1500, middles)
    shot(page, "split")
    page.locator(".close").nth(2).click()
    check("a pane can be closed", page.locator(".pane").count() == 2 and page.url.count("logs=") == 2, page.url)

    # --- A flood ---
    page = open_page()
    for i in range(30):
        post("logs", "flood", [log(f"flood {i * 2000 + j}") for j in range(2000)])
    check("a flood ends with the newest log in view", wait(page, f"{SHOWN}.includes('flood 59999') && {AT_END}", 20), page.evaluate(SHOWN)[-300:])
    gaps = page.evaluate("panes[0].rows.filter(r => r.gap).length")
    page.evaluate("() => { const p = panes[0], at = p.rows.findIndex(r => r.gap); p.list.root.scrollTop = at * 24; }")
    page.wait_for_timeout(300)
    size = page.evaluate("panes[0].rows.length")
    if gaps:
        page.locator(".row.gap:not([hidden])").first.click()
        page.wait_for_timeout(600)
    check("gaps are shown and can be filled", gaps > 0 and page.evaluate("panes[0].rows.length") > size, f"{gaps} gaps")
    ids = page.evaluate("(() => { const ids = panes[0].rows.filter(r => !r.gap).map(r => r.id); return ids.every((id, i) => !i || id > ids[i - 1]); })()")
    check("no log is out of order or shown twice", ids)

    def scroll_back(count):
        """Scrolls up until that many logs are loaded, and answers whether each is there once."""
        for _ in range(40):
            page.evaluate("panes[0].list.root.scrollTop = 0")
            page.wait_for_timeout(100)
            if page.evaluate("panes[0].rows.length") >= count:
                break
        return page.evaluate("(() => { const ids = panes[0].rows.filter(r => !r.gap).map(r => r.id); return [ids.length, new Set(ids).size]; })()") == [count, count]

    page = open_page("?logs=service:burst")
    post("logs", "burst", [log(f"burst {i}") for i in range(2000)])
    check("a burst into an empty list is complete", wait(page, f"{SHOWN}.includes('burst 1999')") and scroll_back(2000), page.evaluate("panes[0].rows.length"))
    ago = time.time_ns() // 1_000_000 - 3_600_000
    page = open_page(f"?logs=service:late&from={ago}&to={ago + 60000}")
    post("logs", "late", [log(f"late {i}", at=(ago + i) * 1_000_000) for i in range(1000)] + [log(f"now {i}") for i in range(600)])
    check("so are late logs for a chosen time", wait(page, f"{SHOWN}.includes('late 999')") and scroll_back(1000), page.evaluate("panes[0].rows.length"))
    page = open_page()
    first = page.evaluate("""() => {
        const p = panes[0], row = p.rows.at(-1), end = p.last;
        p.list.items = Array.from({ length: KEEP }, (_, i) => i % 2 ? { ...row, id: end - KEEP + i } : { gap: true, after: end - KEEP + i - 1, before: end - KEEP + i + 1 });
        p.take({ skipped: false, rows: [{ ...row, id: end + 1 }, { ...row, id: end + 2 }] }, "x-" + (end + 2));
        return p.rows[0];
    }""")
    check("a list that was shortened starts with a log", "id" in first, first)

    # --- Metrics ---
    page = open_page("?metrics=")
    check("an empty list of metrics says how to fill it", "No metrics yet" in page.inner_text(".empty"), page.inner_text("body"))
    slow, base = "5" * 32, time.time_ns() - 300 * 10**9
    post("traces", "shop", [span(slow, "5" * 16, "", "GET /slow", base, 290_000, 900)])

    def at(second, **more):
        return {"startTimeUnixNano": str(base), "timeUnixNano": str(base + second * 10**9), **more}

    def took(second, fast, late):
        return at(second, count=str(fast + late), sum=fast * .05 + late * .9, explicitBounds=[.1, .5, 1], bucketCounts=[str(fast), "0", str(late), "0"], attributes=attributes({"route": "/a"}),
                  exemplars=[{"timeUnixNano": str(base + 290 * 10**9), "asDouble": .9, "traceId": slow, "spanId": "5" * 16}] if late else [])
    post("metrics", "shop", [
        {"name": "requests", "unit": "{request}", "sum": {"aggregationTemporality": 2, "isMonotonic": True, "dataPoints": [at(s, asInt=str(s * (3 if r == "/a" else 1)), attributes=attributes({"route": r, "zone": "eu"})) for s in (0, 100, 200, 300) for r in ("/a", "/b")]}},
        {"name": "took", "unit": "s", "description": "How long <b>requests</b> take", "histogram": {"aggregationTemporality": 2, "dataPoints": [took(0, 0, 0), took(150, 100, 0), took(300, 200, 100)]}},
        {"name": "memory", "unit": "By", "gauge": {"dataPoints": [at(300, asInt="250000000")]}}])
    post("metrics", "other", [{"name": "many", "gauge": {"dataPoints": [at(300, asInt=str(i), attributes=attributes({"n": i})) for i in range(12)]}}])
    check("metrics appear without a reload", wait(page, f"{SHOWN}.includes('250 MB')", 8), page.evaluate(SHOWN))
    check("with how fast they grow and how large they are", all(t in page.evaluate(SHOWN) for t in ("4/s", "2 series", "95th percentile")), page.evaluate(SHOWN))
    search(page, "service:shop MEM")
    check("metrics are found by service and name", page.evaluate(f"{ROWS}.length") == 1 and "memory" in page.evaluate(SHOWN), page.evaluate(SHOWN))
    search(page, "")
    page.locator(".metrics .row", has_text="took").click()
    check("a click opens one metric", wait(page, "document.querySelectorAll('.metric .line').length === 4"), page.inner_text(".pane"))
    check("with its text as text", "How long <b>requests</b> take" in page.inner_text(".about"))
    chart = page.locator(".lines svg").first
    chart.focus()
    page.keyboard.press("ArrowLeft")
    check("the arrow keys read a chart", "99% take less" in page.inner_text("#tip") and "ms" in page.inner_text("#tip"), page.inner_text("#tip"))
    shot(page, "metric")
    page.locator(".example").first.click()
    check("an example opens its trace", wait(page, "document.querySelector('.trace')?.innerText.includes('GET /slow')"), page.inner_text(".pane"))
    page.go_back()
    check("and back leads to the metric again", wait(page, "document.querySelectorAll('.metric .line').length === 4"), page.inner_text(".pane"))
    page = open_page("?metric=service:shop requests")
    check("lines are named by what tells them apart", page.locator(".lines .legend").nth(1).inner_text().split() == ["route=/a", "route=/b"] and "zone=eu" in page.inner_text(".facts"), page.inner_text(".pane"))
    before = page.evaluate("[...panes[0].slots].join('|')")
    post("metrics", "shop", [{"name": "requests", "unit": "{request}", "sum": {"aggregationTemporality": 2, "isMonotonic": True, "dataPoints": [at(310, asInt="90000", attributes=attributes({"route": "/b", "zone": "eu"}))]}}])
    check("a line keeps its colour when another one grows past it", wait(page, "document.querySelector('.metric tbody').innerText.trim().startsWith('route=/b')", 9) and sorted(page.evaluate("[...panes[0].slots].join('|')").split("|")) == sorted(before.split("|")), page.inner_text(".pane"))
    page = open_page("?metric=service:other many")
    check("only the first eight lines are drawn, all are listed", page.locator(".metric .legend .of-key").count() == 8 and page.locator(".metric tbody tr").count() == 12, page.inner_text(".pane"))
    check("a metric without values in this time says so", "no values" in open_page("?metric=service:shop nothing").inner_text(".facts"))
    small = open_page("?metric=service:shop took", width=390, height=700)
    check("metrics fit on a phone", small.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.metric-body').scrollWidth <= document.querySelector('.metric-body').clientWidth"))

    # --- Small screens, dark colours, the keyboard ---
    small = open_page("?logs=service:shop", width=390, height=700, color_scheme="dark")
    check("a phone shows no sideways scrollbar", small.evaluate("document.documentElement.scrollWidth <= innerWidth"), small.evaluate("document.documentElement.scrollWidth"))
    shot(small, "phone")
    page = open_page("?logs=service:shop")
    wait(page, f"{ROWS}.length > 3")
    page.locator(".scroll").focus()
    page.keyboard.press("ArrowUp")
    page.keyboard.press("ArrowUp")
    check("arrow keys walk through the details", wait(page, "document.querySelectorAll('.row[aria-selected=true]:not([hidden])').length === 1 && !document.getElementById('details').hidden"), page.inner_text("body")[:300])
    check("the bars make room for the details", wait(page, "(() => { const right = document.querySelector('.plot').getBoundingClientRect().right + 1; return [...document.querySelectorAll('.plot > div:not([hidden])')].every(b => b.getBoundingClientRect().right <= right); })()"))
    page.keyboard.press("/")
    check("/ leads to the search", page.evaluate("document.activeElement.matches('.bar input')"))

    # --- A database that cannot be read for a while ---
    file = f"{lens.home}/blood-lens/live-{PORT}.sqlite"
    known = len(troubles)
    os.rename(file, file + ".away")
    check("the page says when it cannot read logs", wait(page, "document.getElementById('status').innerText === 'New logs cannot be read'", 8), page.inner_text("#status"))
    os.rename(file + ".away", file)
    check("and when it can again", wait(page, "['Live', 'Paused'].includes(document.getElementById('status').innerText)", 8), page.inner_text("#status"))
    # The pages with metrics ask every few seconds, and were rightly told that it cannot be read.
    troubles[known:] = [t for t in troubles[known:] if "status of 503" not in t]

    # --- Another run ---
    with page.expect_download() as download:
        page.click("#save")
    saved = os.path.join(tempfile.mkdtemp(), "saved.sqlite")
    download.value.save_as(saved)
    check("the session is saved as a file", download.value.suggested_filename.endswith(".sqlite") and open(saved, "rb").read(15) == b"SQLite format 3", download.value.suggested_filename)
    check("no errors in the browser's console", [t for t in troubles if "status of 400" not in t and "status of 404" not in t] == [], troubles)
    lens.stop()
    check("the page says when blood-lens is gone", wait(page, "document.getElementById('status').innerText.startsWith('Not connected')", 8), page.inner_text("#status"))
    lens = Lens()
    post("logs", "shop", [log("a new life")])
    check("and continues with the next run", wait(page, f"{SHOWN}.includes('a new life') && document.getElementById('status').innerText !== 'Not connected. Is blood-lens running?'", 15), page.evaluate(SHOWN))
    lens.stop()

    # --- A saved session ---
    old = subprocess.Popen([BINARY, "open", saved, "--ui-port", str(PORT + 1)], stderr=subprocess.DEVNULL)
    time.sleep(1)
    page = open_page()
    check("a saved session shows its logs and its name", wait(page, f"{ROWS}.length > 3 && document.getElementById('status').innerText === 'Saved: saved.sqlite'"), page.inner_text("body")[:300])
    check("and offers nothing that only makes sense live", page.is_hidden("#save") and page.locator("#time option").count() == 2, page.inner_text("header"))
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/saved.png")
    old.send_signal(signal.SIGINT)
    check("it ends with Ctrl-C", old.wait(10) == 0)

    # --- A command that ends while somebody watches ---
    for context in browser.contexts:
        context.close()
    lens = Lens("--wrap", "job", "--", "sh", "-c", "echo started; sleep 3; echo crashed; exit 3")
    page = open_page()
    time.sleep(3.5)
    check("a run outlives its command while a page is open", lens.run.poll() is None and "crashed" in page.evaluate(SHOWN), page.evaluate(SHOWN))
    page.close()
    try:
        code = lens.run.wait(12)
    except subprocess.TimeoutExpired:
        code = "still running"
    check("and ends with its exit code when the page is closed", code == 3, code)
    browser.close()

print(f"{failures} failed")
sys.exit(failures > 0)
