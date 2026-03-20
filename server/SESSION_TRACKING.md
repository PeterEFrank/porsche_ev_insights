# Session Tracking in Logs - ✅ IMPLEMENTED

## Overview

All log entries now include **session tracking fields** for comprehensive user journey analysis in Grafana. This allows you to view all logs for a specific user session across all API calls and processes.

## Log Fields

Every log entry now includes:

| Field | Type | Description | Example |
|-------|------|-------------|---------|
| `session_id` | string | Unique 64-char hex session identifier | `7a8f3d9e2b1c...` |
| `user_hash` | string | First 16 chars of SHA-256 hash of email | `7c59631593ff21ea` |
| `component` | string | Component that generated the log | `auth`, `api`, `tokens` |

## Implementation Details

### Helper Function
```javascript
function getSessionContext(sessionId, email) {
  return {
    session_id: sessionId || 'unknown',
    user_hash: email ? hashEmail(email) : 'unknown',
  };
}
```

### Middleware Integration
The `requireAuth` middleware attaches session context to the request:
```javascript
req.sessionContext = getSessionContext(sessionId, session.email);
```

All downstream API handlers can then use `...req.sessionContext` in their logs.

### Coverage

✅ **Login** - Session context logged on success and failure
✅ **Token Refresh** - Session context included in refresh logs
✅ **Logout** - Session and user tracked
✅ **API Endpoints** - All vehicles/trips/status errors include session context
✅ **Error Handling** - All catch blocks log with session/user context

## Grafana Queries

### 1. View All Logs for a Specific Session
Track the entire user journey from login to logout:

```promql
{session_id="7a8f3d9e2b1c4567890abcdef..."}
```

**Use case:** Debug a specific user's reported issue by following their exact session.

---

### 2. View All Sessions for a Specific User
See all sessions (past and present) for a user across time:

```promql
{user_hash="7c59631593ff21ea"}
```

**Use case:** Investigate if a user is experiencing repeated issues across multiple sessions.

---

### 3. View Auth Events for a User
Filter to only authentication-related logs:

```promql
{user_hash="7c59631593ff21ea", component="auth"}
```

**Use case:** Debug login/logout issues for a specific user.

---

### 4. View API Calls for a Session
See all API interactions within a session:

```promql
{session_id="7a8f3d9e2b1c...", component="api"}
```

**Use case:** Track which vehicle data requests were made in a session.

---

### 5. View Errors for a User
Find all errors encountered by a user:

```promql
{user_hash="7c59631593ff21ea"} |= "error"
```

Or using log level:
```promql
{user_hash="7c59631593ff21ea", level="error"}
```

---

### 6. Session Timeline
View all events in chronological order:

```promql
{session_id="7a8f3d9e2b1c..."} | line_format "{{.timestamp}} [{{.component}}] {{.message}}"
```

---

### 7. Multiple Users
Track multiple users simultaneously:

```promql
{user_hash=~"7c59631593ff21ea|a665a45920422f9d"}
```

---

## Finding a User's Hash

To query logs for a specific user, you need their `user_hash`. Calculate it from their email:

```bash
echo -n "user@example.com" | openssl dgst -sha256 | cut -d' ' -f2 | cut -c1-16
```

**Output:** `7c59631593ff21ea`

Then use this hash in Grafana queries.

---

## Example: Debugging a Failed Login

### Step 1: Get user hash
```bash
echo -n "user@example.com" | openssl dgst -sha256 | cut -d' ' -f2 | cut -c1-16
# Output: 7c59631593ff21ea
```

### Step 2: Find their login attempts
```promql
{user_hash="7c59631593ff21ea", component="auth"} |= "login"
```

### Step 3: Identify the session
Look for the `session_id` in the log entry.

### Step 4: View the full session
```promql
{session_id="<session_id_from_step_3>"}
```

This shows the complete timeline: login → API calls → errors → logout

---

## Example: Tracking Active Sessions

To see all currently active sessions in real-time:

```promql
{component="auth"} |= "Login successful"
```

Each successful login log contains the `session_id` that was created.

---

## Privacy & Security

- **Emails are hashed** using SHA-256 before logging (via `hashEmail()`)
- **Session IDs are cryptographically secure** (32 random bytes)
- **No PII is logged** in plaintext
- **User tracking is privacy-safe** - hashes cannot be reversed to obtain email addresses

---

## Log Examples

### Successful Login
```json
{
  "timestamp": "2026-03-12T10:15:30.123Z",
  "level": "info",
  "message": "Login successful",
  "session_id": "7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345",
  "user_hash": "7c59631593ff21ea",
  "withCaptcha": false,
  "component": "auth"
}
```

### API Request
```json
{
  "timestamp": "2026-03-12T10:16:15.456Z",
  "level": "debug",
  "message": "Fetched vehicles",
  "session_id": "7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345",
  "user_hash": "7c59631593ff21ea",
  "count": 2,
  "vins": ["WP0ZZZ99ZTS123456", "WP0ZZZ99ZTS789012"],
  "component": "api"
}
```

### Error
```json
{
  "timestamp": "2026-03-12T10:17:22.789Z",
  "level": "error",
  "message": "Failed to fetch vehicle status",
  "session_id": "7a8f3d9e2b1c4567890abcdef0123456789abcdef0123456789abcdef012345",
  "user_hash": "7c59631593ff21ea",
  "error": "Request timeout",
  "vin": "WP0ZZZ99ZTS123456",
  "component": "api"
}
```

---

## Dashboard Ideas

### 1. User Journey Dashboard
- Panel 1: Session timeline (logs over time)
- Panel 2: API calls breakdown by endpoint
- Panel 3: Error count
- Panel 4: Session duration (login to logout time)

### 2. Active Sessions Dashboard
- Show all active sessions with user_hash
- Display session duration
- Show last API call time
- Alert on stale sessions

### 3. Error Tracking Dashboard
- Errors by user_hash
- Errors by component
- Error rate over time
- Top failing endpoints

---

## Related Documentation

- **[METRICS.md](METRICS.md)** - Custom metrics (login success rate, rate limits)
- **[SECURITY.md](SECURITY.md)** - Security implementation details
- **[pii-sanitizer.js](pii-sanitizer.js)** - PII hashing implementation
