(() => {
  'use strict';

  const nodes = document.querySelectorAll('[data-hub-meta]');
  if (!nodes.length) return;

  fetch('data/pharmacies.json', {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const meta = data && data.meta;
      if (!meta) return;
      nodes.forEach((node) => {
        const key = node.getAttribute('data-hub-meta');
        if (key && meta[key] !== null && meta[key] !== undefined) {
          node.textContent = String(meta[key]);
        }
      });
    })
    .catch(() => {});
})();
