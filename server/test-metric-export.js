/**
 * Test Metric Export with Console Exporter
 *
 * This script exports metrics to the console instead of the OTLP endpoint
 * so you can see exactly what's being exported.
 */

import 'dotenv/config';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ConsoleMetricExporter, PeriodicExportingMetricReader, AggregationTemporality } from '@opentelemetry/sdk-metrics';
import { resourceFromAttributes, defaultResource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { metrics } from '@opentelemetry/api';
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';

// Enable debug logging
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO);

// Configure resource
const resource = defaultResource().merge(
  resourceFromAttributes({
    [ATTR_SERVICE_NAME]: 'porsche-ev-insights-server-test',
  })
);

// Use console exporter to see what's exported
const metricExporter = new ConsoleMetricExporter();

const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 5000, // Export every 5 seconds for testing
});

// Initialize SDK with only metrics (no traces/logs)
const sdk = new NodeSDK({
  resource,
  metricReaders: [metricReader],
  instrumentations: [], // No auto-instrumentation for this test
});

sdk.start();
console.log('[Test] SDK started with console metric exporter\n');

// Now create metrics using the same code as metrics.js
const meter = metrics.getMeter('porsche-ev-insights-server', '1.0.0');

// Create the same metrics
const loginAttemptsCounter = meter.createCounter('auth.login.attempts', {
  description: 'Total number of login attempts',
  unit: '1',
});

const loginSuccessCounter = meter.createCounter('auth.login.success', {
  description: 'Total number of successful logins',
  unit: '1',
});

const loginFailureCounter = meter.createCounter('auth.login.failure', {
  description: 'Total number of failed login attempts',
  unit: '1',
});

const activeSessionsGauge = meter.createUpDownCounter('auth.sessions.active', {
  description: 'Number of currently active sessions',
  unit: '1',
});

const kafkaMessagesSentCounter = meter.createCounter('kafka.messages.sent', {
  description: 'Total Kafka messages sent by topic',
  unit: '1',
});

const kafkaMessageSendDuration = meter.createHistogram('kafka.message.send.duration', {
  description: 'Duration of Kafka message sends in milliseconds',
  unit: 'ms',
});

console.log('✓ Metrics created\n');
console.log('Recording test data...\n');

// Record some test data
loginAttemptsCounter.add(1, { user_hash: 'test123', with_captcha: 'false' });
loginSuccessCounter.add(1, { user_hash: 'test123', with_captcha: 'false' });
loginFailureCounter.add(1, { user_hash: 'test456', with_captcha: 'false', failure_reason: 'invalid_password' });
activeSessionsGauge.add(3); // Add 3 active sessions
kafkaMessagesSentCounter.add(2, { topic: 'auth.login.request', success: 'true' });
kafkaMessageSendDuration.record(150, { topic: 'auth.login.request' });
kafkaMessageSendDuration.record(200, { topic: 'auth.login.response' });

console.log('✓ Test data recorded\n');
console.log('Waiting for first export (5 seconds)...\n');
console.log('========================================\n');

// Wait for export
await new Promise(resolve => setTimeout(resolve, 6000));

console.log('\n========================================');
console.log('✓ Export complete\n');
console.log('If you see metrics above, they are being created and exported correctly.');
console.log('If you DON\'T see them in Grafana, the issue is likely:');
console.log('  1. OTLP endpoint authentication (check OTEL_BEARER_TOKEN)');
console.log('  2. Network connectivity to the endpoint');
console.log('  3. Metric name transformation (dots become underscores)');
console.log('  4. Time range in Grafana (metrics might be old)');

process.exit(0);
