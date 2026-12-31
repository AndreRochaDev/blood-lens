"""Sample data for dev/try.sh: a small shop with logs, traces and metrics, first an hour of them and then new
ones as time goes by. It also passes connections from outside the container on to blood-lens, which
listens on 127.0.0.1 only.
"""
import asyncio, json, random, sys, time, urllib.request

PORTS = {14317: 4317, 14318: 4318, 14319: 4319}
RECEIVER = "http://127.0.0.1:4318"
MS = 1_000_000
LEVELS = {"DEBUG": 5, "INFO": 9, "WARN": 13, "ERROR": 17}
random.seed(7)


def attributes(d):
    return [{"key": k, "value": {"intValue": str(v)} if isinstance(v, int) else {"stringValue": v}} for k, v in d.items()]


def new_id(size):
    return f"{random.getrandbits(size * 8) | 1:0{size * 2}x}"


KINDS = {"logs": ("resourceLogs", "scopeLogs", "logRecords"), "traces": ("resourceSpans", "scopeSpans", "spans"), "metrics": ("resourceMetrics", "scopeMetrics", "metrics")}


def post(kind, by_service):
    outer, inner, items = KINDS[kind]
    body = {outer: [{"resource": {"attributes": attributes({"service.name": s, "host.name": "dev-laptop"})}, inner: [{items: r}]} for s, r in by_service.items()]}
    urllib.request.urlopen(urllib.request.Request(f"{RECEIVER}/v1/{kind}", json.dumps(body).encode(), {"Content-Type": "application/json"})).read()


class Moment:
    """What the shop does at one time: some spans and logs."""

    def __init__(self, at):
        self.at, self.spans, self.logs, self.trace = at, {}, {}, new_id(16)

    def span(self, service, name, parent, start, length, error="", **more):
        id = new_id(8)
        r = {"traceId": self.trace, "spanId": id, "name": name, "kind": 1 if parent else 2, "attributes": attributes(more),
             "startTimeUnixNano": str(self.at + int(start * MS)), "endTimeUnixNano": str(self.at + int((start + length) * MS))}
        if parent: r["parentSpanId"] = parent
        if error: r["status"] = {"code": 2, "message": error}
        self.spans.setdefault(service, []).append(r)
        return id

    def log(self, service, level, text, after=0, span="", **more):
        r = {"timeUnixNano": str(self.at + int(after * MS)), "severityNumber": LEVELS[level], "severityText": level, "body": {"stringValue": text}, "attributes": attributes(more)}
        if span: r |= {"traceId": self.trace, "spanId": span}
        self.logs.setdefault(service, []).append(r)

    def order(self):
        k = random.uniform(.5, 2.5) * (6 if random.random() < .05 else 1)
        declined, user, order = random.random() < .15, random.randint(1, 99), random.randint(1000, 9999)
        root = self.span("api", "POST /checkout", "", 0, 240 * k, "payment failed" if declined else "", **{"http.status_code": 402 if declined else 200, "user.id": user})
        self.span("api", "authenticate", root, 2 * k, 14 * k)
        placed = self.span("checkout", "place order", root, 20 * k, 210 * k)
        self.span("checkout", "SELECT inventory", placed, 42 * k, 40 * k, **{"db.system": "postgresql"})
        paid = self.span("payments", "charge card", placed, 85 * k, 130 * k, "card declined" if declined else "", amount=4200)
        self.log("checkout", "INFO", f"cart loaded for order {order}", 21 * k, placed, items=3)
        self.log("payments", "WARN", "the bank answered 503, trying again", 121 * k, paid, attempt=2)
        METERS.request("POST", "/checkout", 402 if declined else 200, .24 * k, (self.at, self.trace, root))
        if declined:
            self.log("payments", "ERROR", f"card declined for order {order}\n  at charge (cards.js:12)\n  at pay (checkout.js:88)", 201 * k, paid, **{"exception.type": "CardDeclined"})
        else:
            self.span("worker", "send receipt", placed, 218 * k, 60 * k)
            self.log("checkout", "INFO", f"order {order} placed", 217 * k, placed)

    def chatter(self):
        n = random.randint(1, 999)
        service, level, text, more = random.choice([
            ("api", "INFO", f"GET /v1/users/{n} 200", {"http.status_code": 200, "took_ms": n % 90}), ("api", "INFO", "GET /v1/orders?limit=20 200", {"http.status_code": 200, "took_ms": n % 40}),
            ("api", "DEBUG", f"cache miss for user {n}", {}), ("worker", "INFO", f"job {n} finished", {"job.id": f"j-{n}"}), ("postgres", "INFO", f"checkpoint complete: wrote {n} buffers", {}),
        ])
        if n % 40 == 0: service, level, text, more = "worker", "ERROR", f"job {n} failed: connection reset by peer", {"job.id": f"j-{n}"}
        if service == "api" and "took_ms" in more: METERS.request("GET", "/v1/users/{id}" if "users" in text else "/v1/orders", 200, more["took_ms"] / 1000 + .002)
        self.log(service, level, text, **more)

    def send(self):
        if self.spans: post("traces", self.spans)
        if self.logs: post("logs", self.logs)


class Meters:
    """The numbers that the shop counts. It reports them all every ten seconds."""
    BOUNDS = [.005, .01, .025, .05, .075, .1, .25, .5, .75, 1, 2.5, 5]

    def __init__(self):
        self.series, self.began, self.sent, self.memory, self.sold = {}, 0, 0, 180e6, 0

    def request(self, method, route, status, seconds, traced=None):
        key = (("http.request.method", method), ("http.route", route), ("http.response.status_code", status))
        s = self.series.setdefault(key, {"counts": [0] * (len(self.BOUNDS) + 1), "sum": 0, "examples": []})
        s["counts"][sum(b < seconds for b in self.BOUNDS)] += 1
        s["sum"] += seconds
        self.sold += route == "/checkout" and status == 200
        if traced: s["examples"] = [{"timeUnixNano": str(traced[0]), "asDouble": seconds, "traceId": traced[1], "spanId": traced[2]}]

    def report(self, at):
        self.began = self.began or at - 10_000 * MS
        if at - self.sent < 10_000 * MS: return
        self.sent = at
        common = {"startTimeUnixNano": str(self.began), "timeUnixNano": str(at)}
        self.memory = min(400e6, max(120e6, self.memory * random.uniform(.96, 1.045)))
        took = [{**common, "attributes": attributes(dict(k)), "count": str(sum(s["counts"])), "sum": s["sum"], "bucketCounts": [str(c) for c in s["counts"]], "explicitBounds": self.BOUNDS, "exemplars": s["examples"]} for k, s in self.series.items()]
        level = lambda n, **more: {**common, "asInt": str(int(n)), "attributes": attributes(more)}
        post("metrics", {
            "api": [{"name": "http.server.request.duration", "unit": "s", "description": "Duration of HTTP server requests.", "histogram": {"aggregationTemporality": 2, "dataPoints": took}},
                    {"name": "process.memory.usage", "unit": "By", "description": "The amount of physical memory in use.", "gauge": {"dataPoints": [level(self.memory)]}}],
            "checkout": [{"name": "orders.placed", "unit": "{order}", "description": "Orders that were paid.", "sum": {"aggregationTemporality": 2, "isMonotonic": True, "dataPoints": [level(self.sold)]}}],
            "postgres": [{"name": "db.client.connections", "unit": "{connection}", "description": "Connections by state.", "sum": {"aggregationTemporality": 2, "dataPoints": [level(random.randint(2, 9), state="used"), level(random.randint(8, 12), state="idle")]}}],
        })
        for s in self.series.values(): s["examples"] = []


METERS = Meters()


def moment(at, order):
    m = Moment(at)
    m.order() if order else m.chatter()
    m.send()
    METERS.report(at)


async def relay(port, reader, writer):
    async def copy(source, target):
        try:
            while data := await source.read(65536):
                target.write(data)
                await target.drain()
        except OSError:
            pass
        finally:
            target.close()

    try:
        inner_reader, inner_writer = await asyncio.open_connection("127.0.0.1", port)
    except OSError:
        return writer.close()
    await asyncio.gather(copy(reader, inner_writer), copy(inner_reader, writer))


async def main():
    for outside, inside in PORTS.items():
        await asyncio.start_server(lambda r, w, port=inside: relay(port, r, w), "0.0.0.0", outside)
    loop, started = asyncio.get_running_loop(), time.time_ns()
    for i in range(100):
        try:
            await loop.run_in_executor(None, moment, started - 3_600_000 * MS, False)
            break
        except OSError:
            await asyncio.sleep(.1)
    else:
        sys.exit("demo: blood-lens does not answer")
    for i in range(1, 900):
        await loop.run_in_executor(None, moment, started - (900 - i) * 4000 * MS, i % 6 == 0)
    while True:
        await asyncio.sleep(random.uniform(.1, .8))
        try:
            await loop.run_in_executor(None, moment, time.time_ns(), random.random() < .2)
        except OSError:
            pass


asyncio.run(main())
