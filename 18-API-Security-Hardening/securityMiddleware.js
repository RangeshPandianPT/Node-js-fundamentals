/**
 * Section 18: API Security, Rate Limiting & OWASP Hardening Middleware
 * --------------------------------------------------------------------
 * Production-ready security middleware suite for Node.js and Express APIs:
 * 1. Sliding-Window Rate Limiter with IP tracking & custom tiers.
 * 2. Brute-Force Login Throttler with temporary IP lockout.
 * 3. OWASP Security Headers (CSP, HSTS, X-Content-Type-Options, Frame Guard).
 * 4. Input Sanitization against NoSQL Injections & Cross-Site Scripting (XSS).
 * 5. API Key Tier Validation & Quotas (Free vs Pro).
 */

class RateLimiter {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60 * 1000; // Default: 1 minute
    this.max = options.max || 10;                  // Max requests per window
    this.message = options.message || 'Too many requests, please try again later.';
    this.statusCode = options.statusCode || 429;
    this.hits = new Map(); // Map<clientKey, { count: number, resetTime: number }>
    this.stats = { totalRequests: 0, blockedRequests: 0 };
  }

  /**
   * Express middleware factory
   */
  middleware() {
    return (req, res, next) => {
      this.stats.totalRequests++;
      const clientKey = req.ip || req.connection.remoteAddress || '127.0.0.1';
      const now = Date.now();

      let clientRecord = this.hits.get(clientKey);

      // Initialize or reset if window has passed
      if (!clientRecord || now > clientRecord.resetTime) {
        clientRecord = {
          count: 1,
          resetTime: now + this.windowMs
        };
        this.hits.set(clientKey, clientRecord);
      } else {
        clientRecord.count++;
      }

      const remaining = Math.max(0, this.max - clientRecord.count);
      const resetSeconds = Math.ceil((clientRecord.resetTime - now) / 1000);

      // Set standard RateLimit headers
      res.setHeader('X-RateLimit-Limit', this.max);
      res.setHeader('X-RateLimit-Remaining', remaining);
      res.setHeader('X-RateLimit-Reset', Math.ceil(clientRecord.resetTime / 1000));

      if (clientRecord.count > this.max) {
        this.stats.blockedRequests++;
        res.setHeader('Retry-After', resetSeconds);
        return res.status(this.statusCode).json({
          status: 'error',
          statusCode: 429,
          error: 'Too Many Requests',
          message: this.message,
          retryAfterSeconds: resetSeconds
        });
      }

      next();
    };
  }

  reset() {
    this.hits.clear();
    this.stats = { totalRequests: 0, blockedRequests: 0 };
  }
}

/**
 * Brute-Force Login Throttler
 * Locks out an IP address after consecutive failed login attempts.
 */
class BruteForceThrottler {
  constructor(options = {}) {
    this.maxAttempts = options.maxAttempts || 5;
    this.lockoutMs = options.lockoutMs || 30 * 1000; // 30 seconds
    this.attempts = new Map(); // Map<clientKey, { failedCount: number, lockedUntil: number }>
  }

  isLocked(clientKey) {
    const record = this.attempts.get(clientKey);
    if (!record) return false;
    if (record.lockedUntil && Date.now() < record.lockedUntil) {
      return true;
    }
    // Expired lockout
    if (record.lockedUntil && Date.now() >= record.lockedUntil) {
      this.attempts.delete(clientKey);
      return false;
    }
    return false;
  }

  getLockTimeRemaining(clientKey) {
    const record = this.attempts.get(clientKey);
    if (!record || !record.lockedUntil) return 0;
    return Math.max(0, Math.ceil((record.lockedUntil - Date.now()) / 1000));
  }

  recordFailedAttempt(clientKey) {
    const now = Date.now();
    let record = this.attempts.get(clientKey) || { failedCount: 0, lockedUntil: 0 };

    record.failedCount++;
    if (record.failedCount >= this.maxAttempts) {
      record.lockedUntil = now + this.lockoutMs;
    }
    this.attempts.set(clientKey, record);
    return record;
  }

  recordSuccess(clientKey) {
    this.attempts.delete(clientKey);
  }

  reset() {
    this.attempts.clear();
  }
}

/**
 * Essential OWASP Security Headers Middleware
 * Protects against XSS, clickjacking, MIME sniffing, and enforces HTTPS hygiene.
 */
function securityHeadersMiddleware(req, res, next) {
  // Prevent browsers from MIME-sniffing the response
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Prevent clickjacking by forbidding embedding in iframes
  res.setHeader('X-Frame-Options', 'DENY');

  // XSS protection header for older browsers
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Enforce HTTPS communication
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

  // Prevent sensitive data leak via Referer header
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Content Security Policy (CSP)
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com;"
  );

  // Disable powered-by banner to avoid framework disclosure
  res.removeHeader('X-Powered-By');

  next();
}

/**
 * Recursive Input Sanitizer
 * Strips NoSQL injection operators (keys starting with $) and escapes HTML tags.
 */
function sanitizeInput(data) {
  if (data === null || data === undefined) return data;

  if (typeof data === 'string') {
    // Strip common script tags and sanitize HTML entities
    return data
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/javascript:/gi, '')
      .replace(/on\w+=/gi, '');
  }

  if (Array.isArray(data)) {
    return data.map(sanitizeInput);
  }

  if (typeof data === 'object') {
    const cleaned = {};
    for (const [key, value] of Object.entries(data)) {
      // Disallow MongoDB/NoSQL operator keys like $gt, $where, $ne, $regex
      if (key.startsWith('$')) {
        continue; // Drop the dangerous operator key
      }
      cleaned[key] = sanitizeInput(value);
    }
    return cleaned;
  }

  return data;
}

/**
 * Express Middleware for Input Sanitization
 */
function inputSanitizerMiddleware(req, res, next) {
  if (req.body) req.body = sanitizeInput(req.body);
  if (req.query) req.query = sanitizeInput(req.query);
  if (req.params) req.params = sanitizeInput(req.params);
  next();
}

/**
 * API Key Tier Authenticator & Rate Limiter
 * Validates API keys and assigns tiered quotas:
 * - Free: 5 requests / 10s
 * - Pro: 50 requests / 10s
 */
const API_KEYS_DB = {
  'key-free-123': { tier: 'free', max: 5, owner: 'Developer Free' },
  'key-pro-789': { tier: 'pro', max: 50, owner: 'Enterprise Partner' }
};

const apiKeyLimiters = {
  free: new RateLimiter({ windowMs: 10 * 1000, max: 5, message: 'Free tier quota exceeded (5 req/10s). Upgrade to Pro!' }),
  pro: new RateLimiter({ windowMs: 10 * 1000, max: 50, message: 'Pro tier quota exceeded (50 req/10s).' })
};

function apiKeyAuthMiddleware(req, res, next) {
  const apiKey = req.headers['x-api-key'] || req.query.apiKey;

  if (!apiKey) {
    return res.status(401).json({
      status: 'error',
      statusCode: 401,
      message: 'Missing API Key. Provide "x-api-key" header or "?apiKey=" query parameter.'
    });
  }

  const clientInfo = API_KEYS_DB[apiKey];
  if (!clientInfo) {
    return res.status(403).json({
      status: 'error',
      statusCode: 403,
      message: 'Invalid or inactive API Key.'
    });
  }

  req.apiClient = clientInfo;
  const limiter = apiKeyLimiters[clientInfo.tier];
  return limiter.middleware()(req, res, next);
}

module.exports = {
  RateLimiter,
  BruteForceThrottler,
  securityHeadersMiddleware,
  sanitizeInput,
  inputSanitizerMiddleware,
  apiKeyAuthMiddleware,
  API_KEYS_DB,
  apiKeyLimiters
};
