# Complete User Journey Tracing Guide

This guide shows how to trace a user from their first request through login and all subsequent actions using OpenTelemetry traces and session IDs.

## The Three Identifiers

| Identifier | Scope | Use Case |
|------------|-------|----------|
| **`trace_id`** | Single HTTP request | Track login flow before session exists |
| **`session_id`** | User session | Track all API calls after login |
| **`user_hash`** | User identity | Track all activity across all sessions |

---

## Tracing the Complete Journey

### Step 1: User Makes Login Request

When a user hits `/api/auth/login`, OpenTelemetry automatically:
- Generates a unique `trace_id` for this HTTP request
- Adds it to all logs/spans within this request
- Links all the OAuth steps together

**Query in Grafana:**
```promql
{component="auth"} |= "Starting login"
```

**Example log entry:**
```json
{
  "timestamp": "2026-03-12T14:30:00.123Z",
  "level": "info",
  "message": "Starting login",
  "user_hash": "7c59631593ff21ea",
  "trace_id": "915bee7954082f581505ada0607e2c42",
  "span_id": "c48b692d697fd67e",
  "withCaptcha": false,
  "component": "auth"
}
```

---

### Step 2: View Entire Login Flow by Trace ID

Use the `trace_id` from Step 1 to see all OAuth steps:

```promql
{trace_id="915bee7954082f581505ada0607e2c42"}
```

**This shows the complete login timeline:**
```
14:30:00.123 - [auth] Starting login
14:30:00.150 - [auth] Step 1: Initiating OAuth with PKCE
14:30:01.200 - [auth] Step 1 response
14:30:01.250 - [auth] Redirect to login
14:30:02.100 - [auth] Step 2: Submitting email
14:30:02.800 - [auth] Step 2 response
14:30:03.000 - [auth] Step 3: Submitting password
14:30:04.500 - [auth] Step 3 response
14:30:05.200 - [auth] Step 4: Following redirects
14:30:06.100 - [auth] Got authorization code, exchanging for tokens
14:30:06.500 - [auth] Login successful (session_id: abc123...)
```

---

### Step 3: Extract Session ID

From the "Login successful" log entry, get the `session_id`:

```json
{
  "message": "Login successful",
  "session_id": "7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345",
  "user_hash": "7c59631593ff21ea",
  "trace_id": "915bee7954082f581505ada0607e2c42",
  "component": "auth"
}
```

---

### Step 4: Track All API Calls in This Session

```promql
{session_id="7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345"}
```

**Shows:**
```
14:30:07.000 - [api] Fetched vehicles
14:30:08.500 - [api] Vehicle overview (VIN: WP0ZZZ...)
14:30:10.200 - [api] Full vehicle status
14:32:15.800 - [api] Trips API response
15:45:30.100 - [auth] Token refreshed
18:20:00.500 - [auth] User logged out
```

---

### Step 5: Track User Across All Sessions

See all activity for this user (multiple logins, sessions):

```promql
{user_hash="7c59631593ff21ea"}
```

**Shows multiple sessions over time:**
```
Mar 10 10:15 - Login successful (session_id: abc123...)
Mar 10 10:16 - Fetched vehicles
Mar 10 10:45 - User logged out

Mar 11 09:30 - Login successful (session_id: def456...)
Mar 11 09:31 - Fetched vehicles
Mar 11 09:32 - Failed to fetch vehicle status (error)
Mar 11 09:33 - User logged out

Mar 12 14:30 - Login successful (session_id: 7a8f3d...)
Mar 12 14:31 - Fetched vehicles
```

---

## Advanced Queries

### Find Failed Login Attempts with Full Trace

```promql
{component="auth"} |= "Login error" | json | user_hash="7c59631593ff21ea"
```

Then use the `trace_id` to see what went wrong:
```promql
{trace_id="<trace_id_from_error>"}
```

---

### Track Token Refresh Events

```promql
{session_id="7a8f3d9e2b1c..."} |= "Token refreshed"
```

---

### Find Sessions That Encountered Errors

```promql
{user_hash="7c59631593ff21ea", level="error"}
```

Then investigate specific sessions:
```promql
{session_id="<session_id_from_error>"}
```

---

### Correlate Login to First API Call

View the transition from login to first API request:

```promql
{user_hash="7c59631593ff21ea"} |= "Login successful" or "Fetched vehicles"
```

---

## Visualization in Grafana

### Timeline View

Use Grafana's **Explore** tab with Loki:

1. Query: `{user_hash="7c59631593ff21ea"}`
2. Switch to **Table** view
3. Columns: `timestamp`, `message`, `trace_id`, `session_id`, `component`
4. Sort by: `timestamp ASC`

This shows the complete user journey chronologically.

---

### Trace View (Jaeger/Tempo)

If you have distributed tracing enabled:

1. Go to Grafana → **Explore** → **Tempo/Jaeger**
2. Search by `trace_id`
3. View the **flame graph** showing:
   - HTTP request → Login → OAuth steps → Token exchange
   - All timing information
   - Parent-child span relationships

---

## How to Get IDs from Grafana

### Get User Hash from Email
```bash
echo -n "user@example.com" | openssl dgst -sha256 | cut -d' ' -f2 | cut -c1-16
```

### Get Trace ID
Look in any log entry during a request - it's automatically added by OpenTelemetry:
```json
{
  "trace_id": "915bee7954082f581505ada0607e2c42",
  "span_id": "c48b692d697fd67e"
}
```

### Get Session ID
Look in the "Login successful" log entry or any API log after login:
```json
{
  "session_id": "7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345"
}
```

---

## Debugging Workflow

### Scenario: User Reports Login Issue

**Step 1:** Get their user hash
```bash
echo -n "user@example.com" | openssl dgst -sha256 | cut -d' ' -f2 | cut -c1-16
```

**Step 2:** Find their recent login attempts
```promql
{user_hash="7c59631593ff21ea", component="auth"} |= "Starting login"
```

**Step 3:** Pick a failed attempt and get the trace_id

**Step 4:** View the complete OAuth flow
```promql
{trace_id="<trace_id>"}
```

**Step 5:** Identify the failure point
Look for error messages in the trace timeline.

---

## Key Insights

### Why Three Identifiers?

1. **`trace_id`**
   - Automatically generated by OpenTelemetry
   - Exists before user is authenticated
   - Tracks a single HTTP request
   - Perfect for debugging login flows

2. **`session_id`**
   - Created after successful login
   - Persists across multiple HTTP requests
   - Tracks authenticated user activity
   - Used for session-specific debugging

3. **`user_hash`**
   - Privacy-safe user identifier
   - Spans all sessions for a user
   - Used for user-level analytics
   - Correlates multiple logins

---

## Example: Complete User Journey Query

To see EVERYTHING for a user (all logins, all sessions, all actions):

```promql
{user_hash="7c59631593ff21ea"}
| line_format "{{.timestamp}} [{{.component}}] {{.message}} (trace={{.trace_id | trunc 8}}, session={{.session_id | trunc 8}})"
```

Output:
```
2026-03-12 14:30:00 [auth] Starting login (trace=915bee79, session=)
2026-03-12 14:30:06 [auth] Login successful (trace=915bee79, session=7a8f3d9e)
2026-03-12 14:30:07 [api] Fetched vehicles (trace=a1b2c3d4, session=7a8f3d9e)
2026-03-12 14:30:08 [api] Vehicle overview (trace=e5f6g7h8, session=7a8f3d9e)
```

Notice:
- Before login: No session_id
- After login: session_id present
- Each HTTP request: Different trace_id
- All for same user: Same user_hash

---

## Tips

1. **Login debugging**: Start with `trace_id`
2. **API call debugging**: Use `session_id`
3. **User behavior analysis**: Use `user_hash`
4. **Performance analysis**: Use OpenTelemetry traces (flame graphs)
5. **Error investigation**: Combine all three identifiers

---

## Related Documentation

- **[SESSION_TRACKING.md](SESSION_TRACKING.md)** - Session ID usage and queries
- **[METRICS.md](METRICS.md)** - Custom metrics for rate tracking
- **[SECURITY.md](SECURITY.md)** - Security implementation details
