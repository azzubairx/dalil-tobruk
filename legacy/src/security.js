import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const COOKIE_NAME = 'tp_device';
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // one year

/**
 * Secret used to derive device hashes. Reads APP_SECRET when provided;
 * otherwise loads and persists a random 32-byte key under var/.
 */
export function loadSecret({ envSecret, secretPath }) {
  if (envSecret && envSecret.length >= 16) return Buffer.from(envSecret, 'utf8');
  try {
    const existing = readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return Buffer.from(existing, 'utf8');
  } catch {
    // first run, create below
  }
  mkdirSync(dirname(secretPath), { recursive: true });
  const secret = randomBytes(32).toString('hex');
  writeFileSync(secretPath, secret + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(secretPath, 0o600);
  } catch {
    // best effort on filesystems without chmod
  }
  return Buffer.from(secret, 'utf8');
}

export function newDeviceToken() {
  return randomBytes(32).toString('base64url');
}

export function isValidDeviceToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(token);
}

/** Keyed one-way hash of the opaque device token. */
export function hashDeviceToken(deviceToken, secret) {
  return createHmac('sha256', secret).update('device:' + deviceToken).digest('hex');
}

export function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    const raw = part.slice(index + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

export function deviceCookie(token, { secure }) {
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${COOKIE_MAX_AGE}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function isSecureRequest(req, trustProxy) {
  if (req.socket?.encrypted) return true;
  if (trustProxy) {
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
    if (proto === 'https') return true;
  }
  return false;
}

/** Constant-time comparison for short secrets/tokens. */
export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Fixed-window in-memory rate limiter keyed by client IP.
 * Suitable for a small single-process deployment; resets on restart.
 */
export function createRateLimiter({ limit, windowMs, maxKeys = 5000 }) {
  const hits = new Map();
  return {
    check(key, now = Date.now()) {
      if (hits.size > maxKeys) {
        for (const [k, entry] of hits) {
          if (entry.resetAt <= now) hits.delete(k);
        }
        if (hits.size > maxKeys) hits.clear();
      }
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }
      entry.count += 1;
      const allowed = entry.count <= limit;
      return {
        allowed,
        remaining: Math.max(0, limit - entry.count),
        retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    },
    reset() {
      hits.clear();
    },
    get size() {
      return hits.size;
    },
  };
}

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export function applySecurityHeaders(res, { hsts = false } = {}) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
  if (hsts) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}
