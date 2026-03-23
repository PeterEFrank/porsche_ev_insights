/**
 * OpenTelemetry Tracing, Logs, and Metrics Configuration
 *
 * This must be imported BEFORE any other application code to properly
 * instrument all dependencies and HTTP requests.
 */

import 'dotenv/config';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-grpc';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc';
import { PeriodicExportingMetricReader, AggregationTemporality } from '@opentelemetry/sdk-metrics';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes, defaultResource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { Metadata } from '@grpc/grpc-js';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { logs } from '@opentelemetry/api-logs';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { W3CBaggagePropagator } from '@opentelemetry/core';
import { CompositePropagator } from '@opentelemetry/core';
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';

// Enable verbose diagnostic logging for OpenTelemetry
// Set to DiagLogLevel.DEBUG for maximum detail, DiagLogLevel.INFO for less
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.DEBUG);

// Bearer token for authentication (required)
const bearerToken = process.env.OTEL_BEARER_TOKEN;
if (!bearerToken) {
  console.warn('[OpenTelemetry] Warning: OTEL_BEARER_TOKEN not set. Traces may be rejected.');
}

// Create gRPC metadata with bearer token for authentication
const metadata = new Metadata();
metadata.set('authorization', `Bearer ${bearerToken}`);

// Configure the OTLP trace exporter with gRPC (required by the endpoint)
const traceExporter = new OTLPTraceExporter({
  url: 'https://observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443',
  metadata,  // Pass metadata directly, not as a function
  timeoutMillis: 10000,
});

// Configure the OTLP log exporter with gRPC
const logExporter = new OTLPLogExporter({
  url: 'https://observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443',
  metadata,  // Use same metadata with bearer token
  timeoutMillis: 10000,
});

// Create log processor for batching logs
const logProcessor = new BatchLogRecordProcessor(logExporter);

// Configure the OTLP metrics exporter with gRPC
// Use CUMULATIVE temporality preference to fix compatibility issues with the backend
const metricExporter = new OTLPMetricExporter({
  url: 'https://observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443',
  metadata,  // Use same metadata with bearer token
  timeoutMillis: 10000,
  temporalityPreference: AggregationTemporality.CUMULATIVE,
});

// Create metric reader for periodic export
// Use CUMULATIVE temporality to fix "invalid temporality and type combination" errors
const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 60000, // Export every 60 seconds
  exportTimeoutMillis: 30000,
});

// Configure service resource attributes
const resource = defaultResource().merge(
  resourceFromAttributes({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || 'porsche-ev-insights-login-server',
    [ATTR_SERVICE_VERSION]: process.env.npm_package_version || '1.0.0',
    // Add custom attributes as needed
    'deployment.environment': process.env.NODE_ENV || 'development',
  })
);

// Configure trace context propagation using W3C standard
// This enables distributed tracing across services by propagating trace context
// via HTTP headers (traceparent, tracestate, baggage)
const textMapPropagator = new CompositePropagator({
  propagators: [
    new W3CTraceContextPropagator(),  // Propagates trace context via traceparent/tracestate headers
    new W3CBaggagePropagator(),       // Propagates baggage via baggage header
  ],
});

// Initialize the OpenTelemetry SDK with traces, logs, and metrics
const sdk = new NodeSDK({
  resource,
  traceExporter,
  textMapPropagator,  // Enable W3C Trace Context propagation for distributed tracing
  logRecordProcessors: [logProcessor],
  metricReaders: [metricReader],
  instrumentations: [
    getNodeAutoInstrumentations({
      // Enable/disable specific instrumentations as needed
      '@opentelemetry/instrumentation-fs': {
        enabled: false, // Often too noisy for file system operations
      },
      '@opentelemetry/instrumentation-express': {
        enabled: true,
      },
      '@opentelemetry/instrumentation-http': {
        enabled: true,
        // Optionally ignore certain endpoints
        ignoreIncomingRequestHook: (request) => {
          // Example: ignore health checks
          return request.url?.includes('/api/health');
        },
      },
    }),
  ],
});

// Start the SDK
sdk.start();
console.log('[OpenTelemetry] Tracing, Logs, and Metrics initialized successfully');
console.log(`[OpenTelemetry] Service: ${resource.attributes[ATTR_SERVICE_NAME]}`);
console.log(`[OpenTelemetry] Exporting to: observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443`);
console.log('[OpenTelemetry] W3C Trace Context propagation enabled for distributed tracing');

// Get a logger instance for the application to use
const loggerProvider = logs.getLoggerProvider();
const logger = loggerProvider.getLogger('porsche-ev-insights-login-server', '1.0.0');

// Graceful shutdown
process.on('SIGTERM', () => {
  sdk
    .shutdown()
    .then(() => console.log('[OpenTelemetry] Tracing and Logs terminated'))
    .catch((error) => console.error('[OpenTelemetry] Error terminating tracing', error))
    .finally(() => process.exit(0));
});

export { sdk, logger };
export default sdk;