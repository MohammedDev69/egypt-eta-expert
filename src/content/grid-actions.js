/**
 * grid-actions.js — Egypt ETA Expert
 *
 * Adds a small "PDF" button to every row of the documents grid so a single
 * invoice's OFFICIAL PDF (the portal's own file: stamp, QR and all) can be
 * downloaded without exporting anything.
 *
 * ── Why a separate module ───────────────────────────────────────────────────
 * The panel is a one-shot injection; this one has to survive the grid being
 * re-rendered, re-paged and recycled. Fluent UI virtualises the list: row
 * elements are reused while scrolling, so "inject once per element" is wrong —
 * the uuid behind a row changes. Every pass therefore re-reads the row's own
 * link and keeps the button glued to the CURRENT document.
 *
 * ── Safety ─────────────────────────────────────────────────────────────────
 *  • Never touches a row it cannot resolve to a document uuid.
 *  • Never prevents the row's own navigation: the click is captured on the
 *    button, and propagation is stopped only there.
 *  • Everything is delegated, so no listener is left behind on a recycled row.
 */

'use strict';

const ETAGridActions = {

  _installed: false,
  _observer: null,
  _timer: null,
  _scrollBound: false,

  // Selectors — kept here so a portal redesign is a one-file fix.
  ROW: '.ms-DetailsList .ms-DetailsRow, [role="grid"] .ms-DetailsRow',
  ACTION_CELL: '[data-automation-key="action"]',
  ROW_CELL: '.ms-DetailsRow-cell',
  DOC_LINK: 'a[href*="/documents/"]',
  SUB_TITLE: '.griCellSubTitle',
  BUTTON_ATTR: 'data-eta-pdf-btn',

  /** install — idempotent. */
  install() {
    if (ETAGridActions._installed) return;
    if (ETAGridActions._isExcludedPage()) return;
    ETAGridActions._installed = true;

    ETAGridActions._injectStyles();

    // Delegated click: survives any number of re-renders.
    document.addEventListener('click', ETAGridActions._onClick, true);

    ETAGridActions._observer = new MutationObserver(ETAGridActions._schedule);
    ETAGridActions._observer.observe(document.body, { childList: true, subtree: true });

    if (!ETAGridActions._scrollBound) {
      ETAGridActions._scrollBound = true;
      // Virtualised rows swap content on scroll without a childList mutation.
      document.addEventListener('scroll', ETAGridActions._schedule, true);
    }

    ETAGridActions._schedule();
  },

  /** Stop watching (used by tests / when the panel is torn down). */
  uninstall() {
    if (ETAGridActions._observer) ETAGridActions._observer.disconnect();
    document.removeEventListener('click', ETAGridActions._onClick, true);
    document.removeEventListener('scroll', ETAGridActions._schedule, true);
    clearTimeout(ETAGridActions._timer);
    ETAGridActions._installed = false;
    ETAGridActions._scrollBound = false;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDERING
  // ═══════════════════════════════════════════════════════════════════════════

  _schedule() {
    if (ETAGridActions._timer) return;
    ETAGridActions._timer = setTimeout(() => {
      ETAGridActions._timer = null;
      ETAGridActions._decorate();
    }, 150);
  },

  /** Give every document row exactly one button, pointing at its own uuid. */
  _decorate() {
    const rows = document.querySelectorAll(ETAGridActions.ROW);
    for (const row of rows) {
      const uuid = ETAGridActions._uuidOf(row);

      if (!uuid) {
        // A recycled row that now shows something else → drop our button.
        row.querySelector(`[${ETAGridActions.BUTTON_ATTR}]`)?.remove();
        continue;
      }

      const existing = row.querySelector(`[${ETAGridActions.BUTTON_ATTR}]`);
      if (existing) {
        existing.dataset.etaUuid = uuid;                    // keep it in sync
        existing.dataset.etaInternal = ETAGridActions._internalOf(row);
        continue;
      }

      ETAGridActions._addButton(row, uuid);
    }
  },

  _addButton(row, uuid) {
    const title = typeof ETAi18n !== 'undefined'
      ? ETAi18n.t('officialPdfRowHint')
      : 'Download the official PDF';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'eta-row-pdf';
    btn.setAttribute(ETAGridActions.BUTTON_ATTR, '1');
    btn.setAttribute('title', title);
    btn.setAttribute('aria-label', title);
    btn.dataset.etaUuid = uuid;
    btn.dataset.etaInternal = ETAGridActions._internalOf(row);
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
      '<path d="M4 1.5h5L12.5 5v9.5H4z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M9 1.5V5h3.5" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>' +
      '<path d="M6 9.5h4M6 11.5h2.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>' +
      '</svg>';

    // Prefer the row's action cell — it exists for controls and its width is
    // reserved for them. Otherwise fall back to the row itself.
    const host = row.querySelector(ETAGridActions.ACTION_CELL)
      || row.lastElementChild
      || row;

    if (host === row) {
      const style = window.getComputedStyle(row);
      if (style.position === 'static') row.style.position = 'relative';
      btn.classList.add('eta-row-pdf-floating');
    }

    host.insertBefore(btn, host.firstChild);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CLICK
  // ═══════════════════════════════════════════════════════════════════════════

  _onClick(event) {
    const btn = event.target && event.target.closest
      ? event.target.closest(`[${ETAGridActions.BUTTON_ATTR}]`)
      : null;
    if (!btn) return;

    // The row itself navigates on click — this button must not.
    event.preventDefault();
    event.stopPropagation();

    ETAGridActions._download(btn);
  },

  async _download(btn) {
    if (btn.disabled) return;

    const uuid = btn.dataset.etaUuid;
    if (!uuid) return;

    const invoice = {
      electronicId: uuid,
      internalId: btn.dataset.etaInternal || '',
    };

    btn.disabled = true;
    btn.classList.add('eta-row-pdf-busy');

    try {
      if (typeof ETAExporter === 'undefined') throw new Error('Exporter unavailable');
      await ETAExporter.downloadOfficialPdf(invoice);

      if (window.ETAPanel && ETAPanel.showStatusMessage) {
        ETAPanel.showStatusMessage(
          ETAi18n.t('officialPdfDone', { count: 1 }), 'success', { duration: 3500 });
      }
    } catch (err) {
      console.error('[ETA Grid] Official PDF failed:', err);
      if (window.ETAPanel && ETAPanel.showStatusMessage) {
        ETAPanel.showStatusMessage(
          ETAi18n.t('exportError', { error: err && err.message ? err.message : String(err) }),
          'error', { duration: 7000 });
      }
    } finally {
      btn.disabled = false;
      btn.classList.remove('eta-row-pdf-busy');
    }
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  /** The document uuid behind a row, or '' when this is not a document row. */
  _uuidOf(row) {
    const link = row.querySelector(ETAGridActions.DOC_LINK);
    const href = (link && link.getAttribute('href')) || '';
    const clean = href.split('#')[0].split('?')[0];
    const segments = clean.split('/').filter(Boolean);
    const last = segments.length ? segments[segments.length - 1] : '';

    // Portal uuids are long; anything short is a menu/route, not a document.
    return last && last.length >= 8 ? decodeURIComponent(last) : '';
  },

  /** The internal invoice number, when the row renders one as a subtitle. */
  _internalOf(row) {
    const link = row.querySelector(ETAGridActions.DOC_LINK);
    const cell = link ? link.closest(ETAGridActions.ROW_CELL) : null;
    const sub  = cell ? cell.querySelector(ETAGridActions.SUB_TITLE) : null;
    return sub ? String(sub.textContent || '').trim() : '';
  },

  /** Detail pages / shared links do not carry a documents grid. */
  _isExcludedPage() {
    return /^\/share\//i.test(location.pathname || '');
  },

  _injectStyles() {
    if (document.getElementById('eta-row-actions-styles')) return;
    const style = document.createElement('style');
    style.id = 'eta-row-actions-styles';
    style.textContent = `
.eta-row-pdf {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  margin-inline-start: 4px;
  margin-inline-end: 4px;
  padding: 0;
  border: 1px solid #ddd6fe;
  border-radius: 6px;
  background: #f5f3ff;
  color: #6d28d9;
  cursor: pointer;
  vertical-align: middle;
  opacity: .55;
  transition: opacity .15s, background .15s, border-color .15s, transform .15s;
}
.eta-row-pdf svg { width: 14px; height: 14px; }
.ms-DetailsRow:hover .eta-row-pdf { opacity: 1; }
.eta-row-pdf:hover {
  background: #7c3aed;
  border-color: #7c3aed;
  color: #fff;
  transform: scale(1.06);
}
.eta-row-pdf:focus-visible { outline: 2px solid #7c3aed; outline-offset: 1px; opacity: 1; }
.eta-row-pdf:disabled { cursor: progress; }
.eta-row-pdf-busy { animation: eta-row-pdf-pulse .9s ease infinite; }
.eta-row-pdf-floating {
  position: absolute;
  top: 50%;
  inset-inline-start: 2px;
  transform: translateY(-50%);
  z-index: 2;
}
@keyframes eta-row-pdf-pulse { 0%,100% { opacity: .45 } 50% { opacity: 1 } }
`;
    document.head.appendChild(style);
  },
};

window.ETAGridActions = ETAGridActions;
