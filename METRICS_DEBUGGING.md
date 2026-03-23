# Metrics Debugging Guide

## Problem Summary

**Issue 1:** Only `auth_sessions_active` metric appears in Grafana, but many other metrics are defined.

**Issue 2:** OTLP endpoint errors about invalid temporality:
```
invalid temporality and type combination for metric "nodejs.eventloop.time"
invalid temporality and type combination for metric "v8js.gc.duration"
```

## Root Causes

### 1. Temporality Mismatch (FIXED)

The auto-instrumentation metrics (`nodejs.eventloop.time`, `v8js.gc.duration`) were using **DELTA temporality** by default, but your backend expects **CUMULATIVE temporality**.

**Fix Applied:**
- Added `temporalityPreference: AggregationTemporality.CUMULATIVE` to the OTLP exporter configuration in both [server/tracing.js](server/tracing.js#L59) and [login-server/tracing.js](login-server/tracing.js#L59)

### 2. Metrics Not Being Recorded

Counters with **zero values are not exported** by OpenTelemetry. If your application hasn't recorded any events yet, those metrics won't appear in Grafana.

## Defined Metrics

These metrics are defined in [server/metrics.js](server/metrics.js):

| Metric Name | Type | Grafana Name | Description |
|-------------|------|--------------|-------------|
| `auth.login.attempts` | Counter | `auth_login_attempts` | Total login attempts |
| `auth.login.success` | Counter | `auth_login_success` | Successful logins |
| `auth.login.failure` | Counter | `auth_login_failure` | Failed logins |
| `auth.token.refresh` | Counter | `auth_token_refresh` | Token refresh attempts |
| `rate_limit.hits` | Counter | `rate_limit_hits` | Rate limit hits |
| `rate_limit.blocks` | Counter | `rate_limit_blocks` | IP blocks |
| `auth.sessions.active` | UpDownCounter | `auth_sessions_active` | Active sessions |
| `kafka.messages.sent` | Counter | `kafka_messages_sent` | Kafka messages sent |
| `kafka.message.send.duration` | Histogram | `kafka_message_send_duration` | Kafka send latency |
| `kafka.producer.errors` | Counter | `kafka_producer_errors` | Kafka errors |

**Note:** OpenTelemetry converts metric names:
- Dots (`.`) become underscores (`_`)
- Histograms may have `_bucket`, `_sum`, `_count` suffixes depending on the query

## Diagnostic Steps

### Step 1: Verify Metrics Are Created

```bash
cd server
node list-all-metrics.js
```

This lists all defined metrics.

### Step 2: Test Metric Recording

```bash
cd server
node debug-metrics.js
```

This records test data for each metric and waits for export. Check Grafana after running.

### Step 3: Verify Export (Console Mode)

```bash
cd server
node test-metric-export.js
```

This exports metrics to console instead of OTLP, so you can see exactly what's being sent.

### Step 4: Check Server Logs

Restart your servers and look for:

```
[OpenTelemetry] Tracing, Logs, and Metrics initialized successfully
```

With `OTEL_LOG_LEVEL=debug`, you should see metric export attempts every 60 seconds.

### Step 5: Query Grafana

In Grafana Explore, try these queries:

```promql
# List all metrics from your service
{job="porsche-ev-insights-server"}

# Specific metrics
auth_login_attempts
auth_sessions_active
kafka_messages_sent

# With labels
auth_login_attempts{with_captcha="false"}
kafka_messages_sent{topic="auth.login.request"}
```

## Common Issues

### Issue: Metric doesn't appear at all

**Cause:** The metric has never been recorded (value is still 0).

**Solution:**
1. Run `debug-metrics.js` to record test data
2. Perform actual operations (login, etc.) to trigger metrics
3. Check code to ensure recording functions are called

### Issue: "No data" in Grafana

**Causes:**
1. Wrong time range (metrics are newer/older than selected range)
2. Wrong metric name (check underscores vs dots)
3. Bearer token authentication failed
4. Metric export interval hasn't passed yet (wait 60 seconds)

**Solutions:**
1. Set time range to "Last 5 minutes" and refresh
2. Use correct metric names: `auth_login_attempts` (no `_total` suffix)
3. Verify `OTEL_BEARER_TOKEN` in `.env` matches server config
4. Wait for export cycle or reduce `exportIntervalMillis` for testing

### Issue: Temporality errors

**Error:**
```
invalid temporality and type combination for metric "nodejs.eventloop.time"
```

**Solution:** Already fixed! The `temporalityPreference: AggregationTemporality.CUMULATIVE` configuration resolves this.

### Issue: Auth metrics work but Kafka metrics don't

**Cause:** Kafka operations haven't happened yet (services not running or no messages sent).

**Solution:**
1. Start Kafka: `docker-compose up -d`
2. Start both servers: `npm run server` and `npm run login-server`
3. Perform a login to trigger Kafka messages
4. Wait 60 seconds for metric export

## Verification Checklist

After fixes, verify:

- [ ] Servers start without OTLP errors
- [ ] No "invalid temporality" errors in logs
- [ ] `auth_sessions_active` still appears (regression test)
- [ ] `auth_login_attempts` shows value of 2 after running debug script
- [ ] Other auth metrics appear after performing logins
- [ ] Kafka metrics appear after sending messages
- [ ] Metric labels are correct (e.g., `topic`, `user_hash`)
- [ ] Histogram metrics appear (may need specific queries for buckets)

## Metric Export Flow

```
Application Code
    ↓
recordLoginAttempt() / recordKafkaMessageSent()
    ↓
OpenTelemetry Meter (in-memory accumulation)
    ↓
PeriodicExportingMetricReader (every 60s)
    ↓
OTLPMetricExporter (gRPC with bearer token)
    ↓
observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443
    ↓
Grafana Cloud Prometheus
```

## Next Steps

1. **Restart servers** to apply the temporality fix
2. **Run diagnostic scripts** to verify metrics are working
3. **Perform test operations** (login, etc.) to generate real data
4. **Query Grafana** to confirm all metrics appear
5. **Monitor logs** for any remaining OTLP errors

## Files Modified

- [server/tracing.js](server/tracing.js) - Added CUMULATIVE temporality
- [login-server/tracing.js](login-server/tracing.js) - Added CUMULATIVE temporality

## New Diagnostic Scripts

- [server/list-all-metrics.js](server/list-all-metrics.js) - Lists defined metrics
- [server/debug-metrics.js](server/debug-metrics.js) - Records test data
- [server/test-metric-export.js](server/test-metric-export.js) - Console export test

## Expected Behavior After Fix

1. No "invalid temporality" errors in server logs
2. All 10 custom metrics exportable (when they have data)
3. Auto-instrumentation metrics (Node.js runtime) also export correctly
4. Metrics appear in Grafana within 60 seconds of being recorded
5. Labels and attributes preserved (topic, user_hash, etc.)
