/**
 * Custom Application Metrics
 *
 * Provides custom metrics for application-specific events using OpenTelemetry
 */

import { metrics } from '@opentelemetry/api';
import { hashEmail } from './pii-sanitizer.js';

// Get meter for this application
const meter = metrics.getMeter('porsche-ev-insights-server', '1.0.0');

// Authentication metrics
const loginAttemptsCounter = meter.createCounter('auth.login.attempts', {
  description: 'Total number of login attempts',
  unit: '1',
});

const loginSuccessCounter = meter.createCounter('auth.login.success', {
  description: 'Total number of successful logins',
  unit: '1',
});

const loginFailureCounter = meter.createCounter('auth.login.failure', {
  description: 'Total number of failed login attempts',
  unit: '1',
});

const tokenRefreshCounter = meter.createCounter('auth.token.refresh', {
  description: 'Total number of token refresh attempts',
  unit: '1',
});

// Rate limiting metrics
const rateLimitHitsCounter = meter.createCounter('rate_limit.hits', {
  description: 'Total number of rate limit hits (requests blocked)',
  unit: '1',
});

const rateLimitBlocksCounter = meter.createCounter('rate_limit.blocks', {
  description: 'Total number of IP blocks due to rate limiting',
  unit: '1',
});

// Active sessions gauge
const activeSessionsGauge = meter.createUpDownCounter('auth.sessions.active', {
  description: 'Number of currently active sessions',
  unit: '1',
});

/**
 * Record a login attempt
 * @param {string} email - User email (will be hashed)
 * @param {boolean} success - Whether login was successful
 * @param {string} reason - Reason for failure (if applicable)
 * @param {boolean} withCaptcha - Whether captcha was used
 */
export function recordLoginAttempt(email, success, reason = null, withCaptcha = false) {
  const emailHash = hashEmail(email);
  const attributes = {
    user_hash: emailHash,
    with_captcha: withCaptcha.toString(),
  };

  loginAttemptsCounter.add(1, attributes);

  if (success) {
    loginSuccessCounter.add(1, attributes);
  } else {
    loginFailureCounter.add(1, {
      ...attributes,
      failure_reason: reason || 'unknown',
    });
  }
}

/**
 * Record a token refresh attempt
 * @param {string} email - User email (will be hashed)
 * @param {boolean} success - Whether refresh was successful
 */
export function recordTokenRefresh(email, success) {
  const emailHash = hashEmail(email);
  tokenRefreshCounter.add(1, {
    user_hash: emailHash,
    success: success.toString(),
  });
}

/**
 * Record a rate limit hit (request blocked)
 * @param {string} identifier - IP address or identifier
 * @param {string} endpoint - The endpoint that was rate limited
 * @param {string} limitType - Type of rate limit (auth, api)
 * @param {number} retryAfterMinutes - Minutes until user can retry
 * @param {string} email - Optional user email (will be hashed)
 */
export function recordRateLimitHit(identifier, endpoint, limitType, retryAfterMinutes, email = null) {
  const attributes = {
    endpoint,
    limit_type: limitType,
    retry_after_minutes: retryAfterMinutes.toString(),
  };

  if (email) {
    attributes.user_hash = hashEmail(email);
  }

  rateLimitHitsCounter.add(1, attributes);
}

/**
 * Record an IP block due to rate limiting
 * @param {string} identifier - IP address or identifier
 * @param {string} limitType - Type of rate limit (auth, api)
 * @param {number} blockDurationMinutes - How long the block lasts
 * @param {string} email - Optional user email (will be hashed)
 */
export function recordRateLimitBlock(identifier, limitType, blockDurationMinutes, email = null) {
  const attributes = {
    limit_type: limitType,
    block_duration_minutes: blockDurationMinutes.toString(),
  };

  if (email) {
    attributes.user_hash = hashEmail(email);
  }

  rateLimitBlocksCounter.add(1, attributes);
}

/**
 * Update active sessions count
 * @param {number} delta - Change in session count (+1 for new session, -1 for logout)
 */
export function updateActiveSessions(delta) {
  activeSessionsGauge.add(delta);
}

/**
 * Record a session creation
 * @param {string} email - User email (will be hashed)
 */
export function recordSessionCreated(email) {
  updateActiveSessions(1);
}

/**
 * Record a session termination
 * @param {string} email - User email (will be hashed)
 */
export function recordSessionTerminated(email) {
  updateActiveSessions(-1);
}

// Kafka message metrics
const kafkaMessagesSentCounter = meter.createCounter('kafka.messages.sent', {
  description: 'Total Kafka messages sent by topic',
  unit: '1',
});

const kafkaMessageSendDuration = meter.createHistogram('kafka.message.send.duration', {
  description: 'Duration of Kafka message sends in milliseconds',
  unit: 'ms',
});

const kafkaProducerErrors = meter.createCounter('kafka.producer.errors', {
  description: 'Total Kafka producer errors by topic',
  unit: '1',
});

/**
 * Record a Kafka message sent
 * @param {string} topic - Kafka topic
 * @param {boolean} success - Whether send was successful
 */
export function recordKafkaMessageSent(topic, success) {
  kafkaMessagesSentCounter.add(1, {
    topic,
    success: success.toString(),
  });
}

/**
 * Record Kafka message send duration
 * @param {string} topic - Kafka topic
 * @param {number} durationMs - Duration in milliseconds
 */
export function recordKafkaMessageSendDuration(topic, durationMs) {
  kafkaMessageSendDuration.record(durationMs, { topic });
}

/**
 * Record a Kafka producer error
 * @param {string} topic - Kafka topic
 * @param {string} errorType - Type of error
 */
export function recordKafkaProducerError(topic, errorType) {
  kafkaProducerErrors.add(1, {
    topic,
    error_type: errorType
  });
}
