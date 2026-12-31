// Sends COUNT spans, each with one log, with the OpenTelemetry SDK for Go.
// Usage: send grpc|http COUNT
package main

import (
	"context"
	"fmt"
	"os"
	"strconv"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploggrpc"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/log"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func main() {
	ctx := context.Background()
	way := os.Args[1]
	count := must(strconv.Atoi(os.Args[2]))
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(err error) { fmt.Fprintln(os.Stderr, "SDK:", err) }))
	var spans sdktrace.SpanExporter
	var records sdklog.Exporter
	if way == "grpc" {
		spans = must(otlptracegrpc.New(ctx, otlptracegrpc.WithEndpointURL("http://127.0.0.1:4317"), otlptracegrpc.WithCompressor("gzip")))
		records = must(otlploggrpc.New(ctx, otlploggrpc.WithEndpointURL("http://127.0.0.1:4317"), otlploggrpc.WithCompressor("gzip")))
	} else {
		spans = must(otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL("http://127.0.0.1:4318/v1/traces"), otlptracehttp.WithCompression(otlptracehttp.GzipCompression)))
		records = must(otlploghttp.New(ctx, otlploghttp.WithEndpointURL("http://127.0.0.1:4318/v1/logs"), otlploghttp.WithCompression(otlploghttp.GzipCompression)))
	}
	res := resource.NewSchemaless(attribute.String("service.name", "go-"+way))
	tp := sdktrace.NewTracerProvider(sdktrace.WithResource(res), sdktrace.WithBatcher(spans, sdktrace.WithMaxQueueSize(2*count)))
	lp := sdklog.NewLoggerProvider(sdklog.WithResource(res), sdklog.WithProcessor(sdklog.NewBatchProcessor(records, sdklog.WithMaxQueueSize(2*count))))
	tracer, logger := tp.Tracer("shop"), lp.Logger("shop")
	for i := range count {
		inside, span := tracer.Start(ctx, fmt.Sprintf("GET /item/%d", i%10))
		span.SetAttributes(attribute.Int("item.id", i), attribute.StringSlice("tags", []string{"a", "b"}))
		var r log.Record
		r.SetBody(attribute.StringValue(fmt.Sprintf("item %d shown", i)))
		r.SetSeverity(log.SeverityInfo)
		if i%100 == 0 {
			r.SetSeverity(log.SeverityError)
			span.SetStatus(codes.Error, "not found")
		}
		r.AddAttributes(attribute.Int("item.id", i))
		logger.Emit(inside, r)
		span.End()
	}
	if err := tp.Shutdown(ctx); err != nil {
		panic(err)
	}
	if err := lp.Shutdown(ctx); err != nil {
		panic(err)
	}
}
