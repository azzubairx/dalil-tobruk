import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const PUBLIC = join(ROOT, 'public');

const dataset = JSON.parse(readFileSync(join(DATA, 'pharmacies.json'), 'utf8'));
const archive = JSON.parse(readFileSync(join(DATA, 'archived-pharmacies.json'), 'utf8'));
const { meta, pharmacies } = dataset;
const archived = archive.archived;
const byId = new Map(pharmacies.map((p) => [p.id, p]));

const phonesOf = (p) => p.phones.map((phone) => phone.local);
const hasPhone = (p, number) => phonesOf(p).includes(number);

test('active dataset is coherent, unique, and complete', () => {
  assert.equal(meta.title, 'دليل صيدليات طبرق');
  assert.equal(meta.verified_on, '2026-12-25');
  assert.equal(meta.count, 157);
  assert.equal(meta.archived_count, 2);
  assert.equal(pharmacies.length, 157);
  assert.equal(new Set(pharmacies.map((p) => p.id)).size, 157);
  assert.equal(meta.with_phone, pharmacies.filter((p) => p.phones.length > 0).length);
  assert.equal(meta.with_mobile, pharmacies.filter((p) => p.phones.some((phone) => phone.kind === 'mobile')).length);
  assert.equal(meta.with_whatsapp, pharmacies.filter((p) => p.phones.some((phone) => phone.whatsapp)).length);
  assert.equal(meta.with_facebook, pharmacies.filter((p) => p.facebook).length);
  assert.equal(meta.directory_only, pharmacies.filter((p) => p.origin === 'directory').length);
  assert.equal(meta.facebook_page_only, pharmacies.filter((p) => p.origin === 'facebook_page').length);
  assert.equal(meta.facebook_page_only, 7);
  assert.equal(meta.with_google_rating, pharmacies.filter((p) => p.google_rating != null).length);

  for (const p of pharmacies) {
    assert.match(p.id, /^ph-[0-9a-f]{8}$/);
    assert.ok(p.name.length > 2);
    assert.equal(typeof p.area, 'string');
    assert.equal(typeof p.address, 'string');
    assert.ok(Array.isArray(p.phones));
    assert.ok(Array.isArray(p.sources) && p.sources.length > 0);
    for (const phone of p.phones) {
      assert.match(phone.local, /^0\d{8,9}$/, `${p.name}: invalid local phone ${phone.local}`);
      assert.match(phone.intl, /^\+218\d{8,9}$/, `${p.name}: invalid intl phone ${phone.intl}`);
      assert.equal(phone.intl, `+218${phone.local.slice(1)}`);
      assert.equal(typeof phone.whatsapp, 'boolean');
    }
    if (p.lat != null || p.lng != null) {
      assert.equal(typeof p.lat, 'number');
      assert.equal(typeof p.lng, 'number');
    }
    if (p.google_rating != null) {
      assert.ok(p.google_rating >= 1 && p.google_rating <= 5);
      assert.equal(typeof p.google_reviews, 'number');
    } else {
      assert.equal(p.google_reviews, null);
    }
    for (const source of p.sources) {
      assert.equal(typeof source.id, 'string');
      assert.equal(typeof source.type, 'string');
      assert.equal(typeof source.label, 'string');
      assert.match(source.url, /^https?:\/\//);
      assert.match(source.retrieved, /^\d{4}-\d{2}-\d{2}$/);
    }
  }
});

test('area counts add up and match the dataset metadata', () => {
  const areaTotal = Object.values(meta.areas).reduce((sum, n) => sum + n, 0);
  assert.equal(areaTotal, 157);
  const counted = {};
  for (const p of pharmacies) counted[p.area] = (counted[p.area] || 0) + 1;
  assert.deepEqual(counted, meta.areas);
  assert.equal(meta.excluded_candidates, 23);
  assert.equal(meta.merged_duplicates, 1);
  const sourcesMd = readFileSync(join(ROOT, 'SOURCES.md'), 'utf8');
  assert.match(sourcesMd, /157/);
  assert.match(sourcesMd, /2026-12-25/);
  assert.match(sourcesMd, /مراجعة صفحات فيسبوك/);
  assert.match(sourcesMd, /الاستبعادات/);
  assert.match(sourcesMd, /الأرشيف/);
});

test('social-media enrichment is applied and outdated numbers are removed', () => {
  const fenicia = byId.get('ph-ad8dac47');
  assert.equal(fenicia.name, 'صيدلية فينيسيا');
  assert.ok(hasPhone(fenicia, '0935926069'));
  assert.ok(!hasPhone(fenicia, '0927771735'));
  assert.equal(fenicia.address, 'مفترق خليل مصطفى، طبرق');
  assert.match(fenicia.facebook, /61581495846856/);

  const africa2 = byId.get('ph-c7414521');
  assert.ok(hasPhone(africa2, '0915426733'));
  assert.ok(!hasPhone(africa2, '0913560673'));

  const ajyal = byId.get('ph-b1d228b3');
  assert.ok(hasPhone(ajyal, '0920615029'));
  assert.ok(!hasPhone(ajyal, '0922633089'));
  assert.equal(ajyal.area, 'حي الحرية');

  const dawaikum = byId.get('ph-12ac88ac');
  assert.ok(hasPhone(dawaikum, '0911771991'));
  assert.ok(!hasPhone(dawaikum, '0919560482'));
  assert.equal(dawaikum.area, 'حي الزهور');

  assert.ok(hasPhone(byId.get('ph-7490479b'), '0921479917'));
  const shifa = byId.get('ph-d730bf77');
  assert.ok(hasPhone(shifa, '0915851823'));
  assert.equal(shifa.area, 'الحامية');
  assert.ok(hasPhone(byId.get('ph-bb48055d'), '0911159591'));
  assert.ok(hasPhone(byId.get('ph-4a5c4b50'), '0936252713'));
  assert.ok(hasPhone(byId.get('ph-bc7e7e7b'), '0945469165'));
  const qubaa = byId.get('ph-8de24f13');
  assert.ok(hasPhone(qubaa, '0920671497'));
  assert.equal(qubaa.area, 'حي إشبيليا');
  const najat = byId.get('ph-aea14441');
  assert.ok(hasPhone(najat, '0916012202'));
  assert.ok(hasPhone(najat, '0946012202'));
  assert.ok(hasPhone(byId.get('ph-10416b50'), '0921368436'));

  const wateen = byId.get('ph-559c7f05');
  assert.ok(wateen);
  assert.equal(wateen.name, 'صيدلية الوتين');
  assert.equal(wateen.origin, 'facebook_post');
  assert.ok(hasPhone(wateen, '0940500089'));
  assert.ok(hasPhone(wateen, '0914498130'));
});

test('inactive pharmacies are archived, not active', () => {
  assert.equal(archived.length, 2);
  assert.equal(archive.meta.count, 2);
  assert.match(archive.meta.rule, /سنتين/);
  for (const id of ['ph-8e018428', 'ph-edc2e0c5']) {
    assert.ok(!byId.has(id), `${id} should not be in active list`);
    const record = archived.find((item) => item.id === id);
    assert.ok(record, `${id} should be in archive`);
    assert.equal(record.archived, true);
    assert.equal(record.archive.archived_on, '2026-12-23');
    assert.ok(record.archive.reason.length > 10);
    assert.ok('last_activity' in record.archive);
    if (record.archive.last_activity != null) {
      assert.match(record.archive.last_activity, /^\d{4}-\d{2}-\d{2}$/);
    }
  }
  assert.ok(!archived.some((item) => item.id === 'ph-6d3f29b1'), 'restored record must not stay archived');
  assert.ok(!byId.has('ph-8e018428'));
  const durban = archived.find((item) => item.id === 'ph-8e018428');
  assert.equal(durban.name, 'Durban Pharmacy');
});

test('Facebook page review enriches records, restores دنيا الصحة, and adds verified pages', () => {
  const dunia = byId.get('ph-6d3f29b1');
  assert.ok(dunia, 'دنيا الصحة should be active again');
  assert.equal(dunia.name, 'صيدلية دنيا الصحة');
  assert.equal(dunia.facebook, 'https://www.facebook.com/profile.php?id=61572468052980');
  assert.ok(hasPhone(dunia, '0922999648'));
  assert.ok(hasPhone(dunia, '0925599553'));
  assert.match(dunia.notes, /2025-08-01/);

  const zohor = pharmacies.find((p) => p.name === 'صيدلية الزهور');
  assert.ok(zohor);
  assert.equal(zohor.origin, 'facebook_page');
  assert.equal(zohor.facebook, 'https://www.facebook.com/Alzohor.pharmacy');
  assert.ok(hasPhone(zohor, '0924449644'));
  assert.equal(zohor.area, 'حي الزهور');

  const libya = pharmacies.find((p) => p.name === 'صيدلية ليبيا');
  assert.ok(libya);
  assert.equal(libya.origin, 'facebook_page');
  assert.ok(hasPhone(libya, '0920433756'));
  assert.equal(libya.area, 'غير مذكور');

  for (const name of ['صيدلية المعلم', 'صيدلية باب الزيتون', 'صيدلية نسيبة', 'صيدلية التفاح الأخضر', 'صيدلية طبيب الطبيه']) {
    const page = pharmacies.find((p) => p.name === name);
    assert.ok(page, `missing Facebook-only record ${name}`);
    assert.equal(page.origin, 'facebook_page');
    assert.equal(page.phones.length, 0);
  }

  const ahmed = byId.get('ph-39798320');
  assert.equal(ahmed.facebook, 'https://www.facebook.com/profile.php?id=100086449062912');
  assert.match(ahmed.notes, /alshifacenterpharmacy@gmail\.com/);
  const aban2 = byId.get('ph-a3f4edb3');
  assert.equal(aban2.facebook, 'https://www.facebook.com/profile.php?id=61560971414789');
  assert.ok(hasPhone(aban2, '0925041777'));

  const libbo = byId.get('ph-c79a5540');
  assert.equal(libbo.facebook, 'https://www.facebook.com/profile.php?id=61564479535670');
  assert.match(libbo.notes, /429319603588156/);

  const khaleej = byId.get('ph-14a00b55');
  assert.ok(hasPhone(khaleej, '0627501368'));
  assert.ok(hasPhone(khaleej, '0916243352'));
  assert.match(khaleej.notes, /0916243352/);

  const manar = byId.get('ph-d77c559a');
  assert.ok(hasPhone(manar, '0916016101'));
  assert.ok(hasPhone(manar, '0919293098'));
  assert.match(manar.notes, /pharmacyalmanar@gmail\.com/);

  const omarbin = byId.get('ph-9c0c3ae0');
  assert.equal(omarbin.facebook, 'https://www.facebook.com/OmarBanAlkhattab');
  assert.ok(hasPhone(omarbin, '0925556620'));
  assert.ok(omarbin.sources.some((s) => s.type === 'facebook_page' && s.url.endsWith('/OmarBanAlkhattab')));

  for (const source of pharmacies.flatMap((p) => p.sources)) {
    assert.equal(source.retrieved, '2026-12-25');
  }

  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  assert.match(app, /من فيسبوك/);
  assert.match(app, /ضمن صفحات فيسبوك/);
});

test('CSV, XLSX, and public copies are present and consistent', () => {
  const csvPath = join(DATA, 'pharmacies.csv');
  const xlsxPath = join(DATA, 'pharmacies.xlsx');
  for (const file of [csvPath, xlsxPath]) {
    assert.ok(existsSync(file), `missing ${file}`);
    assert.ok(statSync(file).size > 5000);
  }
  const csv = readFileSync(csvPath, 'utf8');
  assert.ok(csv.startsWith('\uFEFF') || csv.startsWith('المعرف') || csv.startsWith('"المعرف"'));
  assert.ok(!csv.includes('Durban Pharmacy'));
  assert.ok(!csv.includes('ph-8e018428'));
  assert.ok(csv.includes('ph-559c7f05'));
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines.length, 158, 'header plus 157 active rows');
  const header = lines[0].replace(/^\uFEFF/, '');
  assert.match(header, /الهواتف المحلية/);
  assert.match(header, /فيسبوك/);

  const xlsx = readFileSync(xlsxPath);
  assert.equal(xlsx.subarray(0, 2).toString('latin1'), 'PK', 'xlsx is a zip archive');

  const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.ok(!existsSync(join(PUBLIC, 'downloads')), 'public/downloads must not be published; files are request-only');
  const publicData = readFileSync(join(PUBLIC, 'data', 'pharmacies.json'));
  assert.equal(sha(join(DATA, 'pharmacies.json')), createHash('sha256').update(publicData).digest('hex'));
});

test('hub page presents دليل طبرق with pharmacy section active and future sections pending', () => {
  const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<span class="brand-name">دليل طبرق<\/span>/);
  assert.match(html, /href="pharmacies\/"/);
  assert.match(html, /دليل صيدليات طبرق/);
  assert.ok((html.match(/ستتوفر قريبًا\.\.\./g) || []).length >= 4, 'future sections should say ستتوفر قريبًا...');
  for (const title of ['دليل العيادات', 'دليل المحلات', 'دليل المقاهي والمطاعم', 'دليل الخدمات']) {
    assert.ok(html.includes(title), `missing future section ${title}`);
  }
  assert.equal((html.match(/<table/g) || []).length, 0);
  assert.equal((html.match(/\sstyle=/g) || []).length, 0);
  assert.equal((html.match(/\son[a-z]+=/g) || []).length, 0);
  assert.ok(!/Amiri/i.test(html), 'Amiri font reference found');
  assert.ok(!/(?:href|src)="\//.test(html), 'hub uses root-absolute asset paths');
  assert.match(html, /<link rel="canonical" href="https:\/\/azzubair\.ly\/dalil-tobruk\/">/);
  assert.match(html, /og:url" content="https:\/\/azzubair\.ly\/dalil-tobruk\/"/);

  const about = html.slice(html.indexOf('id="about"'), html.indexOf('</section>', html.indexOf('id="about"')));
  const aboutText = about.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  for (const phrase of [
    'منصة خدمية تطوعية تهدف إلى أن تكون مرجعًا شاملًا وموثوقًا لأهالي مدينة طبرق وضواحيها',
    'يضم الدليل العيادات والمختبرات والصيدليات والمصارف والمتاجر وغيرها من الجهات والمرافق الخدمية',
    'غايتنا أن نجعل الوصول إلى الخدمات والمعلومات في طبرق أكثر سهولة وتنظيمًا',
    'عن الفكرة',
    'استُلهمت فكرة هذا المشروع من صفحة «دليل طبرق» على فيسبوك',
    'دليل إلكتروني منظّم وشامل',
  ]) {
    assert.ok(aboutText.includes(phrase), `hub about section missing phrase: ${phrase}`);
  }

  assert.match(html, /<p class="credit">إعداد وتطوير: <a href="https:\/\/azzubair\.ly"[^>]*>azzubair\.ly<\/a><\/p>/);
  assert.ok(!/صنع بواسطة|صُنع بواسطة/.test(html), 'old credit wording remains on hub');
  assert.ok(!/href="[^"]*downloads\//.test(html), 'hub still links to downloads');
  assert.ok(!/\sdownload(?:\s|=|>)/.test(html), 'hub still has download attributes');
  assert.match(html, /<link rel="icon" href="favicon\.svg"/);
  assert.match(html, /<meta property="og:image" content="https:\/\/azzubair\.ly\/dalil-tobruk\/og\.png">/);
  const hubHeader = html.slice(0, html.indexOf('</header>'));
  assert.match(hubHeader, /<svg class="brand-mark" aria-hidden="true"><use href="#i-hub-mark"\/><\/svg>/);
});

test('pharmacy page has rating and suggestion dialogs and no public method text', () => {
  for (const rel of [
    'index.html', 'hub.js', 'styles.css', 'app.js', '404.html', 'favicon.svg',
    'site.webmanifest', 'og.png', 'icons/icon-180.png', 'icons/icon-192.png',
    'icons/icon-512.png', 'fonts/thmanyahsans-Regular.woff2',
    'fonts/thmanyahserifdisplay-Bold.woff2', 'vendor/supabase.js',
    'pharmacies/index.html', 'data/pharmacies.json', 'pharmacies/favicon.svg',
    'pharmacies/og.png',
  ]) {
    const file = join(PUBLIC, rel);
    assert.ok(existsSync(file), `missing public/${rel}`);
    assert.ok(statSync(file).size > 0, `empty public/${rel}`);
  }

  const html = readFileSync(join(PUBLIC, 'pharmacies', 'index.html'), 'utf8');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /id="rate-form"/);
  assert.match(html, /id="suggest-dialog"/);
  for (const name of ['price', 'treatment', 'availability', 'location']) {
    const inputs = html.match(new RegExp(`name="${name}"`, 'g')) || [];
    assert.equal(inputs.length, 5, `expected five radio inputs for ${name}`);
  }
  const rateForm = html.slice(html.indexOf('id="rate-form"'), html.indexOf('</form>', html.indexOf('id="rate-form"')));
  assert.equal((rateForm.match(/<textarea/g) || []).length, 0, 'rating form must not have free-text fields');
  assert.match(html, /id="suggest-form"/);
  assert.match(html, /id="suggest-name"/);
  assert.match(html, /id="suggest-phone"/);
  assert.match(html, /src="\.\.\/vendor\/supabase\.js"/);
  assert.match(html, /src="\.\.\/app\.js"/);
  assert.ok(!existsSync(join(PUBLIC, 'downloads')), 'public/downloads must not be published');
  assert.ok(!/href="[^"]*downloads\//.test(html), 'pharmacy page still links to downloads');
  assert.ok(!/\sdownload(?:\s|=|>)/.test(html), 'pharmacy page still has download attributes');
  assert.match(html, /href="mailto:contact@azzubair\.ly\?subject=[^"]+"/);
  assert.match(html, /طلب نسخة Excel أو CSV/);
  assert.match(html, /<p class="credit">إعداد وتطوير: <a href="https:\/\/azzubair\.ly"[^>]*>azzubair\.ly<\/a><\/p>/);
  assert.ok(!/صنع بواسطة|صُنع بواسطة/.test(html), 'old credit wording remains on pharmacy page');
  assert.ok(!/أقرب صيدلية|ليست الأفضل بالضرورة|هل لديك إضافة|هل تعرف صيدلية/.test(html), 'naive marketing copy remains on pharmacy page');
  assert.match(html, /<use href="#i-mark"\/>/);
  assert.ok(!html.includes('#i-hub-mark'), 'pharmacy page must keep the capsule mark, not the hub compass');
  assert.match(html, /<link rel="icon" href="favicon\.svg"/);
  assert.match(html, /<meta property="og:image" content="https:\/\/azzubair\.ly\/dalil-tobruk\/pharmacies\/og\.png">/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/azzubair\.ly\/dalil-tobruk\/pharmacies\/og\.png">/);
  assert.match(html, /<p class="lede">[\s\S]*?صيدلية في طبرق/);
  assert.ok(!/(?:href|src)="\//.test(html), 'pharmacy page uses root-absolute asset paths');
  assert.match(html, /<link rel="canonical" href="https:\/\/azzubair\.ly\/dalil-tobruk\/pharmacies\/">/);
  assert.match(html, /og:url" content="https:\/\/azzubair\.ly\/dalil-tobruk\/pharmacies\/"/);
  assert.equal((html.match(/<table/g) || []).length, 0);
  assert.equal((html.match(/\sstyle=/g) || []).length, 0);
  assert.equal((html.match(/\son[a-z]+=/g) || []).length, 0);
  assert.ok(!/Amiri/i.test(html), 'Amiri font reference found');

  for (const rel of ['index.html', 'pharmacies/index.html', 'app.js', 'hub.js', 'styles.css', '404.html', 'site.webmanifest']) {
    const text = readFileSync(join(PUBLIC, rel), 'utf8');
    for (const banned of [
      /method-dialog/i, /data-open-method/i, /لماذا لا نستخدم عنوان MAC/i,
      /HttpOnly/i, /HMAC/i, /SQLite/i, /20 عملية كتابة/, /المنهجية والخصوصية/,
      /كوكي/i, /عنوان MAC/, /تقييم واحد لكل متصفح/i, /هذا المتصفح قيّم/,
    ]) {
      assert.ok(!banned.test(text), `${rel} leaks method/privacy text: ${banned}`);
    }
  }
});

test('frontend uses Supabase RPCs, relative data, and matching criteria keys', () => {
  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  assert.match(app, /fetch\('\.\.\/data\/pharmacies\.json'/);
  assert.match(app, /https:\/\/ynqdaprdkrrmkcmjodck\.supabase\.co/);
  assert.match(app, /sb_publishable_fkERlPwVpWxY86aNuQPzkA_MmbkrMEd/);
  for (const rpc of [
    'get_pharmacy_rating_stats', 'get_my_pharmacy_ratings',
    'submit_pharmacy_rating', 'submit_pharmacy_suggestion',
  ]) {
    assert.ok(app.includes(`'${rpc}'`), `missing RPC call ${rpc}`);
  }
  assert.match(app, /signInAnonymously/);
  assert.ok(!app.includes('/api/'), 'old local API is still referenced');
  const css = readFileSync(join(PUBLIC, 'styles.css'), 'utf8');
  assert.ok(!/url\("\//.test(css), 'CSS uses root-absolute asset URLs');
  assert.match(css, /url\("fonts\/thmanyahsans-Regular\.woff2"\)/);
  assert.ok(!/Amiri/i.test(css), 'Amiri font reference found in CSS');
  assert.match(css, /\.hub-grid/);
  assert.match(css, /\.form-grid/);

  const manifest = JSON.parse(readFileSync(join(PUBLIC, 'site.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'دليل طبرق');
  assert.equal(manifest.dir, 'rtl');
  assert.ok(!manifest.start_url.startsWith('/'));
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(PUBLIC, icon.src)), `manifest icon missing: ${icon.src}`);
  }
});

test('logo assets are non-cross and per-page social previews exist', () => {
  const favicon = readFileSync(join(PUBLIC, 'favicon.svg'), 'utf8');
  assert.ok(!/<rect x="26" y="11"/.test(favicon), 'old plus logo remains');
  assert.ok(!/rotate\(-45/.test(favicon), 'hub favicon must be the compass mark, not the capsule mark');
  assert.match(favicon, /<circle/);
  assert.match(favicon, /<path/);

  const pharmacyFavicon = readFileSync(join(PUBLIC, 'pharmacies', 'favicon.svg'), 'utf8');
  assert.ok(!/<rect x="26" y="11"/.test(pharmacyFavicon), 'old plus logo remains in pharmacy favicon');
  assert.match(pharmacyFavicon, /rotate\(-45/);
  assert.match(pharmacyFavicon, /<path/);
  assert.notEqual(favicon, pharmacyFavicon, 'hub and pharmacy favicons must differ');

  const pngInfo = (rel) => {
    const buf = readFileSync(join(PUBLIC, rel));
    assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG', `${rel} is not PNG`);
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), buf };
  };
  const hubOg = pngInfo('og.png');
  const pharmacyOg = pngInfo(join('pharmacies', 'og.png'));
  for (const [rel, info] of [['og.png', hubOg], ['pharmacies/og.png', pharmacyOg]]) {
    assert.equal(info.width, 1200, `${rel} width`);
    assert.equal(info.height, 630, `${rel} height`);
  }
  assert.notEqual(createHash('sha256').update(hubOg.buf).digest('hex'), createHash('sha256').update(pharmacyOg.buf).digest('hex'), 'hub and pharmacy OG images must differ');

  const hub = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  assert.match(hub, /<meta property="og:image" content="https:\/\/azzubair\.ly\/dalil-tobruk\/og\.png">/);
  assert.match(hub, /<meta name="twitter:image" content="https:\/\/azzubair\.ly\/dalil-tobruk\/og\.png">/);
  assert.ok(hub.includes('id="i-hub-mark"'), 'hub page must define the compass mark');
  assert.match(hub, /<svg class="brand-mark" aria-hidden="true"><use href="#i-hub-mark"\/><\/svg>/);
  const hubHeader = hub.slice(hub.indexOf('<header'), hub.indexOf('</header>'));
  assert.ok(!hubHeader.includes('#i-mark'), 'hub header must not use the capsule mark');

  const notFound = readFileSync(join(PUBLIC, '404.html'), 'utf8');
  assert.match(notFound, /<use href="#i-hub-mark"\/>/);
  assert.match(notFound, /<p class="credit">إعداد وتطوير: /);

  const admin = readFileSync(join(PUBLIC, 'admin', 'index.html'), 'utf8');
  assert.match(admin, /<circle cx="24" cy="24" r="19\.2"/);
  assert.ok(!/rotate\(-45/.test(admin), 'admin header should use the hub compass mark');

  for (const name of ['icon-180.png', 'icon-192.png', 'icon-512.png']) {
    const buf = readFileSync(join(PUBLIC, 'icons', name));
    assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG');
    assert.ok(buf.length > 2000);
  }
});

test('developer support option and contact email are wired with QR assets', () => {
  const LYPAY = 'LY07007033033011366389010';
  const ONEPAY = '033011366389010';
  const EMAIL = 'contact@azzubair.ly';
  const GA_ID = 'G-N8294W9LHR';
  const UMAMI_ID = '95c941a6-9f39-4924-b9a5-c12d8daa1c74';

  for (const rel of ['support.js', 'payments/lypay-qr.webp', 'payments/onepay-qr.webp']) {
    const file = join(PUBLIC, rel);
    assert.ok(existsSync(file), `missing public/${rel}`);
    assert.ok(statSync(file).size > 0, `empty public/${rel}`);
  }

  const webpInfo = (buf) => {
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(buf.subarray(8, 12).toString('latin1'), 'WEBP');
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8X') {
      return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
    }
    throw new Error(`unexpected WebP chunk ${chunk}`);
  };
  for (const rel of ['payments/lypay-qr.webp', 'payments/onepay-qr.webp']) {
    const info = webpInfo(readFileSync(join(PUBLIC, rel)));
    assert.equal(info.width, info.height, `${rel} must be square`);
    assert.ok(info.width >= 560 && info.width <= 2048, `${rel} unexpected size ${info.width}`);
  }

  const supportJs = readFileSync(join(PUBLIC, 'support.js'), 'utf8');
  assert.match(supportJs, /support-panel-template/);
  assert.match(supportJs, /data-support-trigger/);
  assert.match(supportJs, /navigator\.clipboard/);
  assert.match(supportJs, /Escape/);
  assert.match(supportJs, /pointerenter/);
  assert.match(supportJs, /visualViewport/);
  assert.match(supportJs, /panel\.style\.maxHeight/);
  assert.match(supportJs, /aria-expanded/);
  assert.ok(!/service_role|SUPABASE_SERVICE|sb_secret/i.test(supportJs), 'support.js must not contain secrets');
  assert.ok(!/(?:src|href)="\//.test(supportJs), 'support.js uses root-absolute paths');

  const css = readFileSync(join(PUBLIC, 'styles.css'), 'utf8');
  assert.match(css, /\.support-panel\s*\{/);
  assert.match(css, /\.support-panel\[hidden\]/);
  assert.match(css, /\.support-panel-head\s*\{/);
  assert.match(css, /\.support-panel-body\s*\{/);
  assert.match(css, /\.support-methods\s*\{/);
  assert.match(css, /unicode-bidi:\s*isolate/);
  assert.match(css, /100dvh/);
  assert.ok(!/Amiri/i.test(css), 'Amiri font reference found in CSS');

  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.ok(!readme.includes('azzubairx@proton.me'), 'README still references the old email');
  assert.ok(readme.includes(EMAIL), 'README must document the contact email');
  assert.ok(readme.includes(LYPAY), 'README must document the LYPAY account');
  assert.ok(readme.includes(ONEPAY), 'README must document the ONEPAY account');
  assert.ok(readme.includes(GA_ID), 'README must document the GA4 measurement ID');
  assert.ok(readme.includes(UMAMI_ID), 'README must document the Umami website ID');

  for (const [rel, prefix] of [['index.html', ''], ['pharmacies/index.html', '../']]) {
    const html = readFileSync(join(PUBLIC, rel), 'utf8');
    const where = `public/${rel}`;

    assert.ok(!html.includes('azzubairx@proton.me'), `${where} still references the old email`);
    assert.ok(html.includes(`<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>`), `${where}: GA4 loader missing`);
    assert.ok(html.includes(`gtag('config', '${GA_ID}');`), `${where}: GA4 config missing`);
    assert.ok(html.includes(`<script defer src="https://cloud.umami.is/script.js" data-website-id="${UMAMI_ID}" data-domains="azzubair.ly"></script>`), `${where}: Umami script missing`);
    assert.equal((html.match(/googletagmanager\.com\/gtag\/js/g) || []).length, 1, `${where}: expected one GA4 loader`);
    assert.equal((html.match(/cloud\.umami\.is\/script\.js/g) || []).length, 1, `${where}: expected one Umami loader`);
    assert.match(html, new RegExp(`<link rel="stylesheet" href="${prefix}styles\\.css\\?v=[^"]+">`), `${where}: styles.css must be cache-busted`);
    assert.match(html, new RegExp(`<script defer src="${prefix}support\\.js\\?v=[^"]+"><\\/script>`), `${where}: support.js not loaded with a version`);
    assert.equal((html.match(/<template id="support-panel-template">/g) || []).length, 1, `${where}: support template`);
    assert.match(html, /<div class="support-panel-body">[\s\S]*?support-status[\s\S]*?<\/div>\s*<\/div>\s*<\/template>/, `${where}: panel body wrapper or closing tags`);
    for (const id of ['i-heart', 'i-copy', 'i-close']) {
      assert.match(html, new RegExp(`<symbol id="${id}" viewBox=`), `${where}: missing symbol #${id}`);
    }

    const menus = (html.match(/data-support-menu/g) || []).length;
    const triggers = (html.match(/data-support-trigger/g) || []).length;
    assert.ok(menus >= 2, `${where}: expected header and footer support menus`);
    assert.equal(triggers, menus, `${where}: every support menu needs one trigger`);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
    assert.match(header, /data-support-trigger/, `${where}: header support trigger missing`);
    assert.match(footer, /data-support-trigger/, `${where}: footer support trigger missing`);
    for (const trigger of header.matchAll(/<button[^>]*data-support-trigger[^>]*>[\s\S]*?<\/button>/g)) {
      assert.match(trigger[0], /دعم المطور/, `${where}: trigger label`);
      assert.match(trigger[0], /type="button"/, `${where}: trigger must be type=button`);
      assert.match(trigger[0], /#i-heart/, `${where}: trigger icon`);
    }

    const template = html.slice(html.indexOf('<template id="support-panel-template">'));
    for (const value of [LYPAY, ONEPAY]) {
      assert.ok(template.includes(`>${value}<`), `${where}: missing account ${value}`);
      assert.ok(template.includes(`data-copy="${value}"`), `${where}: missing copy action for ${value}`);
    }
    assert.ok(template.includes(`src="${prefix}payments/lypay-qr.webp"`), `${where}: LYPAY QR path`);
    assert.ok(template.includes(`src="${prefix}payments/onepay-qr.webp"`), `${where}: ONEPAY QR path`);
    for (const img of template.matchAll(/<img\b[^>]*>/g)) {
      assert.match(img[0], /width="560"/);
      assert.match(img[0], /height="560"/);
      assert.match(img[0], /alt="[^"]+"/);
    }
    assert.match(template, new RegExp(`href="mailto:${EMAIL.replace('.', '\\.')}"`), `${where}: support email link`);
    assert.ok(template.includes('الدعم اختياري'), `${where}: optional support wording`);
    assert.match(template, /role="status"/, `${where}: copy status region`);
    assert.match(template, /تحويل مصرفي/, `${where}: bank transfer wording`);
    const uses = [...template.matchAll(/<use href="#([^"]+)"\/>/g)].map((m) => m[1]);
    for (const id of uses) {
      assert.ok(html.includes(`id="${id}"`), `${where}: template references missing symbol #${id}`);
    }
    assert.ok(!/(?:src|href)="\//.test(html), `${where} uses root-absolute paths`);
  }
});

test('deployment workflow and legacy separation are in place', () => {
  const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  assert.match(workflow, /actions\/upload-pages-artifact@v5/);
  assert.match(workflow, /path: \.\/public/);
  assert.match(workflow, /actions\/deploy-pages@v5/);
  assert.ok(existsSync(join(ROOT, 'public', '.nojekyll')));
  assert.ok(existsSync(join(ROOT, 'legacy', 'server.js')));
  assert.ok(existsSync(join(ROOT, 'legacy', 'api.test.js')));
  assert.ok(!existsSync(join(ROOT, 'server.js')));
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dalil-tobruk');
  assert.ok(pkg.scripts.serve.includes('http.server'));
  assert.ok(pkg.scripts.test.includes('tests/*.test.js'));
});

test('every record carries its own verification date and directions link', () => {
  for (const record of [...pharmacies, ...archived]) {
    assert.match(record.verified_on, /^\d{4}-\d{2}-\d{2}$/, `${record.name}: verified_on`);
    const latestSource = record.sources.map((source) => source.retrieved).sort().at(-1);
    assert.equal(record.verified_on, latestSource, `${record.name}: verified_on must come from latest source`);
    assert.match(
      record.directions_url,
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/,
      `${record.name}: directions_url`,
    );
    if (record.lat != null && record.lng != null) {
      assert.equal(
        record.directions_url,
        `https://www.google.com/maps/dir/?api=1&destination=${record.lat},${record.lng}`,
      );
    } else {
      const query = `${record.name} ${record.address}`.trim();
      assert.equal(new URL(record.directions_url).searchParams.get('destination'), query, `${record.name}: fallback query`);
    }
  }
  const latest = [...pharmacies, ...archived].map((record) => record.verified_on).sort().at(-1);
  assert.equal(meta.verified_on, latest);
  assert.equal(new Set(pharmacies.map((record) => record.directions_url)).size, 155);
});

test('static HTML placeholders stay synchronized with the built dataset', () => {
  const collect = (html, attr) => {
    const values = new Map();
    const pattern = new RegExp(`<[a-zA-Z][^>]*\\s${attr}="([^"]+)"[^>]*>([^<]*)<`, 'g');
    for (const match of html.matchAll(pattern)) values.set(match[1], match[2]);
    return values;
  };
  for (const rel of ['index.html', 'pharmacies/index.html']) {
    const html = readFileSync(join(PUBLIC, rel), 'utf8');
    const attr = rel === 'index.html' ? 'data-hub-meta' : 'data-meta';
    const values = collect(html, attr);
    for (const key of ['count', 'with_phone', 'with_whatsapp', 'with_facebook']) {
      assert.ok(values.has(key), `${rel}: missing ${attr}="${key}"`);
      assert.equal(values.get(key), String(meta[key]), `${rel}: stale ${key}`);
    }
    for (const key of ['with_google_rating', 'with_mobile']) {
      if (values.has(key)) assert.equal(values.get(key), String(meta[key]), `${rel}: stale ${key}`);
    }
    const times = [...html.matchAll(/<time\b[^>]*\bdata-verified-date\b[^>]*>([^<]*)<\/time>/g)];
    assert.ok(times.length >= 2, `${rel}: expected verified date placeholders`);
    for (const match of times) {
      assert.match(match[0], /datetime="2026-12-25"/, `${rel}: stale datetime`);
      assert.equal(match[1], '25 ديسمبر 2026', `${rel}: stale Arabic date`);
    }
    assert.ok(!/>149</.test(html), `${rel}: stale count 149`);
    assert.ok(!html.includes('23 ديسمبر 2026'), `${rel}: stale December 23 date`);
  }
});

test('public page exposes criteria rename, provisional ratings, directions, and reports', () => {
  const html = readFileSync(join(PUBLIC, 'pharmacies', 'index.html'), 'utf8');
  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  const css = readFileSync(join(PUBLIC, 'styles.css'), 'utf8');

  assert.match(app, /\{ key: 'location', label: 'سهولة الوصول إلى الموقع', short: 'سهولة الوصول' \}/);
  assert.equal((html.match(/سهولة الوصول إلى الموقع/g) || []).length, 6);
  assert.ok(!/<legend>الموقع<\/legend>/.test(html), 'old location criterion remains');

  assert.match(app, /const PROVISIONAL_THRESHOLD = 3;/);
  assert.match(app, /متوسط مبدئي/);
  assert.match(app, /آخر تحديث إداري/);
  assert.match(app, /أبلغ عن خطأ/);
  assert.match(css, /\.provisional-badge/);
  assert.match(css, /\.provisional-note/);

  for (const id of ['report-dialog', 'report-form', 'report-reason', 'report-value', 'report-details', 'report-submit']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  const options = [...html.matchAll(/<option value="(wrong_phone|wrong_address|wrong_name|closed|other)">/g)]
    .map((match) => match[1]);
  assert.deepEqual(options, ['wrong_phone', 'wrong_address', 'wrong_name', 'closed', 'other']);

  for (const rpc of ['submit_pharmacy_report', 'get_pharmacy_overrides']) {
    assert.ok(app.includes(`'${rpc}'`), `missing public RPC ${rpc}`);
  }
  assert.match(app, /function directionsUrlFor/);
  assert.match(app, /function composePharmacies/);
  assert.match(app, /override\.hidden/);
  assert.match(app, /merged\.admin_updated_on/);
});

test('admin dashboard is relative, protected, and free of secrets or public-method text', () => {
  for (const rel of ['admin/index.html', 'admin/admin.js', 'admin/admin.css']) {
    assert.ok(existsSync(join(PUBLIC, rel)), `missing public/${rel}`);
    assert.ok(statSync(join(PUBLIC, rel)).size > 0, `empty public/${rel}`);
  }
  const html = readFileSync(join(PUBLIC, 'admin', 'index.html'), 'utf8');
  const js = readFileSync(join(PUBLIC, 'admin', 'admin.js'), 'utf8');
  const css = readFileSync(join(PUBLIC, 'admin', 'admin.css'), 'utf8');

  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.ok(!/googletagmanager\.com|cloud\.umami\.is|gtag\(/i.test(html), 'admin page must not load analytics');
  assert.match(html, /href="\.\.\/styles\.css(?:\?v=[^"]+)?"/);
  assert.match(html, /href="admin\.css"/);
  assert.match(html, /src="\.\.\/vendor\/supabase\.js"/);
  assert.match(html, /src="admin\.js"/);
  assert.ok(!/(?:href|src)="\//.test(html), 'admin page uses root-absolute asset paths');
  assert.equal((html.match(/<table/g) || []).length, 0);
  assert.equal((html.match(/\sstyle=/g) || []).length, 0);
  assert.equal((html.match(/\son[a-z]+=/g) || []).length, 0);
  assert.ok(!/Amiri/i.test(html), 'Amiri font reference found');
  assert.ok(!/type="password"[^>]*autocomplete="new-password"/.test(html), 'unexpected password creation UI');

  for (const id of ['login-form', 'denied-section', 'dashboard-section', 'panel-reports', 'panel-suggestions', 'panel-overrides', 'editor-form']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing admin #${id}`);
  }

  assert.match(js, /https:\/\/ynqdaprdkrrmkcmjodck\.supabase\.co/);
  assert.match(js, /sb_publishable_fkERlPwVpWxY86aNuQPzkA_MmbkrMEd/);
  assert.match(js, /signInWithPassword/);
  assert.ok(!/signUp\(/.test(js), 'admin page must not offer signup');
  assert.ok(!/service_role|SUPABASE_SERVICE/i.test(js), 'admin page must not reference service role');
  assert.ok(!/service_role/i.test(html), 'admin page must not reference service role');
  assert.ok(!/\/api\//.test(js), 'admin page references legacy API');
  for (const rpc of [
    'admin_list_reports', 'admin_update_report',
    'admin_list_suggestions', 'admin_update_suggestion',
    'admin_list_overrides', 'admin_upsert_pharmacy_override', 'admin_revert_pharmacy_override',
  ]) {
    assert.ok(js.includes(`'${rpc}'`), `missing admin RPC call ${rpc}`);
  }
  assert.ok(!/url\("\//.test(css), 'admin CSS uses root-absolute asset URLs');
  assert.ok(!/Amiri/i.test(css), 'Amiri font reference found in admin CSS');

  for (const rel of ['admin/index.html', 'admin/admin.js', 'admin/admin.css', 'app.js']) {
    const text = readFileSync(join(PUBLIC, rel), 'utf8');
    for (const banned of [
      /method-dialog/i, /data-open-method/i, /لماذا لا نستخدم عنوان MAC/i,
      /HttpOnly/i, /HMAC/i, /SQLite/i, /المنهجية والخصوصية/,
      /تقييم واحد لكل متصفح/i, /هذا المتصفح قيّم/,
    ]) {
      assert.ok(!banned.test(text), `${rel} leaks method/privacy text: ${banned}`);
    }
  }
});

test('reports/admin migration and docs cover whitelist, access control, and bootstrap', () => {
  const migration = readFileSync(
    join(ROOT, 'supabase', 'migrations', '20261225000000_reports_admin_overrides.sql'),
    'utf8',
  );
  for (const table of ['pharmacy_admins', 'pharmacy_reports', 'pharmacy_overrides']) {
    assert.match(migration, new RegExp(`create table if not exists public\\.${table}`), `missing table ${table}`);
    assert.match(migration, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`), `missing revoke on ${table}`);
  }
  for (const fn of [
    'require_pharmacy_admin', 'validate_pharmacy_patch', 'submit_pharmacy_report',
    'get_pharmacy_overrides', 'admin_list_reports', 'admin_update_report',
    'admin_list_suggestions', 'admin_update_suggestion', 'admin_list_overrides',
    'admin_upsert_pharmacy_override', 'admin_revert_pharmacy_override',
  ]) {
    assert.match(migration, new RegExp(`function public\\.${fn}\\(`), `missing migration function ${fn}`);
  }
  assert.match(migration, /security definer/);
  assert.match(migration, /admin_required/);
  assert.match(migration, /grant execute on function public\.submit_pharmacy_report\([^)]*\) to authenticated;/);
  assert.match(migration, /grant execute on function public\.get_pharmacy_overrides\(\) to authenticated;/);
  assert.match(migration, /on conflict on constraint pharmacy_overrides_pkey do update/, 'upsert must not use ambiguous ON CONFLICT (pharmacy_id)');
  assert.ok(!/on conflict \(pharmacy_id\)/i.test(migration), 'ON CONFLICT (pharmacy_id) is ambiguous with the RETURNS TABLE output column');
  assert.ok(!/grant execute[^;]* to anon/i.test(migration), 'anonymous role must not be granted function access');
  assert.ok(!/grant [^;]* on public\.pharmacy_/i.test(migration), 'tables must not be granted directly');

  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  const admin = readFileSync(join(PUBLIC, 'admin', 'admin.js'), 'utf8');
  const extractKeys = (source) => {
    const match = /const OVERRIDE_KEYS = \[([\s\S]*?)\];/.exec(source);
    assert.ok(match, 'OVERRIDE_KEYS array missing');
    return [...match[1].matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
  };
  const keys = extractKeys(app);
  assert.deepEqual(extractKeys(admin), keys);
  assert.deepEqual(keys, [
    'name', 'aliases', 'area', 'address', 'lat', 'lng', 'phones',
    'facebook', 'website', 'maps_url', 'google_rating', 'google_reviews', 'notes',
  ]);
  for (const key of keys) {
    assert.ok(migration.includes(`'${key}'`), `migration whitelist missing ${key}`);
  }

  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /20261225000000_reports_admin_overrides\.sql/);
  assert.match(readme, /pharmacy_admins/);
  assert.match(readme, /pharmacy_overrides/);
  assert.match(readme, /admin_upsert_pharmacy_override/);
  assert.match(readme, /get_pharmacy_overrides/);
  assert.match(readme, /لوحة إدارة البيانات/);
  const sources = readFileSync(join(ROOT, 'SOURCES.md'), 'utf8');
  assert.match(sources, /verified_on/);
  assert.match(sources, /directions_url/);
  assert.match(sources, /get_pharmacy_overrides/);
});

test('admin add-pharmacy migration exposes a validated, admin-only create RPC', () => {
  const rel = join('supabase', 'migrations', '20261230000000_admin_add_pharmacy.sql');
  assert.ok(existsSync(join(ROOT, rel)), 'admin add pharmacy migration missing');
  const migration = readFileSync(join(ROOT, rel), 'utf8');
  assert.match(migration, /add column if not exists is_addition boolean not null default false/);
  for (const fn of ['get_pharmacy_overrides', 'admin_list_overrides', 'admin_upsert_pharmacy_override', 'admin_create_pharmacy']) {
    assert.match(migration, new RegExp(`create function public\\.${fn}\\(`), `missing function ${fn}`);
    assert.match(migration, new RegExp(`drop function if exists public\\.${fn}\\([^)]*\\);`), `missing drop for ${fn}`);
    assert.match(migration, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`), `missing revoke for ${fn}`);
  }
  assert.match(migration, /security definer/);
  assert.match(migration, /public\.require_pharmacy_admin\(\)/);
  assert.match(migration, /perform public\.validate_pharmacy_patch\(v_patch\)/);
  assert.match(migration, /missing_required_fields/);
  assert.match(migration, /duplicate_pharmacy_name/);
  assert.match(migration, /o\.is_addition/);
  assert.match(migration, /'ph-' \|\| substr\(/);
  assert.match(migration, /on conflict on constraint pharmacy_overrides_pkey do update/);
  assert.ok(!/is_addition\s*=\s*excluded\.is_addition/.test(migration), 'upsert must preserve is_addition');
  assert.equal((migration.match(/grant execute on function public\.admin_create_pharmacy\(jsonb, boolean\) to authenticated;/g) || []).length, 1);
  assert.ok(!/grant execute[^;]* to anon/i.test(migration), 'anonymous role must not be granted function access');
  assert.ok(!/grant [^;]* on public\.pharmacy_/i.test(migration), 'tables must not be granted directly');
});

test('admin page can add a pharmacy and blocks duplicate names', () => {
  const html = readFileSync(join(PUBLIC, 'admin', 'index.html'), 'utf8');
  const js = readFileSync(join(PUBLIC, 'admin', 'admin.js'), 'utf8');
  const css = readFileSync(join(PUBLIC, 'admin', 'admin.css'), 'utf8');
  assert.match(html, /id="add-pharmacy-button"/);
  assert.match(html, /id="editor-kicker"/);
  assert.match(html, /id="editor-id-row"/);
  assert.ok(html.includes('إضافة صيدلية جديدة'));
  for (const token of [
    'admin_create_pharmacy', 'state.creating', 'startCreate',
    'findDuplicateByName', 'handleCreate', 'candidatePatch', 'duplicate_pharmacy_name',
    'is_addition', 'p_hidden: candidate.hidden', 'حذف الإضافة',
  ]) {
    assert.ok(js.includes(token), `admin.js missing ${token}`);
  }
  assert.match(css, /\.admin-pill--addition/);
  assert.match(css, /\.admin-pick-flag--addition/);
  assert.match(css, /\.admin-override-item--addition/);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /20261230000000_admin_add_pharmacy\.sql/);
  assert.match(readme, /admin_create_pharmacy/);
  assert.ok(readme.includes('إضافة صيدلية جديدة'));
});

test('public page merges admin additions and keeps suggest as the last action with duplicate confirmation', () => {
  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  const html = readFileSync(join(PUBLIC, 'pharmacies', 'index.html'), 'utf8');
  const hub = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const css = readFileSync(join(PUBLIC, 'styles.css'), 'utf8');

  assert.match(app, /override\.is_addition === true/);
  assert.match(app, /origin: 'admin'/);
  assert.match(app, /مضافة حديثًا/);
  assert.match(app, /function findSuggestMatches/);
  assert.match(app, /function renderSuggestMatches/);
  assert.match(app, /function showPharmacyFromSuggest/);
  assert.match(app, /values\.confirmed/);
  assert.match(app, /يجب تأكيد أن الصيدلية غير موجودة في الدليل قبل إرسال الاقتراح/);
  assert.match(app, /id="suggest-confirm"|suggest-confirm/);

  assert.match(html, /id="suggest-matches"/);
  assert.match(html, /id="suggest-duplicate-note"/);
  assert.match(html, /id="suggest-confirm"/);
  assert.ok(html.includes('أتأكد أن هذه الصيدلية غير موجودة في الدليل.'));
  assert.ok(html.includes('data-suggest-show') === false, 'match buttons are built in app.js');

  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.ok(!/data-open-suggest/.test(header), 'suggest must not be in pharmacy header');
  assert.ok(!/data-open-suggest/.test(footer), 'suggest must not be in pharmacy footer');
  const directoryIndex = html.indexOf('id="directory"');
  const suggestIndex = html.indexOf('class="container suggest-band"');
  assert.ok(directoryIndex > 0 && suggestIndex > directoryIndex, 'suggest band must come after the directory');
  assert.ok(!/data-open-suggest/.test(hub.slice(0, hub.indexOf('</header>'))), 'suggest must not be in hub header');
});

test('public interface is simplified with readable labels and a persistent text-size toggle', () => {
  const ui = readFileSync(join(PUBLIC, 'ui.js'), 'utf8');
  const css = readFileSync(join(PUBLIC, 'styles.css'), 'utf8');
  const hub = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const pharmacy = readFileSync(join(PUBLIC, 'pharmacies', 'index.html'), 'utf8');

  assert.match(ui, /dalil-tobruk-text-size/);
  assert.match(ui, /data-text-toggle/);
  assert.match(ui, /data-text-size/);
  assert.match(ui, /aria-pressed/);
  assert.match(css, /html\s*\{\s*font-size:\s*17px;/);
  assert.match(css, /html\[data-text-size="large"\]\s*\{\s*font-size:\s*20px;/);
  assert.match(css, /\.finder-label\s*\{/);
  assert.match(css, /\.suggest-confirm\s*\{/);
  assert.match(css, /\.suggest-match-list\s*\{/);
  assert.match(css, /\.text-size-toggle\s*\{/);

  for (const [rel, html] of [['index.html', hub], ['pharmacies/index.html', pharmacy]]) {
    assert.match(html, /data-text-toggle/, `${rel}: text toggle missing`);
    assert.match(html, /data-text-toggle-label/, `${rel}: text toggle label missing`);
    assert.match(html, /(?:\.\.\/)?ui\.js\?v=[^"]+/, `${rel}: ui.js cache-busted script missing`);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.match(header, /data-text-toggle/, `${rel}: text toggle must be in header`);
    assert.ok(!/azzubair\.ly[^<]*<\/a>\s*<\/nav>/.test(header), `${rel}: azzubair pill should be removed from header nav`);
  }
  assert.match(pharmacy, /<label class="finder-label" for="search">/);
  assert.match(pharmacy, /<label class="finder-label" for="area-select">المنطقة<\/label>/);
  assert.match(pharmacy, /<label class="finder-label" for="sort-select">ترتيب النتائج<\/label>/);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('تكبير النص'));
  assert.ok(readme.includes('dalil-tobruk-text-size'));
});
