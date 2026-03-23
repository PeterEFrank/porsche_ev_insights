/**
 * Debug Metrics Export
 *
 * This script helps diagnose what metrics are being exported to the OTLP endpoint.
 * Run with: node debug-metrics.js
 */

import './tracing.js';
import { metrics } from '@opentelemetry/api';
import {
  recordLoginAttempt,
  recordTokenRefresh,
  recordRateLimitHit,
  recordSessionCreated,
  recordKafkaMessageSent,
  recordKafkaMessageSendDuration,
} from './metrics.js';

console.log('\n=== OpenTelemetry Metrics Debug ===\n');

// Wait for SDK to fully initialize
await new Promise(resolve => setTimeout(resolve, 1000));

// Test each metric
console.log('Recording test metrics...\n');

// 1. Login attempts
console.log('1. Recording login attempt (success)...');
recordLoginAttempt('test@example.com', true, null, false);

console.log('2. Recording login attempt (failure)...');
recordLoginAttempt('test@example.com', false, 'invalid_password', false);

// 2. Token refresh
console.log('3. Recording token refresh...');
recordTokenRefresh('test@example.com', true);

// 3. Rate limiting
console.log('4. Recording rate limit hit...');
recordRateLimitHit('127.0.0.1', '/api/auth/login', 'auth', 5, 'test@example.com');

// 4. Session
console.log('5. Recording session created...');
recordSessionCreated('test@example.com');

// 5. Kafka metrics
console.log('6. Recording Kafka message sent...');
recordKafkaMessageSent('auth.login.request', true);

console.log('7. Recording Kafka send duration...');
recordKafkaMessageSendDuration('auth.login.request', 150);

console.log('\n✓ All test metrics recorded');
console.log('\nWaiting 65 seconds for metric export...');
console.log('(Metrics are exported every 60 seconds)\n');

// Wait for metric export interval (60s + 5s buffer)
await new Promise(resolve => setTimeout(resolve, 65000));

console.log('✓ Export cycle complete');
console.log('\nCheck your Grafana dashboard for these metrics:');
console.log('  - auth_login_attempts (should be 2)');
console.log('  - auth_login_success (should be 1)');
console.log('  - auth_login_failure (should be 1)');
console.log('  - auth_token_refresh (should be 1)');
console.log('  - rate_limit_hits (should be 1)');
console.log('  - auth_sessions_active (should be 1)');
console.log('  - kafka_messages_sent (should be 1)');
console.log('  - kafka_message_send_duration');

process.exit(0);
