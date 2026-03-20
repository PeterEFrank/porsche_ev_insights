# Metrics Troubleshooting Guide

## Why Counter Metrics Don't Appear in Grafana

**OpenTelemetry counters only export when they have non-zero values.**

This is by design to reduce unnecessary network traffic and storage. When a counter is created but never incremented, it won't appear in your metrics backend (Prometheus/Grafana).

## Metrics Defined in This Application

### Authentication Metrics (Counters)

| Code Name | Grafana Name | Description |
|-----------|--------------|-------------|
| `auth.login.attempts` | `auth_login_attempts_total` | Total number of login attempts |
| `auth.login.success` | `auth_login_success_total` | Total number of successful logins |
| `auth.login.failure` | `auth_login_failure_total` | Total number of failed login attempts |
| `auth.token.refresh` | `auth_token_refresh_total` | Total number of token refresh attempts |

### Rate Limiting Metrics (Counters)

| Code Name | Grafana Name | Description |
|-----------|--------------|-------------|
| `rate_limit.hits` | `rate_limit_hits_total` | Total number of rate limit hits (requests blocked) |
| `rate_limit.blocks` | `rate_limit_blocks_total` | Total number of IP blocks due to rate limiting |

### Session Metrics (Gauge)

| Code Name | Grafana Name | Description |
|-----------|--------------|-------------|
| `auth.sessions.active` | `auth_sessions_active` | Current number of active sessions |

## Metric Naming Convention

OpenTelemetry automatically converts metric names when exporting:

1. **Dots → Underscores**: `auth.login.attempts` → `auth_login_attempts`
2. **Counter Suffix**: Counters get `_total` appended → `auth_login_attempts_total`
3. **Gauges/UpDownCounters**: No `_total` suffix → `auth_sessions_active`

## How to Generate Metrics Data

### Automatic (Production)

Metrics are automatically recorded when:
- Users log in (success or failure)
- Tokens are refreshed
- Rate limits are hit
- Sessions are created/terminated

### Manual (Testing)

Use the trigger script to generate test data:

```bash
cd server
node trigger-metrics.js
```

This makes 10 failed login attempts, incrementing:
- `auth_login_attempts_total` by 10
- `auth_login_failure_total` by 10

## Export Timing

- **Export Interval**: 60 seconds (configured in [tracing.js:58](tracing.js#L58))
- **After trigger**: Wait up to 60 seconds after running trigger script
- **Fresh start**: After server restart, no metrics until first events occur

## Grafana Queries to Find Metrics

### Search for All Auth Metrics
```promql
{__name__=~"auth.*"}
```

### Search for All Counters
```promql
{__name__=~".*_total"}
```

### Search for Specific Metric
```promql
auth_login_attempts_total
```

### By Service
```promql
{service_name="porsche-ev-insights-server"}
```

## Verification Steps

1. **Run trigger script** to generate data:
   ```bash
   cd server && node trigger-metrics.js
   ```

2. **Wait 60 seconds** for export cycle

3. **Check Grafana** with query:
   ```promql
   {__name__=~"auth_.*_total"}
   ```

4. **Expected results**:
   - `auth_login_attempts_total` = 10
   - `auth_login_failure_total` = 10
   - `auth_sessions_active` (already visible)

## Common Issues

### "Metric not found" in Grafana

**Cause**: Counter has zero value
**Solution**: Generate events (use trigger script or real login attempts)

### "Only auth_sessions_active visible"

**Cause**:
- `auth_sessions_active` is a gauge (UpDownCounter), which exports immediately with initial value of 0
- Counters haven't been incremented yet

**Solution**: Run trigger script to increment counters

### "Metrics visible, then disappear"

**Cause**: Server restarted, counters reset to zero
**Solution**: Counters will reappear after first increment

## Debug Mode

To see metric export in real-time, check server logs for:
```
OTLPExportDelegate items to be sent {
  scopeMetrics: [ { scope: [Object], metrics: [Array] } ]
}
```

This appears every 60 seconds when metrics are exported.

## Related Files

- **[metrics.js](metrics.js)** - Metric definitions and recording functions
- **[tracing.js](tracing.js)** - OpenTelemetry configuration, export interval
- **[trigger-metrics.js](trigger-metrics.js)** - Script to generate test metrics
- **[index.js](index.js)** - Where metrics are recorded during operations

## Summary

✅ Metrics ARE being recorded and exported correctly
✅ You only see `auth_sessions_active` because it's a gauge (exports with value 0)
✅ Counter metrics need to be incremented before they appear
✅ Run `trigger-metrics.js` and wait 60 seconds to see all metrics in Grafana
