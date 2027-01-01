(() => {
  'use strict';

  const SUPABASE_URL = 'https://ynqdaprdkrrmkcmjodck.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fkERlPwVpWxY86aNuQPzkA_MmbkrMEd';
  const OVERRIDE_KEYS = [
    'name', 'aliases', 'area', 'address', 'lat', 'lng', 'phones',
    'facebook', 'website', 'maps_url', 'google_rating', 'google_reviews', 'notes',
  ];
  const MONTHS = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
  ];
  const REPORT_REASONS = {
    wrong_phone: 'رقم الهاتف غير صحيح',
    wrong_address: 'العنوان أو المنطقة غير صحيحة',
    wrong_name: 'اسم الصيدلية غير صحيح',
    closed: 'مغلقة أو لم تعد تعمل',
    other: 'سبب آخر',
  };
  const REPORT_STATUS = {
    pending: 'قيد المراجعة',
    resolved: 'محلول',
    rejected: 'مرفوض',
  };
  const SUGGESTION_STATUS = {
    pending: 'قيد المراجعة',
    reviewed: 'تمت المراجعة',
    accepted: 'مقبولة',
    rejected: 'مرفوضة',
  };
  const FIELD_LABELS = {
    name: 'الاسم',
    aliases: 'الأسماء البديلة',
    area: 'المنطقة',
    address: 'العنوان',
    lat: 'خط العرض',
    lng: 'خط الطول',
    phones: 'أرقام الهاتف',
    facebook: 'فيسبوك',
    website: 'الموقع الإلكتروني',
    maps_url: 'رابط الخريطة',
    google_rating: 'تقييم جوجل',
    google_reviews: 'مراجعات جوجل',
    notes: 'الملاحظات',
  };
  const SERVER_ERRORS = {
    admin_required: 'انتهت صلاحية الإدارة. سجّل الدخول بحساب مشرف.',
    invalid_patch: 'صيغة التعديل غير صالحة.',
    invalid_patch_field: 'يتضمن التعديل حقلًا غير مسموح.',
    invalid_name: 'اسم الصيدلية يجب أن يكون بين حرفين و160 حرفًا.',
    invalid_area: 'المنطقة غير صالحة.',
    invalid_address: 'العنوان غير صالح.',
    invalid_aliases: 'الأسماء البديلة غير صالحة.',
    invalid_coordinates: 'الإحداثيات غير صالحة.',
    invalid_phones: 'أرقام الهاتف غير صالحة.',
    invalid_facebook: 'رابط فيسبوك غير صالح.',
    invalid_website: 'رابط الموقع الإلكتروني غير صالح.',
    invalid_maps_url: 'رابط الخريطة غير صالح.',
    invalid_google_rating: 'تقييم جوجل يجب أن يكون رقمًا بين 1 و5.',
    invalid_google_reviews: 'عدد مراجعات جوجل غير صالح.',
    invalid_notes: 'الملاحظات تتجاوز 2000 حرف.',
    invalid_pharmacy_id: 'معرف الصيدلية غير صالح.',
    missing_required_fields: 'الاسم والمنطقة والعنوان حقول مطلوبة لإضافة صيدلية جديدة.',
    duplicate_pharmacy_name: 'توجد صيدلية مضافة بالاسم نفسه. غيّر الاسم أو عدّل الصيدلية الموجودة.',
    id_generation_failed: 'تعذر توليد معرف جديد للصيدلية. حاول مرة أخرى.',
    report_not_found: 'البلاغ غير موجود.',
    suggestion_not_found: 'الاقتراح غير موجود.',
    invalid_status: 'الحالة المختارة غير صالحة.',
    invalid_admin_note: 'الملاحظة الإدارية تتجاوز 500 حرف.',
  };

  const state = {
    db: null,
    adminEmail: '',
    datasetLoaded: false,
    pharmacies: [],
    baseById: new Map(),
    overrides: new Map(),
    reports: [],
    suggestions: [],
    reportFilter: 'pending',
    suggestionFilter: 'pending',
    activeTab: 'reports',
    selectedId: null,
    creating: false,
    editorDirty: false,
    busy: false,
    loginBusy: false,
  };

  const dom = {};
  const $ = (id) => document.getElementById(id);
  let toastTimer = null;

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const errorMessage = (error) => String(error?.message || error || '');

  function normalizeText(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}، ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function areaLabel(pharmacy) {
    return pharmacy.area === 'غير مذكور' ? 'طبرق' : pharmacy.area;
  }

  function pharmacyName(id) {
    const base = state.baseById.get(id);
    if (base?.name) return base.name;
    const override = state.overrides.get(id);
    if (override?.patch && typeof override.patch.name === 'string' && override.patch.name.trim()) {
      return override.patch.name.trim();
    }
    return id;
  }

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

  async function callRpc(name, args = {}) {
    if (!state.db) throw new Error('db_unavailable');
    const { data, error } = await state.db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  function inputError(message) {
    const error = new Error(message);
    error.userFacing = true;
    return error;
  }

  function translateServerError(error) {
    const message = errorMessage(error);
    for (const key of Object.keys(SERVER_ERRORS)) {
      if (message.includes(key)) return SERVER_ERRORS[key];
    }
    return '';
  }

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => dom.toast.classList.remove('is-visible'), 4200);
  }

  /* ---------- Sections and auth ---------- */

  function showOnly(section) {
    for (const node of [dom.loadingSection, dom.authSection, dom.deniedSection, dom.dashboardSection]) {
      node.hidden = node !== section;
    }
    dom.logoutButton.hidden = section !== dom.dashboardSection && section !== dom.deniedSection;
  }

  function showLoginError(message) {
    dom.loginError.textContent = message;
    dom.loginError.hidden = false;
  }

  function hideLoginError() {
    dom.loginError.hidden = true;
    dom.loginError.textContent = '';
  }

  function showLogin(message) {
    showOnly(dom.authSection);
    if (message) showLoginError(message);
    else hideLoginError();
  }

  function showDenied(email) {
    dom.deniedEmail.textContent = email || 'غير معروف';
    showOnly(dom.deniedSection);
  }

  function resetDashboardState() {
    state.datasetLoaded = false;
    state.pharmacies = [];
    state.baseById = new Map();
    state.overrides = new Map();
    state.reports = [];
    state.suggestions = [];
    state.reportFilter = 'pending';
    state.suggestionFilter = 'pending';
    state.activeTab = 'reports';
    state.selectedId = null;
    state.creating = false;
    state.editorDirty = false;
    state.busy = false;
    if (dom.reportsFilter) dom.reportsFilter.value = 'pending';
    if (dom.suggestionsFilter) dom.suggestionsFilter.value = 'pending';
    if (dom.pharmacySearch) dom.pharmacySearch.value = '';
    if (dom.reportsList) dom.reportsList.replaceChildren();
    if (dom.suggestionsList) dom.suggestionsList.replaceChildren();
    if (dom.pharmacyResults) dom.pharmacyResults.replaceChildren();
    if (dom.overridesList) dom.overridesList.replaceChildren();
    if (dom.editorForm) dom.editorForm.hidden = true;
    if (dom.editorEmpty) dom.editorEmpty.hidden = false;
    if (dom.editorError) dom.editorError.hidden = true;
    if (dom.editorSuccess) dom.editorSuccess.hidden = true;
  }

  async function logout(message) {
    if (state.db) {
      try {
        await state.db.auth.signOut();
      } catch (error) {
        /* ignore */
      }
    }
    resetDashboardState();
    showLogin(message || '');
  }

  async function handleAdminFailure(error) {
    const message = errorMessage(error);
    if (/admin_required|42501|permission denied/i.test(message)) {
      const email = state.adminEmail;
      await logout('');
      showDenied(email);
      return true;
    }
    if (/jwt|auth session missing|not authenticated|session.*(expired|missing)/i.test(message)) {
      await logout('انتهت الجلسة. سجّل الدخول مرة أخرى.');
      return true;
    }
    return false;
  }

  function setLoginBusy(busy) {
    state.loginBusy = busy;
    dom.loginSubmit.disabled = busy;
    dom.loginSubmit.textContent = busy ? 'جارٍ التحقق...' : 'تسجيل الدخول';
  }

  async function handleLogin(event) {
    event.preventDefault();
    if (state.loginBusy || !state.db) return;
    const email = dom.loginEmail.value.trim();
    const password = dom.loginPassword.value;
    hideLoginError();
    if (!email || !password) {
      showLoginError('أدخل البريد الإلكتروني وكلمة المرور.');
      (email ? dom.loginPassword : dom.loginEmail).focus();
      return;
    }
    setLoginBusy(true);
    try {
      const { data, error } = await state.db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      dom.loginPassword.value = '';
      if (!data?.session) throw new Error('auth_failed');
      setLoginBusy(false);
      await openSession(data.session);
    } catch (error) {
      setLoginBusy(false);
      const message = errorMessage(error);
      if (/invalid_credentials|invalid login credentials/i.test(message)) {
        showLoginError('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      } else if (/email_not_confirmed/i.test(message)) {
        showLoginError('البريد الإلكتروني غير مؤكد. فعّل الحساب من رسالة التأكيد أولًا.');
      } else if (/rate|too many/i.test(message)) {
        showLoginError('محاولات دخول كثيرة. انتظر قليلًا ثم حاول مرة أخرى.');
      } else {
        showLoginError('تعذر تسجيل الدخول الآن. تحقق من الاتصال ثم حاول مرة أخرى.');
      }
    }
  }

  async function openSession(session) {
    state.adminEmail = session?.user?.email || '';
    showOnly(dom.loadingSection);
    try {
      await callRpc('admin_list_overrides');
    } catch (error) {
      if (/admin_required|42501|permission denied/i.test(errorMessage(error))) {
        showDenied(state.adminEmail);
        return;
      }
      showLogin('تعذر التحقق من صلاحية الحساب الآن. حاول مرة أخرى.');
      return;
    }
    showOnly(dom.dashboardSection);
    switchTab('reports');
    await refreshAll();
  }

  /* ---------- Tabs and panel errors ---------- */

  function switchTab(name) {
    state.activeTab = name;
    document.querySelectorAll('.admin-tab').forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
    });
    dom.panelReports.hidden = name !== 'reports';
    dom.panelSuggestions.hidden = name !== 'suggestions';
    dom.panelOverrides.hidden = name !== 'overrides';
    if (name === 'overrides' && !state.datasetLoaded) loadDataset();
  }

  function showPanelError(node, message) {
    node.textContent = message;
    node.hidden = false;
  }

  function hidePanelError(node) {
    node.hidden = true;
    node.textContent = '';
  }

  async function refreshAll() {
    await Promise.allSettled([loadDataset(), loadReports(), loadSuggestions(), loadOverrides()]);
    updateStats();
  }

  /* ---------- Dataset ---------- */

  function isNumeric(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function normalizeBase(base) {
    const source = base && typeof base === 'object' ? base : {};
    return {
      name: source.name || '',
      aliases: Array.isArray(source.aliases) ? source.aliases.slice() : [],
      area: source.area || '',
      address: source.address || '',
      lat: isNumeric(source.lat) ? source.lat : null,
      lng: isNumeric(source.lng) ? source.lng : null,
      phones: (Array.isArray(source.phones) ? source.phones : []).map((phone) => ({
        local: phone.local,
        intl: phone.intl,
        kind: phone.kind,
        whatsapp: Boolean(phone.whatsapp),
      })),
      facebook: source.facebook || null,
      website: source.website || null,
      maps_url: source.maps_url || null,
      google_rating: isNumeric(source.google_rating) ? source.google_rating : null,
      google_reviews: isNumeric(source.google_reviews) ? source.google_reviews : null,
      notes: source.notes || null,
    };
  }

  function mergeOverride(base, override) {
    const merged = { ...normalizeBase(base) };
    if (override?.patch && typeof override.patch === 'object') {
      for (const key of OVERRIDE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(override.patch, key)) {
          const value = override.patch[key];
          merged[key] = value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
        }
      }
    }
    return merged;
  }

  function isAddition(id) {
    if (!id || state.baseById.has(id)) return false;
    const override = state.overrides.get(id);
    if (!override) return false;
    if (override.is_addition === true) return true;
    const patch = override.patch;
    return Boolean(
      patch && typeof patch === 'object' &&
      typeof patch.name === 'string' && patch.name.trim() &&
      typeof patch.area === 'string' && patch.area.trim() &&
      typeof patch.address === 'string' && patch.address.trim(),
    );
  }

  function hasPharmacy(id) {
    return Boolean(id) && (state.baseById.has(id) || isAddition(id));
  }

  function effectiveRecord(id) {
    const base = state.baseById.get(id) || null;
    const override = state.overrides.get(id) || null;
    return {
      id,
      base,
      override,
      merged: mergeOverride(base, override),
      addition: isAddition(id),
    };
  }

  function effectiveList() {
    const additions = [];
    for (const id of state.overrides.keys()) {
      if (isAddition(id)) additions.push(effectiveRecord(id));
    }
    additions.sort((a, b) =>
      new Date(b.override?.updated_at || 0).getTime() - new Date(a.override?.updated_at || 0).getTime());
    return additions.concat(state.pharmacies.map((pharmacy) => effectiveRecord(pharmacy.id)));
  }

  function findDuplicateByName(name, excludeId = null) {
    const target = normalizeText(name);
    if (!target) return null;
    for (const record of effectiveList()) {
      if (excludeId && record.id === excludeId) continue;
      if (normalizeText(record.merged.name) === target) return record;
    }
    return null;
  }

  function sameValue(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function updateStats() {
    dom.statReports.textContent = String(state.reports.filter((item) => item.status === 'pending').length);
    dom.statSuggestions.textContent = String(state.suggestions.filter((item) => item.status === 'pending').length);
    dom.statOverrides.textContent = String(state.overrides.size);
  }

  async function loadDataset(force = false) {
    if (state.datasetLoaded && !force) return true;
    try {
      const response = await fetch('../data/pharmacies.json', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`dataset_http_${response.status}`);
      const data = await response.json();
      const list = Array.isArray(data?.pharmacies) ? data.pharmacies : [];
      state.pharmacies = list;
      state.baseById = new Map(list.map((item) => [item.id, item]));
      state.datasetLoaded = true;
      hidePanelError(dom.overridesError);
      renderPharmacyResults();
      renderOverridesList();
      renderReports();
      renderSuggestions();
      if (state.selectedId) {
        if (!hasPharmacy(state.selectedId)) {
          clearEditor();
        } else if (!state.editorDirty && !state.creating) {
          fillEditor(state.selectedId);
        }
      }
      return true;
    } catch (error) {
      state.datasetLoaded = false;
      showPanelError(dom.overridesError, 'تعذر تحميل بيانات الصيدليات الأساسية. اضغط تحديث لإعادة المحاولة.');
      return false;
    }
  }

  /* ---------- Reports ---------- */

  async function loadReports() {
    try {
      const rows = await callRpc('admin_list_reports', { p_status: null });
      state.reports = Array.isArray(rows) ? rows : [];
      hidePanelError(dom.reportsError);
      renderReports();
      updateStats();
      return true;
    } catch (error) {
      if (await handleAdminFailure(error)) return false;
      showPanelError(dom.reportsError, 'تعذر تحميل البلاغات الآن. حاول مرة أخرى.');
      renderReports();
      return false;
    }
  }

  function statusOptions(map, current) {
    return Object.entries(map)
      .map(([key, label]) => `<option value="${key}"${key === current ? ' selected' : ''}>${label}</option>`)
      .join('');
  }

  function reportItemHTML(report) {
    const id = Number(report.id);
    const status = report.status;
    const facts = [];
    if (report.suggested_value) {
      facts.push(`<div><dt>القيمة المقترحة</dt><dd>${esc(report.suggested_value)}</dd></div>`);
    }
    if (report.details) {
      facts.push(`<div><dt>تفاصيل البلاغ</dt><dd class="admin-pre">${esc(report.details)}</dd></div>`);
    }
    if (report.reviewed_at) {
      facts.push(`<div><dt>آخر مراجعة</dt><dd>${esc(formatDateTime(report.reviewed_at))}</dd></div>`);
    }
    return `<article class="admin-item" data-report-id="${id}">
      <header class="admin-item-head">
        <div class="admin-item-title">
          <h3>${esc(pharmacyName(report.pharmacy_id))}</h3>
          <p class="admin-item-meta">
            <span class="admin-pill admin-pill--${esc(status)}">${esc(REPORT_STATUS[status] || status)}</span>
            <span>${esc(REPORT_REASONS[report.reason] || report.reason)}</span>
            <span>${esc(formatDateTime(report.created_at))}</span>
            <code dir="ltr">${esc(report.pharmacy_id)}</code>
          </p>
        </div>
        <button type="button" class="admin-btn admin-btn--small admin-btn--ghost" data-edit-pharmacy="${esc(report.pharmacy_id)}">فتح في المحرر</button>
      </header>
      ${facts.length ? `<dl class="admin-facts">${facts.join('')}</dl>` : ''}
      <div class="admin-decision">
        <label class="admin-inline-field">
          <span>الحالة</span>
          <select data-status-select>${statusOptions(REPORT_STATUS, status)}</select>
        </label>
        <label class="admin-inline-field admin-inline-field--grow">
          <span>ملاحظة إدارية</span>
          <input type="text" data-note-input maxlength="500" value="${esc(report.admin_note || '')}" placeholder="ملاحظة اختيارية لا تظهر للزوار">
        </label>
        <button type="button" class="admin-btn admin-btn--primary admin-btn--small" data-save-report="${id}">حفظ المراجعة</button>
      </div>
    </article>`;
  }

  function renderReports() {
    if (!dom.reportsList) return;
    const list = state.reportFilter === 'all'
      ? state.reports
      : state.reports.filter((item) => item.status === state.reportFilter);
    if (!list.length) {
      dom.reportsList.innerHTML = '<p class="admin-empty">لا توجد بلاغات في هذه الحالة.</p>';
      return;
    }
    dom.reportsList.innerHTML = list.map(reportItemHTML).join('');
  }

  async function saveReport(button) {
    if (state.busy) return;
    const item = button.closest('.admin-item');
    if (!item) return;
    const reportId = Number(button.getAttribute('data-save-report'));
    const status = item.querySelector('[data-status-select]')?.value || '';
    const note = item.querySelector('[data-note-input]')?.value.trim() || null;
    if (!Object.prototype.hasOwnProperty.call(REPORT_STATUS, status)) {
      showPanelError(dom.reportsError, 'اختر حالة صالحة للبلاغ.');
      return;
    }
    state.busy = true;
    button.disabled = true;
    button.textContent = 'جارٍ الحفظ...';
    hidePanelError(dom.reportsError);
    try {
      await callRpc('admin_update_report', {
        p_report_id: reportId,
        p_status: status,
        p_admin_note: note,
      });
      state.busy = false;
      showToast('تم تحديث حالة البلاغ.');
      await loadReports();
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showPanelError(dom.reportsError, translateServerError(error) || 'تعذر تحديث البلاغ. حاول مرة أخرى.');
      }
    } finally {
      button.disabled = false;
      button.textContent = 'حفظ المراجعة';
    }
  }

  /* ---------- Suggestions ---------- */

  async function loadSuggestions() {
    try {
      const rows = await callRpc('admin_list_suggestions', { p_status: null });
      state.suggestions = Array.isArray(rows) ? rows : [];
      hidePanelError(dom.suggestionsError);
      renderSuggestions();
      updateStats();
      return true;
    } catch (error) {
      if (await handleAdminFailure(error)) return false;
      showPanelError(dom.suggestionsError, 'تعذر تحميل الاقتراحات الآن. حاول مرة أخرى.');
      renderSuggestions();
      return false;
    }
  }

  function suggestionItemHTML(suggestion) {
    const id = Number(suggestion.id);
    const status = suggestion.status;
    const facts = [];
    if (suggestion.area) facts.push(`<div><dt>المنطقة</dt><dd>${esc(suggestion.area)}</dd></div>`);
    if (suggestion.address) facts.push(`<div><dt>العنوان</dt><dd>${esc(suggestion.address)}</dd></div>`);
    if (suggestion.phone) facts.push(`<div><dt>الهاتف المقترح</dt><dd><bdi dir="ltr">${esc(suggestion.phone)}</bdi></dd></div>`);
    if (suggestion.notes) facts.push(`<div><dt>ملاحظات الزائر</dt><dd class="admin-pre">${esc(suggestion.notes)}</dd></div>`);
    if (suggestion.reviewed_at) {
      facts.push(`<div><dt>آخر مراجعة</dt><dd>${esc(formatDateTime(suggestion.reviewed_at))}</dd></div>`);
    }
    return `<article class="admin-item" data-suggestion-id="${id}">
      <header class="admin-item-head">
        <div class="admin-item-title">
          <h3>${esc(suggestion.name)}</h3>
          <p class="admin-item-meta">
            <span class="admin-pill admin-pill--${esc(status)}">${esc(SUGGESTION_STATUS[status] || status)}</span>
            <span>${esc(formatDateTime(suggestion.created_at))}</span>
            <code dir="ltr">#${id}</code>
          </p>
        </div>
      </header>
      ${facts.length ? `<dl class="admin-facts">${facts.join('')}</dl>` : ''}
      <div class="admin-decision">
        <label class="admin-inline-field">
          <span>الحالة</span>
          <select data-status-select>${statusOptions(SUGGESTION_STATUS, status)}</select>
        </label>
        <label class="admin-inline-field admin-inline-field--grow">
          <span>ملاحظة إدارية</span>
          <input type="text" data-note-input maxlength="500" value="${esc(suggestion.admin_note || '')}" placeholder="ملاحظة اختيارية لا تظهر للزوار">
        </label>
        <button type="button" class="admin-btn admin-btn--primary admin-btn--small" data-save-suggestion="${id}">حفظ المراجعة</button>
      </div>
    </article>`;
  }

  function renderSuggestions() {
    if (!dom.suggestionsList) return;
    const list = state.suggestionFilter === 'all'
      ? state.suggestions
      : state.suggestions.filter((item) => item.status === state.suggestionFilter);
    if (!list.length) {
      dom.suggestionsList.innerHTML = '<p class="admin-empty">لا توجد اقتراحات في هذه الحالة.</p>';
      return;
    }
    dom.suggestionsList.innerHTML = list.map(suggestionItemHTML).join('');
  }

  async function saveSuggestion(button) {
    if (state.busy) return;
    const item = button.closest('.admin-item');
    if (!item) return;
    const suggestionId = Number(button.getAttribute('data-save-suggestion'));
    const status = item.querySelector('[data-status-select]')?.value || '';
    const note = item.querySelector('[data-note-input]')?.value.trim() || null;
    if (!Object.prototype.hasOwnProperty.call(SUGGESTION_STATUS, status)) {
      showPanelError(dom.suggestionsError, 'اختر حالة صالحة للاقتراح.');
      return;
    }
    state.busy = true;
    button.disabled = true;
    button.textContent = 'جارٍ الحفظ...';
    hidePanelError(dom.suggestionsError);
    try {
      await callRpc('admin_update_suggestion', {
        p_suggestion_id: suggestionId,
        p_status: status,
        p_admin_note: note,
      });
      state.busy = false;
      showToast('تم تحديث حالة الاقتراح.');
      await loadSuggestions();
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showPanelError(dom.suggestionsError, translateServerError(error) || 'تعذر تحديث الاقتراح. حاول مرة أخرى.');
      }
    } finally {
      button.disabled = false;
      button.textContent = 'حفظ المراجعة';
    }
  }

  /* ---------- Overrides list and picker ---------- */

  async function loadOverrides() {
    try {
      const rows = await callRpc('admin_list_overrides');
      const map = new Map();
      for (const row of (Array.isArray(rows) ? rows : [])) {
        if (row?.pharmacy_id) map.set(row.pharmacy_id, row);
      }
      state.overrides = map;
      hidePanelError(dom.overridesError);
      renderOverridesList();
      renderPharmacyResults();
      updateStats();
      if (state.selectedId && !hasPharmacy(state.selectedId)) {
        clearEditor();
      } else if (state.selectedId && !state.editorDirty && !state.creating) {
        fillEditor(state.selectedId);
      }
      return true;
    } catch (error) {
      if (await handleAdminFailure(error)) return false;
      showPanelError(dom.overridesError, 'تعذر تحميل التعديلات المحفوظة الآن. حاول مرة أخرى.');
      renderOverridesList();
      return false;
    }
  }

  function renderOverridesList() {
    if (!dom.overridesList) return;
    const rows = Array.from(state.overrides.values())
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    dom.overridesEmpty.hidden = rows.length > 0;
    dom.overridesList.innerHTML = rows.map((override) => {
      const id = override.pharmacy_id;
      const addition = isAddition(id);
      const record = effectiveRecord(id);
      const name = pharmacyName(id);
      const keys = override.patch && typeof override.patch === 'object' ? Object.keys(override.patch) : [];
      const fieldsText = addition
        ? `المنطقة: ${record.merged.area || 'غير مذكورة'} · العنوان: ${record.merged.address || 'غير مذكور'}`
        : (keys.length
          ? keys.map((key) => FIELD_LABELS[key] || key).join('، ')
          : 'إخفاء فقط دون تعديل الحقول');
      let pill;
      if (addition) {
        pill = override.hidden
          ? '<span class="admin-pill admin-pill--addition">مضافة ومخفية من الدليل</span>'
          : '<span class="admin-pill admin-pill--addition">صيدلية مضافة</span>';
      } else if (override.hidden) {
        pill = '<span class="admin-pill admin-pill--hidden">مخفية من الدليل</span>';
      } else {
        pill = '<span class="admin-pill admin-pill--override">ظاهرة بتعديل</span>';
      }
      const actions = addition
        ? `<button type="button" class="admin-btn admin-btn--small admin-btn--ghost" data-edit-override="${esc(id)}">تحرير</button>
           <button type="button" class="admin-btn admin-btn--small admin-btn--danger-ghost" data-revert-override="${esc(id)}">حذف الإضافة</button>`
        : `<button type="button" class="admin-btn admin-btn--small admin-btn--ghost" data-edit-override="${esc(id)}">تحرير</button>
           <button type="button" class="admin-btn admin-btn--small admin-btn--danger-ghost" data-revert-override="${esc(id)}">إزالة التعديل</button>`;
      return `<article class="admin-override-item${addition ? ' admin-override-item--addition' : ''}" data-override-id="${esc(id)}">
        <div>
          <h4>${esc(name)}</h4>
          <p class="admin-item-meta">
            ${pill}
            <span>${esc(formatDateTime(override.updated_at))}</span>
            <code dir="ltr">${esc(id)}</code>
          </p>
          <p class="admin-override-fields">${addition ? 'بيانات السجل: ' : 'الحقول المعدّلة: '}${esc(fieldsText)}</p>
        </div>
        <div class="admin-override-actions">
          ${actions}
        </div>
      </article>`;
    }).join('');
  }

  function renderPharmacyResults() {
    if (!dom.pharmacyResults) return;
    if (!state.datasetLoaded) {
      dom.pharmacyResultsSummary.textContent = 'جارٍ تحميل بيانات الصيدليات...';
      dom.pharmacyResults.innerHTML = '';
      return;
    }
    const query = normalizeText(state.searchQuery);
    const records = effectiveList();
    const filtered = query
      ? records.filter((record) => {
        const p = record.merged;
        return normalizeText([
          record.id,
          p.name,
          ...(Array.isArray(p.aliases) ? p.aliases : []),
          p.area,
          p.address,
          ...(Array.isArray(p.phones) ? p.phones.map((phone) => `${phone.local} ${phone.intl}`) : []),
        ].join(' ')).includes(query);
      })
      : records;
    const shown = filtered.slice(0, 80);
    dom.pharmacyResultsSummary.textContent = query
      ? `عرض ${shown.length} من ${filtered.length} نتيجة`
      : `عرض ${shown.length} من ${filtered.length} صيدلية`;
    if (!shown.length) {
      dom.pharmacyResults.innerHTML = '<p class="admin-empty">لا توجد صيدليات مطابقة للبحث.</p>';
      return;
    }
    dom.pharmacyResults.innerHTML = shown.map((record) => {
      const p = record.merged;
      const override = record.override;
      const phone = Array.isArray(p.phones) && p.phones[0] ? p.phones[0].local : '';
      const selected = record.id === state.selectedId ? ' is-selected' : '';
      let flag = '';
      if (record.addition) {
        flag = `<span class="admin-pick-flag admin-pick-flag--addition">${override?.hidden ? 'مضافة ومخفية' : 'مضافة'}</span>`;
      } else if (override) {
        flag = `<span class="admin-pick-flag">${override.hidden ? 'مخفية' : 'معدّلة'}</span>`;
      }
      return `<button type="button" class="admin-pick${selected}" data-pick-id="${esc(record.id)}">
        <span class="admin-pick-name">${esc(p.name || record.id)}</span>
        <span class="admin-pick-meta">${esc(areaLabel(p))}${phone ? ` · <bdi dir="ltr">${esc(phone)}</bdi>` : ''}</span>
        ${flag}
      </button>`;
    }).join('');
  }

  /* ---------- Editor ---------- */

  function hideEditorMessages() {
    dom.editorError.hidden = true;
    dom.editorError.textContent = '';
    dom.editorSuccess.hidden = true;
    dom.editorSuccess.textContent = '';
  }

  function showEditorError(message) {
    hideEditorMessages();
    dom.editorError.textContent = message;
    dom.editorError.hidden = false;
  }

  function showEditorSuccess(message) {
    hideEditorMessages();
    dom.editorSuccess.textContent = message;
    dom.editorSuccess.hidden = false;
  }

  function editorSaveText() {
    return state.creating ? 'إضافة الصيدلية' : 'حفظ التعديل';
  }

  function clearEditor() {
    state.selectedId = null;
    state.creating = false;
    state.editorDirty = false;
    dom.editorForm.hidden = true;
    dom.editorEmpty.hidden = false;
    hideEditorMessages();
    if (dom.editorSave) {
      dom.editorSave.textContent = editorSaveText();
      dom.editorReset.textContent = 'إلغاء التغييرات';
    }
  }

  function resetEditorFields() {
    dom.fieldName.value = '';
    dom.fieldArea.value = '';
    dom.fieldAddress.value = '';
    dom.fieldAliases.value = '';
    dom.fieldPhones.value = '';
    dom.fieldLat.value = '';
    dom.fieldLng.value = '';
    dom.fieldFacebook.value = '';
    dom.fieldWebsite.value = '';
    dom.fieldMapsUrl.value = '';
    dom.fieldGoogleRating.value = '';
    dom.fieldGoogleReviews.value = '';
    dom.fieldNotes.value = '';
    dom.fieldHidden.checked = false;
  }

  function fillEditor(id) {
    const record = effectiveRecord(id);
    if (!record.base && !record.addition) {
      clearEditor();
      return;
    }
    state.creating = false;
    state.selectedId = id;
    const { base, override, merged: effective, addition } = record;
    const phones = Array.isArray(effective.phones) ? effective.phones : [];
    const aliases = Array.isArray(effective.aliases) ? effective.aliases : [];

    dom.editorEmpty.hidden = true;
    dom.editorForm.hidden = false;
    dom.editorKicker.textContent = addition ? 'إضافة صيدلية جديدة' : 'بطاقة الصيدلية';
    dom.editorTitle.textContent = effective.name || base?.name || id;
    dom.editorId.textContent = id;
    dom.editorIdRow.hidden = false;

    const stamp = formatDateTime(override?.updated_at);
    if (addition) {
      dom.editorStatus.textContent = override?.hidden
        ? `صيدلية مضافة · مخفية من الدليل${stamp ? ` · ${stamp}` : ''}`
        : `صيدلية مضافة${stamp ? ` · ${stamp}` : ''}`;
      dom.editorStatus.className = 'admin-pill admin-pill--addition';
    } else if (override) {
      dom.editorStatus.textContent = override.hidden
        ? `تعديل نشط · مخفية من الدليل · ${stamp}`
        : `تعديل نشط · ${stamp}`;
      dom.editorStatus.className = `admin-pill ${override.hidden ? 'admin-pill--hidden' : 'admin-pill--override'}`;
    } else {
      dom.editorStatus.textContent = 'القيم الأساسية دون تعديل';
      dom.editorStatus.className = 'admin-pill admin-pill--base';
    }

    dom.fieldName.value = effective.name || '';
    dom.fieldArea.value = effective.area || '';
    dom.fieldAddress.value = effective.address || '';
    dom.fieldAliases.value = aliases.join('\n');
    dom.fieldPhones.value = phones.map((phone) => phone.local).filter(Boolean).join('\n');
    dom.fieldLat.value = isNumeric(effective.lat) ? String(effective.lat) : '';
    dom.fieldLng.value = isNumeric(effective.lng) ? String(effective.lng) : '';
    dom.fieldFacebook.value = effective.facebook || '';
    dom.fieldWebsite.value = effective.website || '';
    dom.fieldMapsUrl.value = effective.maps_url || '';
    dom.fieldGoogleRating.value = isNumeric(effective.google_rating) ? String(effective.google_rating) : '';
    dom.fieldGoogleReviews.value = isNumeric(effective.google_reviews) ? String(effective.google_reviews) : '';
    dom.fieldNotes.value = effective.notes || '';
    dom.fieldHidden.checked = Boolean(override?.hidden);
    dom.editorRevert.hidden = !override;
    dom.editorRevert.textContent = addition ? 'حذف الإضافة' : 'إزالة التعديل';
    dom.editorSave.textContent = editorSaveText();
    dom.editorReset.textContent = 'إلغاء التغييرات';
    state.editorDirty = false;
    hideEditorMessages();
  }

  function startCreate() {
    if (state.busy) return;
    if (state.editorDirty && !window.confirm('لديك تغييرات غير محفوظة في المحرر. هل تريد تجاهلها وبدء إضافة صيدلية جديدة؟')) {
      return;
    }
    switchTab('overrides');
    state.creating = true;
    state.selectedId = null;
    state.editorDirty = false;
    dom.editorEmpty.hidden = true;
    dom.editorForm.hidden = false;
    dom.editorKicker.textContent = 'إضافة صيدلية جديدة';
    dom.editorTitle.textContent = 'صيدلية جديدة';
    dom.editorIdRow.hidden = true;
    dom.editorStatus.textContent = 'إضافة جديدة لم تُحفظ بعد';
    dom.editorStatus.className = 'admin-pill admin-pill--addition';
    resetEditorFields();
    dom.editorRevert.hidden = true;
    dom.editorSave.textContent = editorSaveText();
    dom.editorReset.textContent = 'إلغاء الإضافة';
    hideEditorMessages();
    renderPharmacyResults();
    dom.fieldName.focus();
    if (window.matchMedia('(max-width: 960px)').matches) {
      dom.editorForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function selectPharmacy(id) {
    if (!hasPharmacy(id)) return;
    state.selectedId = id;
    fillEditor(id);
    renderPharmacyResults();
    if (window.matchMedia('(max-width: 960px)').matches) {
      dom.editorForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function requestSelectPharmacy(id) {
    if (id === state.selectedId && !state.creating) return;
    if (state.editorDirty && !window.confirm('لديك تغييرات غير محفوظة في المحرر. هل تريد تجاهلها واختيار صيدلية أخرى؟')) {
      return;
    }
    selectPharmacy(id);
  }

  async function openEditorFor(pharmacyId) {
    if (!state.datasetLoaded) await loadDataset();
    if (!hasPharmacy(pharmacyId)) {
      switchTab('overrides');
      showPanelError(dom.overridesError, 'تعذر العثور على هذه الصيدلية في البيانات الحالية.');
      return;
    }
    switchTab('overrides');
    const name = pharmacyName(pharmacyId);
    dom.pharmacySearch.value = name;
    state.searchQuery = name;
    renderPharmacyResults();
    requestSelectPharmacy(pharmacyId);
  }

  function readUrlField(element, label, maxLength) {
    const raw = element.value.trim();
    if (!raw) return null;
    if (raw.length > maxLength) throw inputError(`${label}: الرابط أطول من الحد المسموح.`);
    if (/\s/.test(raw)) throw inputError(`${label}: الرابط يحتوي على فراغات.`);
    let parsed;
    try {
      parsed = new URL(raw);
    } catch (error) {
      throw inputError(`${label}: أدخل رابطًا صحيحًا يبدأ بـ https:// أو http://.`);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw inputError(`${label}: أدخل رابطًا يبدأ بـ https:// أو http://.`);
    }
    return raw;
  }

  function readEditor() {
    const name = dom.fieldName.value.trim();
    if (name.length < 2 || name.length > 160) {
      throw inputError('اسم الصيدلية يجب أن يكون بين حرفين و160 حرفًا.');
    }
    const area = dom.fieldArea.value.trim();
    if (area.length < 1 || area.length > 80) {
      throw inputError('أدخل المنطقة (80 حرفًا كحد أقصى).');
    }
    const address = dom.fieldAddress.value.trim();
    if (address.length < 1 || address.length > 300) {
      throw inputError('أدخل العنوان (300 حرف كحد أقصى).');
    }

    const aliases = [];
    const seenAliases = new Set();
    for (const piece of dom.fieldAliases.value.split(/[\n,،]+/)) {
      const alias = piece.trim();
      if (!alias) continue;
      if (alias.length > 120) throw inputError('طول الاسم البديل يتجاوز 120 حرفًا.');
      if (!seenAliases.has(alias)) {
        seenAliases.add(alias);
        aliases.push(alias);
      }
    }
    if (aliases.length > 12) throw inputError('الحد الأقصى 12 اسمًا بديلًا.');

    const latRaw = dom.fieldLat.value.trim();
    const lngRaw = dom.fieldLng.value.trim();
    let lat = null;
    let lng = null;
    if (latRaw || lngRaw) {
      if (!latRaw || !lngRaw) throw inputError('أدخل خط العرض وخط الطول معًا أو اتركهما فارغين.');
      const decimal = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;
      if (!decimal.test(latRaw) || !decimal.test(lngRaw)) {
        throw inputError('صيغة الإحداثيات غير صحيحة. استخدم أرقامًا عشرية مثل 32.0908.');
      }
      lat = Number(latRaw);
      lng = Number(lngRaw);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw inputError('خط العرض يجب أن يكون بين -90 و90.');
      if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw inputError('خط الطول يجب أن يكون بين -180 و180.');
    }

    const phones = [];
    const seenPhones = new Set();
    const phoneLines = dom.fieldPhones.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (phoneLines.length > 10) throw inputError('الحد الأقصى 10 أرقام هاتف للصيدلية.');
    for (const raw of phoneLines) {
      if (/[^\d\s+\-()]/.test(raw)) throw inputError(`رقم الهاتف «${raw}» يحتوي على رموز غير مسموحة.`);
      let digits = raw.replace(/\D/g, '');
      if (digits.startsWith('218')) digits = `0${digits.slice(3)}`;
      else if (digits.length === 9 && digits.startsWith('9')) digits = `0${digits}`;
      if (!/^0\d{8,9}$/.test(digits)) throw inputError(`رقم الهاتف «${raw}» غير صالح. اكتبه مثل 09xxxxxxxx.`);
      if (seenPhones.has(digits)) continue;
      seenPhones.add(digits);
      const kind = /^09[1-6]/.test(digits) ? 'mobile' : 'landline';
      phones.push({
        local: digits,
        intl: `+218${digits.slice(1)}`,
        kind,
        whatsapp: kind === 'mobile',
      });
    }

    const facebook = readUrlField(dom.fieldFacebook, 'رابط فيسبوك', 500);
    const website = readUrlField(dom.fieldWebsite, 'رابط الموقع الإلكتروني', 500);
    const mapsUrl = readUrlField(dom.fieldMapsUrl, 'رابط الخريطة', 600);

    const ratingRaw = dom.fieldGoogleRating.value.trim().replace('٫', '.');
    let googleRating = null;
    if (ratingRaw) {
      if (!/^\d+(?:\.\d+)?$/.test(ratingRaw)) throw inputError('تقييم جوجل يجب أن يكون رقمًا بين 1 و5.');
      googleRating = Number(ratingRaw);
      if (!(googleRating >= 1 && googleRating <= 5)) throw inputError('تقييم جوجل يجب أن يكون بين 1 و5.');
    }

    const reviewsRaw = dom.fieldGoogleReviews.value.trim();
    let googleReviews = null;
    if (reviewsRaw) {
      if (!/^\d+$/.test(reviewsRaw)) throw inputError('عدد مراجعات جوجل يجب أن يكون عددًا صحيحًا غير سالب.');
      googleReviews = Number(reviewsRaw);
      if (googleReviews > 1000000) throw inputError('عدد مراجعات جوجل أكبر من الحد المسموح.');
    }

    const notes = dom.fieldNotes.value.trim();
    if (notes.length > 2000) throw inputError('الملاحظات تتجاوز 2000 حرف.');

    return {
      name,
      aliases,
      area,
      address,
      lat,
      lng,
      phones,
      facebook,
      website,
      maps_url: mapsUrl,
      google_rating: googleRating,
      google_reviews: googleReviews,
      notes: notes || null,
      hidden: dom.fieldHidden.checked,
    };
  }

  function setEditorBusy(busy) {
    state.busy = busy;
    dom.editorSave.disabled = busy;
    dom.editorReset.disabled = busy;
    dom.editorRevert.disabled = busy;
    dom.addPharmacyButton.disabled = busy;
    dom.editorSave.textContent = busy ? 'جارٍ المعالجة...' : editorSaveText();
  }

  async function revertSelected(message) {
    if (!state.selectedId || state.busy) return;
    const id = state.selectedId;
    if (!state.overrides.has(id)) return;
    const wasAddition = isAddition(id);
    const removedMessage = wasAddition
      ? 'حُذفت الصيدلية المضافة من الدليل.'
      : 'أُزيل التعديل وعادت القيم الأساسية.';
    setEditorBusy(true);
    hideEditorMessages();
    try {
      const reverted = await callRpc('admin_revert_pharmacy_override', { p_pharmacy_id: id });
      state.busy = false;
      state.editorDirty = false;
      const refreshed = await loadOverrides();
      if (reverted === false) {
        showToast(wasAddition ? 'لم تكن الصيدلية المضافة محفوظة.' : 'لم يكن هناك تعديل محفوظ لهذه الصيدلية.');
      } else {
        showToast(removedMessage);
      }
      if (refreshed) {
        if (wasAddition) {
          if (state.selectedId === id) clearEditor();
          renderPharmacyResults();
        } else if (reverted !== false) {
          showEditorSuccess(message || removedMessage);
        }
      } else {
        showEditorError('أُزيل السجل، لكن تعذر تحديث القائمة. اضغط تحديث.');
      }
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showEditorError(translateServerError(error) || 'تعذر إزالة التعديل. حاول مرة أخرى.');
      }
    } finally {
      setEditorBusy(false);
    }
  }

  function candidatePatch(candidate) {
    const patch = {};
    for (const key of OVERRIDE_KEYS) patch[key] = candidate[key];
    return patch;
  }

  function duplicateMessage(dup) {
    return `توجد صيدلية أخرى بالاسم نفسه: «${dup.merged.name}» (${dup.id}). تحقق من الدليل قبل الإضافة.`;
  }

  async function handleCreate(candidate) {
    const dup = findDuplicateByName(candidate.name);
    if (dup) {
      showEditorError(duplicateMessage(dup));
      return;
    }
    const patch = candidatePatch(candidate);
    setEditorBusy(true);
    try {
      const rows = await callRpc('admin_create_pharmacy', {
        p_patch: patch,
        p_hidden: candidate.hidden,
      });
      const created = Array.isArray(rows) ? rows[0] : rows;
      const newId = created?.pharmacy_id || null;
      state.busy = false;
      state.creating = false;
      state.editorDirty = false;
      const refreshed = newId ? await loadOverrides() : false;
      if (newId && !refreshed) {
        state.overrides.set(newId, created);
        renderOverridesList();
        updateStats();
      }
      if (newId) selectPharmacy(newId);
      showToast('أُضيفت الصيدلية الجديدة إلى الدليل.');
      if (newId && refreshed) {
        showEditorSuccess('أُضيفت الصيدلية. تظهر للزوار في الموقع العام عند تحديث الصفحة.');
      } else if (newId) {
        showEditorSuccess('أُضيفت الصيدلية، لكن تعذر تحديث القائمة. اضغط تحديث.');
      } else {
        showEditorError('أُضيفت الصيدلية، لكن تعذر تحديد معرفها. اضغط تحديث.');
      }
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showEditorError(translateServerError(error) || 'تعذر إضافة الصيدلية. حاول مرة أخرى.');
      }
    } finally {
      setEditorBusy(false);
    }
  }

  async function handleSave(event) {
    event.preventDefault();
    if (state.busy) return;
    if (!state.creating && !state.selectedId) return;
    hideEditorMessages();

    let candidate;
    try {
      candidate = readEditor();
    } catch (error) {
      if (error.userFacing) showEditorError(error.message);
      else showEditorError('تعذر قراءة النموذج. حاول مرة أخرى.');
      return;
    }

    if (state.creating) {
      await handleCreate(candidate);
      return;
    }

    const id = state.selectedId;
    const record = effectiveRecord(id);
    if (!record.base && !record.addition) return;

    if (record.addition) {
      const dup = findDuplicateByName(candidate.name, id);
      if (dup) {
        showEditorError(duplicateMessage(dup));
        return;
      }
      const before = record.override || null;
      const hidden = candidate.hidden;
      if (before && !state.editorDirty && before.hidden === hidden) {
        showEditorSuccess('لا توجد تغييرات جديدة لحفظها.');
        return;
      }
      const patch = candidatePatch(candidate);
      setEditorBusy(true);
      try {
        await callRpc('admin_upsert_pharmacy_override', {
          p_pharmacy_id: id,
          p_patch: patch,
          p_hidden: hidden,
        });
        state.busy = false;
        state.editorDirty = false;
        const refreshed = await loadOverrides();
        showToast('تم حفظ بيانات الصيدلية المضافة.');
        if (refreshed) {
          showEditorSuccess('تم حفظ البيانات. تظهر التحديثات للزوار في الموقع العام عند تحديث الصفحة.');
        } else {
          showEditorError('حُفظت البيانات، لكن تعذر تحديث القائمة. اضغط تحديث.');
        }
      } catch (error) {
        state.busy = false;
        if (!(await handleAdminFailure(error))) {
          showEditorError(translateServerError(error) || 'تعذر حفظ البيانات. حاول مرة أخرى.');
        }
      } finally {
        setEditorBusy(false);
      }
      return;
    }

    const base = record.base;
    const baseNorm = normalizeBase(base);
    const patch = {};
    for (const key of OVERRIDE_KEYS) {
      if (!sameValue(candidate[key], baseNorm[key])) patch[key] = candidate[key];
    }
    const hidden = candidate.hidden;
    const before = record.override || null;
    const hasPatch = Object.keys(patch).length > 0;

    if (!hasPatch && !hidden) {
      if (before) {
        await revertSelected('لا توجد تغييرات عن القيم الأساسية، فأُزيل التعديل السابق.');
      } else {
        showEditorError('لا توجد تغييرات عن البيانات الأساسية لحفظها.');
      }
      return;
    }

    setEditorBusy(true);
    try {
      await callRpc('admin_upsert_pharmacy_override', {
        p_pharmacy_id: id,
        p_patch: patch,
        p_hidden: hidden,
      });
      state.busy = false;
      state.editorDirty = false;
      const refreshed = await loadOverrides();
      showToast('تم حفظ تعديل الصيدلية.');
      if (refreshed) {
        showEditorSuccess('تم حفظ التعديل. يظهر للزوار في الموقع العام عند تحديث الصفحة.');
      } else {
        showEditorError('حُفظ التعديل، لكن تعذر تحديث القائمة. اضغط تحديث.');
      }
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showEditorError(translateServerError(error) || 'تعذر حفظ التعديل. حاول مرة أخرى.');
      }
    } finally {
      setEditorBusy(false);
    }
  }

  async function handleRevertButton() {
    if (!state.selectedId || state.busy) return;
    if (!state.overrides.has(state.selectedId)) return;
    const addition = isAddition(state.selectedId);
    const question = addition
      ? 'حذف هذه الصيدلية المضافة من الدليل نهائيًا؟'
      : 'إزالة جميع التعديلات على هذه الصيدلية والعودة إلى البيانات الأساسية؟';
    if (!window.confirm(question)) return;
    await revertSelected();
  }

  async function revertOverrideById(id) {
    if (!id || state.busy) return;
    const addition = isAddition(id);
    const question = addition
      ? `حذف الصيدلية المضافة «${pharmacyName(id)}» نهائيًا من الدليل؟`
      : `إزالة جميع التعديلات المحفوظة على «${pharmacyName(id)}» والعودة إلى البيانات الأساسية؟`;
    if (!window.confirm(question)) return;
    state.busy = true;
    hidePanelError(dom.overridesError);
    try {
      await callRpc('admin_revert_pharmacy_override', { p_pharmacy_id: id });
      if (id === state.selectedId) state.editorDirty = false;
      state.busy = false;
      const refreshed = await loadOverrides();
      const done = addition ? 'حُذفت الصيدلية المضافة من الدليل.' : 'أُزيل التعديل وعادت القيم الأساسية.';
      showToast(done);
      if (refreshed && id === state.selectedId) {
        if (addition) clearEditor();
        else showEditorSuccess(done);
      }
    } catch (error) {
      state.busy = false;
      if (!(await handleAdminFailure(error))) {
        showPanelError(dom.overridesError, translateServerError(error) || 'تعذر إزالة التعديل. حاول مرة أخرى.');
      }
    }
  }

  async function refreshOverridesPanel() {
    hidePanelError(dom.overridesError);
    await loadDataset(true);
    await loadOverrides();
  }

  /* ---------- Events ---------- */

  function bindEvents() {
    dom.loginForm.addEventListener('submit', handleLogin);
    dom.loginForm.addEventListener('input', hideLoginError);
    dom.logoutButton.addEventListener('click', () => logout(''));
    dom.deniedLogout.addEventListener('click', () => logout(''));

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    dom.reportsFilter.addEventListener('change', () => {
      state.reportFilter = dom.reportsFilter.value;
      renderReports();
    });
    dom.suggestionsFilter.addEventListener('change', () => {
      state.suggestionFilter = dom.suggestionsFilter.value;
      renderSuggestions();
    });
    dom.reportsRefresh.addEventListener('click', async () => {
      hidePanelError(dom.reportsError);
      await loadReports();
    });
    dom.suggestionsRefresh.addEventListener('click', async () => {
      hidePanelError(dom.suggestionsError);
      await loadSuggestions();
    });
    dom.overridesRefresh.addEventListener('click', refreshOverridesPanel);
    dom.addPharmacyButton.addEventListener('click', startCreate);

    dom.reportsList.addEventListener('click', (event) => {
      const save = event.target.closest('[data-save-report]');
      if (save) {
        saveReport(save);
        return;
      }
      const edit = event.target.closest('[data-edit-pharmacy]');
      if (edit) openEditorFor(edit.getAttribute('data-edit-pharmacy'));
    });

    dom.suggestionsList.addEventListener('click', (event) => {
      const save = event.target.closest('[data-save-suggestion]');
      if (save) saveSuggestion(save);
    });

    dom.pharmacyResults.addEventListener('click', (event) => {
      const pick = event.target.closest('[data-pick-id]');
      if (pick) requestSelectPharmacy(pick.getAttribute('data-pick-id'));
    });

    dom.pharmacySearch.addEventListener('input', () => {
      state.searchQuery = dom.pharmacySearch.value;
      renderPharmacyResults();
    });

    dom.overridesList.addEventListener('click', (event) => {
      const edit = event.target.closest('[data-edit-override]');
      if (edit) openEditorFor(edit.getAttribute('data-edit-override'));
      const revert = event.target.closest('[data-revert-override]');
      if (revert) revertOverrideById(revert.getAttribute('data-revert-override'));
    });

    dom.editorForm.addEventListener('submit', handleSave);
    dom.editorForm.addEventListener('input', () => {
      if (state.selectedId || state.creating) state.editorDirty = true;
      hideEditorMessages();
    });
    dom.editorReset.addEventListener('click', () => {
      if (state.busy) return;
      if (state.creating) {
        if (state.editorDirty && !window.confirm('إلغاء إضافة الصيدلية الجديدة؟')) return;
        clearEditor();
        renderPharmacyResults();
        return;
      }
      if (!state.selectedId) return;
      if (state.editorDirty && !window.confirm('إلغاء التغييرات غير المحفوظة واستعادة القيم المحفوظة؟')) return;
      fillEditor(state.selectedId);
    });
    dom.editorRevert.addEventListener('click', handleRevertButton);
  }

  function bindDom() {
    dom.loadingSection = $('loading-section');
    dom.authSection = $('auth-section');
    dom.deniedSection = $('denied-section');
    dom.dashboardSection = $('dashboard-section');
    dom.loginForm = $('login-form');
    dom.loginEmail = $('login-email');
    dom.loginPassword = $('login-password');
    dom.loginError = $('login-error');
    dom.loginSubmit = $('login-submit');
    dom.logoutButton = $('logout-button');
    dom.deniedEmail = $('denied-email');
    dom.deniedLogout = $('denied-logout');
    dom.statReports = $('stat-reports');
    dom.statSuggestions = $('stat-suggestions');
    dom.statOverrides = $('stat-overrides');
    dom.panelReports = $('panel-reports');
    dom.panelSuggestions = $('panel-suggestions');
    dom.panelOverrides = $('panel-overrides');
    dom.reportsFilter = $('reports-filter');
    dom.reportsRefresh = $('reports-refresh');
    dom.reportsList = $('reports-list');
    dom.reportsError = $('reports-error');
    dom.suggestionsFilter = $('suggestions-filter');
    dom.suggestionsRefresh = $('suggestions-refresh');
    dom.suggestionsList = $('suggestions-list');
    dom.suggestionsError = $('suggestions-error');
    dom.overridesRefresh = $('overrides-refresh');
    dom.addPharmacyButton = $('add-pharmacy-button');
    dom.overridesError = $('overrides-error');
    dom.pharmacySearch = $('pharmacy-search');
    dom.pharmacyResultsSummary = $('pharmacy-results-summary');
    dom.pharmacyResults = $('pharmacy-results');
    dom.editorEmpty = $('editor-empty');
    dom.editorForm = $('editor-form');
    dom.editorKicker = $('editor-kicker');
    dom.editorTitle = $('editor-title');
    dom.editorIdRow = $('editor-id-row');
    dom.editorId = $('editor-id');
    dom.editorStatus = $('editor-status');
    dom.fieldName = $('field-name');
    dom.fieldArea = $('field-area');
    dom.fieldAddress = $('field-address');
    dom.fieldAliases = $('field-aliases');
    dom.fieldPhones = $('field-phones');
    dom.fieldLat = $('field-lat');
    dom.fieldLng = $('field-lng');
    dom.fieldFacebook = $('field-facebook');
    dom.fieldWebsite = $('field-website');
    dom.fieldMapsUrl = $('field-maps-url');
    dom.fieldGoogleRating = $('field-google-rating');
    dom.fieldGoogleReviews = $('field-google-reviews');
    dom.fieldNotes = $('field-notes');
    dom.fieldHidden = $('field-hidden');
    dom.editorError = $('editor-error');
    dom.editorSuccess = $('editor-success');
    dom.editorSave = $('editor-save');
    dom.editorReset = $('editor-reset');
    dom.editorRevert = $('editor-revert');
    dom.overridesEmpty = $('overrides-empty');
    dom.overridesList = $('overrides-list');
    dom.toast = $('admin-toast');
  }

  async function start() {
    bindDom();
    bindEvents();
    state.db = initDb();
    if (!state.db) {
      showLogin('تعذر تهيئة الاتصال بالخادم. أعد تحميل الصفحة.');
      return;
    }
    try {
      const { data, error } = await state.db.auth.getSession();
      if (error) throw error;
      if (data?.session) await openSession(data.session);
      else showLogin();
    } catch (error) {
      showLogin('تعذر قراءة الجلسة الحالية. أعد تحميل الصفحة.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
