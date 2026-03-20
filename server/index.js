/**
 * Porsche Connect API Proxy Server
 *
 * This server handles OAuth2 authentication with Porsche Connect
 * and proxies API requests to avoid CORS issues in the browser.
 */

// Initialize OpenTelemetry tracing BEFORE any other imports
import './tracing.js';
import rawLogger from './logger.js';
import { createSafeLogger, hashEmail } from './pii-sanitizer.js';
import { encrypt, decrypt } from './encryption.js';
import { authRateLimiter, apiRateLimiter } from './rate-limiter.js';
import {
  recordLoginAttempt,
  recordTokenRefresh,
  recordSessionCreated,
  recordSessionTerminated
} from './metrics.js';
import { publishLoginRequest } from './kafka-producer.js';
import { getConsumer } from './kafka-client.js';
import { v4 as uuidv4 } from 'uuid';
import { trace } from '@opentelemetry/api';

import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import { JSDOM } from 'jsdom';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Wrap logger with automatic PII sanitization
const logger = createSafeLogger(rawLogger);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

// Token persistence file path
const TOKEN_FILE = path.join(__dirname, '.tokens.json');

// Porsche Connect API configuration (updated to match current mobile app flow)
const CONFIG = {
  AUTHORIZATION_SERVER: 'identity.porsche.com',
  API_BASE_URL: 'https://api.ppa.porsche.com/app',
  CLIENT_ID: 'qIkoJqlAXvbj4R3j12ct3zdinPId0Zbl',
  X_CLIENT_ID: '09fcb5d8-d4ad-48e8-a0e8-a9c7cb1b9cbc',
  REDIRECT_URI: 'https://security.porsche.com/auth/en-GB/app/callback',
  USER_AGENT: 'de.porsche.one/18.26.09-row+162630 (android)',
  SCOPES: [
    'openid', 'profile', 'email', 'offline_access', 'mbb', 'ssodb',
    'badge', 'vin', 'dealers', 'cars', 'charging', 'manageCharging',
    'pid:user_profile.porscheid:read', 'pid:user_profile.vehicles:read'
  ]
};

// PKCE helpers
function generatePKCEVerifier() {
  return crypto.randomBytes(64).toString('base64url');
}

function buildPKCEChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

// Extract Auth0 universal login context from inline base64 JSON in HTML
function extractUniversalLoginContext(html) {
  const match = html.match(/atob\("([A-Za-z0-9+/=]+)"\)/);
  if (!match) return null;
  try {
    const payload = Buffer.from(match[1], 'base64').toString('utf-8');
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

// Trip statistics measurement keys
const TRIP_STATISTICS = [
  'TRIP_STATISTICS_CYCLIC',
  'TRIP_STATISTICS_LONG_TERM',
  'TRIP_STATISTICS_LONG_TERM_HISTORY',
  'TRIP_STATISTICS_SHORT_TERM_HISTORY',
  'TRIP_STATISTICS_CYCLIC_HISTORY',
  'TRIP_STATISTICS_SHORT_TERM'
];

// Vehicle measurements for overview
const MEASUREMENTS = [
  'BATTERY_LEVEL', 'E_RANGE', 'MILEAGE', 'GPS_LOCATION',
  'CHARGING_SUMMARY', 'CHARGING_RATE', 'LOCK_STATE_VEHICLE'
];

// All available measurements (from pyporscheconnectapi)
const ALL_MEASUREMENTS = [
  // Battery & Charging
  'BATTERY_LEVEL', 'BATTERY_CHARGING_STATE', 'E_RANGE', 'RANGE',
  'CHARGING_SUMMARY', 'CHARGING_RATE', 'CHARGING_PROFILES', 'CHARGING_SETTINGS',
  // Vehicle Status
  'MILEAGE', 'GPS_LOCATION', 'LOCK_STATE_VEHICLE', 'PARKING_BRAKE', 'PARKING_LIGHT',
  // Doors & Lids
  'OPEN_STATE_DOOR_FRONT_LEFT', 'OPEN_STATE_DOOR_FRONT_RIGHT',
  'OPEN_STATE_DOOR_REAR_LEFT', 'OPEN_STATE_DOOR_REAR_RIGHT',
  'OPEN_STATE_LID_FRONT', 'OPEN_STATE_LID_REAR',
  'OPEN_STATE_WINDOW_FRONT_LEFT', 'OPEN_STATE_WINDOW_FRONT_RIGHT',
  'OPEN_STATE_WINDOW_REAR_LEFT', 'OPEN_STATE_WINDOW_REAR_RIGHT',
  'OPEN_STATE_SUNROOF', 'OPEN_STATE_SUNROOF_REAR', 'OPEN_STATE_TOP', 'OPEN_STATE_SPOILER',
  'OPEN_STATE_CHARGE_FLAP_LEFT', 'OPEN_STATE_CHARGE_FLAP_RIGHT', 'OPEN_STATE_SERVICE_FLAP',
  // Tire Pressure
  'TIRE_PRESSURE',
  // Climate
  'CLIMATIZER_STATE', 'HEATING_STATE', 'HVAC_STATE',
  // Service
  'MAIN_SERVICE_RANGE', 'MAIN_SERVICE_TIME',
  'INTERMEDIATE_SERVICE_RANGE', 'INTERMEDIATE_SERVICE_TIME',
  'OIL_SERVICE_RANGE', 'OIL_SERVICE_TIME',
  'OIL_LEVEL_CURRENT', 'OIL_LEVEL_MAX', 'OIL_LEVEL_MIN_WARNING',
  'SERVICE_PREDICTIONS',
  // Fuel (for hybrids)
  'FUEL_LEVEL', 'FUEL_RESERVE',
  // Security & Alarm
  'ALARM_STATE', 'THEFT_STATE', 'GLOBAL_PRIVACY_MODE',
  // Misc
  'DEPARTURES', 'TIMERS', 'BLEID_DDADATA', 'PAIRING_CODE',
  'REMOTE_ACCESS_AUTHORIZATION', 'VTS_MODES', 'ACV_STATE',
  'PRED_PRECON_LOCATION_EXCEPTIONS', 'PRED_PRECON_USER_SETTINGS'
];

// In-memory token storage (in production, use Redis or database)
const tokenStore = new Map();

// Temporary storage for captcha sessions (cookies needed for retry)
const captchaSessionStore = new Map();

// Pending login requests awaiting Kafka response
// Maps requestId -> { resolve, reject, timer }
const pendingLogins = new Map();

/**
 * Create session context for logging
 * This allows tracking all logs for a specific session/user in Grafana
 */
function getSessionContext(sessionId, email) {
  return {
    session_id: sessionId || 'unknown',
    user_hash: email ? hashEmail(email) : 'unknown',
  };
}

// Load persisted tokens on startup
function loadTokens() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
      if (!encryptionKey) {
        logger.error('TOKEN_ENCRYPTION_KEY not set, cannot load tokens', { component: 'tokens' });
        return;
      }

      const encryptedData = fs.readFileSync(TOKEN_FILE, 'utf8');
      const decryptedData = decrypt(encryptedData, encryptionKey);
      const data = JSON.parse(decryptedData);

      for (const [sessionId, session] of Object.entries(data)) {
        // Only load tokens that haven't expired (with 5 min buffer)
        if (session.expiresAt > Date.now() + 300000) {
          tokenStore.set(sessionId, session);
          logger.info('Restored session', { email: session.email, component: 'tokens' });
        } else if (session.refreshToken) {
          // Token expired but has refresh token - still load it, will refresh on use
          tokenStore.set(sessionId, session);
          logger.info('Restored expired session (will refresh)', { email: session.email, component: 'tokens' });
        }
      }
      logger.info('Loaded sessions from disk', { count: tokenStore.size, component: 'tokens' });
    }
  } catch (e) {
    logger.warn('Failed to load tokens', { error: e.message, component: 'tokens' });
  }
}

// Save tokens to disk (encrypted)
function saveTokens() {
  try {
    const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
    if (!encryptionKey) {
      logger.error('TOKEN_ENCRYPTION_KEY not set, cannot save tokens', { component: 'tokens' });
      return;
    }

    const data = Object.fromEntries(tokenStore);
    const jsonData = JSON.stringify(data, null, 2);
    const encryptedData = encrypt(jsonData, encryptionKey);

    // Write with secure permissions (0600 = read/write for owner only)
    fs.writeFileSync(TOKEN_FILE, encryptedData, { mode: 0o600 });
  } catch (e) {
    logger.warn('Failed to save tokens', { error: e.message, component: 'tokens' });
  }
}

// Load tokens on startup
loadTokens();

// CORS configuration for development proxy server
// NOTE: This server is for LOCAL DEVELOPMENT ONLY and is never deployed to production.
// Production builds are static files served from GitHub Pages without this server.
// Allowing local network IPs (192.168.x.x, 10.x.x.x) enables testing from mobile devices.
app.use(cors({
  origin: function(origin, callback) {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    // Allow localhost and private network IPs for mobile testing
    if (origin.match(/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):\d+$/)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));
app.use(express.json());

// Helper to generate random state for OAuth
function generateState() {
  return Math.random().toString(36).substring(2, 15);
}

// Cookie jar: merges cookies by name so updated values replace old ones
function mergeCookies(existingCookieStr, response) {
  const jar = new Map();
  // Parse existing cookies
  if (existingCookieStr) {
    for (const pair of existingCookieStr.split('; ')) {
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) jar.set(pair.substring(0, eqIdx), pair);
    }
  }
  // Merge new Set-Cookie headers (overwrite by name)
  const setCookies = response.headers.raw()['set-cookie'] || [];
  for (const raw of setCookies) {
    const nameValue = raw.split(';')[0];
    const eqIdx = nameValue.indexOf('=');
    if (eqIdx > 0) jar.set(nameValue.substring(0, eqIdx), nameValue);
  }
  return Array.from(jar.values()).join('; ');
}

// Helper to resolve potentially relative URLs
function resolveUrl(location, baseUrl) {
  if (!location) return null;
  if (location.startsWith('http://') || location.startsWith('https://')) {
    return location;
  }
  // Relative URL - resolve against base
  try {
    return new URL(location, baseUrl).toString();
  } catch {
    return null;
  }
}

// OAuth2 Authentication endpoint (Kafka-based microservices architecture)
app.post('/api/auth/login', authRateLimiter, async (req, res) => {
  const span = trace.getActiveSpan();
  const { email, password, captchaCode, captchaState, loginFlowId } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const requestId = uuidv4();
  const ipAddress = req.ip || req.connection.remoteAddress;

  // Extract login flow ID from header or body (correlation ID for multi-step flows)
  const flowId = req.get('X-Login-Flow-Id') || loginFlowId;

  logger.info('Sending login request to login-server', {
    email,
    trace_id: span?.spanContext().traceId,
    request_id: requestId,
    login_flow_id: flowId,  // Correlation ID for linking multi-step login attempts
    withCaptcha: !!captchaCode,
    component: 'auth'
  });

  // Create a promise that will be resolved by the Kafka consumer
  const loginPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingLogins.delete(requestId);
      reject(new Error('Login timeout - no response from login server'));
    }, 30000); // 30 second timeout

    pendingLogins.set(requestId, { resolve, reject, timer });
  });

  try {
    // Publish login request to Kafka (login-server will process it)
    await publishLoginRequest(email, password, requestId, ipAddress, captchaCode, captchaState, flowId);

    logger.info('Login request sent to Kafka, waiting for response', {
      trace_id: span?.spanContext().traceId,
      request_id: requestId,
      login_flow_id: flowId,
      component: 'auth'
    });

    // Wait for response from login-server via Kafka
    const result = await loginPromise;

    // Handle captcha required response
    if (result.error === 'captcha_required') {
      logger.info('Captcha required (from login-server)', {
        trace_id: span?.spanContext().traceId,
        request_id: requestId,
        login_flow_id: flowId,
        component: 'auth'
      });

      return res.status(400).json({
        error: 'Captcha required',
        captchaRequired: true,
        captchaImage: result.captcha_image,
        captchaState: result.captcha_state,
        loginFlowId: flowId  // Return flow ID so frontend can send it with captcha
      });
    }

    // Handle successful login
    if (result.success) {
      // Create session with tokens received from login-server
      const sessionId = crypto.randomBytes(32).toString('hex');
      const { accessToken, refreshToken, expiresAt } = result.tokens;

      tokenStore.set(sessionId, {
        accessToken,
        refreshToken,
        expiresAt,
        email: result.email
      });
      saveTokens(); // Persist to disk

      // Record successful login and session creation
      recordLoginAttempt(result.email, true, null, !!captchaCode);
      recordSessionCreated(result.email);

      logger.info('Login successful (via login-server)', {
        ...getSessionContext(sessionId, result.email),
        trace_id: span?.spanContext().traceId,
        request_id: requestId,
        login_flow_id: flowId,
        withCaptcha: !!captchaCode,
        component: 'auth'
      });

      return res.json({
        sessionId,
        expiresIn: Math.floor((expiresAt - Date.now()) / 1000)
      });
    }

    // Handle failed login
    logger.info('Login failed (via login-server)', {
      trace_id: span?.spanContext().traceId,
      request_id: requestId,
      login_flow_id: flowId,
      error: result.error,
      component: 'auth'
    });

    return res.status(401).json({
      error: result.error || 'Authentication failed'
    });

  } catch (error) {
    // Clean up pending request on error
    const pending = pendingLogins.get(requestId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingLogins.delete(requestId);
    }

    logger.error('Login error', {
      trace_id: span?.spanContext().traceId,
      request_id: requestId,
      user_hash: hashEmail(email),
      error: error.message,
      stack: error.stack,
      component: 'auth'
    });
    recordLoginAttempt(email, false, 'exception', !!captchaCode);
    // Return generic error message to prevent information leakage
    res.status(500).json({ error: 'Authentication failed. Please try again.' });
  }
});

// Refresh token endpoint
app.post('/api/auth/refresh', authRateLimiter, async (req, res) => {
  const { sessionId } = req.body;
  const session = tokenStore.get(sessionId);

  if (!session?.refreshToken) {
    return res.status(401).json({ error: 'Invalid session' });
  }

  try {
    const tokenUrl = `https://${CONFIG.AUTHORIZATION_SERVER}/oauth/token`;
    const tokenResponse = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': CONFIG.USER_AGENT
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: CONFIG.CLIENT_ID,
        refresh_token: session.refreshToken
      }).toString()
    });

    if (!tokenResponse.ok) {
      tokenStore.delete(sessionId);
      saveTokens(); // Persist deletion
      recordTokenRefresh(session.email, false);
      return res.status(401).json({ error: 'Token refresh failed' });
    }

    const tokens = await tokenResponse.json();

    // Update stored tokens
    session.accessToken = tokens.access_token;
    session.refreshToken = tokens.refresh_token || session.refreshToken;
    session.expiresAt = Date.now() + (tokens.expires_in * 1000);
    tokenStore.set(sessionId, session);
    saveTokens(); // Persist to disk

    recordTokenRefresh(session.email, true);

    logger.info('Token refreshed', {
      ...getSessionContext(sessionId, session.email),
      component: 'auth'
    });

    res.json({
      expiresIn: tokens.expires_in
    });

  } catch (error) {
    logger.error('Token refresh failed', {
      ...getSessionContext(sessionId, session?.email),
      error: error.message,
      stack: error.stack,
      component: 'auth'
    });
    if (session?.email) {
      recordTokenRefresh(session.email, false);
    }
    res.status(500).json({ error: 'Token refresh failed. Please log in again.' });
  }
});

// Middleware to check auth
function requireAuth(req, res, next) {
  const sessionId = req.headers['x-session-id'];
  const session = tokenStore.get(sessionId);

  if (!session) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Check if token is expired (with 60s leeway)
  if (Date.now() > session.expiresAt - 60000) {
    return res.status(401).json({ error: 'Token expired', needsRefresh: true });
  }

  req.session = session;
  req.sessionId = sessionId;
  // Attach session context for logging
  req.sessionContext = getSessionContext(sessionId, session.email);
  next();
}

// Get vehicles list
app.get('/api/vehicles', apiRateLimiter, requireAuth, async (req, res) => {
  try {
    const response = await fetch(`${CONFIG.API_BASE_URL}/connect/v1/vehicles`, {
      headers: {
        'Authorization': `Bearer ${req.session.accessToken}`,
        'User-Agent': CONFIG.USER_AGENT,
        'x-client-id': CONFIG.X_CLIENT_ID
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error('Vehicles API error', {
        ...req.sessionContext,
        error: errorText,
        status: response.status,
        component: 'api'
      });
      return res.status(response.status).json({ error: 'Failed to fetch vehicles' });
    }

    const vehicles = await response.json();

    // Log vehicle info for each vehicle
    logger.debug('Fetched vehicles', {
      ...req.sessionContext,
      count: vehicles.length,
      vins: vehicles.map(v => v.vin),
      component: 'api'
    });

    res.json(vehicles);

  } catch (error) {
    logger.error('Failed to fetch vehicles', {
      ...req.sessionContext,
      error: error.message,
      stack: error.stack,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve vehicle data. Please try again.' });
  }
});

// Get vehicle overview (status, battery, location, etc.)
app.get('/api/vehicles/:vin/overview', apiRateLimiter, requireAuth, async (req, res) => {
  const { vin } = req.params;

  try {
    const measurements = MEASUREMENTS.map(m => `mf=${m}`).join('&');
    const response = await fetch(
      `${CONFIG.API_BASE_URL}/connect/v1/vehicles/${vin}?${measurements}`,
      {
        headers: {
          'Authorization': `Bearer ${req.session.accessToken}`,
          'User-Agent': CONFIG.USER_AGENT,
          'x-client-id': CONFIG.X_CLIENT_ID
        }
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Failed to fetch vehicle overview' });
    }

    const data = await response.json();

    // Log overview measurements
    logger.debug('Vehicle overview', {
      ...req.sessionContext,
      vin: data.vin,
      measurements: data.measurements?.map(m => m.key),
      component: 'api'
    });

    res.json(data);

  } catch (error) {
    logger.error('Failed to fetch vehicle overview', {
      ...req.sessionContext,
      error: error.message,
      vin,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve vehicle overview. Please try again.' });
  }
});

// Get trip statistics
app.get('/api/vehicles/:vin/trips', apiRateLimiter, requireAuth, async (req, res) => {
  const { vin } = req.params;
  // type parameter available for future filtering: 'short' or 'long'

  try {
    const measurements = TRIP_STATISTICS.map(m => `mf=${m}`).join('&');
    const response = await fetch(
      `${CONFIG.API_BASE_URL}/connect/v1/vehicles/${vin}?${measurements}`,
      {
        headers: {
          'Authorization': `Bearer ${req.session.accessToken}`,
          'User-Agent': CONFIG.USER_AGENT,
          'x-client-id': CONFIG.X_CLIENT_ID
        }
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Failed to fetch trips' });
    }

    const data = await response.json();

    // Log the response structure for debugging
    logger.debug('Trips API response', {
      ...req.sessionContext,
      vin,
      keys: Object.keys(data),
      measurements: data.measurements?.map(m => m.key),
      component: 'api'
    });

    res.json(data);

  } catch (error) {
    logger.error('Failed to fetch trips', {
      ...req.sessionContext,
      error: error.message,
      vin,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve trip data. Please try again.' });
  }
});

// Get full vehicle status (all measurements)
app.get('/api/vehicles/:vin/status', apiRateLimiter, requireAuth, async (req, res) => {
  const { vin } = req.params;

  try {
    const measurements = ALL_MEASUREMENTS.map(m => `mf=${m}`).join('&');
    const response = await fetch(
      `${CONFIG.API_BASE_URL}/connect/v1/vehicles/${vin}?${measurements}`,
      {
        headers: {
          'Authorization': `Bearer ${req.session.accessToken}`,
          'User-Agent': CONFIG.USER_AGENT,
          'x-client-id': CONFIG.X_CLIENT_ID
        }
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({ error: 'Failed to fetch vehicle status' });
    }

    const data = await response.json();

    logger.debug('Full vehicle status', {
      ...req.sessionContext,
      vin: data.vin,
      model: data.modelName,
      measurements: data.measurements?.map(m => m.key),
      measurementCount: data.measurements?.length || 0,
      component: 'api'
    });

    res.json(data);

  } catch (error) {
    logger.error('Failed to fetch vehicle status', {
      ...req.sessionContext,
      error: error.message,
      vin,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve vehicle status. Please try again.' });
  }
});

// Get vehicle capabilities
app.get('/api/vehicles/:vin/capabilities', apiRateLimiter, requireAuth, async (req, res) => {
  const { vin } = req.params;

  try {
    const response = await fetch(
      `${CONFIG.API_BASE_URL}/connect/v1/vehicles/${vin}/capabilities`,
      {
        headers: {
          'Authorization': `Bearer ${req.session.accessToken}`,
          'User-Agent': CONFIG.USER_AGENT,
          'x-client-id': CONFIG.X_CLIENT_ID
        }
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      logger.info('Capabilities endpoint not available for this vehicle', {
        ...req.sessionContext,
        vin,
        status: response.status,
        component: 'api'
      });
      return res.status(response.status).json({ error: 'Capabilities not available', details: errorText });
    }

    const data = await response.json();

    logger.debug('Vehicle capabilities', {
      ...req.sessionContext,
      vin,
      capabilities: Object.keys(data),
      component: 'api'
    });

    res.json(data);

  } catch (error) {
    logger.error('Failed to fetch vehicle capabilities', {
      ...req.sessionContext,
      error: error.message,
      vin,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve vehicle capabilities. Please try again.' });
  }
});

// Get vehicle pictures
app.get('/api/vehicles/:vin/pictures', apiRateLimiter, requireAuth, async (req, res) => {
  const { vin } = req.params;

  try {
    const response = await fetch(
      `${CONFIG.API_BASE_URL}/connect/v1/vehicles/${vin}/pictures`,
      {
        headers: {
          'Authorization': `Bearer ${req.session.accessToken}`,
          'User-Agent': CONFIG.USER_AGENT,
          'x-client-id': CONFIG.X_CLIENT_ID
        }
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      logger.error('Pictures API error', {
        ...req.sessionContext,
        error: errorText,
        vin,
        status: response.status,
        component: 'api'
      });
      return res.status(response.status).json({ error: 'Failed to fetch pictures' });
    }

    const data = await response.json();

    logger.debug('Vehicle pictures', {
      ...req.sessionContext,
      vin,
      count: Array.isArray(data) ? data.length : 'N/A',
      views: Array.isArray(data) ? data.map(p => p.view || p.perspective || 'unknown') : [],
      component: 'api'
    });

    res.json(data);

  } catch (error) {
    logger.error('Failed to fetch pictures', {
      ...req.sessionContext,
      error: error.message,
      vin,
      component: 'api'
    });
    res.status(500).json({ error: 'Unable to retrieve vehicle pictures. Please try again.' });
  }
});

// Logout endpoint
app.post('/api/auth/logout', (req, res) => {
  const { sessionId } = req.body;
  const session = tokenStore.get(sessionId);
  if (session) {
    logger.info('User logged out', {
      ...getSessionContext(sessionId, session.email),
      component: 'auth'
    });
    recordSessionTerminated(session.email);
  }
  tokenStore.delete(sessionId);
  saveTokens(); // Persist deletion
  res.json({ success: true });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Bind to 0.0.0.0 to allow access from other devices on the local network (e.g., mobile testing)
// This is safe as this server is for LOCAL DEVELOPMENT ONLY and is never deployed.
app.listen(PORT, '0.0.0.0', () => {
  logger.info('Porsche Connect proxy server started', {
    port: PORT,
    interface: 'all interfaces (0.0.0.0)',
    component: 'server',
    endpoints: [
      'POST /api/auth/login',
      'POST /api/auth/refresh',
      'GET /api/vehicles',
      'GET /api/vehicles/:vin/overview',
      'GET /api/vehicles/:vin/status',
      'GET /api/vehicles/:vin/capabilities',
      'GET /api/vehicles/:vin/pictures',
      'GET /api/vehicles/:vin/trips'
    ]
  });

  // Start Kafka consumer for login responses
  startLoginResponseConsumer().catch(error => {
    logger.error('Failed to start Kafka consumer', {
      error: error.message,
      component: 'server'
    });
  });
});

/**
 * Start Kafka consumer to receive login responses from login-server
 */
async function startLoginResponseConsumer() {
  logger.info('Starting Kafka response consumer', { component: 'kafka-consumer' });

  const consumer = await getConsumer('main-server-response-group');
  await consumer.subscribe({ topics: ['auth.login.response'], fromBeginning: false });

  logger.info('Subscribed to auth.login.response topic', { component: 'kafka-consumer' });

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      try {
        const payload = JSON.parse(message.value.toString());
        const { request_id, success, tokens, email, error, captcha_image, captcha_state } = payload;

        logger.info('Received login response from Kafka', {
          trace_id: payload.trace_id,
          request_id,
          success,
          component: 'kafka-consumer'
        });

        // Find the pending login request
        const pending = pendingLogins.get(request_id);
        if (pending) {
          clearTimeout(pending.timer);
          pendingLogins.delete(request_id);

          // Resolve the promise with the result
          pending.resolve({
            success,
            tokens,
            email,
            error,
            captcha_image,
            captcha_state
          });
        } else {
          logger.warn('Received response for unknown request_id', {
            request_id,
            component: 'kafka-consumer'
          });
        }
      } catch (error) {
        logger.error('Error processing login response', {
          error: error.message,
          component: 'kafka-consumer'
        });
      }
    },
  });
}
