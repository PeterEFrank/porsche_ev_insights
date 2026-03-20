/**
 * Rate Limiting Middleware
 *
 * Simple in-memory rate limiter to prevent brute force attacks
 * For production, consider using Redis-backed rate limiting
 */

import { recordRateLimitHit, recordRateLimitBlock } from './metrics.js';

const requestCounts = new Map();
const blockedIPs = new Map();

// Cleanup old entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, data] of requestCounts.entries()) {
    if (now - data.resetTime > 60000) {
      requestCounts.delete(key);
    }
  }
  for (const [ip, blockTime] of blockedIPs.entries()) {
    if (now - blockTime > 900000) { // 15 minute blocks
      blockedIPs.delete(ip);
    }
  }
}, 300000);

/**
 * Create a rate limiting middleware
 * @param {Object} options - Configuration options
 * @param {number} options.windowMs - Time window in milliseconds (default: 60000 = 1 minute)
 * @param {number} options.maxRequests - Max requests per window (default: 5)
 * @param {number} options.blockDurationMs - How long to block after exceeding limit (default: 900000 = 15 minutes)
 * @param {boolean} options.enabled - Whether rate limiting is enabled (default: true)
 */
export function createRateLimiter(options = {}) {
  const {
    windowMs = 60000, // 1 minute
    maxRequests = 5,
    blockDurationMs = 900000, // 15 minutes
    enabled = true,
  } = options;

  // If rate limiting is disabled, just pass through
  if (!enabled) {
    return (req, res, next) => next();
  }

  return (req, res, next) => {
    const identifier = req.ip || req.connection.remoteAddress || 'unknown';
    const endpoint = req.path || req.url;
    const limitType = req.path?.includes('/api/auth') ? 'auth' : 'api';

    // Check if IP is blocked
    const blockTime = blockedIPs.get(identifier);
    if (blockTime) {
      const timeRemaining = Math.ceil((blockDurationMs - (Date.now() - blockTime)) / 60000);

      // Record rate limit hit
      const email = req.body?.email || null;
      recordRateLimitHit(identifier, endpoint, limitType, timeRemaining, email);

      return res.status(429).json({
        error: 'Too many requests. Please try again later.',
        retryAfter: timeRemaining
      });
    }

    // Get or initialize request count for this identifier
    let record = requestCounts.get(identifier);
    const now = Date.now();

    if (!record || now - record.resetTime > windowMs) {
      // New window
      record = {
        count: 1,
        resetTime: now
      };
      requestCounts.set(identifier, record);
      return next();
    }

    // Increment count
    record.count++;

    if (record.count > maxRequests) {
      // Block this IP
      blockedIPs.set(identifier, now);
      requestCounts.delete(identifier);

      const retryAfterMinutes = Math.ceil(blockDurationMs / 60000);
      const email = req.body?.email || null;

      // Record both the hit and the new block
      recordRateLimitHit(identifier, endpoint, limitType, retryAfterMinutes, email);
      recordRateLimitBlock(identifier, limitType, retryAfterMinutes, email);

      return res.status(429).json({
        error: 'Too many requests. Your IP has been temporarily blocked.',
        retryAfter: retryAfterMinutes
      });
    }

    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - record.count));
    res.setHeader('X-RateLimit-Reset', new Date(record.resetTime + windowMs).toISOString());

    next();
  };
}

/**
 * Strict rate limiter for authentication endpoints
 * More lenient in development, strict in production
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 60000, // 1 minute
  maxRequests: process.env.NODE_ENV === 'production' ? 5 : 20, // 20 in dev, 5 in prod
  blockDurationMs: process.env.NODE_ENV === 'production' ? 900000 : 60000, // 1 min in dev, 15 min in prod
  enabled: process.env.DISABLE_RATE_LIMIT !== 'true',
});

/**
 * Lenient rate limiter for API endpoints
 * Higher limits in development
 */
export const apiRateLimiter = createRateLimiter({
  windowMs: 60000, // 1 minute
  maxRequests: process.env.NODE_ENV === 'production' ? 100 : 500, // 500 in dev, 100 in prod
  blockDurationMs: 300000, // 5 minutes
  enabled: process.env.DISABLE_RATE_LIMIT !== 'true',
});
