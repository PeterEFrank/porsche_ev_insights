/**
 * Show Resource Attributes
 *
 * This script shows the actual resource attributes being sent with telemetry.
 */

import './tracing.js';
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';
import { Resource } from '@opentelemetry/resources';
import { defaultResource } from '@opentelemetry/resources';

// Reduce log noise for this diagnostic
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.WARN);

console.log('\n=== OpenTelemetry Resource Attributes ===\n');

// Wait for SDK to initialize
await new Promise(resolve => setTimeout(resolve, 1000));

// Get the default resource
const resource = defaultResource();

console.log('These attributes are attached to ALL telemetry data (traces, logs, metrics):\n');

// Convert to plain object for better display
const attributes = {};
for (const [key, value] of Object.entries(resource.attributes)) {
  attributes[key] = value;
}

console.log(JSON.stringify(attributes, null, 2));

console.log('\n=== Key Attributes ===\n');
console.log('Service Name:', attributes['service.name']);
console.log('Service Version:', attributes['service.version'] || 'not set');
console.log('Environment:', attributes['deployment.environment'] || 'not set');
console.log('Runtime:', attributes['process.runtime.name'], attributes['process.runtime.version']);
console.log('SDK:', attributes['telemetry.sdk.name'], attributes['telemetry.sdk.version']);

console.log('\nThese attributes help identify and filter your telemetry data in Grafana.');

process.exit(0);
