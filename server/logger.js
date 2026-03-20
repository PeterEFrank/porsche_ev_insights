/**
 * OpenTelemetry Logger Wrapper
 *
 * Provides a simple console-like interface for logging that automatically
 * sends logs to the OpenTelemetry collector.
 *
 * Usage:
 *   import logger from './logger.js';
 *   logger.info('User logged in', { userId: '123', email: 'user@example.com' });
 *   logger.error('Database connection failed', { error: err.message });
 */

import { logger as otelLogger } from './tracing.js';
import { SeverityNumber } from '@opentelemetry/api-logs';

/**
 * Emit a log record via OpenTelemetry
 */
function emitLog(severityNumber, severityText, message, attributes = {}) {
  otelLogger.emit({
    severityNumber,
    severityText,
    body: message,
    attributes: {
      ...attributes,
      timestamp: Date.now(),
    },
  });

  // Also output to console for local development
  const consoleMethod = severityText.toLowerCase();
  if (typeof console[consoleMethod] === 'function') {
    console[consoleMethod](`[${severityText}] ${message}`, attributes);
  } else {
    console.log(`[${severityText}] ${message}`, attributes);
  }
}

/**
 * Logger interface matching console.log style
 */
const logger = {
  debug: (message, attributes) => {
    emitLog(SeverityNumber.DEBUG, 'DEBUG', message, attributes);
  },

  info: (message, attributes) => {
    emitLog(SeverityNumber.INFO, 'INFO', message, attributes);
  },

  warn: (message, attributes) => {
    emitLog(SeverityNumber.WARN, 'WARN', message, attributes);
  },

  error: (message, attributes) => {
    emitLog(SeverityNumber.ERROR, 'ERROR', message, attributes);
  },

  fatal: (message, attributes) => {
    emitLog(SeverityNumber.FATAL, 'FATAL', message, attributes);
  },
};

export default logger;