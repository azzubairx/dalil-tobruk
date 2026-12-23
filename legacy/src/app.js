import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { CRITERIA, emptyAggregate, openDatabase } from './db.js';
import {
  COOKIE_NAME,
  applySecurityHeaders,
  clientIp,
  createRateLimiter,
  deviceCookie,
  hashDeviceToken,
  isSecureRequest,
  isValidDeviceToken,
  loadSecret,
  newDeviceToken,
  parseCookies,
} from './security.js';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_BODY_BYTES = 2048;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt', '.xml', '.webmanifest']);

const FIELD_LABELS = {
  price: 'السعر المناسب',
  treatment: 'حسن التعامل',
  availability: 'توفر الأدوية',
  location: 'الموقع',
};

function nowIso() {
  return new Date().toISOString();
}

export function createApp(options = {}) {
  const rootDir = options.rootDir ?? PROJECT_ROOT;
  const dataPath = options.dataPath ?? join(rootDir, 'data', 'pharmacies.json');
  const publicDir = resolve(options.publicDir ?? join(rootDir, 'public'));
  const secretPath = options.secretPath ?? join(rootDir, 'var', 'app.secret');
  const dbPath = options.dbPath ?? join(rootDir, 'var', 'tobruk.sqlite');
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === '1';
  const forceHsts = options.forceHsts ?? process.env.FORCE_HSTS === '1';

  const secret = loadSecret({ envSecret: options.secret ?? process.env.APP_SECRET, secretPath });
  const db = openDatabase(dbPath);

  const dataset = JSON.parse(readFileSync(dataPath, 'utf8'));
  if (!dataset || !Array.isArray(dataset.pharmacies)) {
    throw new Error('data/pharmacies.json must contain a pharmacies array');
  }
  const pharmacyById = new Map(dataset.pharmacies.map((p) => [p.id, p]));

  const allowedOrigins = new Set(
    (options.allowedOrigins ?? (process.env.APP_ORIGIN ?? '').split(','))
      .map((value) => value.trim().replace(/\/$/, ''))
      .filter(Boolean),
  );

  const writeLimiter = createRateLimiter({
    limit: options.writeLimit ?? 20,
    windowMs: options.writeWindowMs ?? 10 * 60 * 1000,
  });

  function sendJson(req, res, status, payload, extraHeaders = {}) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function sendText(req, res, status, text, headers = {}) {
    const body = Buffer.from(text, 'utf8');
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function resolveDevice(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const existing = cookies[COOKIE_NAME];
    let token = existing;
    let fresh = false;
    if (!isValidDeviceToken(token)) {
      token = newDeviceToken();
      fresh = true;
    }
    if (fresh) {
      res.setHeader('Set-Cookie', deviceCookie(token, { secure: isSecureRequest(req, trustProxy) }));
    }
    return {
      token,
      fresh,
      hash: hashDeviceToken(token, secret),
      deviceHash: hashDeviceToken(token, secret),
    };
  }

  function aggregateFor(pharmacyId, aggregates = db.listAggregates()) {
    return aggregates.get(pharmacyId) ?? emptyAggregate();
  }

  function publicMyRating(pharmacyId, deviceHash) {
    const mine = db.getOneForDevice(pharmacyId, deviceHash);
    if (!mine) return null;
    return {
      price: mine.price,
      treatment: mine.treatment,
      availability: mine.availability,
      location: mine.location,
      created_at: mine.created_at,
      updated_at: mine.updated_at,
    };
  }

  function pharmacyListPayload(deviceHash) {
    const aggregates = db.listAggregates();
    const mine = db.ratingsForDevice(deviceHash);
    const totals = db.totals();
    const pharmacies = dataset.pharmacies.map((p) => {
      const own = mine.get(p.id);
      return {
        ...p,
        ratings: aggregateFor(p.id, aggregates),
        my_rating: own
          ? {
              price: own.price,
              treatment: own.treatment,
              availability: own.availability,
              location: own.location,
              created_at: own.created_at,
              updated_at: own.updated_at,
            }
          : null,
      };
    });
    return {
      meta: {
        ...dataset.meta,
        live: totals,
      },
      pharmacies,
      generated_at: nowIso(),
    };
  }

  function sameOriginAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (allowedOrigins.has(origin)) return true;
    try {
      const parsed = new URL(origin);
      const hosts = new Set();
      if (req.headers.host) hosts.add(String(req.headers.host));
      if (trustProxy && req.headers['x-forwarded-host']) {
        hosts.add(String(req.headers['x-forwarded-host']).split(',')[0].trim());
      }
      return hosts.has(parsed.host);
    } catch {
      return false;
    }
  }

  async function readJsonBody(req) {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return { error: { status: 415, code: 'unsupported_media_type', message: 'أرسل البيانات بصيغة JSON فقط.' } };
    }
    const declared = Number(req.headers['content-length'] ?? 0);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return { error: { status: 413, code: 'payload_too_large', message: 'حجم الطلب أكبر من المسموح.' } };
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        return { error: { status: 413, code: 'payload_too_large', message: 'حجم الطلب أكبر من المسموح.' } };
      }
      chunks.push(chunk);
    }
    let parsed;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return { error: { status: 400, code: 'invalid_json', message: 'تعذر قراءة البيانات المرسلة.' } };
    }
    return { body: parsed };
  }

  function validateRating(body) {
    const errors = [];
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { errors: ['يجب إرسال كائن JSON يحتوي أربعة معايير رقمية.'] };
    }
    const keys = Object.keys(body);
    for (const key of keys) {
      if (!CRITERIA.includes(key)) {
        if (typeof body[key] === 'string') {
          errors.push('التقييمات رقمية فقط؛ التعليقات والملاحظات النصية غير مقبولة.');
        } else {
          errors.push(`حقل غير معروف: ${key}`);
        }
      }
    }
    const values = {};
    for (const criterion of CRITERIA) {
      if (!(criterion in body)) {
        errors.push(`المعيار «${FIELD_LABELS[criterion]}» مطلوب.`);
        continue;
      }
      const value = body[criterion];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
        errors.push(`المعيار «${FIELD_LABELS[criterion]}» يجب أن يكون رقمًا صحيحًا من 1 إلى 5.`);
        continue;
      }
      values[criterion] = value;
    }
    return errors.length ? { errors } : { values };
  }

  async function handleRatingWrite(req, res, pharmacyId, method) {
    if (!sameOriginAllowed(req)) {
      return sendJson(req, res, 403, {
        error: 'origin_not_allowed',
        message: 'لا يُقبل إرسال التقييم من نطاق آخر.',
      });
    }
    const limit = writeLimiter.check(clientIp(req, trustProxy));
    if (!limit.allowed) {
      return sendJson(
        req,
        res,
        429,
        {
          error: 'rate_limited',
          message: 'محاولات كثيرة خلال وقت قصير. حاول بعد قليل.',
        },
        { 'Retry-After': String(limit.retryAfter) },
      );
    }
    const parsed = await readJsonBody(req);
    if (parsed.error) {
      return sendJson(req, res, parsed.error.status, {
        error: parsed.error.code,
        message: parsed.error.message,
      });
    }
    const validation = validateRating(parsed.body);
    if (validation.errors) {
      return sendJson(req, res, 400, {
        error: 'validation_error',
        message: validation.errors[0],
        errors: validation.errors,
      });
    }

    const device = resolveDevice(req, res);
    const values = validation.values;

    if (method === 'POST') {
      const result = db.createRating(pharmacyId, device.deviceHash, values);
      if (!result.ok) {
        return sendJson(req, res, 409, {
          error: 'duplicate_rating',
          message: 'هذا الجهاز قيّم هذه الصيدلية مسبقًا. يمكنك تعديل تقييمك المحفوظ.',
          pharmacy_id: pharmacyId,
          ratings: aggregateFor(pharmacyId),
          my_rating: publicMyRating(pharmacyId, device.deviceHash),
        });
      }
      return sendJson(req, res, 201, {
        ok: true,
        message: 'تم حفظ تقييمك.',
        pharmacy_id: pharmacyId,
        ratings: aggregateFor(pharmacyId),
        my_rating: publicMyRating(pharmacyId, device.deviceHash),
      });
    }

    // PUT updates the single rating this device already owns.
    const result = db.updateRating(pharmacyId, device.deviceHash, values);
    if (!result.ok) {
      return sendJson(req, res, 404, {
        error: 'no_rating',
        message: 'لا يوجد تقييم محفوظ لهذا الجهاز على هذه الصيدلية بعد.',
        pharmacy_id: pharmacyId,
        ratings: aggregateFor(pharmacyId),
        my_rating: null,
      });
    }
    return sendJson(req, res, 200, {
      ok: true,
      message: 'تم تحديث تقييمك.',
      pharmacy_id: pharmacyId,
      ratings: aggregateFor(pharmacyId),
      my_rating: publicMyRating(pharmacyId, device.deviceHash),
    });
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendText(req, res, 405, 'Method Not Allowed');
    }
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return sendText(req, res, 400, 'Bad Request');
    }
    if (decoded.includes('\0')) return sendText(req, res, 400, 'Bad Request');
    const relativePath = decoded === '/' ? '/index.html' : decoded;
    const target = resolve(publicDir, '.' + relativePath);
    if (target !== publicDir && !target.startsWith(publicDir + sep)) {
      return sendText(req, res, 404, 'Not Found');
    }
    let stats;
    try {
      stats = statSync(target);
    } catch {
      return sendNotFound(req, res);
    }
    if (!stats.isFile()) return sendNotFound(req, res);
    const ext = extname(target).toLowerCase();
    const type = MIME_TYPES[ext] ?? 'application/octet-stream';
    const immutable = ext === '.woff2';
    const cacheControl = immutable
      ? 'public, max-age=31536000, immutable'
      : ext === '.html'
        ? 'no-cache'
        : 'public, max-age=3600';
    const headers = {
      'Content-Type': type,
      'Cache-Control': cacheControl,
      'Last-Modified': stats.mtime.toUTCString(),
      'X-Content-Type-Options': 'nosniff',
    };
    let body = readFileSync(target);
    const wantsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''));
    if (wantsGzip && COMPRESSIBLE.has(ext) && body.length > 512) {
      body = gzipSync(body, { level: 9 });
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function sendNotFound(req, res) {
    const notFoundPath = join(publicDir, '404.html');
    let body = Buffer.from('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>404</title><p>الصفحة غير موجودة.</p></html>');
    if (existsSync(notFoundPath)) body = readFileSync(notFoundPath);
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function handler(req, res) {
    applySecurityHeaders(res, { hsts: forceHsts || isSecureRequest(req, trustProxy) });

    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return sendText(req, res, 400, 'Bad Request');
    }
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    try {
      if (pathname === '/api/health') {
        if (method !== 'GET' && method !== 'HEAD') {
          res.setHeader('Allow', 'GET, HEAD');
          return sendJson(req, res, 405, { error: 'method_not_allowed', message: 'الطريقة غير مدعومة.' });
        }
        return sendJson(req, res, 200, {
          status: 'ok',
          count: dataset.pharmacies.length,
          verified_on: dataset.meta.verified_on,
        });
      }

      if (pathname === '/api/pharmacies') {
        if (method !== 'GET' && method !== 'HEAD') {
          res.setHeader('Allow', 'GET, HEAD');
          return sendJson(req, res, 405, { error: 'method_not_allowed', message: 'الطريقة غير مدعومة.' });
        }
        const device = resolveDevice(req, res);
        return sendJson(req, res, 200, pharmacyListPayload(device.deviceHash));
      }

      const ratingMatch = /^\/api\/pharmacies\/([^/]+)\/ratings$/.exec(pathname);
      if (ratingMatch) {
        let pharmacyId;
        try {
          pharmacyId = decodeURIComponent(ratingMatch[1]);
        } catch {
          return sendJson(req, res, 400, { error: 'invalid_id', message: 'معرّف الصيدلية غير صالح.' });
        }
        if (!pharmacyById.has(pharmacyId)) {
          return sendJson(req, res, 404, { error: 'pharmacy_not_found', message: 'الصيدلية غير موجودة في الدليل.' });
        }
        if (method === 'POST' || method === 'PUT') {
          return await handleRatingWrite(req, res, pharmacyId, method);
        }
        if (method === 'GET' || method === 'HEAD') {
          const device = resolveDevice(req, res);
          return sendJson(req, res, 200, {
            pharmacy_id: pharmacyId,
            ratings: aggregateFor(pharmacyId),
            my_rating: publicMyRating(pharmacyId, device.deviceHash),
          });
        }
        res.setHeader('Allow', 'GET, HEAD, POST, PUT');
        return sendJson(req, res, 405, { error: 'method_not_allowed', message: 'الطريقة غير مدعومة.' });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(req, res, 404, { error: 'not_found', message: 'المسار غير موجود.' });
      }

      return serveStatic(req, res, pathname);
    } catch (error) {
      // Body-parser style errors from the HTTP layer
      if (error?.code === 'ECONNRESET' || error?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
        if (!res.headersSent) sendJson(req, res, 400, { error: 'bad_request', message: 'انقطع الطلب.' });
        return;
      }
      console.error('[error]', error);
      if (!res.headersSent) {
        return sendJson(req, res, 500, { error: 'internal_error', message: 'حدث خطأ غير متوقع.' });
      }
      res.end();
    }
  }

  return {
    handler,
    db,
    dataset,
    close() {
      db.close();
    },
  };
}

/** Convenience helper used by server.js and tests. */
export function startHttpServer(app, { port = 0, host = '127.0.0.1' } = {}) {
  const server = createServer(app.handler);
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      resolvePromise({
        server,
        address: server.address(),
        async close() {
          await new Promise((done) => server.close(done));
          app.close();
        },
      });
    });
  });
}

export { COOKIE_NAME };
