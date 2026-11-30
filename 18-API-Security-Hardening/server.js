/**
 * Section 18: API Security, Rate Limiting & OWASP Hardening Server
 * ----------------------------------------------------------------
 * Demonstrates:
 * 1. OWASP Security Headers (CSP, HSTS, X-Content-Type-Options, Frame Guard).
 * 2. Sliding-Window Rate Limiting with X-RateLimit headers and 429 status codes.
 * 3. Brute-Force Login Throttling with temporary IP lockout after 5 failed attempts.
 * 4. Deep input sanitization preventing NoSQL injection ($gt, $where) and XSS.
 * 5. Tiered API Key Quotas (Free vs Pro).
 */

const express = require('express');
const path = require('path');
const cors = require('cors');

const {
  RateLimiter,
  BruteForceThrottler,
  securityHeadersMiddleware,
  inputSanitizerMiddleware,
  apiKeyAuthMiddleware,
  API_KEYS_DB,
  apiKeyLimiters
} = require('./securityMiddleware');

const app = express();
const PORT = process.env.PORT || 3008;

// 1. Apply OWASP Security Headers globally
app.use(securityHeadersMiddleware);

// 2. CORS configuration with explicit allowed origin
app.use(cors({
  origin: '*', // For demo purposes, in production restrict to trusted origins
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key']
}));

// 3. Body parsing with payload size limits (preventing body-flooding DoS)
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// 4. Recursive Input Sanitization Middleware
app.use(inputSanitizerMiddleware);

// 5. Static Assets
app.use(express.static(path.join(__dirname, 'public')));

// Rate Limiter Instances
const standardLimiter = new RateLimiter({
  windowMs: 10 * 1000, // 10-second sliding window
  max: 5,               // 5 requests per 10s
  message: 'Standard Rate Limit Exceeded: Maximum 5 requests per 10-second window.'
});

const bruteForceThrottler = new BruteForceThrottler({
  maxAttempts: 5,
  lockoutMs: 30 * 1000 // 30-second lockout
});

// ==========================================
// API Endpoints
// ==========================================

/**
 * 1. Public Unrestricted Route
 * For benchmarking baseline response without rate limits.
 */
app.get('/api/public', (req, res) => {
  res.json({
    status: 'success',
    endpoint: '/api/public',
    message: 'Public endpoint accessed successfully. No rate limits applied.',
    timestamp: new Date().toISOString()
  });
});

/**
 * 2. Standard Rate-Limited Route
 * Enforces 5 requests per 10-second window.
 */
app.get('/api/rate-limited', standardLimiter.middleware(), (req, res) => {
  res.json({
    status: 'success',
    endpoint: '/api/rate-limited',
    message: 'Rate-limited endpoint accessed successfully within allowed quota.',
    quota: '5 requests / 10 seconds',
    timestamp: new Date().toISOString()
  });
});

/**
 * 3. Brute-Force Protected Login
 * Validates credentials and locks out IP after 5 consecutive failures.
 */
app.post('/api/login', (req, res) => {
  const clientIp = req.ip || req.connection.remoteAddress || '127.0.0.1';

  // Check if IP is currently locked out
  if (bruteForceThrottler.isLocked(clientIp)) {
    const remainingSeconds = bruteForceThrottler.getLockTimeRemaining(clientIp);
    return res.status(423).json({
      status: 'error',
      statusCode: 423,
      error: 'Locked',
      message: `IP address temporarily locked due to repeated failed login attempts. Try again in ${remainingSeconds} seconds.`,
      lockedSecondsRemaining: remainingSeconds
    });
  }

  const { username, password } = req.body;

  // Demo valid credentials
  if (username === 'admin' && password === 'supersecret123') {
    bruteForceThrottler.recordSuccess(clientIp);
    return res.json({
      status: 'success',
      message: 'Authentication successful! Welcome, admin.',
      token: 'jwt_mock_token_sec18_' + Date.now()
    });
  }

  // Failed login attempt
  const attemptRecord = bruteForceThrottler.recordFailedAttempt(clientIp);
  const remainingTries = Math.max(0, bruteForceThrottler.maxAttempts - attemptRecord.failedCount);

  if (attemptRecord.failedCount >= bruteForceThrottler.maxAttempts) {
    return res.status(423).json({
      status: 'error',
      statusCode: 423,
      error: 'Locked',
      message: 'Too many failed login attempts! Your IP has been temporarily locked for 30 seconds.',
      lockedSecondsRemaining: 30
    });
  }

  return res.status(401).json({
    status: 'error',
    statusCode: 401,
    error: 'Unauthorized',
    message: 'Invalid credentials.',
    consecutiveFailures: attemptRecord.failedCount,
    remainingAttemptsBeforeLockout: remainingTries
  });
});

/**
 * 4. Tiered API Key Protected Route
 * Free tier: 5 req/10s | Pro tier: 50 req/10s
 */
app.get('/api/data', apiKeyAuthMiddleware, (req, res) => {
  res.json({
    status: 'success',
    endpoint: '/api/data',
    authenticatedAs: req.apiClient.owner,
    tier: req.apiClient.tier,
    message: `Data delivered under ${req.apiClient.tier.toUpperCase()} tier privileges.`,
    data: [
      { id: 1, metric: 'Active Users', value: 12450 },
      { id: 2, metric: 'System Uptime', value: '99.98%' }
    ]
  });
});

/**
 * 5. Input Sanitization Demo Endpoint
 * Shows raw input vs sanitized result (NoSQL injection and XSS defense)
 */
app.post('/api/sanitize', (req, res) => {
  res.json({
    status: 'success',
    message: 'Payload processed through recursive input sanitizer.',
    sanitizedBody: req.body
  });
});

/**
 * 6. Security Telemetry & Stats
 */
app.get('/api/security/stats', (req, res) => {
  const clientIp = req.ip || req.connection.remoteAddress || '127.0.0.1';
  const isLocked = bruteForceThrottler.isLocked(clientIp);
  const lockTime = bruteForceThrottler.getLockTimeRemaining(clientIp);

  res.json({
    status: 'success',
    rateLimiting: {
      totalRequests: standardLimiter.stats.totalRequests,
      blockedRequests: standardLimiter.stats.blockedRequests,
      activeClientBuckets: standardLimiter.hits.size
    },
    bruteForceThrottling: {
      isCurrentIpLocked: isLocked,
      lockSecondsRemaining: lockTime,
      trackedIps: bruteForceThrottler.attempts.size
    },
    securityHeaders: {
      csp: true,
      hsts: true,
      xContentTypeOptions: 'nosniff',
      xFrameOptions: 'DENY',
      xssProtection: '1; mode=block'
    }
  });
});

/**
 * 7. Reset Security States (Testing utility)
 */
app.post('/api/security/reset', (req, res) => {
  standardLimiter.reset();
  bruteForceThrottler.reset();
  apiKeyLimiters.free.reset();
  apiKeyLimiters.pro.reset();

  res.json({
    status: 'success',
    message: 'All rate limit counters and login lockouts reset successfully.'
  });
});

// Start Express Server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`🛡️  Section 18: API Security & Hardening Server Online!`);
    console.log(`📡 Server Address: http://localhost:${PORT}`);
    console.log(`🖥️  Security Lab UI: http://localhost:${PORT}`);
    console.log(`🔒 OWASP Headers: CSP, HSTS, X-Frame-Options, NoSniff`);
    console.log(`======================================================\n`);
  });
}

module.exports = app;
