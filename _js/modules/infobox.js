/**
 * Info Box Module - Handles dismissal persistence for info bars and modals using localStorage
 */
export function createInfoboxModule() {
  const DEFAULT_DISMISS_MS = 7 * 86400 * 1000; // 7 days

  // Modals hidden in the app or outside (`visibility`, see theme.scss):
  // showing them would still add the backdrop
  const HIDDEN_HERE = '[data-pwa="true"] .d-pwa-none, :root:not([data-pwa="true"]) .d-web-none';

  // Dismissals per type, stored as { id: expiration timestamp (ms) }, e.g.
  // the bar <div data-infobar-id="sold-out" data-infobar-dismiss="86400">
  const createDismissalManager = (type) => {
    const storageKey = `${type}_dismissed`;

    // Storage may be unavailable (e.g. blocked cookies) or hold corrupt data
    const load = () => {
      try {
        return JSON.parse(localStorage.getItem(storageKey)) || {};
      } catch {
        return {};
      }
    };

    const isDismissed = (el) => {
      const id = el.dataset[`${type}Id`];
      return !!id && Date.now() < (load()[id] || 0);
    };

    const saveDismiss = (el) => {
      const id = el.dataset[`${type}Id`];
      const seconds = el.dataset[`${type}Dismiss`];
      if (!id || !seconds) return;

      const dismissed = load();
      dismissed[id] = Date.now() + (parseInt(seconds, 10) * 1000 || DEFAULT_DISMISS_MS);
      try {
        localStorage.setItem(storageKey, JSON.stringify(dismissed));
      } catch {
        // Dismissal is then not remembered
      }
    };

    return { isDismissed, saveDismiss };
  };

  const barManager = createDismissalManager('infobar');
  const modalManager = createDismissalManager('infomodal');

  const init = () => {
    // Info bars
    document.querySelectorAll('.alert[data-infobar-id]').forEach(el => {
      if (barManager.isDismissed(el)) {
        el.style.display = 'none';
        el.classList.remove('show', 'fade');
      }
    });

    document.addEventListener('close.bs.alert', e => barManager.saveDismiss(e.target));

    // Info modals
    document.querySelectorAll('.modal.infomodal').forEach(el => {
      if (modalManager.isDismissed(el) || el.matches(HIDDEN_HERE)) return;

      new window.bootstrap.Modal(el).show();
      el.addEventListener('hidden.bs.modal', () => modalManager.saveDismiss(el), { once: true });

      // Following a link leaves the page without closing the modal
      el.querySelectorAll('.modal-footer a[href]:not([href="#"])').forEach(link => {
        link.addEventListener('click', () => modalManager.saveDismiss(el));
      });
    });
  };

  return { init };
}
