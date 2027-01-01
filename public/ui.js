(() => {
  'use strict';

  const STORAGE_KEY = 'dalil-tobruk-text-size';
  const root = document.documentElement;

  function apply(size) {
    const large = size === 'large';
    if (large) root.setAttribute('data-text-size', 'large');
    else root.removeAttribute('data-text-size');
    document.querySelectorAll('[data-text-toggle]').forEach((button) => {
      button.setAttribute('aria-pressed', large ? 'true' : 'false');
      button.setAttribute('aria-label', large ? 'إعادة النص إلى الحجم العادي' : 'تكبير النص لسهولة القراءة');
      const label = button.querySelector('[data-text-toggle-label]');
      const text = large ? 'تصغير النص' : 'تكبير النص';
      if (label) label.textContent = text;
      else button.textContent = text;
    });
  }

  function storedSize() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return null;
    }
  }

  function saveSize(size) {
    try {
      window.localStorage.setItem(STORAGE_KEY, size);
    } catch (error) {
      /* ignore unavailable storage */
    }
  }

  function bind() {
    document.querySelectorAll('[data-text-toggle]').forEach((button) => {
      if (button.dataset.textBound === 'true') return;
      button.dataset.textBound = 'true';
      button.addEventListener('click', () => {
        const large = root.getAttribute('data-text-size') !== 'large';
        const size = large ? 'large' : 'normal';
        apply(size);
        saveSize(size);
      });
    });
    apply(storedSize() === 'large' ? 'large' : 'normal');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
