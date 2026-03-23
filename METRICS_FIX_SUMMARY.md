# Metrics Issues - Fixes Applied

## Issues Identified

### 1. ❌ OTLP Temporality Errors

**Error message:**
```
ts=2026-03-23T18:57:23.510233286Z caller=otel.go:167 level=warn user=beat
msg="detected an error while ingesting OTLP metrics request (the request may have been partially ingested)"
httpCode=400
err="rpc error: code = Code(400) desc = otlp parse error:
  invalid temporality and type combination for metric \"nodejs.eventloop.time\";
  invalid temporality and type combination for metric \"v8js.gc.duration\""
```

**Root cause:** Auto-instrumentation metrics were using DELTA temporality, but your backend requires CUMULATIVE temporality.

**Fix applied:** ✅
- Modified [server/tracing.js](server/tracing.js)
- Modified [login-server/tracing.js](login-server/tracing.js)
- Added: `temporalityPreference: AggregationTemporality.CUMULATIVE` to OTLP exporter

### 2. ❓ Missing Custom Metrics in Grafana

**Problem:** Only `auth_sessions_active` appears, but 9 other metrics are defined.

**Likely causes:**
1. **Metrics with zero values aren't exported** - If you haven't performed any logins, those counters are still at 0
2. **Need to wait for export cycle** - Metrics export every 60 seconds
3. **Wrong metric names** - Use underscores (`auth_login_attempts_total`) not dots

**Fix provided:** ✅
- Created diagnostic scripts to test and verify
- Added troubleshooting guide

## Changes Made

### Code Changes

#### [server/tracing.js](server/tracing.js)
```javascript
// Added import
import { PeriodicExportingMetricReader, AggregationTemporality } from '@opentelemetry/sdk-metrics';

// Modified exporter config
const metricExporter = new OTLPMetricExporter({
  url: 'https://observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443',
  metadata,
  timeoutMillis: 10000,
  temporalityPreference: AggregationTemporality.CUMULATIVE,  // ← NEW
});

// Modified reader config
const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 60000,
  exportTimeoutMillis: 30000,  // ← NEW
});
```

#### [login-server/tracing.js](login-server/tracing.js)
Same changes as above.

### New Diagnostic Scripts

| Script | Purpose |
|--------|---------|
| [server/debug-metrics.js](server/debug-metrics.js) | Records test data for all metrics and waits for export |
| [server/test-metric-export.js](server/test-metric-export.js) | Exports metrics to console to verify creation |
| [server/list-all-metrics.js](server/list-all-metrics.js) | Lists all defined metrics |
| [server/show-resource.js](server/show-resource.js) | Shows resource attributes being sent |

### New Documentation

| Document | Purpose |
|----------|---------|
| [METRICS_DEBUGGING.md](METRICS_DEBUGGING.md) | Comprehensive debugging guide |
| [server/explain-resource-output.md](server/explain-resource-output.md) | Explains the `ResourceImpl` log output |

## How to Verify Fixes

### 1. Stop and Restart Servers

The temporality fix requires restarting the servers:

```bash
# Stop current servers (if running)
pkill -f "node.*index.js"

# Start main server
cd server
npm start

# In another terminal, start login server
cd login-server
npm start
```

### 2. Check for Temporality Errors

Watch the logs. You should **NOT** see:
```
❌ invalid temporality and type combination
```

You **SHOULD** see:
```
✅ [OpenTelemetry] Tracing, Logs, and Metrics initialized successfully
```

### 3. Generate Test Metrics

```bash
cd server
node debug-metrics.js
```

This will:
1. Record test data for each metric
2. Wait 65 seconds for export
3. Tell you what to check in Grafana

### 4. Query Grafana

Wait 60-120 seconds after running the test, then query:

```promql
# List all metrics
{job="porsche-ev-insights-server"}

# Check specific metrics
auth_login_attempts
auth_login_success
auth_login_failure
auth_token_refresh
rate_limit_hits
auth_sessions_active
kafka_messages_sent
kafka_message_send_duration
```

### 5. Perform Real Operations

Generate real metrics by:
1. Logging in via the frontend
2. Refreshing a token
3. Triggering rate limits
4. Sending Kafka messages

Then check Grafana again.

## Expected Results

### Before Fix
```
❌ OTLP errors every 60 seconds about temporality
❌ Backend partially rejects metric batches
❓ Only auth_sessions_active appears (because it's the only one with data?)
```

### After Fix
```
✅ No OTLP temporality errors
✅ All metrics export successfully
✅ All metrics with non-zero values appear in Grafana
✅ Metric labels preserved (topic, user_hash, etc.)
```

## Metric Name Reference

When searching in Grafana, use these names (with underscores, no `_total` suffix):

| Code Name (dots) | Grafana Name (underscores) | Type |
|------------------|----------------------------|------|
| `auth.login.attempts` | `auth_login_attempts` | Counter |
| `auth.login.success` | `auth_login_success` | Counter |
| `auth.login.failure` | `auth_login_failure` | Counter |
| `auth.token.refresh` | `auth_token_refresh` | Counter |
| `rate_limit.hits` | `rate_limit_hits` | Counter |
| `rate_limit.blocks` | `rate_limit_blocks` | Counter |
| `auth.sessions.active` | `auth_sessions_active` | UpDownCounter |
| `kafka.messages.sent` | `kafka_messages_sent` | Counter |
| `kafka.message.send.duration` | `kafka_message_send_duration` | Histogram |
| `kafka.producer.errors` | `kafka_producer_errors` | Counter |

## Still Having Issues?

1. **Check bearer token:** Verify `OTEL_BEARER_TOKEN` in `.env` is correct
2. **Check time range:** Set Grafana to "Last 5 minutes" and refresh
3. **Run diagnostics:** Use the scripts in [METRICS_DEBUGGING.md](METRICS_DEBUGGING.md)
4. **Check network:** Verify connectivity to the OTLP endpoint
5. **Examine logs:** Look for errors AFTER the `ResourceImpl` output

## Understanding the ResourceImpl Output

If you see this in logs:
```javascript
ResourceImpl {
  _rawAttributes: [
    [Array], [Array], [Array], ...
  ]
}
```

This is **NORMAL**. It's just debug output showing resource attributes. See [explain-resource-output.md](server/explain-resource-output.md) for details.

## Next Steps

1. ✅ Restart servers to apply temporality fix
2. ✅ Verify no more OTLP errors in logs
3. ✅ Run `debug-metrics.js` to generate test data
4. ✅ Check Grafana for all metrics
5. ✅ Monitor production metrics going forward

---

**Fixed by:** Claude Code
**Date:** 2026-03-23
**Files Modified:** 2 (server/tracing.js, login-server/tracing.js)
**Files Created:** 7 (diagnostic scripts + documentation)
