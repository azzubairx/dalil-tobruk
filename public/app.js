(() => {
  'use strict';

  const PAGE_SIZE = 12;
  const MAP_DEFAULT_CAPTION = 'مرّر فوق نقطة لعرض اسم الصيدلية، واضغط للانتقال إلى بطاقتها.';
  const SUPABASE_URL = 'https://ynqdaprdkrrmkcmjodck.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fkERlPwVpWxY86aNuQPzkA_MmbkrMEd';
  const CRITERIA = [
    { key: 'price', label: 'السعر المناسب', short: 'السعر' },
    { key: 'treatment', label: 'حسن التعامل', short: 'التعامل' },
    { key: 'availability', label: 'توفر الأدوية', short: 'التوفر' },
    { key: 'location', label: 'الموقع', short: 'الموقع' },
  ];
  const MONTHS = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
  ];
  const ICON = {
    phone: '<svg class="icon" aria-hidden="true"><use href="#i-phone"/></svg>',
    chat: '<svg class="icon" aria-hidden="true"><use href="#i-chat"/></svg>',
    pin: '<svg class="icon" aria-hidden="true"><use href="#i-pin"/></svg>',
    star: '<svg class="icon" aria-hidden="true"><use href="#i-star"/></svg>',
    ext: '<svg class="icon" aria-hidden="true"><use href="#i-ext"/></svg>',
    edit: '<svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg>',
    check: '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>',
  };
  const PLURAL = {
    pharmacy: { one: 'صيدلية واحدة', two: 'صيدليتان', few: 'صيدليات', many: 'صيدلية' },
    rating: { one: 'تقييم واحد', two: 'تقييمان', few: 'تقييمات', many: 'تقييم' },
    review: { one: 'مراجعة واحدة', two: 'مراجعتان', few: 'مراجعات', many: 'مراجعة' },
  };

  const state = {
    all: [],
    byId: new Map(),
    meta: null,
    live: { total_ratings: 0, rated_pharmacies: 0 },
    query: '',
    area: '',
    filter: 'all',
    sort: 'alpha',
    visible: PAGE_SIZE,
    loaded: false,
    editingId: null,
    submitting: false,
    suggestionSubmitting: false,
    db: null,
    sessionPromise: null,
  };

  const dom = {};
  const $ = (id) => document.getElementById(id);

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const reducedMotion = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const fmt1 = (value) => (Math.round((Number(value) || 0) * 10) / 10).toFixed(1);

  const fmtNum = (value) => {
    const n = Number(value);
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  };

  function pluralAr(count, forms) {
    const n = Math.max(0, Number(count) || 0);
    if (n === 1) return forms.one;
    if (n === 2) return forms.two;
    if (n >= 3 && n <= 10) return `${n} ${forms.few}`;
    return `${n} ${forms.many}`;
  }

  function arabicDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!match) return String(iso || '');
    const month = MONTHS[Number(match[2]) - 1] || '';
    return `${Number(match[3])} ${month} ${match[1]}`;
  }

  function normalizeText(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)))
      .replace(/[\u06F0-\u06F9]/g, (d) => String('\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(d)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function safeId(value) {
    return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function areaLabel(pharmacy) {
    return pharmacy.area === 'غير مذكور' ? 'طبرق' : pharmacy.area;
  }

  function buildSearchText(pharmacy) {
    const phones = (pharmacy.phones || [])
      .map((phone) => `${phone.local || ''} ${phone.intl || ''}`)
      .join(' ');
    return normalizeText([
      pharmacy.name,
      ...(pharmacy.aliases || []),
      pharmacy.area === 'غير مذكور' ? 'طبرق' : pharmacy.area,
      pharmacy.address,
      phones,
      (pharmacy.phones || []).some((phone) => phone.whatsapp) ? 'واتساب whatsapp' : '',
      pharmacy.facebook ? 'فيسبوك facebook' : '',
    ].join(' '));
  }

  function applyMeta() {
    const meta = state.meta || {};
    document.querySelectorAll('[data-meta]').forEach((node) => {
      const key = node.getAttribute('data-meta');
      if (key && meta[key] !== null && meta[key] !== undefined) {
        node.textContent = String(meta[key]);
      }
    });
    const labeledDate = arabicDate(meta.verified_on);
    document.querySelectorAll('[data-verified-date]').forEach((node) => {
      if (labeledDate) node.textContent = labeledDate;
      if (meta.verified_on) node.setAttribute('datetime', meta.verified_on);
    });
  }

  function populateAreas() {
    const areas = Object.entries(state.meta?.areas || {});
    areas.sort((a, b) => {
      if (a[0] === 'غير مذكور') return 1;
      if (b[0] === 'غير مذكور') return -1;
      return b[1] - a[1] || a[0].localeCompare(b[0], 'ar');
    });
    const total = state.meta?.count ?? state.all.length;
    dom.area.innerHTML =
      `<option value="">كل المناطق (${esc(total)})</option>` +
      areas.map(([name, count]) =>
        `<option value="${esc(name)}">${esc(name === 'غير مذكور' ? 'منطقة غير مذكورة' : name)} (${esc(count)})</option>`
      ).join('');
    dom.area.value = state.area;
  }

  async function fetchData() {
    dom.grid.setAttribute('aria-busy', 'true');
    dom.summary.textContent = 'جارٍ تحميل الدليل...';
    dom.empty.hidden = true;
    try {
      const response = await fetch('../data/pharmacies.json', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data || !Array.isArray(data.pharmacies) || !data.meta) {
        throw new Error('Unexpected payload');
      }
      state.meta = data.meta;
      state.live = { total_ratings: 0, rated_pharmacies: 0 };
      state.all = data.pharmacies.map((pharmacy, index) => ({
        ...pharmacy,
        ratings: { count: 0, overall: null, criteria: {} },
        my_rating: null,
        _index: index,
        _search: buildSearchText(pharmacy),
      }));
      state.byId = new Map(state.all.map((pharmacy) => [pharmacy.id, pharmacy]));
      state.loaded = true;
      state.visible = PAGE_SIZE;
      applyMeta();
      populateAreas();
      renderMap();
      syncControls();
      render();
      loadRatings();
    } catch (error) {
      state.loaded = false;
      dom.grid.setAttribute('aria-busy', 'false');
      dom.summary.textContent = 'تعذر تحميل البيانات.';
      dom.empty.hidden = true;
      dom.loadMore.hidden = true;
      dom.grid.hidden = false;
      dom.grid.innerHTML = `
        <div class="load-error">
          <h2>لم نتمكن من تحميل الدليل.</h2>
          <p>تحقق من اتصالك بالإنترنت، أو أعد المحاولة بعد قليل.</p>
          <button type="button" class="btn btn-primary" data-retry-load>إعادة المحاولة</button>
        </div>`;
    }
  }

  /* ---------- Supabase: ratings & suggestions ---------- */

  function initDb() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
    try {
      return window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      });
    } catch (error) {
      return null;
    }
  }

  async function ensureSession() {
    if (!state.db) throw new Error('db_unavailable');
    if (state.sessionPromise) return state.sessionPromise;
    state.sessionPromise = (async () => {
      const { data: sessionData, error: sessionError } = await state.db.auth.getSession();
      if (sessionError) throw sessionError;
      if (sessionData?.session) return sessionData.session;
      const { data, error } = await state.db.auth.signInAnonymously();
      if (error) throw error;
      if (!data?.session) throw new Error('auth_failed');
      return data.session;
    })().catch((error) => {
      state.sessionPromise = null;
      throw error;
    });
    return state.sessionPromise;
  }

  async function callRpc(name, args = {}) {
    await ensureSession();
    let { data, error } = await state.db.rpc(name, args);
    if (error && /jwt|token is expired|invalid.*token/i.test(String(error.message || ''))) {
      state.sessionPromise = null;
      try {
        await state.db.auth.signOut({ scope: 'local' });
      } catch (signOutError) {
        /* ignore */
      }
      await ensureSession();
      ({ data, error } = await state.db.rpc(name, args));
    }
    if (error) throw error;
    return data;
  }

  function applyRatings(statsRows, mineRows) {
    for (const pharmacy of state.all) {
      pharmacy.ratings = { count: 0, overall: null, criteria: {} };
      pharmacy.my_rating = null;
    }
    let total = 0;
    let rated = 0;
    for (const row of statsRows) {
      const pharmacy = state.byId.get(row.pharmacy_id);
      if (!pharmacy) continue;
      const count = Number(row.rating_count) || 0;
      if (count <= 0) continue;
      total += count;
      rated += 1;
      pharmacy.ratings = {
        count,
        overall: row.overall != null ? Number(row.overall) : null,
        criteria: {
          price: row.price != null ? Number(row.price) : null,
          treatment: row.treatment != null ? Number(row.treatment) : null,
          availability: row.availability != null ? Number(row.availability) : null,
          location: row.location != null ? Number(row.location) : null,
        },
      };
    }
    for (const row of mineRows) {
      const pharmacy = state.byId.get(row.pharmacy_id);
      if (!pharmacy) continue;
      pharmacy.my_rating = {
        price: Number(row.price),
        treatment: Number(row.treatment),
        availability: Number(row.availability),
        location: Number(row.location),
      };
    }
    state.live = { total_ratings: total, rated_pharmacies: rated };
  }

  async function loadRatings(options = {}) {
    if (!state.db) return false;
    try {
      const [stats, mine] = await Promise.all([
        callRpc('get_pharmacy_rating_stats'),
        callRpc('get_my_pharmacy_ratings'),
      ]);
      applyRatings(Array.isArray(stats) ? stats : [], Array.isArray(mine) ? mine : []);
      if (state.loaded) {
        renderMap();
        render();
      }
      return true;
    } catch (error) {
      if (!options.silent) showToast('تعذر تحميل تقييمات الزوار الآن.');
      return false;
    }
  }

  function matchesFilter(pharmacy) {
    switch (state.filter) {
      case 'phone':
        return (pharmacy.phones || []).length > 0;
      case 'whatsapp':
        return (pharmacy.phones || []).some((phone) => phone.whatsapp);
      case 'facebook':
        return Boolean(pharmacy.facebook);
      case 'rated':
        return Number(pharmacy.ratings?.count || 0) > 0;
      case 'unrated':
        return Number(pharmacy.ratings?.count || 0) === 0;
      default:
        return true;
    }
  }

  function compareAlpha(a, b) {
    return a._index - b._index;
  }

  function getFiltered() {
    const tokens = normalizeText(state.query).split(' ').filter(Boolean);
    const list = state.all.filter((pharmacy) =>
      matchesFilter(pharmacy) &&
      (!state.area || pharmacy.area === state.area) &&
      tokens.every((token) => pharmacy._search.includes(token))
    );
    const sorted = list.slice();
    switch (state.sort) {
      case 'visitor-rating':
        sorted.sort((a, b) => {
          const aRated = Number(a.ratings?.count || 0) > 0;
          const bRated = Number(b.ratings?.count || 0) > 0;
          if (aRated !== bRated) return aRated ? -1 : 1;
          if (aRated && bRated) {
            const diff = Number(b.ratings.overall) - Number(a.ratings.overall);
            if (diff) return diff;
            const countDiff = Number(b.ratings.count) - Number(a.ratings.count);
            if (countDiff) return countDiff;
          }
          return compareAlpha(a, b);
        });
        break;
      case 'visitor-count':
        sorted.sort((a, b) => {
          const countDiff = Number(b.ratings?.count || 0) - Number(a.ratings?.count || 0);
          if (countDiff) return countDiff;
          const ratingDiff = Number(b.ratings?.overall || 0) - Number(a.ratings?.overall || 0);
          if (ratingDiff) return ratingDiff;
          return compareAlpha(a, b);
        });
        break;
      case 'google':
        sorted.sort((a, b) => {
          const aRating = a.google_rating;
          const bRating = b.google_rating;
          if (aRating == null && bRating == null) return compareAlpha(a, b);
          if (aRating == null) return 1;
          if (bRating == null) return -1;
          if (bRating !== aRating) return bRating - aRating;
          const reviewDiff = Number(b.google_reviews || 0) - Number(a.google_reviews || 0);
          if (reviewDiff) return reviewDiff;
          return compareAlpha(a, b);
        });
        break;
      default:
        sorted.sort(compareAlpha);
    }
    return sorted;
  }

  function starSvg(className) {
    return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-star"/></svg>`;
  }

  function starsHTML(value, label) {
    const rounded = Math.round(Math.max(0, Math.min(5, Number(value) || 0)) * 2) / 2;
    let out = '';
    for (let index = 1; index <= 5; index += 1) {
      if (rounded >= index) {
        out += starSvg('star');
      } else if (rounded >= index - 0.5) {
        out += `<span class="star-wrap">${starSvg('star is-empty')}<span class="star-fill is-half">${starSvg('star')}</span></span>`;
      } else {
        out += starSvg('star is-empty');
      }
    }
    return `<span class="stars" role="img" aria-label="${esc(label)}: ${esc(fmt1(value))} من 5" dir="ltr">${out}</span>`;
  }

  function cardHTML(pharmacy) {
    const ratings = pharmacy.ratings && typeof pharmacy.ratings === 'object'
      ? pharmacy.ratings
      : { count: 0, overall: null, criteria: {} };
    const hasRatings = Number(ratings.count || 0) > 0;
    const my = pharmacy.my_rating;
    const phones = Array.isArray(pharmacy.phones) ? pharmacy.phones : [];

    const phoneRows = phones.map((phone) => {
      const intl = String(phone.intl || ('+218' + String(phone.local || '').replace(/^0/, '')));
      const waDigits = intl.replace(/\D/g, '');
      const call = `<a class="btn btn-call" href="tel:${esc(intl)}" aria-label="اتصال بصيدلية ${esc(pharmacy.name)} على الرقم ${esc(phone.local)}">${ICON.phone}<span>اتصال</span><bdi class="num" dir="ltr">${esc(phone.local)}</bdi></a>`;
      const whatsapp = phone.whatsapp
        ? `<a class="btn btn-wa" href="https://wa.me/${esc(waDigits)}" target="_blank" rel="noopener noreferrer" aria-label="مراسلة صيدلية ${esc(pharmacy.name)} عبر واتساب على الرقم ${esc(phone.local)}">${ICON.chat}<span>واتساب</span></a>`
        : '';
      return `<div class="phone-row">${call}${whatsapp}</div>`;
    }).join('');

    let contact = '';
    if (phones.length) {
      contact = `<div class="phone-rows">${phoneRows}</div>`;
    } else {
      contact = `<p class="no-phone">لا يوجد رقم عام موثّق لهذه الصيدلية${pharmacy.origin === 'directory' ? ' ضمن أدلة فيسبوك' : pharmacy.origin === 'facebook_page' ? ' ضمن صفحات فيسبوك' : ''}. يمكنك تقييمها أو البحث عنها على الخريطة.</p>`;
      if (pharmacy.facebook) {
        contact += `<a class="btn btn-fb" href="${esc(pharmacy.facebook)}" target="_blank" rel="noopener noreferrer">${ICON.ext}<span>صفحة الصيدلية على فيسبوك</span></a>`;
      }
    }

    const links = [];
    if (pharmacy.maps_url) {
      links.push(`<a class="card-link" href="${esc(pharmacy.maps_url)}" target="_blank" rel="noopener noreferrer">${ICON.pin}<span>${Number.isFinite(pharmacy.lat) ? 'الموقع على الخريطة' : 'البحث على الخريطة'}</span></a>`);
    }
    if (pharmacy.facebook && phones.length) {
      links.push(`<a class="card-link" href="${esc(pharmacy.facebook)}" target="_blank" rel="noopener noreferrer">${ICON.ext}<span>صفحة فيسبوك</span></a>`);
    }
    const linksHTML = links.length ? `<div class="card-links">${links.join('')}</div>` : '';

    const tags = `
      <div class="card-tags">
        <span class="tag tag-area"${pharmacy.area === 'غير مذكور' ? ' title="المنطقة التفصيلية غير مذكورة في المصدر"' : ''}>${esc(areaLabel(pharmacy))}</span>
        ${pharmacy.origin === 'directory' ? '<span class="tag tag-soft">من دليل فيسبوك</span>' : pharmacy.origin === 'facebook_page' ? '<span class="tag tag-soft">من فيسبوك</span>' : ''}
      </div>`;

    const aliasHTML = (pharmacy.aliases || []).length
      ? `<p class="card-alias">${esc((pharmacy.aliases || []).join('، '))}</p>`
      : '';

    const scoreHTML = hasRatings
      ? `<div class="score">
          <span class="score-num">${esc(fmt1(ratings.overall))}</span>
          <span class="score-max">/ 5</span>
          ${starsHTML(ratings.overall, 'تقييم الزوار')}
          <span class="rating-count">${esc(pluralAr(ratings.count, PLURAL.rating))}</span>
        </div>`
      : '<span class="score-empty">بلا تقييم زوار بعد</span>';

    const rateButton = `<button type="button" class="btn-rate${my ? ' is-mine' : ''}" data-rate-id="${esc(pharmacy.id)}" aria-haspopup="dialog">${my ? ICON.edit : ICON.star}<span>${my ? 'عدّل تقييمك' : 'قيّم الصيدلية'}</span></button>`;

    const criteriaHTML = hasRatings
      ? `<div class="criteria">${CRITERIA.map((criterion) => {
          const value = Number(ratings.criteria?.[criterion.key] ?? 0);
          const filled = Math.max(0, Math.min(5, Math.round(value)));
          const segments = [1, 2, 3, 4, 5]
            .map((step) => `<i class="seg${step <= filled ? ' is-on' : ''}"></i>`)
            .join('');
          return `<div class="crit">
            <span class="crit-label">${esc(criterion.label)}</span>
            <span class="seg-bar" role="img" aria-label="${esc(criterion.label)}: ${esc(fmt1(value))} من 5">${segments}</span>
            <span class="crit-num">${esc(fmt1(value))}</span>
          </div>`;
        }).join('')}</div>`
      : '';

    const emptyRatingHTML = hasRatings
      ? ''
      : '<p class="rating-empty">لم يقيّمها زائر بعد. اضغط «قيّم الصيدلية» لتكون أول من يشارك.</p>';

    const mineHTML = my
      ? `<p class="mine-note">${ICON.check}<span>تقييمك المحفوظ: ${CRITERIA.map((criterion) => `${esc(criterion.short)} <bdi>${esc(my[criterion.key])}</bdi>`).join(' · ')}</span></p>`
      : '';

    const googleHTML = pharmacy.google_rating != null
      ? `<p class="google-note">${ICON.star}<span class="google-label">على جوجل</span><bdi dir="ltr">${esc(fmtNum(pharmacy.google_rating))}</bdi>${pharmacy.google_reviews != null ? `<span>(${esc(pluralAr(pharmacy.google_reviews, PLURAL.review))})</span>` : ''}<span class="sep" aria-hidden="true">·</span><span class="sep-note">تقييم جوجل منفصل عن تقييم الزوار</span></p>`
      : '';

    return `<article class="card" data-card-id="${esc(pharmacy.id)}">
      ${tags}
      <h3 class="card-title" tabindex="-1">${esc(pharmacy.name)}</h3>
      ${aliasHTML}
      <p class="card-address">${ICON.pin}<span>${esc(pharmacy.address || 'طبرق')}</span></p>
      <div class="card-contact">${contact}</div>
      ${linksHTML}
      <section class="rating-panel" aria-label="تقييم الزوار لصيدلية ${esc(pharmacy.name)}">
        <div class="rating-head">${scoreHTML}${rateButton}</div>
        ${criteriaHTML}
        ${emptyRatingHTML}
        ${mineHTML}
        ${googleHTML}
      </section>
    </article>`;
  }

  function updateLiveUI() {
    document.querySelectorAll('[data-live]').forEach((node) => {
      const key = node.getAttribute('data-live');
      if (key && key in state.live) node.textContent = String(state.live[key]);
    });
  }

  function updateSummary(listCount, shown, total) {
    if (listCount === 0) {
      dom.summary.textContent = 'لا توجد نتائج مطابقة.';
      return;
    }
    let text = listCount === shown
      ? `عدد النتائج: ${pluralAr(listCount, PLURAL.pharmacy)}`
      : `تُعرض ${shown} من ${pluralAr(listCount, PLURAL.pharmacy)}`;
    if (listCount < total) text += ` · ضمن ${total} في الدليل`;
    dom.summary.textContent = text;
  }

  function updateChipsAndReset() {
    dom.chips.querySelectorAll('.chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', chip.getAttribute('data-filter') === state.filter ? 'true' : 'false');
    });
    const active = Boolean(state.query) || Boolean(state.area) || state.filter !== 'all' || state.sort !== 'alpha';
    dom.reset.hidden = !active;
  }

  function syncControls() {
    dom.search.value = state.query;
    dom.searchClear.hidden = state.query.length === 0;
    dom.area.value = state.area;
    dom.sort.value = state.sort;
    dom.chips.querySelectorAll('.chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', chip.getAttribute('data-filter') === state.filter ? 'true' : 'false');
    });
  }

  function render() {
    if (!state.loaded) return;
    const list = getFiltered();
    const total = state.all.length;
    const shown = Math.min(state.visible, list.length);
    const visibleList = list.slice(0, shown);
    dom.grid.setAttribute('aria-busy', 'false');

    if (list.length === 0) {
      dom.grid.hidden = true;
      dom.grid.innerHTML = '';
      dom.empty.hidden = false;
    } else {
      dom.grid.hidden = false;
      dom.empty.hidden = true;
      dom.grid.innerHTML = visibleList.map(cardHTML).join('');
    }

    updateSummary(list.length, shown, total);
    updateLiveUI();
    if (list.length > shown) {
      dom.loadMore.hidden = false;
      dom.loadMore.textContent = `اعرض المزيد (${list.length - shown})`;
    } else {
      dom.loadMore.hidden = true;
    }
    updateChipsAndReset();
  }

  /* ---------- Hero map ---------- */

  function setMapCaptionFor(pharmacyId) {
    const pharmacy = state.byId.get(pharmacyId);
    if (!pharmacy) return;
    const bits = [
      areaLabel(pharmacy),
      (pharmacy.phones || []).length ? 'لها رقم تواصل' : 'بلا رقم موثّق',
    ];
    if (Number(pharmacy.ratings?.count || 0) > 0) {
      bits.push(`تقييم الزوار ${fmt1(pharmacy.ratings.overall)} من 5`);
    }
    dom.mapCaption.textContent = `${pharmacy.name} · ${bits.join(' · ')}`;
  }

  function clearMapHighlight() {
    dom.map.querySelectorAll('.dot-group.is-active').forEach((node) => node.classList.remove('is-active'));
  }

  function renderMap() {
    const svg = dom.map;
    if (!svg) return;
    dom.mapCaption.textContent = MAP_DEFAULT_CAPTION;
    const points = state.all.filter((pharmacy) =>
      Number.isFinite(pharmacy.lat) && Number.isFinite(pharmacy.lng)
    );
    if (points.length < 2) {
      svg.innerHTML = '';
      return;
    }

    const W = 560;
    const H = 380;
    const plot = { left: 28, right: W - 28, top: 52, bottom: H - 30 };
    const sortedLats = points.map((pharmacy) => pharmacy.lat).sort((a, b) => a - b);
    const minLat = sortedLats[Math.floor(sortedLats.length * 0.02)];
    const maxLat = sortedLats[sortedLats.length - 1];
    const minLng = Math.min(...points.map((pharmacy) => pharmacy.lng));
    const maxLng = Math.max(...points.map((pharmacy) => pharmacy.lng));

    const padLat = (maxLat - minLat) * 0.06 || 0.002;
    const padLng = (maxLng - minLng) * 0.04 || 0.002;
    const lat0 = minLat - padLat;
    const lat1 = maxLat + padLat;
    const lng0 = minLng - padLng;
    const lng1 = maxLng + padLng;
    const cos = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
    const geoW = (lng1 - lng0) * cos;
    const geoH = lat1 - lat0;
    const boxW = plot.right - plot.left;
    const boxH = plot.bottom - plot.top;
    const scale = Math.min(boxW / geoW, boxH / geoH);
    const drawW = geoW * scale;
    const drawH = geoH * scale;
    const x0 = plot.left + (boxW - drawW) / 2;
    const y0 = plot.top + (boxH - drawH) / 2;

    const project = (lat, lng) => {
      let x = x0 + (lng - lng0) * cos * scale;
      let y = y0 + (lat1 - lat) * scale;
      x = Math.max(plot.left + 4, Math.min(plot.right - 4, x));
      y = Math.max(plot.top + 4, Math.min(plot.bottom - 4, y));
      return { x, y };
    };

    let outside = 0;
    points.forEach((pharmacy) => {
      if (pharmacy.lat < minLat || pharmacy.lng < minLng || pharmacy.lng > maxLng) outside += 1;
    });
    const missing = state.all.length - points.length;

    let grid = '';
    for (let i = 0; i <= 6; i += 1) {
      const x = plot.left + (boxW * i) / 6;
      grid += `<line class="map-grid-line" x1="${x.toFixed(1)}" y1="${plot.top}" x2="${x.toFixed(1)}" y2="${plot.bottom}"/>`;
    }
    for (let i = 0; i <= 5; i += 1) {
      const y = plot.top + (boxH * i) / 5;
      grid += `<line class="map-grid-line" x1="${plot.left}" y1="${y.toFixed(1)}" x2="${plot.right}" y2="${y.toFixed(1)}"/>`;
    }

    const priority = (pharmacy) => {
      if (Number(pharmacy.ratings?.count || 0) > 0) return 3;
      if ((pharmacy.phones || []).length) return 1;
      return 0;
    };
    const ordered = points.slice().sort((a, b) => priority(a) - priority(b));

    let dots = '';
    ordered.forEach((pharmacy) => {
      const { x, y } = project(pharmacy.lat, pharmacy.lng);
      const rated = Number(pharmacy.ratings?.count || 0) > 0;
      const hasPhone = (pharmacy.phones || []).length > 0;
      const radius = rated ? 5 : (hasPhone ? 4.1 : 3.2);
      const dotClass = `dot${rated ? ' is-rated' : (hasPhone ? ' is-phone' : '')}`;
      dots += `<g class="dot-group" data-map-id="${esc(pharmacy.id)}"><circle class="dot-hit" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9"/><circle class="${dotClass}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius}"/></g>`;
    });

    const water = `
      <path class="map-coast" d="M0 0 H560 V24 C470 38 400 22 310 32 C220 42 150 26 70 36 C40 40 18 34 0 38 Z"/>
      <path class="map-coast-line" d="M0 38 C18 34 40 40 70 36 C150 26 220 42 310 32 C400 22 470 38 560 24"/>
      <text class="map-label" x="536" y="20" text-anchor="end">البحر المتوسط</text>`;

    const compass = `
      <g transform="translate(46 78)">
        <circle class="compass-ring" r="18"/>
        <path class="compass-arrow" d="M0 -9 L4.2 4.5 L0 2 L-4.2 4.5 Z"/>
        <text class="compass-n" x="0" y="13" text-anchor="middle">N</text>
      </g>`;

    const watermark = `<text class="map-watermark" x="32" y="358">طبرق</text>`;

    svg.innerHTML = `${grid}${water}${compass}${watermark}${dots}`;
    svg.setAttribute('aria-label', `خريطة تخطيطية لتوزيع ${points.length} صيدلية في طبرق`);
    if (dom.mapCaveat) {
      dom.mapCaveat.textContent = `خريطة تخطيطية بإحداثيات Google Maps. النقاط خارج الإطار (${outside}) مثبتة على الحافة، وبلا إحداثيات: ${missing}.`;
    }
  }

  function chooseFromMap(pharmacyId) {
    const pharmacy = state.byId.get(pharmacyId);
    if (!pharmacy) return;
    state.query = pharmacy.name;
    state.area = '';
    state.filter = 'all';
    state.sort = 'alpha';
    state.visible = PAGE_SIZE;
    const list = getFiltered();
    const targetIndex = list.findIndex((item) => item.id === pharmacyId);
    if (targetIndex >= state.visible) state.visible = targetIndex + 1;
    syncControls();
    render();
    clearMapHighlight();
    dom.mapCaption.textContent = MAP_DEFAULT_CAPTION;

    window.requestAnimationFrame(() => {
      const card = dom.grid.querySelector(`[data-card-id="${safeId(pharmacyId)}"]`);
      if (card) {
        card.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
        card.classList.add('is-flash');
        window.setTimeout(() => card.classList.remove('is-flash'), 2600);
      } else {
        dom.finder.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }
    });
  }

  function onMapOver(event) {
    const group = event.target.closest && event.target.closest('.dot-group');
    if (!group) return;
    dom.map.querySelectorAll('.dot-group.is-active').forEach((node) => {
      if (node !== group) node.classList.remove('is-active');
    });
    group.classList.add('is-active');
    setMapCaptionFor(group.getAttribute('data-map-id'));
  }

  function onMapOut(event) {
    const group = event.target.closest && event.target.closest('.dot-group');
    if (!group) return;
    if (group.contains(event.relatedTarget)) return;
    group.classList.remove('is-active');
    dom.mapCaption.textContent = MAP_DEFAULT_CAPTION;
  }

  function onMapClick(event) {
    const group = event.target.closest && event.target.closest('.dot-group');
    if (group) chooseFromMap(group.getAttribute('data-map-id'));
  }

  /* ---------- Dialogs ---------- */

  let toastTimer = 0;

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => dom.toast.classList.remove('is-visible'), 4200);
  }

  function openModal(dialog) {
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add('modal-open');
  }

  function openSuggestDialog() {
    state.suggestionSubmitting = false;
    dom.suggestForm.reset();
    hideSuggestError();
    dom.suggestSubmit.disabled = false;
    dom.suggestSubmit.textContent = 'أرسل الاقتراح';
    openModal(dom.suggestDialog);
    dom.suggestDialog.scrollTop = 0;
    window.setTimeout(() => {
      if (dom.suggestDialog.open) dom.suggestName.focus({ preventScroll: true });
    }, 40);
  }

  function showSuggestError(message) {
    dom.suggestError.textContent = message;
    dom.suggestError.hidden = false;
  }

  function hideSuggestError() {
    dom.suggestError.hidden = true;
    dom.suggestError.textContent = '';
  }

  function readSuggestForm() {
    const form = new FormData(dom.suggestForm);
    const pick = (key) => String(form.get(key) ?? '').trim();
    return {
      name: pick('name'),
      area: pick('area'),
      address: pick('address'),
      phone: pick('phone'),
      notes: pick('notes'),
    };
  }

  async function submitSuggestion(event) {
    event.preventDefault();
    if (state.suggestionSubmitting) return;
    const values = readSuggestForm();
    if (values.name.length < 2) {
      showSuggestError('اكتب اسم الصيدلية، حرفين على الأقل.');
      dom.suggestName.focus();
      return;
    }
    if (values.phone) {
      const digits = values.phone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        showSuggestError('اكتب رقم هاتف صحيحًا أو اترك الحقل فارغًا.');
        dom.suggestPhone.focus();
        return;
      }
    }

    state.suggestionSubmitting = true;
    hideSuggestError();
    dom.suggestSubmit.disabled = true;
    dom.suggestSubmit.textContent = 'جارٍ الإرسال...';

    try {
      await callRpc('submit_pharmacy_suggestion', {
        p_name: values.name,
        p_area: values.area || null,
        p_address: values.address || null,
        p_phone: values.phone || null,
        p_notes: values.notes || null,
      });
      state.suggestionSubmitting = false;
      dom.suggestForm.reset();
      if (dom.suggestDialog.open) dom.suggestDialog.close();
      showToast('شكرًا لك، وصل اقتراحك للمراجعة.');
    } catch (error) {
      state.suggestionSubmitting = false;
      dom.suggestSubmit.disabled = false;
      dom.suggestSubmit.textContent = 'أرسل الاقتراح';
      showSuggestError('تعذر إرسال الاقتراح الآن. تحقق من اتصالك ثم حاول مرة أخرى.');
    }
  }

  function getSelectedValues() {
    const values = {};
    for (const criterion of CRITERIA) {
      const checked = dom.rateForm.querySelector(`input[name="${criterion.key}"]:checked`);
      if (!checked) return null;
      values[criterion.key] = Number(checked.value);
    }
    return values;
  }

  function fillRateForm(values) {
    for (const criterion of CRITERIA) {
      dom.rateForm.querySelectorAll(`input[name="${criterion.key}"]`).forEach((input) => {
        input.checked = Boolean(values && Number(values[criterion.key]) === Number(input.value));
      });
    }
  }

  function updateRateSubmit() {
    dom.rateSubmit.disabled = state.submitting || !getSelectedValues();
  }

  function showRateError(message) {
    dom.rateError.textContent = message;
    dom.rateError.hidden = false;
  }

  function hideRateError() {
    dom.rateError.hidden = true;
    dom.rateError.textContent = '';
  }

  function openRateDialog(pharmacyId) {
    const pharmacy = state.byId.get(pharmacyId);
    if (!pharmacy) return;
    state.editingId = pharmacyId;
    state.submitting = false;
    dom.rateForm.reset();
    fillRateForm(pharmacy.my_rating);
    dom.rateTitle.textContent = pharmacy.my_rating ? 'عدّل تقييمك' : 'قيّم الصيدلية';
    dom.rateSub.textContent = `${pharmacy.name} · ${areaLabel(pharmacy)}`;
    dom.rateSubmit.textContent = pharmacy.my_rating ? 'حدّث التقييم' : 'احفظ التقييم';
    hideRateError();
    updateRateSubmit();
    openModal(dom.rateDialog);
    dom.rateDialog.scrollTop = 0;
  }

  async function submitRating(event) {
    event.preventDefault();
    if (state.submitting) return;
    const pharmacy = state.editingId ? state.byId.get(state.editingId) : null;
    if (!pharmacy) return;
    const values = getSelectedValues();
    if (!values) {
      showRateError('اختر تقييمًا من 1 إلى 5 لكل معيار قبل الحفظ.');
      return;
    }

    const hadMine = Boolean(pharmacy.my_rating);
    state.submitting = true;
    hideRateError();
    dom.rateSubmit.disabled = true;
    dom.rateSubmit.textContent = 'جارٍ الحفظ...';

    try {
      await callRpc('submit_pharmacy_rating', {
        p_pharmacy_id: pharmacy.id,
        p_price: values.price,
        p_treatment: values.treatment,
        p_availability: values.availability,
        p_location: values.location,
      });
      const refreshed = await loadRatings({ silent: true });
      if (!refreshed) {
        pharmacy.my_rating = { ...values };
        if (!hadMine) {
          const count = Number(pharmacy.ratings?.count || 0) + 1;
          const priorOverall = Number(pharmacy.ratings?.overall || 0);
          const score = (values.price + values.treatment + values.availability + values.location) / 4;
          pharmacy.ratings = {
            count,
            overall: ((priorOverall * (count - 1)) + score) / count,
            criteria: { ...(pharmacy.ratings?.criteria || {}) },
          };
          state.live.total_ratings += 1;
          if (count === 1) state.live.rated_pharmacies += 1;
        }
        renderMap();
        render();
      }

      const wasOpen = dom.rateDialog.open;
      if (wasOpen) dom.rateDialog.close();
      if (wasOpen) {
        const card = dom.grid.querySelector(`[data-card-id="${safeId(pharmacy.id)}"]`);
        const newButton = card ? card.querySelector('.btn-rate') : null;
        if (newButton) newButton.focus({ preventScroll: true });
      }
      showToast(hadMine ? 'تم تحديث تقييمك.' : 'تم حفظ تقييمك.');
    } catch (error) {
      showRateError('تعذر حفظ التقييم الآن. تحقق من اتصالك ثم حاول مرة أخرى.');
    } finally {
      state.submitting = false;
      if (dom.rateDialog.open) {
        dom.rateSubmit.textContent = pharmacy.my_rating ? 'حدّث التقييم' : 'احفظ التقييم';
        updateRateSubmit();
      }
    }
  }

  /* ---------- Filters & controls ---------- */

  function resetFilters(options = {}) {
    state.query = '';
    state.area = '';
    state.filter = 'all';
    state.sort = 'alpha';
    state.visible = PAGE_SIZE;
    syncControls();
    render();
    if (options.focusSearch) dom.search.focus();
  }

  function onLoadMore() {
    const before = dom.grid.querySelectorAll('.card').length;
    state.visible += PAGE_SIZE;
    render();
    if (dom.loadMore.hidden) {
      const cards = dom.grid.querySelectorAll('.card');
      const firstNew = cards[before];
      if (firstNew) {
        const title = firstNew.querySelector('.card-title');
        if (title) title.focus({ preventScroll: true });
      }
    }
  }

  function bindEvents() {
    dom.search.addEventListener('input', () => {
      state.query = dom.search.value;
      state.visible = PAGE_SIZE;
      dom.searchClear.hidden = state.query.length === 0;
      render();
    });

    dom.searchClear.addEventListener('click', () => {
      state.query = '';
      dom.search.value = '';
      dom.searchClear.hidden = true;
      state.visible = PAGE_SIZE;
      render();
      dom.search.focus();
    });

    dom.area.addEventListener('change', () => {
      state.area = dom.area.value;
      state.visible = PAGE_SIZE;
      render();
    });

    dom.sort.addEventListener('change', () => {
      state.sort = dom.sort.value;
      state.visible = PAGE_SIZE;
      render();
    });

    dom.chips.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      state.filter = chip.getAttribute('data-filter') || 'all';
      state.visible = PAGE_SIZE;
      render();
    });

    dom.reset.addEventListener('click', () => resetFilters({ focusSearch: true }));
    dom.emptyReset.addEventListener('click', () => resetFilters({ focusSearch: true }));
    dom.loadMore.addEventListener('click', onLoadMore);

    dom.grid.addEventListener('click', (event) => {
      const retry = event.target.closest('[data-retry-load]');
      if (retry) {
        fetchData();
        return;
      }
      const rateButton = event.target.closest('[data-rate-id]');
      if (rateButton) openRateDialog(rateButton.getAttribute('data-rate-id'));
    });

    document.addEventListener('click', (event) => {
      const suggestButton = event.target.closest('[data-open-suggest]');
      if (suggestButton) {
        openSuggestDialog();
        return;
      }
      const closeButton = event.target.closest('[data-close-dialog]');
      if (closeButton) {
        const dialog = closeButton.closest('dialog');
        if (dialog) dialog.close();
      }
    });

    [dom.rateDialog, dom.suggestDialog].forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
      dialog.addEventListener('close', () => {
        if (!document.querySelector('dialog[open]')) {
          document.documentElement.classList.remove('modal-open');
        }
        if (dialog === dom.rateDialog) {
          state.editingId = null;
          state.submitting = false;
          hideRateError();
        }
        if (dialog === dom.suggestDialog) {
          state.suggestionSubmitting = false;
          hideSuggestError();
        }
      });
    });

    dom.rateForm.addEventListener('change', () => {
      hideRateError();
      updateRateSubmit();
    });
    dom.rateForm.addEventListener('submit', submitRating);

    dom.suggestForm.addEventListener('input', hideSuggestError);
    dom.suggestForm.addEventListener('submit', submitSuggestion);

    dom.map.addEventListener('pointerover', onMapOver);
    dom.map.addEventListener('pointerout', onMapOut);
    dom.map.addEventListener('click', onMapClick);

    dom.heroBrowse.addEventListener('click', (event) => {
      event.preventDefault();
      dom.finder.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      window.setTimeout(() => dom.search.focus({ preventScroll: true }), reducedMotion() ? 0 : 380);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      const target = event.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return;
      event.preventDefault();
      dom.search.focus();
      dom.search.select();
    });
  }

  function init() {
    dom.grid = $('grid');
    dom.empty = $('empty-state');
    dom.emptyReset = $('empty-reset');
    dom.loadMore = $('load-more');
    dom.summary = $('result-summary');
    dom.reset = $('reset-filters');
    dom.chips = document.querySelector('.chips');
    dom.search = $('search');
    dom.searchClear = $('search-clear');
    dom.area = $('area-select');
    dom.sort = $('sort-select');
    dom.finder = $('finder');
    dom.heroBrowse = $('hero-browse');
    dom.map = $('hero-map');
    dom.mapCaption = $('map-caption');
    dom.mapCaveat = $('map-caveat');
    dom.rateDialog = $('rate-dialog');
    dom.rateForm = $('rate-form');
    dom.rateTitle = $('rate-title');
    dom.rateSub = $('rate-sub');
    dom.rateSubmit = $('rate-submit');
    dom.rateError = $('rate-error');
    dom.suggestDialog = $('suggest-dialog');
    dom.suggestForm = $('suggest-form');
    dom.suggestName = $('suggest-name');
    dom.suggestPhone = $('suggest-phone');
    dom.suggestSubmit = $('suggest-submit');
    dom.suggestError = $('suggest-error');
    dom.toast = $('toast');

    state.db = initDb();
    bindEvents();
    fetchData();
    if (new URLSearchParams(window.location.search).has('suggest')) {
      openSuggestDialog();
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      } catch (error) {
        /* ignore */
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
