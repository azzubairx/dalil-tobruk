import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp, startHttpServer } from '../src/app.js';
import { COOKIE_NAME } from '../src/security.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const dataset = JSON.parse(readFileSync(join(ROOT, 'data', 'pharmacies.json'), 'utf8'));
const [FIRST, SECOND, THIRD] = dataset.pharmacies;
const NEW_PHARMACY = dataset.pharmacies[40];

const tempDir = mkdtempSync(join(tmpdir(), 'tobruk-tests-'));
let app;
let srv;
let base;

const RATING_A = { price: 5, treatment: 4, availability: 3, location: 5 };
const RATING_B = { price: 1, treatment: 2, availability: 3, location: 4 };

function url(path) {
  return base + path;
}

async function api(method, path, { body, headers = {}, cookie, origin } = {}) {
  const finalHeaders = { Accept: 'application/json', ...headers };
  if (body !== undefined && !('Content-Type' in finalHeaders) && !('content-type' in finalHeaders)) {
    finalHeaders['Content-Type'] = 'application/json';
  }
  if (cookie) finalHeaders.Cookie = cookie;
  if (origin) finalHeaders.Origin = origin;
  return fetch(url(path), {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
}

function deviceCookieFrom(response) {
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  const raw = values.find((value) => value.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return null;
  return { raw, pair: raw.split(';')[0] };
}

async function freshCookie() {
  const response = await api('GET', '/api/pharmacies');
  assert.equal(response.status, 200);
  const cookie = deviceCookieFrom(response);
  assert.ok(cookie, 'expected a fresh device cookie');
  return cookie.pair;
}

function rawGet(path, headers = {}) {
  const target = new URL(url(path));
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method: 'GET',
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  app = createApp({
    rootDir: ROOT,
    dbPath: join(tempDir, 'ratings.sqlite'),
    secretPath: join(tempDir, 'app.secret'),
    secret: SECRET,
    writeLimit: 500,
    allowedOrigins: ['https://allowed.example'],
  });
  srv = await startHttpServer(app, { port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${srv.address.port}`;
});

after(async () => {
  if (srv) await srv.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('health endpoint and baseline security headers', async () => {
  const response = await api('GET', '/api/health');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json; charset=utf-8/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(body, { status: 'ok', count: 151, verified_on: '2026-12-23' });

  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.ok(!csp.includes('unsafe-inline'));
  assert.ok(!csp.includes('unsafe-eval'));
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(response.headers.get('permissions-policy'), /geolocation=\(\)/);
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('strict-transport-security'), null);

  const wrongMethod = await api('POST', '/api/health', { body: {} });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
  assert.equal((await wrongMethod.json()).error, 'method_not_allowed');
});

test('pharmacies listing issues one opaque HttpOnly device cookie', async () => {
  const response = await api('GET', '/api/pharmacies');
  assert.equal(response.status, 200);
  const cookie = deviceCookieFrom(response);
  assert.ok(cookie, 'Set-Cookie missing');
  assert.match(cookie.pair, /^tp_device=[A-Za-z0-9_-]{40,64}$/);
  assert.match(cookie.raw, /;\s*Path=\//);
  assert.match(cookie.raw, /;\s*HttpOnly/i);
  assert.match(cookie.raw, /;\s*SameSite=Lax/i);
  assert.match(cookie.raw, /;\s*Max-Age=31536000/);
  assert.ok(!/;\s*Secure/i.test(cookie.raw), 'plain HTTP should not set Secure');
  assert.ok(!/;\s*Domain=/i.test(cookie.raw));

  const body = await response.json();
  assert.equal(body.meta.count, 151);
  assert.equal(body.meta.with_phone, 56);
  assert.equal(body.meta.with_whatsapp, 55);
  assert.deepEqual(body.meta.live, { total_ratings: 0, rated_pharmacies: 0 });
  assert.equal(body.pharmacies.length, 151);
  for (const p of body.pharmacies) {
    assert.equal(p.my_rating, null);
    assert.deepEqual(p.ratings, {
      count: 0,
      overall: null,
      criteria: { price: null, treatment: null, availability: null, location: null },
    });
  }
  assert.ok(body.generated_at);

  const again = await api('GET', '/api/pharmacies', { cookie: cookie.pair });
  assert.equal(again.status, 200);
  assert.equal(deviceCookieFrom(again), null, 'valid cookie must not be reissued');
  assert.deepEqual((await again.json()).meta.live, { total_ratings: 0, rated_pharmacies: 0 });

  const invalid = await api('GET', '/api/pharmacies', { cookie: 'tp_device=short' });
  assert.equal(invalid.status, 200);
  assert.ok(deviceCookieFrom(invalid), 'invalid cookie should be replaced');
});

test('static pages, assets, downloads, and 404 behavior', async () => {
  const home = await api('GET', '/');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  assert.ok(home.headers.get('content-security-policy'));
  const html = await home.text();
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /صيدليات طبرق/);
  assert.match(html, /<form[^>]+id="rate-form"/);
  assert.ok(!/<textarea/i.test(html));
  assert.ok(!/\sstyle=/i.test(html));
  assert.ok(!/\son[a-z]+=/i.test(html));
  assert.ok(!/Amiri/i.test(html));

  const css = await api('GET', '/styles.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.match(await css.text(), /@font-face/);

  const js = await api('GET', '/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
  assert.match(await js.text(), /use strict/);

  const font = await api('GET', '/fonts/thmanyahsans-Regular.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const csv = await api('GET', '/downloads/pharmacies.csv');
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  const csvText = await csv.text();
  assert.ok(csvText.replace(/^\uFEFF/, '').startsWith('المعرف,'));
  assert.match(csvText, /Durban Pharmacy/);

  const xlsx = await api('GET', '/downloads/pharmacies.xlsx');
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const xlsxBytes = Buffer.from(await xlsx.arrayBuffer());
  assert.equal(xlsxBytes.subarray(0, 2).toString('latin1'), 'PK');

  const icon = await api('GET', '/icons/icon-192.png');
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('content-type'), 'image/png');
  const iconBytes = Buffer.from(await icon.arrayBuffer());
  assert.equal(iconBytes.readUInt32BE(16), 192);
  assert.equal(iconBytes.readUInt32BE(20), 192);

  const favicon = await api('GET', '/favicon.svg');
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers.get('content-type'), 'image/svg+xml');

  const manifest = await api('GET', '/site.webmanifest');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.headers.get('content-type'), 'application/manifest+json');

  const og = await api('GET', '/og.png');
  assert.equal(og.status, 200);
  assert.equal(og.headers.get('content-type'), 'image/png');
  const ogBytes = Buffer.from(await og.arrayBuffer());
  assert.equal(ogBytes.readUInt32BE(16), 1200);
  assert.equal(ogBytes.readUInt32BE(20), 630);

  for (const hidden of [
    '/data/pharmacies.json',
    '/data/pharmacies.csv',
    '/data/pharmacies.xlsx',
    '/src/app.js',
    '/scripts/build_dataset.py',
    '/var/app.secret',
    '/package.json',
    '/SOURCES.md',
    '/%2e%2e/data/pharmacies.json',
    '/..%2fdata%2fpharmacies.json',
    '/%2e%2e%2fpackage.json',
  ]) {
    const response = await api('GET', hidden);
    assert.equal(response.status, 404, `expected 404 for ${hidden}`);
    const text = await response.text();
    assert.ok(!text.includes('"pharmacies"'), `server leaked data for ${hidden}`);
  }

  const notFound = await api('GET', '/no-such-page');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(notFound.headers.get('cache-control'), 'no-cache');
  assert.ok(notFound.headers.get('content-security-policy'));
  const notFoundHtml = await notFound.text();
  assert.match(notFoundHtml, /<html lang="ar" dir="rtl">/);
  assert.match(notFoundHtml, /404/);
  assert.match(notFoundHtml, /id="i-mark"/);

  const head404 = await api('HEAD', '/no-such-page');
  assert.equal(head404.status, 404);
  assert.equal(await head404.text(), '');

  const postRoot = await api('POST', '/', { body: 'x' });
  assert.equal(postRoot.status, 405);
  assert.equal(postRoot.headers.get('allow'), 'GET, HEAD');
  assert.equal(await postRoot.text(), 'Method Not Allowed');

  const unknownApi = await api('GET', '/api/unknown');
  assert.equal(unknownApi.status, 404);
  assert.equal(unknownApi.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal((await unknownApi.json()).error, 'not_found');

  const unknownPharmacy = await api('GET', '/api/pharmacies/ph-deadbeef/ratings');
  assert.equal(unknownPharmacy.status, 404);
  assert.equal((await unknownPharmacy.json()).error, 'pharmacy_not_found');

  const headHome = await api('HEAD', '/');
  assert.equal(headHome.status, 200);
  assert.equal(await headHome.text(), '');
  assert.ok(Number(headHome.headers.get('content-length')) > 1000);
});

test('static responses support gzip when requested', async () => {
  const raw = await rawGet('/styles.css', { 'Accept-Encoding': 'gzip' });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers['content-encoding'], 'gzip');
  assert.equal(raw.headers.vary, 'Accept-Encoding');
  const inflated = gunzipSync(raw.body).toString('utf8');
  assert.match(inflated, /@font-face/);
  assert.equal(Number(raw.headers['content-length']), raw.body.length);

  const plain = await rawGet('/styles.css');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.match(plain.body.toString('utf8'), /@font-face/);
});

test('rating lifecycle: create, duplicate guard, edit, and aggregates', async () => {
  const cookieA = await freshCookie();
  const cookieB = await freshCookie();
  const cookieC = await freshCookie();
  assert.notEqual(cookieA, cookieB);

  // Initial per-pharmacy endpoint.
  const initial = await api('GET', `/api/pharmacies/${FIRST.id}/ratings`, { cookie: cookieA });
  assert.equal(initial.status, 200);
  const initialBody = await initial.json();
  assert.equal(initialBody.pharmacy_id, FIRST.id);
  assert.equal(initialBody.ratings.count, 0);
  assert.equal(initialBody.my_rating, null);

  // First device creates a rating.
  const create = await api('POST', `/api/pharmacies/${FIRST.id}/ratings`, {
    cookie: cookieA,
    body: RATING_A,
    origin: base,
  });
  assert.equal(create.status, 201);
  const created = await create.json();
  assert.equal(created.ok, true);
  assert.equal(created.message, 'تم حفظ تقييمك.');
  assert.equal(created.pharmacy_id, FIRST.id);
  assert.deepEqual(created.ratings, {
    count: 1,
    overall: 4.25,
    criteria: { price: 5, treatment: 4, availability: 3, location: 5 },
  });
  assert.equal(created.my_rating.price, 5);
  assert.equal(created.my_rating.treatment, 4);
  assert.equal(created.my_rating.availability, 3);
  assert.equal(created.my_rating.location, 5);
  assert.match(created.my_rating.created_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(created.my_rating.created_at, created.my_rating.updated_at);

  // Same device cannot create a second rating for the same pharmacy.
  const duplicate = await api('POST', `/api/pharmacies/${FIRST.id}/ratings`, {
    cookie: cookieA,
    body: RATING_B,
    origin: base,
  });
  assert.equal(duplicate.status, 409);
  const dupBody = await duplicate.json();
  assert.equal(dupBody.error, 'duplicate_rating');
  assert.equal(dupBody.ratings.count, 1);
  assert.equal(dupBody.my_rating.price, 5);
  assert.match(dupBody.message, /مسبق/);

  // A second device adds an independent rating.
  const second = await api('POST', `/api/pharmacies/${FIRST.id}/ratings`, {
    cookie: cookieB,
    body: RATING_B,
    origin: base,
  });
  assert.equal(second.status, 201);
  const secondBody = await second.json();
  assert.equal(secondBody.ratings.count, 2);
  assert.equal(secondBody.ratings.overall, 3.38);
  assert.deepEqual(secondBody.ratings.criteria, {
    price: 3,
    treatment: 3,
    availability: 3,
    location: 4.5,
  });
  assert.equal(secondBody.my_rating.price, 1);

  // Listing carries the aggregate publicly and only the caller's own rating privately.
  const listForA = await (await api('GET', '/api/pharmacies', { cookie: cookieA })).json();
  assert.deepEqual(listForA.meta.live, { total_ratings: 2, rated_pharmacies: 1 });
  const firstForA = listForA.pharmacies.find((p) => p.id === FIRST.id);
  assert.equal(firstForA.ratings.count, 2);
  assert.equal(firstForA.ratings.overall, 3.38);
  assert.equal(firstForA.my_rating.price, 5);
  assert.equal(firstForA.my_rating.treatment, 4);
  assert.equal(
    listForA.pharmacies.find((p) => p.id === SECOND.id).my_rating,
    null,
  );

  const listForC = await (await api('GET', '/api/pharmacies', { cookie: cookieC })).json();
  const firstForC = listForC.pharmacies.find((p) => p.id === FIRST.id);
  assert.equal(firstForC.ratings.count, 2);
  assert.equal(firstForC.my_rating, null);

  // Editing is PUT only and keeps the row count unchanged.
  const edited = await api('PUT', `/api/pharmacies/${FIRST.id}/ratings`, {
    cookie: cookieA,
    body: { price: 2, treatment: 2, availability: 2, location: 2 },
    origin: base,
  });
  assert.equal(edited.status, 200);
  const editBody = await edited.json();
  assert.equal(editBody.ok, true);
  assert.equal(editBody.message, 'تم تحديث تقييمك.');
  assert.equal(editBody.ratings.count, 2);
  assert.equal(editBody.ratings.overall, 2.25);
  assert.deepEqual(editBody.ratings.criteria, {
    price: 1.5,
    treatment: 2,
    availability: 2.5,
    location: 3,
  });
  assert.equal(editBody.my_rating.price, 2);
  assert.equal(editBody.my_rating.created_at, created.my_rating.created_at);
  assert.ok(editBody.my_rating.updated_at >= created.my_rating.updated_at);

  const listAfterEdit = await (await api('GET', '/api/pharmacies', { cookie: cookieA })).json();
  assert.deepEqual(listAfterEdit.meta.live, { total_ratings: 2, rated_pharmacies: 1 });
  assert.equal(listAfterEdit.pharmacies.find((p) => p.id === FIRST.id).ratings.overall, 2.25);

  // PUT without an existing rating is a 404 and does not create anything.
  const putMissing = await api('PUT', `/api/pharmacies/${FIRST.id}/ratings`, {
    cookie: cookieC,
    body: RATING_A,
    origin: base,
  });
  assert.equal(putMissing.status, 404);
  const putMissingBody = await putMissing.json();
  assert.equal(putMissingBody.error, 'no_rating');
  assert.equal(putMissingBody.my_rating, null);
  assert.equal(putMissingBody.ratings.count, 2);

  // A rating on a second pharmacy updates live totals without touching the first.
  const other = await api('POST', `/api/pharmacies/${THIRD.id}/ratings`, {
    cookie: cookieA,
    body: RATING_A,
    origin: base,
  });
  assert.equal(other.status, 201);
  const listFinal = await (await api('GET', '/api/pharmacies', { cookie: cookieA })).json();
  assert.deepEqual(listFinal.meta.live, { total_ratings: 3, rated_pharmacies: 2 });
  assert.equal(listFinal.pharmacies.find((p) => p.id === FIRST.id).ratings.count, 2);
  assert.equal(listFinal.pharmacies.find((p) => p.id === THIRD.id).ratings.count, 1);
  assert.equal(listFinal.pharmacies.find((p) => p.id === THIRD.id).my_rating.price, 5);
});

test('validation rejects text comments, out-of-range values, and malformed payloads', async () => {
  const cookie = await freshCookie();
  const path = `/api/pharmacies/${SECOND.id}/ratings`;

  const textField = await api('POST', path, {
    cookie,
    body: { ...RATING_A, comment: 'خدمة رائعة' },
    origin: base,
  });
  assert.equal(textField.status, 400);
  const textBody = await textField.json();
  assert.equal(textBody.error, 'validation_error');
  assert.match(textBody.message, /رقمية فقط/);
  assert.ok(textBody.errors.some((line) => line.includes('التعليقات')));

  const numericExtra = await api('POST', path, {
    cookie,
    body: { ...RATING_A, stars: 5 },
    origin: base,
  });
  assert.equal(numericExtra.status, 400);
  assert.match((await numericExtra.json()).message, /حقل غير معروف/);

  for (const [key, value] of [
    ['price', 0], ['price', 6], ['price', 3.5], ['price', '5'], ['price', null],
    ['location', -1], ['treatment', true],
  ]) {
    const bad = await api('POST', path, { cookie, body: { ...RATING_A, [key]: value }, origin: base });
    assert.equal(bad.status, 400, `${key}=${JSON.stringify(value)} should fail`);
    const payload = await bad.json();
    assert.equal(payload.error, 'validation_error');
    assert.ok(payload.errors.length >= 1);
  }

  const missing = await api('POST', path, {
    cookie,
    body: { price: 5, treatment: 4, availability: 3 },
    origin: base,
  });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).message, /مطلوب/);

  const arrayBody = await api('POST', path, { cookie, body: [], origin: base });
  assert.equal(arrayBody.status, 400);

  const badJson = await api('POST', path, {
    cookie,
    headers: { 'Content-Type': 'application/json' },
    body: '{"price":',
    origin: base,
  });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, 'invalid_json');

  const wrongType = await api('POST', path, {
    cookie,
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(RATING_A),
    origin: base,
  });
  assert.equal(wrongType.status, 415);
  assert.equal((await wrongType.json()).error, 'unsupported_media_type');

  const oversized = await api('POST', path, {
    cookie,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...RATING_A, padding: 'x'.repeat(3000) }),
    origin: base,
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, 'payload_too_large');

  // None of the rejected requests may have created a rating.
  const check = await (await api('GET', `/api/pharmacies/${SECOND.id}/ratings`, { cookie })).json();
  assert.equal(check.ratings.count, 0);
  assert.equal(check.my_rating, null);
});

test('origin checks, unknown ids, and method guards', async () => {
  const cookie = await freshCookie();
  const path = `/api/pharmacies/${NEW_PHARMACY.id}/ratings`;

  const evil = await api('POST', path, {
    cookie,
    body: RATING_A,
    origin: 'https://evil.example',
  });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).error, 'origin_not_allowed');

  const nullOrigin = await api('POST', path, {
    cookie,
    body: RATING_A,
    origin: 'null',
  });
  assert.equal(nullOrigin.status, 403);

  const allowed = await api('POST', path, {
    cookie,
    body: RATING_A,
    origin: 'https://allowed.example',
  });
  assert.equal(allowed.status, 201);
  assert.equal((await allowed.json()).ratings.count, 1);

  const sameOriginEdit = await api('PUT', path, {
    cookie,
    body: RATING_B,
    origin: base,
  });
  assert.equal(sameOriginEdit.status, 200);
  const editBody = await sameOriginEdit.json();
  assert.equal(editBody.ratings.overall, 2.5);
  assert.equal(editBody.my_rating.price, 1);

  const unknown = await api('POST', '/api/pharmacies/ph-deadbeef/ratings', {
    cookie,
    body: RATING_A,
    origin: base,
  });
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, 'pharmacy_not_found');

  const deleteMethod = await api('DELETE', path, { cookie });
  assert.equal(deleteMethod.status, 405);
  assert.equal(deleteMethod.headers.get('allow'), 'GET, HEAD, POST, PUT');
  assert.equal((await deleteMethod.json()).error, 'method_not_allowed');

  const getWithBodyMethod = await api('POST', '/api/pharmacies', { body: {}, cookie });
  assert.equal(getWithBodyMethod.status, 405);
  assert.equal((await getWithBodyMethod.json()).error, 'method_not_allowed');
});

test('write attempts are rate limited per client with Retry-After', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tobruk-rate-'));
  const limited = createApp({
    rootDir: ROOT,
    dbPath: join(dir, 'ratings.sqlite'),
    secretPath: join(dir, 'app.secret'),
    secret: SECRET,
    writeLimit: 3,
  });
  const server = await startHttpServer(limited, { port: 0 });
  const localBase = `http://127.0.0.1:${server.address.port}`;
  try {
    const cookie = await freshCookieFor(localBase);
    const endpoint = `${localBase}/api/pharmacies/${FIRST.id}/ratings`;
    const send = (body) => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: localBase },
      body: JSON.stringify(body),
    });

    const first = await send(RATING_A);
    assert.equal(first.status, 201);
    const duplicate = await send(RATING_A);
    assert.equal(duplicate.status, 409);
    const invalid = await send({ ...RATING_A, price: 99 });
    assert.equal(invalid.status, 400);

    const blocked = await send(RATING_A);
    assert.equal(blocked.status, 429);
    const payload = await blocked.json();
    assert.equal(payload.error, 'rate_limited');
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 600);

    // Reads are not rate limited, and aggregates stay untouched by rejected writes.
    const list = await fetch(`${localBase}/api/pharmacies`, { headers: { Cookie: cookie } });
    assert.equal(list.status, 200);
    const body = await list.json();
    assert.deepEqual(body.meta.live, { total_ratings: 1, rated_pharmacies: 1 });
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function freshCookieFor(originBase) {
  const response = await fetch(`${originBase}/api/pharmacies`);
  assert.equal(response.status, 200);
  const values = response.headers.getSetCookie();
  const raw = values.find((value) => value.startsWith(`${COOKIE_NAME}=`));
  assert.ok(raw);
  return raw.split(';')[0];
}

test('ratings persist across restarts with the same secret and database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tobruk-persist-'));
  const shared = {
    rootDir: ROOT,
    dbPath: join(dir, 'ratings.sqlite'),
    secretPath: join(dir, 'app.secret'),
    secret: SECRET,
    writeLimit: 50,
  };
  let current = null;
  try {
    const firstApp = createApp(shared);
    current = await startHttpServer(firstApp, { port: 0 });
    let originBase = `http://127.0.0.1:${current.address.port}`;
    const cookie = await freshCookieFor(originBase);
    const created = await fetch(`${originBase}/api/pharmacies/${SECOND.id}/ratings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: originBase },
      body: JSON.stringify(RATING_A),
    });
    assert.equal(created.status, 201);
    await current.close();
    current = null;

    const secondApp = createApp(shared);
    current = await startHttpServer(secondApp, { port: 0 });
    originBase = `http://127.0.0.1:${current.address.port}`;
    const after = await fetch(`${originBase}/api/pharmacies/${SECOND.id}/ratings`, {
      headers: { Cookie: cookie },
    });
    assert.equal(after.status, 200);
    const body = await after.json();
    assert.equal(body.ratings.count, 1);
    assert.equal(body.ratings.overall, 4.25);
    assert.equal(body.my_rating.price, 5);
    assert.equal(body.my_rating.location, 5);

    const list = await (await fetch(`${originBase}/api/pharmacies`, {
      headers: { Cookie: cookie },
    })).json();
    assert.deepEqual(list.meta.live, { total_ratings: 1, rated_pharmacies: 1 });
  } finally {
    if (current) await current.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('trusted proxy mode honours forwarded proto for Secure cookies and HSTS', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tobruk-proxy-'));
  const proxied = createApp({
    rootDir: ROOT,
    dbPath: join(dir, 'ratings.sqlite'),
    secretPath: join(dir, 'app.secret'),
    secret: SECRET,
    trustProxy: true,
    forceHsts: true,
    writeLimit: 50,
  });
  const server = await startHttpServer(proxied, { port: 0 });
  const localBase = `http://127.0.0.1:${server.address.port}`;
  try {
    const health = await fetch(`${localBase}/api/health`);
    assert.match(health.headers.get('strict-transport-security'), /max-age=31536000/);
    const list = await fetch(`${localBase}/api/pharmacies`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    const cookie = deviceCookieFrom(list);
    assert.ok(cookie, 'proxy request should receive a device cookie');
    assert.match(cookie.raw, /;\s*Secure/i);
    assert.match(cookie.raw, /;\s*HttpOnly/i);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
