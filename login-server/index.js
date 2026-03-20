/**
 * Login Server (Auth Service)
 *
 * Consumes login requests from Kafka, performs OAuth authentication,
 * and publishes responses back to the main server.
 */

import './tracing.js'; // Initialize OpenTelemetry first
import { trace, context, propagation, SpanKind } from '@opentelemetry/api';
import { getConsumer } from './kafka-client.js';
import { publishLoginResponse } from './kafka-producer.js';
import { performPorscheLogin } from './oauth-flow.js';
import { recordLoginAttempt } from './metrics.js';

const tracer = trace.getTracer('login-server');

/**
 * Process a login request message from Kafka
 */
async function processLoginRequest(message) {
  // Extract trace context from Kafka headers
  const headers = {};
  Object.keys(message.headers || {}).forEach(key => {
    const value = message.headers[key];
    headers[key] = value ? value.toString() : '';
  });

  const parentContext = propagation.extract(context.active(), headers);

  await tracer.startActiveSpan(
    'process_login_request',
    { kind: SpanKind.CONSUMER },
    parentContext,
    async (span) => {
      const payload = JSON.parse(message.value.toString());
      const { request_id, login_flow_id, email, password, captcha_code, captcha_state, ip_address, user_hash } = payload;

      console.log('[LoginServer] Processing login request', {
        trace_id: span.spanContext().traceId,
        request_id,
        login_flow_id,  // Correlation ID for multi-step login flows
        user_hash,
        component: 'login-server'
      });

      try {
        // Perform OAuth login
        const result = await performPorscheLogin(email, password, captcha_code, captcha_state);

        if (result.success) {
          recordLoginAttempt(email, true, null, !!captcha_code);

          // Publish success response back to main server
          await publishLoginResponse(
            request_id,
            true,
            result.tokens,
            email,
            null
          );

          console.log('[LoginServer] Login succeeded', {
            trace_id: span.spanContext().traceId,
            request_id,
            login_flow_id,
            user_hash,
            component: 'login-server'
          });
        } else if (result.captchaRequired) {
          // Captcha is required - publish special response
          await publishLoginResponse(
            request_id,
            false,
            null,
            email,
            'captcha_required',
            result.captchaImage,
            result.captchaState
          );

          console.log('[LoginServer] Captcha required', {
            trace_id: span.spanContext().traceId,
            request_id,
            login_flow_id,
            user_hash,
            component: 'login-server'
          });
        } else {
          recordLoginAttempt(email, false, result.error, !!captcha_code);

          // Publish failure response
          await publishLoginResponse(
            request_id,
            false,
            null,
            email,
            result.error
          );

          console.log('[LoginServer] Login failed', {
            trace_id: span.spanContext().traceId,
            login_flow_id,
            request_id,
            user_hash,
            error: result.error,
            component: 'login-server'
          });
        }

        span.setStatus({ code: 1 });
      } catch (error) {
        console.error('[LoginServer] Processing error', {
          trace_id: span.spanContext().traceId,
          request_id,
          user_hash,
          error: error.message,
          stack: error.stack,
          component: 'login-server'
        });

        await publishLoginResponse(
          request_id,
          false,
          null,
          email,
          'internal_error'
        );

        span.recordException(error);
        span.setStatus({ code: 2, message: error.message });
      } finally {
        span.end();
      }
    }
  );
}

/**
 * Start the login server
 */
async function startLoginServer() {
  console.log('[LoginServer] Starting...');
  console.log('[LoginServer] Connecting to Kafka...');

  const consumer = await getConsumer('login-server-group');
  await consumer.subscribe({ topics: ['auth.login.request'], fromBeginning: false });

  console.log('[LoginServer] ✓ Subscribed to auth.login.request');
  console.log('[LoginServer] Ready to process login requests');

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      await processLoginRequest(message);
    },
  });
}

// Start the server
startLoginServer().catch((error) => {
  console.error('[LoginServer] Fatal error:', error);
  process.exit(1);
});
