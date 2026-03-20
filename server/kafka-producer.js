/**
 * Kafka Producer with OpenTelemetry Trace Propagation
 *
 * Publishes auth events to Kafka with full W3C trace context propagation
 */

import { trace, context, propagation, SpanKind } from '@opentelemetry/api';
import { getProducer } from './kafka-client.js';
import { hashEmail } from './pii-sanitizer.js';
import {
  recordKafkaMessageSent,
  recordKafkaMessageSendDuration,
  recordKafkaProducerError
} from './metrics.js';

const tracer = trace.getTracer('kafka-producer');

/**
 * Send a Kafka message with trace context propagation
 * @param {string} topic - Kafka topic
 * @param {object} payload - Message payload
 * @param {object} metadata - Additional metadata for logging
 */
export async function sendMessage(topic, payload, metadata = {}) {
  const startTime = Date.now();

  return tracer.startActiveSpan(
    `kafka.send.${topic}`,
    { kind: SpanKind.PRODUCER },
    async (span) => {
      try {
        // Inject W3C trace context into headers
        const carrier = {};
        propagation.inject(context.active(), carrier);

        const traceId = span.spanContext().traceId;

        const message = {
          headers: {
            traceparent: carrier.traceparent || '',
            tracestate: carrier.tracestate || '',
            'content-type': 'application/json',
          },
          value: JSON.stringify({
            ...payload,
            timestamp: new Date().toISOString(),
            trace_id: traceId,
          }),
        };

        const producer = await getProducer();
        await producer.send({ topic, messages: [message] });

        const duration = Date.now() - startTime;

        recordKafkaMessageSent(topic, true);
        recordKafkaMessageSendDuration(topic, duration);

        console.log(`[Kafka] Sent to ${topic}`, {
          trace_id: traceId,
          duration_ms: duration,
          user_hash: metadata.userHash,
          component: 'kafka-producer'
        });

        span.setStatus({ code: 1 });
        span.end();

      } catch (error) {
        const duration = Date.now() - startTime;

        recordKafkaMessageSent(topic, false);
        recordKafkaProducerError(topic, error.name || 'UnknownError');

        console.error(`[Kafka] Send failed for ${topic}`, {
          trace_id: span.spanContext().traceId,
          error: error.message,
          duration_ms: duration,
          component: 'kafka-producer'
        });

        span.recordException(error);
        span.setStatus({ code: 2, message: error.message });
        span.end();

        throw error; // In microservices, we want to know about failures
      }
    }
  );
}

/**
 * Publish login request event to login server
 * @param {string} email - User email
 * @param {string} password - User password
 * @param {string} requestId - Unique request ID
 * @param {string} ipAddress - Client IP address
 * @param {string} captchaCode - Optional captcha code
 * @param {string} captchaState - Optional captcha state
 * @param {string} loginFlowId - Login flow correlation ID
 */
export async function publishLoginRequest(email, password, requestId, ipAddress, captchaCode = null, captchaState = null, loginFlowId = null) {
  const userHash = hashEmail(email);

  await sendMessage('auth.login.request', {
    event_type: 'auth.login.request',
    request_id: requestId,
    login_flow_id: loginFlowId,  // Correlation ID for multi-step login flows
    user_hash: userHash,
    email: process.env.NODE_ENV === 'development' ? email : undefined,
    password, // Will only be consumed by login server
    captcha_code: captchaCode,
    captcha_state: captchaState,
    ip_address: ipAddress,
  }, { userHash, loginFlowId });
}

/**
 * Publish login response event back to main server
 * @param {string} requestId - Request ID to correlate
 * @param {boolean} success - Whether login succeeded
 * @param {object} tokens - Access/refresh tokens (if successful)
 * @param {string} email - User email
 * @param {string} error - Error message (if failed)
 * @param {string} captchaImage - Captcha image (if captcha required)
 * @param {string} captchaState - Captcha state (if captcha required)
 */
export async function publishLoginResponse(requestId, success, tokens, email, error = null, captchaImage = null, captchaState = null) {
  const userHash = email ? hashEmail(email) : undefined;

  await sendMessage('auth.login.response', {
    event_type: 'auth.login.response',
    request_id: requestId,
    success,
    tokens: tokens, // { accessToken, refreshToken, expiresAt }
    user_hash: userHash,
    email: (process.env.NODE_ENV === 'development' && email) ? email : undefined,
    error: error,
    captcha_image: captchaImage,
    captcha_state: captchaState,
  }, { userHash });
}
