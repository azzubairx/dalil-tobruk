(() => {
  'use strict';

  const template = document.getElementById('support-panel-template');
  const menus = Array.from(document.querySelectorAll('[data-support-menu]'));
  if (!template || !menus.length) return;

  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
  const controllers = [];
  let openController = null;
  let nextId = 0;

  function fallbackCopy(value) {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  function visibleViewport() {
    const root = document.documentElement;
    const vv = window.visualViewport;
    if (vv) {
      return {
        left: vv.offsetLeft,
        top: vv.offsetTop,
        width: Math.min(vv.width, root.clientWidth || vv.width),
        height: Math.min(vv.height, window.innerHeight || vv.height),
      };
    }
    return {
      left: 0,
      top: 0,
      width: root.clientWidth,
      height: window.innerHeight,
    };
  }

  function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value).then(
        () => true,
        () => fallbackCopy(value),
      );
    }
    return Promise.resolve(fallbackCopy(value));
  }

  function setup(menu) {
    const trigger = menu.querySelector('[data-support-trigger]');
    if (!trigger) return null;

    nextId += 1;
    const fragment = template.content.cloneNode(true);
    const panel = fragment.querySelector('[data-support-panel]');
    const title = fragment.querySelector('[data-support-title]');
    const closeButton = fragment.querySelector('[data-support-close]');
    const status = fragment.querySelector('[data-support-status]');
    const panelId = `support-panel-${nextId}`;
    const titleId = `support-title-${nextId}`;

    panel.id = panelId;
    if (title) title.id = titleId;
    panel.setAttribute('aria-labelledby', titleId);
    panel.hidden = true;
    menu.appendChild(fragment);
    trigger.setAttribute('aria-controls', panelId);
    trigger.setAttribute('aria-expanded', 'false');

    let hideTimer = 0;
    let pinned = false;
    let suppressFocusOpen = false;
    const controller = { menu, panel, trigger, position, close };

    function position() {
      if (panel.hidden) return;
      const rect = trigger.getBoundingClientRect();
      const viewport = visibleViewport();
      const margin = 12;
      const gap = 12;
      if (rect.bottom < viewport.top || rect.top > viewport.top + viewport.height) {
        close(false);
        return;
      }
      const maxHeight = Math.max(220, Math.floor(viewport.height - margin * 2));
      const maxWidth = Math.max(240, Math.floor(viewport.width - margin * 2));
      panel.style.maxHeight = `${maxHeight}px`;
      panel.style.maxWidth = `${maxWidth}px`;
      const panelRect = panel.getBoundingClientRect();
      let left = rect.left + (rect.width - panelRect.width) / 2;
      left = Math.max(
        viewport.left + margin,
        Math.min(left, viewport.left + viewport.width - panelRect.width - margin),
      );
      let top = rect.top - panelRect.height - gap;
      if (top < viewport.top + margin) top = rect.bottom + gap;
      top = Math.max(
        viewport.top + margin,
        Math.min(top, viewport.top + viewport.height - panelRect.height - margin),
      );
      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;
    }

    function open(pin) {
      if (openController && openController !== controller) openController.close(false);
      window.clearTimeout(hideTimer);
      if (pin) pinned = true;
      panel.hidden = false;
      panel.classList.add('is-open');
      menu.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      openController = controller;
      position();
    }

    function close(restoreFocus) {
      if (panel.hidden) return;
      window.clearTimeout(hideTimer);
      panel.hidden = true;
      panel.classList.remove('is-open');
      menu.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      pinned = false;
      if (openController === controller) openController = null;
      if (restoreFocus) {
        suppressFocusOpen = true;
        trigger.focus();
        suppressFocusOpen = false;
      }
    }

    function scheduleClose() {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => close(false), 180);
    }

    trigger.addEventListener('click', (event) => {
      if (panel.hidden) {
        open(true);
      } else if (event.detail === 0 || !canHover.matches) {
        close(true);
      } else {
        pinned = true;
      }
    });

    menu.addEventListener('pointerenter', () => {
      if (!canHover.matches) return;
      window.clearTimeout(hideTimer);
      if (panel.hidden) open(false);
    });

    menu.addEventListener('focusin', (event) => {
      if (suppressFocusOpen || !panel.hidden) return;
      if (event.target === trigger && trigger.matches(':focus-visible')) open(false);
    });

    menu.addEventListener('pointerleave', () => {
      if (!canHover.matches || pinned) return;
      if (panel.contains(document.activeElement)) return;
      if (!panel.hidden) scheduleClose();
    });

    menu.addEventListener('focusout', () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!menu.contains(document.activeElement)) close(false);
      }, 0);
    });

    if (closeButton) {
      closeButton.addEventListener('click', () => close(true));
    }

    panel.querySelectorAll('[data-copy]').forEach((button) => {
      const label = button.querySelector('span') || button;
      const original = label.textContent;
      let timer = 0;
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-copy') || '';
        copyText(value).then((ok) => {
          if (ok) {
            label.textContent = 'تم النسخ';
            button.classList.add('is-copied');
            if (status) status.textContent = `تم نسخ الرقم ${value}`;
          } else {
            button.classList.remove('is-copied');
            if (status) status.textContent = 'تعذر النسخ التلقائي، يمكن تحديد الرقم ونسخه يدويًا.';
          }
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            label.textContent = original;
            button.classList.remove('is-copied');
            if (status) status.textContent = '';
          }, 2200);
        });
      });
    });

    document.addEventListener('pointerdown', (event) => {
      if (!panel.hidden && !menu.contains(event.target)) close(false);
    });

    return controller;
  }

  menus.forEach((menu) => {
    const controller = setup(menu);
    if (controller) controllers.push(controller);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openController) {
      openController.close(true);
    }
  });

  const reposition = () => {
    controllers.forEach((controller) => {
      if (!controller.panel.hidden) controller.position();
    });
  };

  window.addEventListener('resize', reposition);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', reposition);
    window.visualViewport.addEventListener('scroll', reposition);
  }
  window.addEventListener('scroll', (event) => {
    if (openController && openController.panel.contains(event.target)) return;
    reposition();
  }, true);
})();
