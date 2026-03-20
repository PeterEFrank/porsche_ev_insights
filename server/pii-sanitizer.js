/**
 * PII Sanitization Utilities
 *
 * Provides functions to hash or pseudonymize personally identifiable information
 * before logging to observability platforms.
 */

import crypto from 'crypto';

/**
 * Hash email address with SHA-256 for pseudonymous logging
 * @param {string} email - The email address to hash
 * @returns {string} - SHA-256 hash of the email (first 16 chars)
 */
export function hashEmail(email) {
  if (!email) return 'unknown';
  return crypto
    .createHash('sha256')
    .update(email.toLowerCase().trim())
    .digest('hex')
    .substring(0, 16);
}

/**
 * Sanitize attributes object by hashing email fields
 * @param {Object} attributes - Log attributes that may contain PII
 * @returns {Object} - Sanitized attributes
 */
export function sanitizeLogAttributes(attributes = {}) {
  const sanitized = { ...attributes };

  // Hash email if present
  if (sanitized.email) {
    sanitized.emailHash = hashEmail(sanitized.email);
    delete sanitized.email;
  }

  // Hash username if it's an email
  if (sanitized.username && sanitized.username.includes('@')) {
    sanitized.usernameHash = hashEmail(sanitized.username);
    delete sanitized.username;
  }

  return sanitized;
}

/**
 * Create a safe logger wrapper that automatically sanitizes PII
 * @param {Object} logger - The original logger instance
 * @returns {Object} - Logger with automatic PII sanitization
 */
export function createSafeLogger(logger) {
  return {
    debug: (message, attributes) => {
      logger.debug(message, sanitizeLogAttributes(attributes));
    },
    info: (message, attributes) => {
      logger.info(message, sanitizeLogAttributes(attributes));
    },
    warn: (message, attributes) => {
      logger.warn(message, sanitizeLogAttributes(attributes));
    },
    error: (message, attributes) => {
      logger.error(message, sanitizeLogAttributes(attributes));
    },
    fatal: (message, attributes) => {
      logger.fatal(message, sanitizeLogAttributes(attributes));
    },
  };
}
