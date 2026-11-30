# 18. API Security, Rate Limiting & OWASP Hardening

Building production-ready Node.js APIs requires more than just functional endpoints. APIs exposed to the public internet face automated bots, credential stuffing, volumetric DDoS spikes, injection attacks, and client-side vulnerabilities.

This module demonstrates **production-grade API defense mechanisms and OWASP Top 10 mitigations** built directly in Node.js and Express without bloated third-party dependencies.

---

## 🏗️ Architecture & Core Security Layers

```
 [ Untrusted Client Request ]
             │
             ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 1. OWASP Security Headers (CSP, HSTS, NoSniff, NoFrame) │
 └───────────────────────────┬─────────────────────────────┘
                             │
                             ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 2. Sliding-Window Rate Limiter                          │
 │    • Check IP quota (e.g., 5 requests / 10s)            │ ──► [ Over Limit? ──► 429 Too Many Requests ]
 └───────────────────────────┬─────────────────────────────┘
                             │
                             ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 3. Payload Size Limiter (10kb maximum)                  │ ──► [ Oversized? ──► 413 Payload Too Large ]
 └───────────────────────────┬─────────────────────────────┘
                             │
                             ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 4. Recursive Input Sanitizer (NoSQL $gt & XSS tags)     │
 └───────────────────────────┬─────────────────────────────┘
                             │
                             ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 5. Route-Specific Handlers                              │
 │    • /api/login: Brute-force IP lockout protection      │ ──► [ 5 Failures? ──► 423 Locked (30s) ]
 │    • /api/data:  API Key Tier Quota (Free vs Pro)       │
 └─────────────────────────────────────────────────────────┘
```

---

## 🛡️ Key Security Features

### 1. Sliding-Window Rate Limiter
Prevents API flooding and brute force attacks by tracking request frequencies per IP within a sliding timeframe.
- Generates standard RFC headers:
  - `X-RateLimit-Limit`: Maximum requests permitted per window.
  - `X-RateLimit-Remaining`: Requests remaining in the current window.
  - `X-RateLimit-Reset`: Epoch timestamp when quota resets.
  - `Retry-After`: Seconds the client must wait before retrying.

### 2. Brute-Force Login Throttler & IP Lockout
Protects `/api/login` against password guessing and credential stuffing:
- Tracks consecutive failed login attempts per client IP.
- Automatically locks the offending IP address out for **30 seconds** (`HTTP 423 Locked`) upon reaching 5 consecutive failures.
- Resets failure counter immediately upon a successful login.

### 3. Recursive Input Sanitization (NoSQL & XSS)
Mitigates injection risks before query handlers execute:
- Recursively strips MongoDB query operator keys starting with `$` (such as `{ "$gt": "" }` or `{ "$where": "..." }`).
- Purges dangerous HTML tags (`<script>`) and JavaScript pseudo-protocols (`javascript:`, `onload=`).

### 4. Essential OWASP HTTP Headers
Hardens the Express server against common browser vulnerabilities:
- `X-Content-Type-Options: nosniff`: Prevents browsers from guessing MIME types.
- `X-Frame-Options: DENY`: Blocks Clickjacking by forbidding iframe rendering.
- `Strict-Transport-Security (HSTS)`: Mandates HTTPS for 1 year.
- `Content-Security-Policy (CSP)`: Enforces trusted script and style sources.
- Removes `X-Powered-By`: Prevents technology fingerprinting.

### 5. Tiered API Key Quotas
Demonstrates dynamic quota assignment based on client identity:
- **Free Key (`key-free-123`)**: 5 requests / 10 seconds.
- **Pro Key (`key-pro-789`)**: 50 requests / 10 seconds.

---

## 🚀 Running the Security Server

Start the security demo server on port **3008**:

```bash
# from repository root
npm run start:security
```

Once running, explore the interactive **Security Laboratory Dashboard** in your browser:
👉 **[http://localhost:3008](http://localhost:3008)**

---

## 📡 REST API Testing with cURL

### 1. Test Rate Limiting
```bash
# Send rapid requests to observe rate limiter trip into 429
for i in {1..7}; do curl -i http://localhost:3008/api/rate-limited; done
```

### 2. Test Brute-Force Login Throttling
```bash
# Attempt invalid credentials 5 times to trigger IP lockout
curl -X POST http://localhost:3008/api/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "wrongpassword"}'
```

### 3. Test NoSQL Injection Defense
```bash
# Attempt to inject MongoDB $gt query operator
curl -X POST http://localhost:3008/api/sanitize \
  -H "Content-Type: application/json" \
  -d '{"username": {"$gt": ""}, "comment": "<script>alert(1)</script> Safe text"}'
```

---

## 🧪 Automated Testing

Run the dedicated security test suite with Jest:

```bash
npm test -- 18-API-Security-Hardening/security.test.js
```
