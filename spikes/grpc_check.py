"""Client for the gRPC spike: the real OpenTelemetry SDK exporters, plus error and size cases."""
import sys, threading
import grpc
from opentelemetry.exporter.otlp.proto.grpc.log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest, ExportTraceServiceResponse
from opentelemetry.sdk.logs import LoggerProvider
from opentelemetry.sdk.logs.export import SimpleLogRecordProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

T = "127.0.0.1:4317"; results = {}; outcomes = {}
def watch(exporter, name):
    """force_flush() hides export failures, so record what every export call returned."""
    real = exporter.export
    def export(*a, **k):
        r = real(*a, **k); outcomes.setdefault(name, []).append(r.name); return r
    exporter.export = export; return exporter
def spans(name, compression, n):
    p = TracerProvider(); p.add_span_processor(BatchSpanProcessor(watch(OTLPSpanExporter(endpoint=T, insecure=True, compression=compression), name)))
    for i in range(n):
        with p.get_tracer("t").start_as_current_span(f"op-{i}", attributes={"i": i, "pad": "x" * 100}): pass
    p.force_flush(10000); p.shutdown()

ts = [threading.Thread(target=spans, args=(f"traces/{c.name}/{k}", c, 2000)) for k in range(2)
      for c in (grpc.Compression.NoCompression, grpc.Compression.Gzip, grpc.Compression.Deflate)]
[t.start() for t in ts]; [t.join() for t in ts]

lp = LoggerProvider(); lp.add_log_record_processor(SimpleLogRecordProcessor(watch(OTLPLogExporter(endpoint=T, insecure=True), "logs")))
lp.get_logger("app").emit(body="boom 42", severity_text="ERROR"); lp.force_flush(5000); lp.shutdown()
mp = MeterProvider([PeriodicExportingMetricReader(watch(OTLPMetricExporter(endpoint=T, insecure=True, compression=grpc.Compression.Gzip), "metrics/Gzip"))])
mp.get_meter("m").create_counter("hits").add(3); mp.force_flush(5000); mp.shutdown()

for name, got in outcomes.items(): results[f"{name}: {len(got)} exports"] = set(got) == {"SUCCESS"}
results["all 8 SDK exporters ran"] = len(outcomes) == 8

ch = grpc.insecure_channel(T, options=[("grpc.max_send_message_length", -1)])
def code(path, body):
    try: ch.unary_unary(path)(body, timeout=10); return "OK"
    except grpc.RpcError as e: return e.code().name
P = "/opentelemetry.proto.collector.trace.v1.TraceService/Export"
results["unknown method"] = (c := code("/x.Y/Z", b"")) == "UNIMPLEMENTED"
results["3.9 MiB message"] = code(P, b"\0" * int(3.9 * 2**20)) == "OK"
big = code(P, b"\0" * (6 * 2**20)); print("6 MiB message ->", big); results["6 MiB refused"] = big != "OK"
results["usable after refusal"] = code(P, b"abc") == "OK"
stub = ch.unary_unary(P, ExportTraceServiceRequest.SerializeToString, ExportTraceServiceResponse.FromString)
for _ in range(1000): stub(ExportTraceServiceRequest(), timeout=5)
results["1000 sequential calls"] = True

def zstd_export(payload):
    """grpcio cannot send zstd, so frame one call by hand. Returns the grpc-status trailer."""
    import socket, struct, h2.config, h2.connection, h2.events, zstandard
    c = h2.connection.H2Connection(h2.config.H2Configuration(client_side=True)); s = socket.create_connection(("127.0.0.1", 4317), 5)
    body = zstandard.ZstdCompressor().compress(payload); c.initiate_connection()
    c.send_headers(1, [(":method", "POST"), (":scheme", "http"), (":path", P), (":authority", T), ("te", "trailers"),
                       ("content-type", "application/grpc"), ("grpc-encoding", "zstd")])
    c.send_data(1, struct.pack(">BI", 1, len(body)) + body, end_stream=True); s.sendall(c.data_to_send())
    while data := s.recv(65536):
        for e in c.receive_data(data):
            if isinstance(e, (h2.events.TrailersReceived, h2.events.ResponseReceived)):
                status = dict((k.decode() if isinstance(k, bytes) else k, v.decode() if isinstance(v, bytes) else v) for k, v in e.headers).get("grpc-status")
                if status is not None: return status
        s.sendall(c.data_to_send())
results["zstd message (54321 bytes)"] = zstd_export(b"z" * 54321) == "0"

for k, v in results.items(): print("ok  " if v else "FAIL", k)
print("PASS" if all(results.values()) else "FAIL"); sys.exit(not all(results.values()))
