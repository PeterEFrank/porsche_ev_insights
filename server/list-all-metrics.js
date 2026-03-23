/**
 * List All Registered Metrics
 *
 * This script shows what metrics OpenTelemetry knows about.
 * Run with: node list-all-metrics.js
 */

import './tracing.js';
import { metrics } from '@opentelemetry/api';

console.log('\n=== Registered Metrics Inspection ===\n');

// Wait for SDK initialization
await new Promise(resolve => setTimeout(resolve, 1000));

// Get the meter provider
const meterProvider = metrics.getMeterProvider();

console.log('MeterProvider:', meterProvider.constructor.name);
console.log('\n');

// Import metrics module to ensure all metrics are registered
import * as metricsModule from './metrics.js';

console.log('Custom metrics module loaded');
console.log('Exported functions:', Object.keys(metricsModule));

console.log('\n=== Custom Application Metrics (defined in metrics.js) ===\n');
console.log('1. auth.login.attempts (Counter) - Total login attempts');
console.log('2. auth.login.success (Counter) - Successful logins');
console.log('3. auth.login.failure (Counter) - Failed logins');
console.log('4. auth.token.refresh (Counter) - Token refresh attempts');
console.log('5. rate_limit.hits (Counter) - Rate limit hits');
console.log('6. rate_limit.blocks (Counter) - IP blocks due to rate limiting');
console.log('7. auth.sessions.active (UpDownCounter) - Active sessions');
console.log('8. kafka.messages.sent (Counter) - Kafka messages sent');
console.log('9. kafka.message.send.duration (Histogram) - Kafka send latency');
console.log('10. kafka.producer.errors (Counter) - Kafka producer errors');

console.log('\n=== Next Steps ===\n');
console.log('1. Run the debug-metrics.js script to record test data:');
console.log('   node debug-metrics.js');
console.log('');
console.log('2. Check Grafana Explore with these queries:');
console.log('   {job="porsche-ev-insights-server"}');
console.log('');
console.log('3. If metrics are still missing, check:');
console.log('   - Are the metric recording functions being called in your code?');
console.log('   - Check server logs for metric export errors');
console.log('   - Verify bearer token is correct in .env');
console.log('');
console.log('4. Expected metric names in Grafana (with underscores):');
console.log('   - auth_login_attempts');
console.log('   - auth_login_success');
console.log('   - auth_login_failure');
console.log('   - auth_token_refresh');
console.log('   - rate_limit_hits');
console.log('   - rate_limit_blocks');
console.log('   - auth_sessions_active');
console.log('   - kafka_messages_sent');
console.log('   - kafka_message_send_duration');
console.log('   - kafka_producer_errors');

process.exit(0);
