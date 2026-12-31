"""Sends traces, logs and metrics to blood-lens with the real OpenTelemetry SDK.

Usage: python3 dev/e2e_send.py URL [grpc]    The URL has no path. Without `grpc`, it uses OTLP/HTTP.
"""
import sys, time
from opentelemetry import context, trace
from opentelemetry._logs import LogRecord, SeverityNumber
from opentelemetry.sdk._logs import LoggerProvider
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.metrics import Observation
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.metrics.view import ExponentialBucketHistogramAggregation, View
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

base = sys.argv[1]
if sys.argv[2:] == ["grpc"]:
    from grpc import Compression
    from opentelemetry.exporter.otlp.proto.grpc._log_exporter import OTLPLogExporter
    from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter
    from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
    to = {"traces": base, "logs": base, "metrics": base}
else:
    from opentelemetry.exporter.otlp.proto.http import Compression
    from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    to = {signal: f"{base}/v1/{signal}" for signal in ("traces", "logs", "metrics")}
resource = Resource.create({"service.name": "checkout", "deployment.environment": "dev"})
tracing = TracerProvider(resource=resource)
tracing.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=to["traces"], compression=Compression.Gzip)))
trace.set_tracer_provider(tracing)
logs = LoggerProvider(resource=resource)
logs.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter(endpoint=to["logs"], compression=Compression.Gzip)))
logger = logs.get_logger("shop")
sizes = View(instrument_name="cart.size", aggregation=ExponentialBucketHistogramAggregation())
metering = MeterProvider(resource=resource, metric_readers=[PeriodicExportingMetricReader(OTLPMetricExporter(endpoint=to["metrics"], compression=Compression.Gzip))], views=[sizes])
meter = metering.get_meter("shop")
orders, took, size = meter.create_counter("orders", "{order}"), meter.create_histogram("checkout.duration", "s"), meter.create_histogram("cart.size", "{item}")
meter.create_observable_gauge("queue.length", [lambda _: [Observation(7, {"queue": "mail"})]])


def log(severity, body, **attributes):
    logger.emit(LogRecord(timestamp=time.time_ns(), severity_number=severity, body=body, attributes=attributes, context=context.get_current()))


tracer = trace.get_tracer("shop")
with tracer.start_as_current_span("POST /checkout") as root:
    log(SeverityNumber.INFO, "cart loaded", items=3)
    orders.add(1, {"kind": "web"})
    took.record(0.25)
    for n in (1, 3, 40): size.record(n)
    with tracer.start_as_current_span("charge card") as span:
        log(SeverityNumber.ERROR, "card declined password=hunter2", **{"http.status_code": 402, "api_key": "sk-secret-value"})
        span.set_status(trace.Status(trace.StatusCode.ERROR, "card declined"))
    print(format(root.get_span_context().trace_id, "032x"))
    metering.force_flush()
    orders.add(4, {"kind": "web"})
tracing.shutdown()
metering.shutdown()
logs.shutdown()
