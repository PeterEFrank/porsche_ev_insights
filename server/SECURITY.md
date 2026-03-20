# Security Features & Best Practices

This document outlines the security features implemented in the Porsche EV Insights server and best practices for secure operation.

## 🔒 Implemented Security Features

### 1. **Encrypted Token Storage**
- **What:** OAuth tokens are encrypted at rest using AES-256-GCM
- **Why:** Prevents token theft if filesystem is compromised
- **Implementation:** [encryption.js](encryption.js)
- **Key Storage:** `TOKEN_ENCRYPTION_KEY` environment variable

**How it works:**
- Uses PBKDF2 key derivation with 100,000 iterations
- Unique salt and IV per encryption
- Authenticated encryption with GCM mode
- File permissions set to 0600 (owner read/write only)

### 2. **PII Sanitization in Logs**
- **What:** Email addresses and PII are hashed before sending to OpenTelemetry
- **Why:** Protects user privacy and ensures GDPR/CCPA compliance
- **Implementation:** [pii-sanitizer.js](pii-sanitizer.js)

**What gets sanitized:**
- Email addresses → SHA-256 hash (first 16 chars)
- Usernames that look like emails → SHA-256 hash
- Automatically applied to all log statements

**Example:**
```javascript
// Before: email: "user@example.com"
// After:  emailHash: "a665a45920422f9d"
```

### 3. **Rate Limiting**
- **What:** Request rate limiting on all endpoints to prevent abuse
- **Implementation:** [rate-limiter.js](rate-limiter.js)

**Authentication Endpoints:**
- 5 requests per minute
- 15-minute block after exceeding limit
- Applies to `/api/auth/login` and `/api/auth/refresh`

**API Endpoints:**
- 100 requests per minute
- 5-minute block after exceeding limit
- Applies to all `/api/vehicles/*` endpoints

### 4. **Cryptographically Secure Session IDs**
- **What:** Session IDs generated using `crypto.randomBytes(32)`
- **Why:** Prevents session hijacking through ID prediction
- **Before:** `Math.random().toString(36)` (predictable)
- **After:** 64-character hex string (256 bits of entropy)

### 5. **Sanitized Error Messages**
- **What:** Generic error messages sent to clients
- **Why:** Prevents information leakage about server internals
- **Implementation:** Detailed errors logged server-side only

**Example:**
```javascript
// Client receives: "Unable to retrieve vehicle data. Please try again."
// Server logs:     "Failed to fetch vehicles: Connection timeout at api.ppa.porsche.com:443"
```

### 6. **Secure File Permissions**
- **What:** Sensitive files written with 0600 permissions
- **Why:** Only the file owner can read/write
- **Applies to:** `.tokens.json`, `.env`

### 7. **PKCE for OAuth**
- **What:** Proof Key for Code Exchange in OAuth flow
- **Why:** Prevents authorization code interception attacks
- **Implementation:** SHA-256 code challenge/verifier

## ⚙️ Configuration

### Required Environment Variables

```bash
# Token encryption key (REQUIRED for encrypted storage)
TOKEN_ENCRYPTION_KEY=<64-char-hex-string>

# Generate with:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### File Permissions

Ensure these files have restricted permissions:

```bash
chmod 600 /Users/pfrank/code/porsche_ev_insights2/server/.env
chmod 600 /Users/pfrank/code/porsche_ev_insights2/server/.tokens.json
```

## 🚨 Critical Security Tasks

### Immediate Actions Required

1. **Rotate OTEL_BEARER_TOKEN**
   - The current token was exposed in git history
   - Generate a new token from your observability platform
   - Update `.env` file

2. **Verify .env and .tokens.json are in .gitignore**
   ```bash
   git check-ignore .env .tokens.json
   ```
   Should output both file paths if properly ignored.

3. **Review git history for secrets**
   ```bash
   git log -p --all -S 'OTEL_BEARER_TOKEN' | grep -A5 -B5 'OTEL_BEARER_TOKEN'
   ```

4. **Delete token backup after verification**
   ```bash
   rm /Users/pfrank/code/porsche_ev_insights2/server/.tokens.json.backup
   ```

## 🔐 Security Best Practices

### For Development

1. **Never commit secrets to git**
   - Always use `.env` files for sensitive data
   - Verify `.env` is in `.gitignore`
   - Use placeholder values in example files

2. **Rotate credentials regularly**
   - Change `TOKEN_ENCRYPTION_KEY` periodically
   - Rotate API bearer tokens every 90 days
   - Invalidate old sessions when rotating keys

3. **Use HTTPS in production**
   - Never run this server over HTTP in production
   - Use TLS 1.3 if possible
   - Consider using a reverse proxy (nginx, Caddy)

4. **Monitor for suspicious activity**
   - Watch OpenTelemetry logs for rate limit hits
   - Alert on failed authentication attempts
   - Track unusual access patterns

### For Production Deployment

**⚠️ WARNING:** This server is designed for **local development only**. If deploying to production:

1. **Use a proper secrets manager**
   - AWS Secrets Manager
   - HashiCorp Vault
   - Azure Key Vault

2. **Add CSRF protection**
   - Use CSRF tokens for state-changing operations
   - Implement SameSite cookie attributes

3. **Add security headers**
   - Install and configure [helmet.js](https://helmetjs.github.io/)
   - Set Content-Security-Policy
   - Enable HSTS

4. **Use Redis for rate limiting**
   - In-memory rate limiter doesn't scale across instances
   - Use Redis-backed rate limiting (e.g., [express-rate-limit](https://github.com/express-rate-limit/express-rate-limit) with Redis store)

5. **Add input validation**
   - Validate email format
   - Validate VIN format (17 alphanumeric characters)
   - Sanitize all user inputs

6. **Implement proper CORS**
   - Use explicit allowlist of origins
   - Remove wildcard patterns
   - Validate Origin header

7. **Add audit logging**
   - Log all authentication events
   - Log all token operations
   - Retain logs for compliance

## 🛡️ Threat Model

### Assets Protected
- User OAuth tokens (access & refresh)
- User email addresses
- Vehicle data and telemetry
- OpenTelemetry bearer token

### Threats Mitigated
- ✅ Token theft from filesystem (encryption)
- ✅ Session hijacking (secure session IDs)
- ✅ Brute force attacks (rate limiting)
- ✅ Information leakage (sanitized errors)
- ✅ PII exposure in logs (PII sanitization)
- ✅ Authorization code interception (PKCE)

### Remaining Risks
- ⚠️ Man-in-the-middle attacks (mitigate with HTTPS)
- ⚠️ XSS attacks (mitigate with CSP headers)
- ⚠️ CSRF attacks (mitigate with CSRF tokens)
- ⚠️ Memory dumps could expose encryption key (mitigate with HSM/secure enclaves)

## 📋 Security Checklist

Before deploying or sharing this code:

- [ ] `TOKEN_ENCRYPTION_KEY` is set and never committed
- [ ] `OTEL_BEARER_TOKEN` has been rotated
- [ ] `.env` and `.tokens.json` are in `.gitignore`
- [ ] File permissions are 0600 for sensitive files
- [ ] Git history has been checked for leaked secrets
- [ ] Rate limiting is enabled
- [ ] Error messages are generic
- [ ] PII sanitization is working
- [ ] Token encryption is working
- [ ] Backup files (`.tokens.json.backup`) deleted

## 🔍 Auditing & Monitoring

### Check for security issues

```bash
# Check file permissions
ls -la .env .tokens.json

# Check for exposed secrets in git history
git log --all --full-history --source -- '*/.env' '*/.tokens.json'

# Check for rate limit blocks in logs
grep -i "rate limit" /tmp/server-logs.log

# Check for failed authentication attempts
grep -i "invalid credentials" /tmp/server-logs.log
```

### OpenTelemetry Queries

Monitor security events in Grafana:

```logql
# Rate limit violations
{service_name="porsche-ev-insights-server"} |= "rate limit"

# Failed login attempts
{service_name="porsche-ev-insights-server"} |= "Invalid credentials"

# Token refresh failures
{service_name="porsche-ev-insights-server"} |= "Token refresh failed"
```

## 📚 Additional Resources

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Node.js Security Best Practices](https://nodejs.org/en/docs/guides/security/)
- [Express Security Best Practices](https://expressjs.com/en/advanced/best-practice-security.html)
- [NIST Cybersecurity Framework](https://www.nist.gov/cyberframework)

## 🆘 Incident Response

If you suspect a security breach:

1. **Immediately rotate all credentials**
   - Generate new `TOKEN_ENCRYPTION_KEY`
   - Rotate `OTEL_BEARER_TOKEN`
   - Invalidate all user sessions

2. **Review logs for suspicious activity**
   - Check authentication logs
   - Check rate limit logs
   - Check API access patterns

3. **Assess the impact**
   - What data was potentially exposed?
   - Were tokens compromised?
   - Were PII records accessed?

4. **Notify affected users** (if applicable)
   - Follow data breach notification requirements
   - Provide guidance on next steps

## 📧 Reporting Security Issues

If you discover a security vulnerability, please report it privately to the repository maintainer. Do not open public issues for security vulnerabilities.
