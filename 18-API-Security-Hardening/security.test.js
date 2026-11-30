/**
 * Section 18: API Security & OWASP Hardening Test Suite
 * -----------------------------------------------------
 * Validates the core security shields:
 * 1. Sliding-Window Rate Limiter behavior & headers.
 * 2. Brute-Force Login Throttling & temporary IP lockout.
 * 3. Deep input sanitization against NoSQL injection & XSS.
 * 4. API Key tiering and quota allocation.
 * 5. OWASP security headers injection.
 */

const {
  RateLimiter,
  BruteForceThrottler,
  sanitizeInput,
  securityHeadersMiddleware,
  API_KEYS_DB
} = require('./securityMiddleware');

describe('Section 18: API Security & OWASP Hardening Suite', () => {

  // ==========================================
  // 1. Rate Limiting Tests
  // ==========================================
  describe('Sliding-Window Rate Limiter', () => {
    let limiter;

    beforeEach(() => {
      limiter = new RateLimiter({ windowMs: 1000, max: 3 });
    });

    test('should allow requests within the quota and set X-RateLimit headers', () => {
      const middleware = limiter.middleware();
      const mockReq = { ip: '192.168.1.1', connection: {} };
      const headers = {};
      const mockRes = {
        setHeader: (k, v) => { headers[k] = v; },
        status: jest.fn().mockReturnThis(),
        json: jest.fn()
      };
      const next = jest.fn();

      middleware(mockReq, mockRes, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(headers['X-RateLimit-Limit']).toBe(3);
      expect(headers['X-RateLimit-Remaining']).toBe(2);
    });

    test('should return 429 Too Many Requests when quota is exceeded', () => {
      const middleware = limiter.middleware();
      const mockReq = { ip: '10.0.0.5', connection: {} };
      const headers = {};
      const mockRes = {
        setHeader: (k, v) => { headers[k] = v; },
        status: jest.fn().mockReturnThis(),
        json: jest.fn()
      };
      const next = jest.fn();

      // First 3 requests should pass
      middleware(mockReq, mockRes, next);
      middleware(mockReq, mockRes, next);
      middleware(mockReq, mockRes, next);
      expect(next).toHaveBeenCalledTimes(3);

      // 4th request must be blocked
      middleware(mockReq, mockRes, next);
      expect(next).toHaveBeenCalledTimes(3); // Not called again
      expect(mockRes.status).toHaveBeenCalledWith(429);
      expect(headers['Retry-After']).toBeDefined();
    });

    test('should reset counts on manual reset', () => {
      const middleware = limiter.middleware();
      const mockReq = { ip: '127.0.0.1', connection: {} };
      const mockRes = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() };
      const next = jest.fn();

      middleware(mockReq, mockRes, next);
      middleware(mockReq, mockRes, next);
      expect(limiter.hits.get('127.0.0.1').count).toBe(2);

      limiter.reset();
      expect(limiter.hits.size).toBe(0);
    });
  });

  // ==========================================
  // 2. Brute-Force Throttler Tests
  // ==========================================
  describe('Brute-Force Login Throttler', () => {
    let throttler;

    beforeEach(() => {
      throttler = new BruteForceThrottler({ maxAttempts: 3, lockoutMs: 500 });
    });

    test('should allow attempts under the threshold without locking out', () => {
      const clientIp = '1.2.3.4';
      throttler.recordFailedAttempt(clientIp);
      throttler.recordFailedAttempt(clientIp);

      expect(throttler.isLocked(clientIp)).toBe(false);
      expect(throttler.attempts.get(clientIp).failedCount).toBe(2);
    });

    test('should lock out client after consecutive failed attempts hit maxAttempts', () => {
      const clientIp = '5.6.7.8';
      throttler.recordFailedAttempt(clientIp);
      throttler.recordFailedAttempt(clientIp);
      throttler.recordFailedAttempt(clientIp); // 3rd attempt = lockout

      expect(throttler.isLocked(clientIp)).toBe(true);
      expect(throttler.getLockTimeRemaining(clientIp)).toBeGreaterThan(0);
    });

    test('should clear lockout history upon successful login', () => {
      const clientIp = '9.10.11.12';
      throttler.recordFailedAttempt(clientIp);
      throttler.recordFailedAttempt(clientIp);

      throttler.recordSuccess(clientIp);
      expect(throttler.attempts.has(clientIp)).toBe(false);
      expect(throttler.isLocked(clientIp)).toBe(false);
    });
  });

  // ==========================================
  // 3. Recursive Input Sanitization Tests
  // ==========================================
  describe('Input Sanitization & NoSQL / XSS Defense', () => {
    test('should strip dangerous MongoDB query operators ($gt, $ne, $where)', () => {
      const maliciousPayload = {
        username: { $gt: '' },
        filter: { $ne: null },
        normalField: 'testUser'
      };

      const cleaned = sanitizeInput(maliciousPayload);

      expect(cleaned.username).toBeDefined();
      expect(cleaned.username.$gt).toBeUndefined();
      expect(cleaned.filter.$ne).toBeUndefined();
      expect(cleaned.normalField).toBe('testUser');
    });

    test('should purge <script> tags and event handlers from strings', () => {
      const maliciousString = '<script>alert("XSS")</script>Hello World';
      const cleaned = sanitizeInput(maliciousString);

      expect(cleaned).toBe('Hello World');
      expect(cleaned).not.toContain('<script>');
    });

    test('should recursively sanitize deeply nested arrays and objects', () => {
      const complexPayload = {
        users: [
          { name: '<b>Alice</b>', query: { $where: 'sleep(1000)' } },
          { name: '<script>alert(1)</script>Bob' }
        ]
      };

      const cleaned = sanitizeInput(complexPayload);

      expect(cleaned.users[0].name).toBe('Alice');
      expect(cleaned.users[0].query.$where).toBeUndefined();
      expect(cleaned.users[1].name).toBe('Bob');
    });
  });

  // ==========================================
  // 4. API Key Tier Configuration Tests
  // ==========================================
  describe('API Key Tiers', () => {
    test('should maintain distinct quotas for free and pro tiers', () => {
      expect(API_KEYS_DB['key-free-123'].tier).toBe('free');
      expect(API_KEYS_DB['key-free-123'].max).toBe(5);

      expect(API_KEYS_DB['key-pro-789'].tier).toBe('pro');
      expect(API_KEYS_DB['key-pro-789'].max).toBe(50);
    });
  });

  // ==========================================
  // 5. OWASP Security Headers Middleware Tests
  // ==========================================
  describe('OWASP Security Headers Middleware', () => {
    test('should inject essential security headers into response', () => {
      const headers = {};
      const mockRes = {
        setHeader: (k, v) => { headers[k] = v; },
        removeHeader: jest.fn()
      };
      const next = jest.fn();

      securityHeadersMiddleware({}, mockRes, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['X-XSS-Protection']).toBe('1; mode=block');
      expect(headers['Strict-Transport-Security']).toContain('max-age=');
      expect(headers['Content-Security-Policy']).toBeDefined();
      expect(mockRes.removeHeader).toHaveBeenCalledWith('X-Powered-By');
    });
  });

});
