# Custom Application Metrics Guide

This document describes the custom metrics being exported to OpenTelemetry and how to query them in Grafana.

## 🔍 Finding Metrics in Grafana

**IMPORTANT:** Counter metrics are exported with a `_total` suffix in Prometheus format.

When searching in Grafana's metrics browser, look for:
- `auth_login_attempts_total` (not `auth.login.attempts`)
- `auth_login_success_total`
- `auth_login_failure_total`
- `auth_token_refresh_total`
- `auth_sessions_active` (gauge, no suffix)
- `rate_limit_hits_total`
- `rate_limit_blocks_total`

**Quick search:** Use `{__name__=~"auth_.*"}` to see all auth-related metrics.

## 📊 Available Custom Metrics

### Authentication Metrics

#### 1. **`auth.login.attempts`** (Counter)
Total number of login attempts (successful + failed).

**Labels:**
- `user_hash` - Hashed email address (SHA-256, first 16 chars)
- `with_captcha` - Whether captcha was used (`"true"` or `"false"`)

**Example Query (PromQL):**
```promql
# Login attempts per minute
rate(auth_login_attempts_total[5m])

# Login attempts by user
sum by (user_hash) (auth_login_attempts_total)
```

---

#### 2. **`auth.login.success`** (Counter)
Total number of successful login attempts.

**Labels:**
- `user_hash` - Hashed email address
- `with_captcha` - Whether captcha was used

**Example Query:**
```promql
# Successful logins per minute
rate(auth_login_success_total[5m])

# Success rate (percentage)
100 * rate(auth_login_success_total[5m]) / rate(auth_login_attempts_total[5m])
```

---

#### 3. **`auth.login.failure`** (Counter)
Total number of failed login attempts.

**Labels:**
- `user_hash` - Hashed email address
- `with_captcha` - Whether captcha was used
- `failure_reason` - Reason for failure:
  - `invalid_credentials` - Wrong password
  - `auth_code_failure` - Failed to get authorization code
  - `token_exchange_failed` - Token exchange failed
  - `exception` - Unexpected error

**Example Query:**
```promql
# Failed logins per minute
rate(auth_login_failure_total[5m])

# Failed logins by reason
sum by (failure_reason) (auth_login_failure_total)

# Failures for a specific user
auth_login_failure_total{user_hash="7c59631593ff21ea"}
```

---

#### 4. **`auth.token.refresh`** (Counter)
Total number of token refresh attempts.

**Labels:**
- `user_hash` - Hashed email address
- `success` - Whether refresh succeeded (`"true"` or `"false"`)

**Example Query:**
```promql
# Token refreshes per minute
rate(auth_token_refresh_total[5m])

# Token refresh success rate
100 * rate(auth_token_refresh_total{success="true"}[5m]) / rate(auth_token_refresh_total[5m])

# Failed refreshes (users who need to re-login)
rate(auth_token_refresh_total{success="false"}[5m])
```

---

### Rate Limiting Metrics

#### 5. **`rate_limit.hits`** (Counter)
Total number of requests blocked by rate limiting.

**Labels:**
- `endpoint` - The endpoint that was rate limited (e.g., `/api/auth/login`)
- `limit_type` - Type of rate limit (`auth` or `api`)
- `retry_after_minutes` - How long until user can retry
- `user_hash` - Hashed email (if available from request body)

**Example Query:**
```promql
# Rate limit hits per minute
rate(rate_limit_hits_total[5m])

# Rate limit hits by endpoint
sum by (endpoint) (rate_limit_hits_total)

# Users getting rate limited
sum by (user_hash) (rate_limit_hits_total)

# Average retry time for blocked users
avg(rate_limit_hits_total) by (retry_after_minutes)
```

---

#### 6. **`rate_limit.blocks`** (Counter)
Total number of new IP blocks created due to rate limiting.

**Labels:**
- `limit_type` - Type of rate limit (`auth` or `api`)
- `block_duration_minutes` - How long the block lasts
- `user_hash` - Hashed email (if available)

**Example Query:**
```promql
# New blocks per minute
rate(rate_limit_blocks_total[5m])

# Blocks by type
sum by (limit_type) (rate_limit_blocks_total)

# Total blocks in last hour
increase(rate_limit_blocks_total[1h])
```

---

### Session Metrics

#### 7. **`auth.sessions.active`** (UpDownCounter/Gauge)
Number of currently active sessions. Increases on login, decreases on logout.

**No labels**

**Example Query:**
```promql
# Current active sessions
auth_sessions_active

# Session changes over time
rate(auth_sessions_active[5m])

# Peak sessions in the last 24h
max_over_time(auth_sessions_active[24h])
```

---

## 📈 Useful Dashboards & Alerts

### Login Success Rate Dashboard

```promql
# Login Success Rate (%)
100 * (
  rate(auth_login_success_total[5m])
  /
  rate(auth_login_attempts_total[5m])
)
```

### Failed Login Reasons (Pie Chart)
```promql
sum by (failure_reason) (auth_login_failure_total)
```

### Users Being Rate Limited (Table)
```promql
topk(10, sum by (user_hash) (rate_limit_hits_total))
```

### Active Sessions Over Time (Graph)
```promql
auth_sessions_active
```

---

## 🚨 Recommended Alerts

### 1. Low Login Success Rate
```yaml
alert: LowLoginSuccessRate
expr: |
  100 * (
    rate(auth_login_success_total[5m])
    /
    rate(auth_login_attempts_total[5m])
  ) < 50
for: 10m
annotations:
  summary: "Login success rate below 50% for 10 minutes"
```

### 2. High Rate Limit Hits
```yaml
alert: HighRateLimitHits
expr: rate(rate_limit_hits_total[5m]) > 10
for: 5m
annotations:
  summary: "More than 10 rate limit hits per minute"
```

### 3. Token Refresh Failures
```yaml
alert: TokenRefreshFailures
expr: rate(auth_token_refresh_total{success="false"}[5m]) > 1
for: 5m
annotations:
  summary: "Users experiencing token refresh failures"
```

---

## 🔍 Finding Specific Users

All metrics include `user_hash` which is the first 16 characters of the SHA-256 hash of the user's email address.

To find metrics for a specific user:

```bash
# Hash an email address
echo -n "user@example.com" | openssl dgst -sha256 | cut -d' ' -f2 | cut -c1-16
```

Then query in Grafana:
```promql
auth_login_attempts_total{user_hash="a665a45920422f9d"}
```

---

## 📋 Metric Export Details

- **Export Interval:** Every 60 seconds
- **Protocol:** gRPC over HTTPS
- **Endpoint:** observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443
- **Authentication:** Bearer token

All metrics are automatically exported alongside:
- **Traces** (HTTP requests, Express routes)
- **Logs** (Application logs with PII sanitization)
- **System Metrics** (Node.js memory, event loop, etc.)

---

## 🎯 Example: Investigating Rate Limit Issues

### Step 1: Find users being rate limited
```promql
topk(10, sum by (user_hash) (rate_limit_hits_total))
```

### Step 2: Check their login history
```promql
auth_login_attempts_total{user_hash="<hash>"}
auth_login_failure_total{user_hash="<hash>"}
```

### Step 3: See their failure reasons
```promql
sum by (failure_reason) (auth_login_failure_total{user_hash="<hash>"})
```

### Step 4: Check when they can retry
```promql
rate_limit_hits_total{user_hash="<hash>"}
# Check retry_after_minutes label
```

---

## 🔧 Adding More Custom Metrics

To add additional metrics, edit [metrics.js](metrics.js):

```javascript
import { metrics } from '@opentelemetry/api';

const meter = metrics.getMeter('porsche-ev-insights-server', '1.0.0');

// Create your metric
const myCounter = meter.createCounter('my.custom.metric', {
  description: 'Description of my metric',
  unit: '1',
});

// Record it
export function recordMyMetric(value, attributes = {}) {
  myCounter.add(value, attributes);
}
```

Then import and call it in [index.js](index.js).

---

## 📚 Additional Resources

- [OpenTelemetry Metrics Spec](https://opentelemetry.io/docs/specs/otel/metrics/)
- [PromQL Basics](https://prometheus.io/docs/prometheus/latest/querying/basics/)
- [Grafana Dashboards](https://grafana.com/docs/grafana/latest/dashboards/)
