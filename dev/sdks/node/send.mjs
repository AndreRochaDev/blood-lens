// Sends COUNT spans, each with one log, with the OpenTelemetry SDK for Node.js.
// Usage: node send.mjs grpc|http COUNT        Over HTTP, spans go as JSON and logs as Protobuf.
import { context, diag, DiagConsoleLogger, DiagLogLevel, SpanStatusCode, trace } from "@opentelemetry/api";
import { OTLPLogExporter as GrpcLogs } from "@opentelemetry/exporter-logs-otlp-grpc";
import { OTLPLogExporter as HttpLogs } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPTraceExporter as GrpcTraces } from "@opentelemetry/exporter-trace-otlp-grpc";
import { OTLPTraceExporter as HttpTraces } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.WARN);
const [way, count] = [process.argv[2], Number(process.argv[3])];
const grpc = way === "grpc", maxQueueSize = 2 * count;
const resource = resourceFromAttributes({ "service.name": `node-${way}` });
const spans = new TracerProvider({ resource, spanProcessors: [new BatchSpanProcessor({ maxQueueSize, exporter: grpc ? new GrpcTraces({ url: "http://127.0.0.1:4317" }) : new HttpTraces({ url: "http://127.0.0.1:4318/v1/traces" }) })] });
const logs = new LoggerProvider({ resource, processors: [new BatchLogRecordProcessor({ maxQueueSize, exporter: grpc ? new GrpcLogs({ url: "http://127.0.0.1:4317" }) : new HttpLogs({ url: "http://127.0.0.1:4318/v1/logs" }) })] });
const tracer = spans.getTracer("shop"), logger = logs.getLogger("shop");
for (let i = 0; i < count; i++) {
  const span = tracer.startSpan(`GET /item/${i % 10}`, { attributes: { "item.id": i, tags: ["a", "b"] } });
  logger.emit({ severityNumber: i % 100 ? 9 : 17, body: `item ${i} shown`, attributes: { "item.id": i }, context: trace.setSpan(context.active(), span) });
  if (i % 100 === 0) span.setStatus({ code: SpanStatusCode.ERROR, message: "not found" });
  span.end();
}
await spans.shutdown();
await logs.shutdown();
