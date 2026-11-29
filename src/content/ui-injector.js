/**
 * ui-injector.js — Egypt ETA Expert
 *
 * Builds and injects a floating control panel into the ETA portal page.
 * Default theme: clean white / light mode with a professional blue accent palette.
 * Dark mode can be toggled via popup settings.
 *
 * Architecture:
 *  - createPanel()       → builds the full HTML structure as a DOM tree
 *  - injectPanel()       → finds the right anchor in the ETA DOM and inserts it
 *  - bindPanelEvents()   → wires all button/checkbox interactions
 *  - updateProgress()    → public API for scraper.js to update the progress bar
 *  - applyDarkMode()     → public API for popup.js dark-mode relay
 */

'use strict';

// ─── Panel state ──────────────────────────────────────────────────────────────
let panelEl   = null;
let isVisible = false;
let isDarkMode = false;

// The columns this extension can EXPORT.
//
//   • The first groups come straight from the portal list grid (verified on
//     /documents): electronic/internal IDs, dates, type, version, issuer,
//     receiver, tax ids, total, status, portfolio.
//   • The "API" fields (currency, discounts, the VAT breakdown, the parties'
//     addresses and the order references) are NOT rendered in the list grid.
//     They are captured from the portal's own documents API response and
//     merged per row — see content/api-capture*.js. When a document has not
//     been captured, those cells are left empty (never fabricated).
const COLUMNS = [
  // ── Identity & dates ──────────────────────────────────────────────────────
  { key: 'serial',                 labelAr: 'مسلسل',                      labelEn: 'No.',                 checked: true  },
  { key: 'detailsLink',            labelAr: 'تفاصيل',                     labelEn: 'Details',             checked: true  },
  { key: 'electronicId',           labelAr: 'الرقم الإلكتروني',           labelEn: 'Electronic ID',       checked: true  },
  { key: 'internalId',             labelAr: 'الرقم الداخلي',              labelEn: 'Internal ID',         checked: true  },
  { key: 'issuedDate',             labelAr: 'تاريخ الإصدار',              labelEn: 'Issued Date',         checked: true  },
  { key: 'issuedTime',             labelAr: 'وقت الإصدار',                labelEn: 'Issued Time',         checked: false },
  { key: 'submissionDate',         labelAr: 'تاريخ الاستلام',             labelEn: 'Received Date',       checked: true  },
  { key: 'receivedTime',           labelAr: 'وقت الاستلام',               labelEn: 'Received Time',       checked: false },
  { key: 'invoiceType',            labelAr: 'النوع',                      labelEn: 'Type',                checked: true  },
  { key: 'version',                labelAr: 'رقم الإصدار',                labelEn: 'Version',             checked: false },

  // ── Currency ──────────────────────────────────────────────────────────────
  { key: 'currency',               labelAr: 'العملة',                     labelEn: 'Currency',            checked: true  },
  { key: 'currencyRate',           labelAr: 'سعر العملة',                 labelEn: 'Currency Rate',       checked: false },
  { key: 'currencyAmount',         labelAr: 'مبلغ العملة',                labelEn: 'Currency Amount',     checked: false },

  // ── Totals & discounts ────────────────────────────────────────────────────
  { key: 'totalSalesAmount',       labelAr: 'إجمالي المبيعات',            labelEn: 'Total Sales',         checked: true  },
  { key: 'discountAmount',         labelAr: 'الخصم',                      labelEn: 'Discount',            checked: true  },
  { key: 'discountRate',           labelAr: 'نسبة الخصم %',               labelEn: 'Discount %',          checked: false },
  { key: 'netAmount',              labelAr: 'الصافي',                     labelEn: 'Net',                 checked: true  },
  { key: 'totalAmount',            labelAr: 'الإجمالي شامل الضريبة',       labelEn: 'Total incl. Tax',     checked: true  },
  { key: 'vatAmount',              labelAr: 'ضريبة القيمة المضافة',        labelEn: 'VAT',                 checked: true  },
  { key: 'vatDiscountAmount',      labelAr: 'الخصم تحت حساب الضريبة',      labelEn: 'Discount under Tax',  checked: false },
  { key: 'vatDiscountRate',        labelAr: 'نسبة الخصم تحت حساب الضريبة %', labelEn: 'Discount under Tax %', checked: false },
  { key: 'vatRate',                labelAr: 'النسبة %',                   labelEn: 'Rate %',              checked: false },
  { key: 'extraDiscountAmount',    labelAr: 'خصم إضافي',                  labelEn: 'Extra Discount',      checked: false },

  // ── References ────────────────────────────────────────────────────────────
  { key: 'salesOrderReference',    labelAr: 'مرجع طلب البيع',             labelEn: 'Sales Order Ref',     checked: false },
  { key: 'purchaseOrderReference', labelAr: 'مرجع طلب الشراء',            labelEn: 'Purchase Order Ref',  checked: false },

  // ── Parties ───────────────────────────────────────────────────────────────
  { key: 'sellerName',             labelAr: 'إسم البائع',                 labelEn: 'Seller Name',         checked: true  },
  { key: 'sellerAddress',          labelAr: 'عنوان البائع',               labelEn: 'Seller Address',      checked: false },
  { key: 'sellerTaxId',            labelAr: 'الرقم الضريبي للبائع',        labelEn: 'Seller Tax ID',       checked: true  },
  { key: 'buyerName',              labelAr: 'إسم المشتري',                labelEn: 'Buyer Name',          checked: true  },
  { key: 'buyerAddress',           labelAr: 'عنوان المشتري',              labelEn: 'Buyer Address',       checked: false },
  { key: 'buyerTaxId',             labelAr: 'الرقم الضريبي للمشترى',       labelEn: 'Buyer Tax ID',        checked: false },

  // ── Portal metadata ───────────────────────────────────────────────────────
  { key: 'status',                 labelAr: 'الحالة',                     labelEn: 'Status',              checked: true  },
  { key: 'portfolio',              labelAr: 'الحافظة',                    labelEn: 'Portfolio',           checked: false },
  { key: 'documentUrl',            labelAr: 'رابط الوثيقة',               labelEn: 'Document Link',       checked: false },
];

// ═════════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ═════════════════════════════════════════════════════════════════════════════

function injectPanel(settings = {}) {
  if (document.getElementById('eta-expert-panel')) return;

  isDarkMode = settings.darkMode ?? false;
  panelEl    = createPanel(settings.language ?? 'ar');
  applyDarkMode(isDarkMode);
  document.body.appendChild(panelEl);

  bindPanelEvents();
  restoreColumnPreferences();
}

function togglePanel() {
  if (!panelEl) return;
  isVisible = !isVisible;
  panelEl.classList.toggle('eta-open', isVisible);
}

function applyDarkMode(enabled) {
  isDarkMode = enabled;
  if (!panelEl) return;
  panelEl.classList.toggle('eta-dark', enabled);
}

/**
 * updateProgress — called by pagination.js during multi-page scraping.
 * `total` may be 0 when the portal does not expose a page count; in that case
 * the bar shows an indeterminate state instead of a fake percentage.
 */
function updateProgress(current, total, message = '') {
  if (!panelEl) return;

  const wrap  = panelEl.querySelector('.eta-progress-wrap');
  const bar   = panelEl.querySelector('.eta-progress-bar');
  const label = panelEl.querySelector('.eta-progress-label');
  if (!wrap || !bar || !label) return;

  const known = Number.isFinite(total) && total > 0;
  const percent = known ? Math.min(100, Math.round((current / total) * 100)) : 0;

  wrap.style.display    = 'block';
  bar.style.width       = `${percent}%`;
  bar.classList.toggle('eta-progress-indeterminate', !known);
  label.textContent     = message || (known ? `${current} / ${total}` : `${current}`);

  if (known && current >= total) {
    setTimeout(() => { wrap.style.display = 'none'; }, 2500);
  }
}

/**
 * setCancelHandler — shows the Cancel button in the progress area while a
 * long scrape is running. The handler aborts the AbortController in content.js.
 */
function setCancelHandler(onCancel) {
  if (!panelEl) return;
  const btn = panelEl.querySelector('#eta-progress-cancel');
  if (!btn) return;

  btn.style.display = onCancel ? 'inline-flex' : 'none';
  btn.onclick = onCancel
    ? () => {
        btn.disabled = true;
        btn.textContent = ETAi18n.t('cancelled');
        onCancel();
      }
    : null;
}

function clearCancelHandler() {
  if (!panelEl) return;
  const btn = panelEl.querySelector('#eta-progress-cancel');
  if (!btn) return;
  btn.style.display = 'none';
  btn.disabled = false;
  btn.textContent = ETAi18n.t('cancel');
  btn.onclick = null;
}

/** Hide the progress block immediately (used after cancel / failure). */
function hideProgress() {
  const wrap = panelEl?.querySelector('.eta-progress-wrap');
  if (wrap) wrap.style.display = 'none';
}

function getSelectedColumns() {
  if (!panelEl) return COLUMNS.filter(c => c.checked).map(c => c.key);
  return COLUMNS
    .filter(col => {
      const cb = panelEl.querySelector(`[data-col="${col.key}"]`);
      return cb ? cb.checked : col.checked;
    })
    .map(col => col.key);
}

// ═════════════════════════════════════════════════════════════════════════════
// PRIVATE — DOM CONSTRUCTION
// ═════════════════════════════════════════════════════════════════════════════

function injectStyles() {
  if (document.getElementById('eta-expert-styles')) return;
  const style   = document.createElement('style');
  style.id      = 'eta-expert-styles';
  style.textContent = getPanelCSS();
  document.head.appendChild(style);
}

function createPanel(lang) {
  injectStyles();
  const t = getStrings(lang);

  const panel       = document.createElement('div');
  panel.id          = 'eta-expert-panel';
  panel.className   = 'eta-panel';
  panel.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  panel.style.direction = lang === 'ar' ? 'rtl' : 'ltr';
  panel.classList.toggle('eta-open', isVisible);

  panel.innerHTML = `
    <!-- ── Floating launcher tab ─────────────────────────────────────── -->
    <button class="eta-launcher-btn" id="eta-launcher-btn" title="${t.openMenu}" aria-label="${t.openMenu}">
      <div class="eta-launcher-icon">
        <svg viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M11 2L3 5.5V11C3 15.418 6.582 18.78 11 20C15.418 18.78 19 15.418 19 11V5.5L11 2Z"
                fill="currentColor" opacity="0.15" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
          <path d="M8 11.5L10.5 14L14.5 9" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <span class="eta-launcher-label">ETA</span>
      <span class="eta-launcher-pulse"></span>
    </button>

    <!-- ── Overlay mask ──────────────────────────────────────────────── -->
    <div class="eta-drawer-mask" id="eta-drawer-mask"></div>

    <!-- ── Side drawer ───────────────────────────────────────────────── -->
    <aside class="eta-drawer" id="eta-drawer" role="complementary" aria-label="ETA Expert Panel">

      <!-- Header -->
      <div class="eta-panel-header">
        <div class="eta-panel-brand">
          <div class="eta-brand-logo">
            <svg viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M11 2L3 5.5V11C3 15.418 6.582 18.78 11 20C15.418 18.78 19 15.418 19 11V5.5L11 2Z"
                    fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
              <path d="M8 11.5L10.5 14L14.5 9" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div class="eta-brand-text">
            <span class="eta-brand-name">ETA Expert</span>
            <span class="eta-brand-tagline">${t.panelBadge}</span>
          </div>
        </div>
        <div class="eta-panel-actions">
          <button class="eta-hdr-btn" id="eta-cols-toggle" title="${t.selectColumns}" aria-label="${t.selectColumns}">
            <svg viewBox="0 0 16 16" fill="none"><rect x="1" y="3" width="4" height="10" rx="1" stroke="currentColor" stroke-width="1.3"/><rect x="6" y="3" width="4" height="10" rx="1" stroke="currentColor" stroke-width="1.3"/><rect x="11" y="3" width="4" height="10" rx="1" stroke="currentColor" stroke-width="1.3"/></svg>
          </button>
          <button class="eta-hdr-btn eta-close-btn" id="eta-collapse" title="${t.closeMenu}" aria-label="${t.closeMenu}">
            <svg viewBox="0 0 16 16" fill="none"><path d="M12 4L4 12M4 4L12 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
        </div>
      </div>

      <!-- Scrollable body -->
      <div class="eta-panel-body">

        <!-- ── Column Selector ────────────────────────────────────────── -->
        <div class="eta-section eta-cols-section" id="eta-cols-dropdown" style="display:none;">
          <div class="eta-section-header">
            <span class="eta-section-title">${t.selectColumns}</span>
            <div class="eta-cols-links">
              <button class="eta-text-btn" id="eta-cols-all">${t.selectAll}</button>
              <span class="eta-divider">·</span>
              <button class="eta-text-btn" id="eta-cols-none">${t.deselectAll}</button>
              <span class="eta-divider">·</span>
              <button class="eta-text-btn" id="eta-template-save">${t.saveTemplate}</button>
              <span class="eta-divider">·</span>
              <button class="eta-text-btn" id="eta-template-load">${t.loadTemplate}</button>
            </div>
          </div>
          <div class="eta-cols-grid" id="eta-cols-grid">
            ${buildColumnCheckboxes(lang)}
          </div>
        </div>

        <!-- ── Filters ───────────────────────────────────────────────── -->
        <div class="eta-section">
          <div class="eta-section-header">
            <span class="eta-section-title">${t.filtersTitle}</span>
          </div>
          <div class="eta-filters-grid">
            <div class="eta-field">
              <label class="eta-field-label">${t.fromDate}</label>
              <input id="eta-filter-from" class="eta-input" type="date" />
            </div>
            <div class="eta-field">
              <label class="eta-field-label">${t.toDate}</label>
              <input id="eta-filter-to" class="eta-input" type="date" />
            </div>
            <div class="eta-field">
              <label class="eta-field-label">${t.minTotal}</label>
              <input id="eta-filter-min-total" class="eta-input" type="number" step="0.01" placeholder="0.00" />
            </div>
            <div class="eta-field">
              <label class="eta-field-label">${t.maxTotal}</label>
              <input id="eta-filter-max-total" class="eta-input" type="number" step="0.01" placeholder="∞" />
            </div>
            <div class="eta-field eta-field-full">
              <label class="eta-field-label">${t.anyStatus}</label>
              <select id="eta-filter-status" class="eta-input">
                <option value="">${t.anyStatus}</option>
                <option value="valid">${t.statusValid}</option>
                <option value="validCancelled">${t.statusValidCancelled}</option>
                <option value="validReject">${t.statusValidReject}</option>
                <option value="invalid">${t.statusInvalid}</option>
                <option value="pending">${t.statusPending}</option>
                <option value="cancelled">${t.statusCancelled}</option>
              </select>
            </div>
          </div>
          <div class="eta-presets" id="eta-date-presets" role="group" aria-label="${t.quickRanges}">
            <button class="eta-preset-btn" type="button" data-preset="thisMonth">${t.presetThisMonth}</button>
            <button class="eta-preset-btn" type="button" data-preset="lastMonth">${t.presetLastMonth}</button>
            <button class="eta-preset-btn" type="button" data-preset="thisQuarter">${t.presetThisQuarter}</button>
            <button class="eta-preset-btn" type="button" data-preset="thisYear">${t.presetThisYear}</button>
            <button class="eta-preset-btn" type="button" data-preset="last30">${t.presetLast30}</button>
            <button class="eta-preset-btn" type="button" data-preset="clear">${t.presetClear}</button>
          </div>
        </div>

        <!-- ── Scope & Export ────────────────────────────────────────── -->
        <div class="eta-section">
          <div class="eta-section-header">
            <span class="eta-section-title">${t.exportTitle}</span>
          </div>
          <div class="eta-scope-row" id="eta-scope-tabs" role="group" aria-label="${t.scopeGroup}">
            <button class="eta-scope-btn active" data-scope="current">
              <svg viewBox="0 0 14 14" fill="none"><rect x="1" y="3" width="12" height="8" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M4 6h6M4 9h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
              ${t.currentPage}
            </button>
            <button class="eta-scope-btn" data-scope="all">
              <svg viewBox="0 0 14 14" fill="none"><rect x="1" y="1" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M3 13h8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M4 4h6M4 7h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
              ${t.allPages}
            </button>
          </div>

          <!-- ── Speed tools: details fetch + tax columns + cache refresh ── -->
          <div class="eta-tools-row">
            <label class="eta-check-inline" title="${t.fetchAllDetailsHint}">
              <input type="checkbox" id="eta-fetch-all-details"/>
              <span class="eta-checkmark">
                <svg viewBox="0 0 10 8" fill="none"><path d="M1 4L3.8 7L9 1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <span class="eta-tools-label">${t.fetchAllDetails}</span>
            </label>
            <label class="eta-check-inline" title="${t.taxColumnsHint}">
              <input type="checkbox" id="eta-tax-columns" checked/>
              <span class="eta-checkmark">
                <svg viewBox="0 0 10 8" fill="none"><path d="M1 4L3.8 7L9 1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <span class="eta-tools-label">${t.taxColumns}</span>
            </label>
            <span class="eta-tools-spacer"></span>
            <button class="eta-text-btn" id="eta-refresh-cache" type="button" title="${t.refreshHint}">${t.refreshData}</button>
          </div>
          <div class="eta-cache-note" id="eta-cache-note" style="display:none;"></div>

          <div class="eta-export-grid">
            <button class="eta-export-btn eta-excel" id="eta-btn-excel">
              <span class="eta-export-icon">
                <svg viewBox="0 0 20 20" fill="none"><rect x="2" y="2" width="16" height="16" rx="3" fill="#16a34a"/><path d="M6 7L9 10.5L6 14M10 7L13 10.5L10 14M13 14h2" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <span class="eta-export-text">
                <strong>Excel</strong>
                <small>.xlsx</small>
              </span>
            </button>
            <button class="eta-export-btn eta-pdf" id="eta-btn-pdf">
              <span class="eta-export-icon">
                <svg viewBox="0 0 20 20" fill="none"><rect x="2" y="2" width="16" height="16" rx="3" fill="#dc2626"/><path d="M6 14V6h6l2 2.5V14H6z" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 6v2.5h2" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 11h2" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/></svg>
              </span>
              <span class="eta-export-text">
                <strong>PDF</strong>
                <small>.pdf</small>
              </span>
            </button>
            <button class="eta-export-btn eta-csv" id="eta-btn-csv">
              <span class="eta-export-icon">
                <svg viewBox="0 0 20 20" fill="none"><rect x="2" y="2" width="16" height="16" rx="3" fill="#0284c7"/><path d="M6 7h4M6 10h6M6 13h3" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/></svg>
              </span>
              <span class="eta-export-text">
                <strong>CSV</strong>
                <small>.csv</small>
              </span>
            </button>
            <button class="eta-export-btn eta-official" id="eta-btn-official-pdf"
                    title="${t.officialPdfHint}">
              <span class="eta-export-icon">
                <svg viewBox="0 0 20 20" fill="none"><rect x="2" y="2" width="16" height="16" rx="3" fill="#7c3aed"/><path d="M6 5.5h5.5L14 8v6.5H6z" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/><path d="M11.5 5.5V8H14" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><circle cx="12.4" cy="12" r="2.1" stroke="#fff" stroke-width="1.1"/><path d="M11.4 12l.8.8 1.6-1.7" stroke="#fff" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <span class="eta-export-text">
                <strong>${t.officialPdf}</strong>
                <small>${t.officialPdfSub}</small>
              </span>
            </button>
            <button class="eta-export-btn eta-vat" id="eta-btn-vat" title="${t.vatHint}">
              <span class="eta-export-icon">
                <svg viewBox="0 0 20 20" fill="none"><rect x="2" y="2" width="16" height="16" rx="3" fill="#0d9488"/><path d="M6 5.5h5.5L14 8v7H6z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><path d="M11.5 5.5V8H14" stroke="#fff" stroke-width="1.1" stroke-linejoin="round"/><circle cx="8.4" cy="10.4" r="1.05" stroke="#fff" stroke-width=".9"/><circle cx="11.6" cy="13" r="1.05" stroke="#fff" stroke-width=".9"/><path d="M12.2 9.9l-3.9 4" stroke="#fff" stroke-width=".9" stroke-linecap="round"/></svg>
              </span>
              <span class="eta-export-text">
                <strong>${t.vatCard}</strong>
                <small>${t.vatCardSub}</small>
              </span>
            </button>
          </div>
        </div>

        <!-- ── Progress ───────────────────────────────────────────────── -->
        <div class="eta-progress-wrap" style="display:none;">
          <div class="eta-progress-header">
            <span class="eta-progress-title">${t.processing}</span>
            <span class="eta-progress-label">0 / 0</span>
            <button class="eta-cancel-btn" id="eta-progress-cancel" type="button" style="display:none;">${t.cancel}</button>
          </div>
          <div class="eta-progress-track">
            <div class="eta-progress-bar"></div>
          </div>
        </div>

        <!-- ── Credits ────────────────────────────────────────────────── -->
        <div class="eta-panel-credit">
          <span>${t.creditMadeBy}</span>
          <a class="eta-credit-link" href="https://github.com/MohammedDev69"
             target="_blank" rel="noopener noreferrer"
             title="Mohamed Nasr — GitHub">Mohamed Nasr</a>
          <span>${t.creditFor}</span>
        </div>

      </div><!-- /eta-panel-body -->

      <!-- ── Status message ────────────────────────────────────────────────
           Pinned to the drawer footer, OUTSIDE the scrollable body, so a
           message is always visible even when the user has scrolled up.
           Hovering the message pauses its auto-hide timer (see bindPanelEvents). -->
      <div class="eta-status-msg" id="eta-status-msg" style="display:none;"
           role="status" aria-live="polite" aria-atomic="true">
        <span class="eta-status-text"></span>
        <button class="eta-status-close" id="eta-status-close" type="button"
                title="${t.dismiss}" aria-label="${t.dismiss}">
          <svg viewBox="0 0 16 16" fill="none"><path d="M12 4L4 12M4 4L12 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
    </aside>

    <!-- ══ VAT return dialog ═══════════════════════════════════════════════ -->
    <div class="eta-modal-mask" id="eta-vat-mask" style="display:none;"></div>
    <section class="eta-modal" id="eta-vat-modal" style="display:none;"
             role="dialog" aria-modal="true" aria-labelledby="eta-vat-modal-title">
      <div class="eta-modal-head">
        <div class="eta-modal-head-text">
          <div class="eta-modal-title" id="eta-vat-modal-title">${t.vatTitle}</div>
          <div class="eta-modal-sub">${t.vatSubtitle}</div>
        </div>
        <button class="eta-modal-x" id="eta-vat-close" type="button" aria-label="${t.vatClose}">
          <svg viewBox="0 0 16 16" fill="none"><path d="M12 4L4 12M4 4L12 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>

      <div class="eta-modal-body">
        <div class="eta-modal-field">
          <span class="eta-modal-label">${t.vatReportType}</span>
          <div class="eta-seg" id="eta-vat-report" role="group">
            <button type="button" class="eta-seg-btn active" data-value="sales">${t.vatSales}</button>
            <button type="button" class="eta-seg-btn" data-value="purchases">${t.vatPurchases}</button>
          </div>
        </div>

        <div class="eta-modal-field">
          <span class="eta-modal-label">${t.vatPlatform}</span>
          <div class="eta-seg" id="eta-vat-platform" role="group">
            <button type="button" class="eta-seg-btn active" data-value="new">${t.vatPlatformNew}</button>
            <button type="button" class="eta-seg-btn" data-value="old">${t.vatPlatformOld}</button>
          </div>
          <div class="eta-modal-hint" id="eta-vat-platform-hint">${t.vatPlatformHintNew}</div>
        </div>

        <div class="eta-modal-field">
          <span class="eta-modal-label">${t.vatFormat}</span>
          <div class="eta-seg" id="eta-vat-format" role="group">
            <button type="button" class="eta-seg-btn active" data-value="csv">${t.vatFormatCsv}</button>
            <button type="button" class="eta-seg-btn" data-value="excel">${t.vatFormatExcel}</button>
          </div>
        </div>

        <div class="eta-modal-field">
          <span class="eta-modal-label">${t.vatShape}</span>
          <div class="eta-seg" id="eta-vat-shape" role="group">
            <button type="button" class="eta-seg-btn active" data-value="detailed">${t.vatShapeDetailed}</button>
            <button type="button" class="eta-seg-btn" data-value="summary">${t.vatShapeSummary}</button>
          </div>
        </div>

        <div class="eta-modal-field">
          <span class="eta-modal-label">${t.vatDeclaration}</span>
          <div class="eta-seg" id="eta-vat-declaration" role="group">
            <button type="button" class="eta-seg-btn active" data-value="auto">${t.vatDeclarationAuto}</button>
            <button type="button" class="eta-seg-btn" data-value="3">${t.vatDeclarationGoods}</button>
            <button type="button" class="eta-seg-btn" data-value="4">${t.vatDeclarationService}</button>
          </div>
        </div>

        <div class="eta-modal-field">
          <label class="eta-modal-label" for="eta-vat-product">${t.vatDefaultProduct}</label>
          <input class="eta-input" id="eta-vat-product" type="text" placeholder="${t.vatDefaultProduct}"/>
        </div>
        <div class="eta-modal-field">
          <label class="eta-modal-label" for="eta-vat-address">${t.vatDefaultAddress}</label>
          <input class="eta-input" id="eta-vat-address" type="text" placeholder="${t.vatDefaultAddress}"/>
        </div>

        <div class="eta-modal-note">
          <span>${t.vatNeedsDetails}</span>
          <span>${t.vatPeriodHint}</span>
        </div>
      </div>

      <div class="eta-modal-foot">
        <button class="eta-btn-primary" id="eta-vat-generate" type="button">${t.vatGenerate}</button>
      </div>
    </section>
  `;

  return panel;
}

function buildColumnCheckboxes(lang) {
  return COLUMNS.map(col => {
    const label = lang === 'ar' ? col.labelAr : col.labelEn;
    return `
      <label class="eta-col-check">
        <input type="checkbox" data-col="${col.key}" ${col.checked ? 'checked' : ''}/>
        <span class="eta-checkmark">
          <svg viewBox="0 0 10 8" fill="none"><path d="M1 4L3.8 7L9 1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        <span class="eta-col-label">${label}</span>
      </label>`;
  }).join('');
}

// ═════════════════════════════════════════════════════════════════════════════
// PRIVATE — EVENT BINDING
// ═════════════════════════════════════════════════════════════════════════════

function bindPanelEvents() {
  panelEl.querySelector('#eta-collapse').addEventListener('click', togglePanel);
  panelEl.querySelector('#eta-launcher-btn').addEventListener('click', togglePanel);
  panelEl.querySelector('#eta-drawer-mask').addEventListener('click', () => {
    if (isVisible) togglePanel();
  });

  const colsDropdown = panelEl.querySelector('#eta-cols-dropdown');
  panelEl.querySelector('#eta-cols-toggle').addEventListener('click', () => {
    const open = colsDropdown.style.display === 'none';
    colsDropdown.style.display = open ? 'block' : 'none';
    panelEl.querySelector('#eta-cols-toggle').classList.toggle('active', open);
  });

  panelEl.querySelector('#eta-cols-all').addEventListener('click', () => {
    panelEl.querySelectorAll('[data-col]').forEach(cb => cb.checked = true);
    saveColumnPreferences();
  });
  panelEl.querySelector('#eta-cols-none').addEventListener('click', () => {
    panelEl.querySelectorAll('[data-col]').forEach(cb => cb.checked = false);
    saveColumnPreferences();
  });
  panelEl.querySelector('#eta-template-save').addEventListener('click', saveColumnTemplate);
  panelEl.querySelector('#eta-template-load').addEventListener('click', loadColumnTemplate);
  panelEl.querySelector('#eta-cols-grid').addEventListener('change', saveColumnPreferences);

  panelEl.querySelector('#eta-scope-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.eta-scope-btn');
    if (!btn) return;
    panelEl.querySelectorAll('.eta-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  });

  // ── Quick date-range presets (fill the export from/to filters) ────────────
  panelEl.querySelector('#eta-date-presets').addEventListener('click', (e) => {
    const btn = e.target.closest('.eta-preset-btn');
    if (!btn) return;
    applyDatePreset(btn.dataset.preset);
  });
  // Typing a custom range pins it: a saved preset must not overwrite it later.
  ['#eta-filter-from', '#eta-filter-to'].forEach((sel) => {
    panelEl.querySelector(sel)?.addEventListener('change', () => {
      panelEl.querySelectorAll('.eta-preset-btn').forEach(b => b.classList.remove('active'));
      chrome.storage.local.set({ datePreset: 'custom' });
    });
  });
  restoreDatePreset();

  // ── Fetch details for every invoice (opt-in; heavier) ─────────────────────
  const fetchAll = panelEl.querySelector('#eta-fetch-all-details');
  if (fetchAll) {
    chrome.storage.local.get('fetchAllDetails').then(({ fetchAllDetails }) => {
      fetchAll.checked = fetchAllDetails === true;
    });
    fetchAll.addEventListener('change', () => {
      chrome.storage.local.set({ fetchAllDetails: fetchAll.checked });
    });
  }

  // ── Refresh: drop the scrape cache so the next export re-reads the pages ──
  panelEl.querySelector('#eta-refresh-cache').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('eta:refresh-cache'));
  });

  // ── Status message: hovering pins it; the × button dismisses it ───────────
  const statusMsg = panelEl.querySelector('#eta-status-msg');
  if (statusMsg) {
    statusMsg.addEventListener('mouseenter', () => {
      statusMsg._pinned = true;
      clearTimeout(statusMsg._timer);
    });
    statusMsg.addEventListener('mouseleave', () => {
      statusMsg._pinned = false;
      if (statusMsg.style.display !== 'none') {
        // Short grace so it does not vanish the instant the pointer slips off.
        startStatusTimer(statusMsg, 1500);
      }
    });
    panelEl.querySelector('#eta-status-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      statusMsg._pinned = false;
      clearTimeout(statusMsg._timer);
      statusMsg.style.display = 'none';
    });
  }

  panelEl.querySelector('#eta-btn-excel').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('eta:export', { detail: { format: 'excel', scope: getActiveScope() } }));
  });
  panelEl.querySelector('#eta-btn-pdf').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('eta:export', { detail: { format: 'pdf', scope: getActiveScope() } }));
  });
  panelEl.querySelector('#eta-btn-csv').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('eta:export', { detail: { format: 'csv', scope: getActiveScope() } }));
  });
  panelEl.querySelector('#eta-btn-official-pdf').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('eta:export-official-pdf', { detail: { scope: getActiveScope() } }));
  });

  // ── VAT return dialog ─────────────────────────────────────────────────────
  bindSeg('eta-vat-report');
  bindSeg('eta-vat-platform', updateVatPlatformHint);
  bindSeg('eta-vat-format');
  bindSeg('eta-vat-shape');
  bindSeg('eta-vat-declaration');

  panelEl.querySelector('#eta-btn-vat').addEventListener('click', openVatModal);
  panelEl.querySelector('#eta-vat-close').addEventListener('click', closeVatModal);
  panelEl.querySelector('#eta-vat-mask').addEventListener('click', closeVatModal);
  panelEl.querySelector('#eta-vat-generate').addEventListener('click', () => {
    saveVatOptions();
    const options = getVatOptions();
    closeVatModal();
    document.dispatchEvent(new CustomEvent('eta:export-vat', {
      detail: Object.assign({ scope: getActiveScope() }, options),
    }));
  });
  ['#eta-vat-product', '#eta-vat-address'].forEach((selector) => {
    panelEl.querySelector(selector)?.addEventListener('change', saveVatOptions);
  });
  // Esc closes the dialog, like every other modal on the page.
  panelEl.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isVatModalOpen()) {
      event.stopPropagation();
      closeVatModal();
    }
  });
  restoreVatOptions();

  // ── Tax columns: default ON, persisted like the other tool toggles ────────
  const taxToggle = panelEl.querySelector('#eta-tax-columns');
  if (taxToggle) {
    chrome.storage.local.get('taxColumns').then(({ taxColumns }) => {
      if (typeof taxColumns === 'boolean') taxToggle.checked = taxColumns;
    });
    taxToggle.addEventListener('change', () => {
      chrome.storage.local.set({ taxColumns: taxToggle.checked });
    });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// PRIVATE — HELPERS
// ═════════════════════════════════════════════════════════════════════════════

function getActiveScope() {
  return panelEl?.querySelector('.eta-scope-btn.active')?.dataset.scope ?? 'current';
}

// Open the (collapsed) column selector and scroll it into view. Used when an
// export is attempted with no columns selected, so the fix sits right in front
// of the user instead of staying hidden behind the header icon.
function openColumnSelector() {
  if (!panelEl) return;
  const dd  = panelEl.querySelector('#eta-cols-dropdown');
  const btn = panelEl.querySelector('#eta-cols-toggle');
  if (dd)  dd.style.display = 'block';
  if (btn) btn.classList.add('active');
  const body = panelEl.querySelector('.eta-panel-body');
  if (body) body.scrollTop = 0;
}

function showStatusMessage(text, type = 'info', options = {}) {
  const msg = panelEl?.querySelector('#eta-status-msg');
  if (!msg) return;

  const duration = Number.isFinite(options.duration) ? options.duration : 6000;
  const textEl   = msg.querySelector('.eta-status-text');

  if (textEl) textEl.textContent = text;
  else msg.textContent = text;

  msg.className     = `eta-status-msg eta-status-${type}`;
  msg.style.display = 'flex';

  clearTimeout(msg._timer);

  // Replay the entrance animation for each new message.
  msg.style.animation = 'none';
  void msg.offsetWidth;            // force reflow so the animation restarts
  msg.style.animation = '';

  // If the pointer is already resting on the message, keep it pinned.
  if (!msg._pinned) startStatusTimer(msg, duration);
}

/** Start (or restart) the auto-hide countdown — unless the message is hovered. */
function startStatusTimer(msg, ms) {
  clearTimeout(msg._timer);
  msg._timer = setTimeout(() => {
    if (msg._pinned) return;       // hovered again during the countdown
    msg.style.display = 'none';
  }, ms);
}

function saveColumnPreferences() {
  const prefs = {};
  panelEl.querySelectorAll('[data-col]').forEach(cb => {
    prefs[cb.dataset.col] = cb.checked;
  });
  chrome.storage.local.set({ columnPrefs: prefs });
}

async function restoreColumnPreferences() {
  const { columnPrefs } = await chrome.storage.local.get('columnPrefs');
  if (!columnPrefs || !panelEl) return;
  Object.entries(columnPrefs).forEach(([key, checked]) => {
    const cb = panelEl.querySelector(`[data-col="${key}"]`);
    if (cb) cb.checked = checked;
  });
}

function getFilters() {
  if (!panelEl) return {};
  return {
    fromDate: panelEl.querySelector('#eta-filter-from')?.value  || '',
    toDate:   panelEl.querySelector('#eta-filter-to')?.value    || '',
    minTotal: panelEl.querySelector('#eta-filter-min-total')?.value || '',
    maxTotal: panelEl.querySelector('#eta-filter-max-total')?.value || '',
    status:   panelEl.querySelector('#eta-filter-status')?.value || '',
  };
}

async function saveColumnTemplate() {
  const selectedColumns = getSelectedColumns();
  await chrome.storage.local.set({ columnTemplate: selectedColumns });
  showStatusMessage(ETAi18n.t('templateSaved'), 'success');
}

async function loadColumnTemplate() {
  const { columnTemplate } = await chrome.storage.local.get('columnTemplate');
  if (!Array.isArray(columnTemplate) || columnTemplate.length === 0) {
    showStatusMessage(ETAi18n.t('templateNotFound'), 'warning');
    return;
  }
  panelEl.querySelectorAll('[data-col]').forEach(cb => {
    cb.checked = columnTemplate.includes(cb.dataset.col);
  });
  saveColumnPreferences();
  showStatusMessage(ETAi18n.t('templateLoaded'), 'success');
}

/** Local-date ISO (YYYY-MM-DD) — avoids the UTC day-shift of toISOString(). */
function toLocalISO(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * applyDatePreset — fills the export from/to filters with a ready-made range.
 *
 * These presets filter the EXPORTED rows (the portal still decides how much it
 * loads); they exist so a recurring export (tax month, quarter, year) needs one
 * click instead of retyping two dates every time.
 *
 * @param {string} preset — thisMonth | lastMonth | thisQuarter | thisYear | last30 | clear
 */
function applyDatePreset(preset, { persist = true } = {}) {
  const fromEl = panelEl?.querySelector('#eta-filter-from');
  const toEl   = panelEl?.querySelector('#eta-filter-to');
  if (!fromEl || !toEl) return;

  const today = new Date();
  let from = '';
  let to   = '';

  switch (preset) {
    case 'thisMonth':
      from = toLocalISO(new Date(today.getFullYear(), today.getMonth(), 1));
      to   = toLocalISO(today);
      break;
    case 'lastMonth':
      from = toLocalISO(new Date(today.getFullYear(), today.getMonth() - 1, 1));
      to   = toLocalISO(new Date(today.getFullYear(), today.getMonth(), 0));
      break;
    case 'thisQuarter': {
      const quarter = Math.floor(today.getMonth() / 3);
      from = toLocalISO(new Date(today.getFullYear(), quarter * 3, 1));
      to   = toLocalISO(today);
      break;
    }
    case 'thisYear':
      from = toLocalISO(new Date(today.getFullYear(), 0, 1));
      to   = toLocalISO(today);
      break;
    case 'last30': {
      const start = new Date(today);
      start.setDate(start.getDate() - 30);
      from = toLocalISO(start);
      to   = toLocalISO(today);
      break;
    }
    case 'clear':
    default:
      from = '';
      to   = '';
      break;
  }

  fromEl.value = from;
  toEl.value   = to;

  panelEl.querySelectorAll('.eta-preset-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.preset === preset));

  if (persist) chrome.storage.local.set({ datePreset: preset });
}

/** Re-apply the last preset the user chose, so exports need no re-entry. */
async function restoreDatePreset() {
  const { datePreset } = await chrome.storage.local.get('datePreset');
  if (datePreset && panelEl && datePreset !== 'clear' && datePreset !== 'custom') {
    applyDatePreset(datePreset, { persist: false });
  }
}

/** getFetchAllDetails — true when the user opted into fetching every detail. */
function getFetchAllDetails() {
  return !!panelEl?.querySelector('#eta-fetch-all-details')?.checked;
}

/** getTaxColumns — true when dynamic per-tax columns should be appended. */
function getTaxColumns() {
  const toggle = panelEl?.querySelector('#eta-tax-columns');
  return toggle ? toggle.checked : true;
}

// ── VAT return dialog ─────────────────────────────────────────────────────────

/** Active value of a segmented control. */
function segValue(id) {
  const btn = panelEl?.querySelector(`#${id} .eta-seg-btn.active`);
  return btn ? btn.dataset.value : '';
}

function setSegValue(id, value) {
  const group = panelEl?.querySelector(`#${id}`);
  if (!group) return;
  group.querySelectorAll('.eta-seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.value === value);
  });
}

function bindSeg(id, onChange) {
  const group = panelEl?.querySelector(`#${id}`);
  if (!group) return;
  group.addEventListener('click', (event) => {
    const btn = event.target.closest('.eta-seg-btn');
    if (!btn) return;
    group.querySelectorAll('.eta-seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (typeof onChange === 'function') onChange(btn.dataset.value);
    saveVatOptions();
  });
}

/** getVatOptions — what the user picked in the VAT dialog. */
function getVatOptions() {
  return {
    reportType: segValue('eta-vat-report') || 'sales',
    platform:   segValue('eta-vat-platform') || 'new',
    format:     segValue('eta-vat-format') || 'csv',
    shape:      segValue('eta-vat-shape') || 'detailed',
    productDescription: segValue('eta-vat-declaration') || 'auto',
    productName: (panelEl?.querySelector('#eta-vat-product')?.value || '').trim(),
    address:     (panelEl?.querySelector('#eta-vat-address')?.value || '').trim(),
  };
}

function saveVatOptions() {
  chrome.storage.local.set({ vatOptions: getVatOptions() });
}

async function restoreVatOptions() {
  const { vatOptions } = await chrome.storage.local.get('vatOptions');
  if (!panelEl) return;
  if (vatOptions) {
    if (vatOptions.reportType) setSegValue('eta-vat-report', vatOptions.reportType);
    if (vatOptions.platform)   setSegValue('eta-vat-platform', vatOptions.platform);
    if (vatOptions.format)     setSegValue('eta-vat-format', vatOptions.format);
    if (vatOptions.shape)      setSegValue('eta-vat-shape', vatOptions.shape);
    if (vatOptions.productDescription) setSegValue('eta-vat-declaration', vatOptions.productDescription);

    const product = panelEl.querySelector('#eta-vat-product');
    if (product && vatOptions.productName) product.value = vatOptions.productName;
    const address = panelEl.querySelector('#eta-vat-address');
    if (address && vatOptions.address) address.value = vatOptions.address;
  }
  updateVatPlatformHint();
}

function updateVatPlatformHint() {
  const hint = panelEl?.querySelector('#eta-vat-platform-hint');
  if (!hint) return;
  hint.textContent = segValue('eta-vat-platform') === 'old'
    ? ETAi18n.t('vatPlatformHintOld')
    : ETAi18n.t('vatPlatformHintNew');
}

function openVatModal() {
  if (!panelEl) return;
  panelEl.querySelector('#eta-vat-mask').style.display = 'block';
  panelEl.querySelector('#eta-vat-modal').style.display = 'flex';
}

function closeVatModal() {
  if (!panelEl) return;
  panelEl.querySelector('#eta-vat-mask').style.display = 'none';
  panelEl.querySelector('#eta-vat-modal').style.display = 'none';
}

function isVatModalOpen() {
  return panelEl?.querySelector('#eta-vat-modal')?.style.display === 'flex';
}

/** showCacheNote — small line under the export tools (cache status / hints). */
function showCacheNote(text) {
  const note = panelEl?.querySelector('#eta-cache-note');
  if (!note) return;
  if (!text) {
    note.textContent = '';
    note.style.display = 'none';
    return;
  }
  note.textContent = text;
  note.style.display = 'flex';
}

function getStrings(lang) {
  const strings = {
    ar: {
      panelBadge:     'أداة التصدير الضريبي',
      selectColumns:  'اختر الأعمدة',
      selectAll:      'الكل',
      deselectAll:    'لا شيء',
      saveTemplate:   'حفظ قالب',
      loadTemplate:   'تحميل قالب',
      filtersTitle:   'فلاتر التصدير',
      fromDate:       'من تاريخ',
      toDate:         'إلى تاريخ',
      minTotal:       'أقل إجمالي',
      maxTotal:       'أعلى إجمالي',
      anyStatus:      'الحالة',
      statusValid:    'صالح',
      statusValidCancelled: 'صحيحة ملغية',
      statusValidReject:    'صحيحة مطلوب ردها',
      statusInvalid:  'غير صالح',
      statusPending:  'قيد الانتظار',
      statusCancelled:'ملغي',
      currentPage:    'الصفحة الحالية',
      allPages:       'كل الصفحات',
      exportTitle:    'تصدير البيانات',
      openMenu:       'فتح القائمة',
      closeMenu:      'إغلاق القائمة',
      processing:     'جاري المعالجة...',
      cancel:         'إلغاء',
      scopeGroup:     'نطاق التصدير',
      quickRanges:    'نطاقات تاريخ جاهزة',
      presetThisMonth:'هذا الشهر',
      presetLastMonth:'الشهر الماضي',
      presetThisQuarter:'هذا الربع',
      presetThisYear: 'هذه السنة',
      presetLast30:   'آخر ٣٠ يوم',
      presetClear:    'مسح',
      fetchAllDetails:'جلب تفاصيل كل الفواتير',
      fetchAllDetailsHint:'يجلب عملة وضريبة وعناوين ومراجع وبنود الأصناف لكل فاتورة، ويضيف شيت «بيانات الفواتير» (أبطأ)',
      taxColumns:     'أعمدة الضرائب',
      taxColumnsHint: 'يضيف عموداً لكل نوع ضريبة موجود في الفواتير (ق.م، جدول، خصم تحت حساب الضريبة…) — يحتاج «جلب تفاصيل كل الفواتير»',
      officialPdf:    'PDF رسمي',
      officialPdfSub: 'من البوابة',
      officialPdfHint:'ينزّل ملفات PDF الرسمية للفواتير المعروضة (من البوابة، بالختم وQR) ويضغطها في ملف ZIP واحد',
      vatCard:        'تقرير ض.ق.م',
      vatCardSub:     'جاهز للرفع',
      vatHint:        'يُنشئ ملف إقرار ضريبة القيمة المضافة بصيغة منظومة الضرائب (مبيعات أو مشتريات — جديدة أو قديمة)',
      vatTitle:       'تقرير ضريبة القيمة المضافة',
      vatSubtitle:    'ملف جاهز للرفع على منظومة مصلحة الضرائب',
      vatReportType:  'نوع التقرير',
      vatSales:       'مبيعات ق.م',
      vatPurchases:   'مشتريات ق.م',
      vatPlatform:    'المنظومة',
      vatPlatformNew: 'الجديدة',
      vatPlatformOld: 'القديمة',
      vatFormat:      'صيغة الملف',
      vatFormatCsv:   'CSV للرفع',
      vatFormatExcel: 'Excel للتعديل',
      vatShape:       'شكل التقرير',
      vatShapeDetailed:'تفصيلي',
      vatShapeSummary:'مجمّع',
      vatDeclaration: 'نوع البيان',
      vatDeclarationAuto:'تلقائي',
      vatDeclarationGoods:'3 - سلعة',
      vatDeclarationService:'4 - خدمة',
      vatDefaultProduct:'اسم منتج افتراضي',
      vatDefaultAddress:'عنوان افتراضي',
      vatGenerate:    'إنشاء التقرير',
      vatClose:       'إغلاق',
      vatNeedsDetails:'يحتاج تفاصيل كل فاتورة (تُجلب مرة واحدة ثم تصبح فورية)',
      vatPeriodHint:  'الفترة تُطبَّق من فلتر التاريخ في اللوحة',
      vatPlatformHintNew:'أعمدة المنظومة الجديدة (24 + صف إنجليزي + خصم) — أرقام صحيحة وتاريخ dd.mm.yyyy',
      vatPlatformHintOld:'أعمدة المنظومة القديمة (22) — منزلتان عشريتان وتاريخ dd/mm/yyyy ورقم الفاتورة الداخلي المختصر',
      refreshData:    'تحديث',
      refreshHint:    'مسح البيانات المحفوظة وإعادة قراءة الصفحات',
      dismiss:        'إغلاق الإشعار',
      creditMadeBy:   'صُنع بواسطة',
      creditFor:      'للمحاسبين المصريين',
    },
    en: {
      panelBadge:     'Tax Export Tool',
      selectColumns:  'Select Columns',
      selectAll:      'All',
      deselectAll:    'None',
      saveTemplate:   'Save Template',
      loadTemplate:   'Load Template',
      filtersTitle:   'Export Filters',
      fromDate:       'From Date',
      toDate:         'To Date',
      minTotal:       'Min Total',
      maxTotal:       'Max Total',
      anyStatus:      'Status',
      statusValid:    'Valid',
      statusValidCancelled: 'Valid (cancel req.)',
      statusValidReject:    'Valid (reject req.)',
      statusInvalid:  'Invalid',
      statusPending:  'Pending',
      statusCancelled:'Cancelled',
      currentPage:    'Current Page',
      allPages:       'All Pages',
      exportTitle:    'Export Data',
      openMenu:       'Open Menu',
      closeMenu:      'Close Menu',
      processing:     'Processing...',
      cancel:         'Cancel',
      scopeGroup:     'Export scope',
      quickRanges:    'Quick date ranges',
      presetThisMonth:'This month',
      presetLastMonth:'Last month',
      presetThisQuarter:'This quarter',
      presetThisYear: 'This year',
      presetLast30:   'Last 30 days',
      presetClear:    'Clear',
      fetchAllDetails:'Fetch details for all invoices',
      fetchAllDetailsHint:'Loads currency, VAT, addresses, references and the item lines for every invoice, and adds the "Invoice Details" sheet (slower)',
      taxColumns:     'Tax columns',
      taxColumnsHint: 'Adds one column per tax type present in the invoices (VAT, schedule tax, withholding…) — needs "Fetch details for all invoices"',
      officialPdf:    'Official PDF',
      officialPdfSub: 'from the portal',
      officialPdfHint:'Downloads the portal\'s own PDFs for the listed invoices (stamped, with QR) and packs them into one ZIP',
      vatCard:        'VAT return',
      vatCardSub:     'upload-ready',
      vatHint:        'Builds the VAT return file in the ETA platform format (sales or purchases — new or old platform)',
      vatTitle:       'VAT Return Report',
      vatSubtitle:    'A file ready to upload to the ETA platform',
      vatReportType:  'Report type',
      vatSales:       'VAT Sales',
      vatPurchases:   'VAT Purchases',
      vatPlatform:    'Platform',
      vatPlatformNew: 'New',
      vatPlatformOld: 'Old',
      vatFormat:      'File format',
      vatFormatCsv:   'CSV (upload)',
      vatFormatExcel: 'Excel (edit)',
      vatShape:       'Report shape',
      vatShapeDetailed:'Detailed',
      vatShapeSummary:'Summary',
      vatDeclaration: 'Declaration type',
      vatDeclarationAuto:'Auto',
      vatDeclarationGoods:'3 - Goods',
      vatDeclarationService:'4 - Service',
      vatDefaultProduct:'Default product name',
      vatDefaultAddress:'Default address',
      vatGenerate:    'Generate report',
      vatClose:       'Close',
      vatNeedsDetails:'Needs every invoice\'s details (fetched once, then instant)',
      vatPeriodHint:  'The period comes from the panel\'s date filter',
      vatPlatformHintNew:'New platform columns (24 + English code row + discount) — integer amounts, dd.mm.yyyy',
      vatPlatformHintOld:'Old platform columns (22) — 2-decimal amounts, dd/mm/yyyy and the short internal invoice number',
      refreshData:    'Refresh',
      refreshHint:    'Clear cached data and re-read the pages',
      dismiss:        'Dismiss notification',
      creditMadeBy:   'Made by',
      creditFor:      'for Egyptian accountants',
    },
  };
  return strings[lang] ?? strings.ar;
}

// ═════════════════════════════════════════════════════════════════════════════
// CSS — Clean white-first design with professional blue accent
// ═════════════════════════════════════════════════════════════════════════════

function getPanelCSS() {
  return `
/* ── CSS Custom Properties (Light Mode = Default) ───────────────────────── */
#eta-expert-panel {
  --eta-accent:         #2563eb;
  --eta-accent-soft:    #eff6ff;
  --eta-accent-mid:     #bfdbfe;
  --eta-accent-dark:    #1d4ed8;

  --eta-bg:             #ffffff;
  --eta-bg-surface:     #f8fafc;
  --eta-bg-hover:       #f1f5f9;
  --eta-border:         #e2e8f0;
  --eta-border-focus:   #93c5fd;

  --eta-text:           #0f172a;
  --eta-text-2:         #475569;
  --eta-text-3:         #94a3b8;
  --eta-text-inv:       #ffffff;

  --eta-shadow-sm:      0 1px 3px rgba(0,0,0,.06), 0 1px 2px rgba(0,0,0,.04);
  --eta-shadow-md:      0 4px 16px rgba(0,0,0,.08), 0 1px 4px rgba(0,0,0,.04);
  --eta-shadow-lg:      0 20px 48px rgba(0,0,0,.12), 0 4px 12px rgba(0,0,0,.06);

  --eta-green:  #16a34a;  --eta-green-bg:  #f0fdf4;  --eta-green-border:  #bbf7d0;
  --eta-red:    #dc2626;  --eta-red-bg:    #fef2f2;  --eta-red-border:    #fecaca;
  --eta-blue:   #0284c7;  --eta-blue-bg:   #f0f9ff;  --eta-blue-border:   #bae6fd;
  --eta-amber:  #d97706;  --eta-amber-bg:  #fffbeb;  --eta-amber-border:  #fde68a;

  --eta-radius-sm:  6px;
  --eta-radius:     10px;
  --eta-radius-lg:  14px;
  --eta-radius-xl:  20px;

  --eta-font: 'Segoe UI', 'Cairo', 'Tajawal', system-ui, sans-serif;

  font-family: var(--eta-font) !important;
  font-size:   13px !important;
  /* direction is set per language on the element (inline) — see createPanel() */
  box-sizing:  border-box;
  position:    fixed;
  top:         0;
  right:       0;
  z-index:     2147483000;
  /* The portal's own stylesheet also defines an "eta-panel" class (padding:32px,
     white background, its own shadow). Neutralise it on our root — everything
     our panel actually renders lives in the fixed drawer / launcher button. */
  padding:     0;
  background:  transparent;
  box-shadow:  none;
}

/* ── Dark Mode Overrides ─────────────────────────────────────────────────── */
#eta-expert-panel.eta-dark {
  --eta-accent:       #3b82f6;
  --eta-accent-soft:  #1e3a5f;
  --eta-accent-mid:   #1e40af;
  --eta-accent-dark:  #60a5fa;

  --eta-bg:           #0f172a;
  --eta-bg-surface:   #1e293b;
  --eta-bg-hover:     #334155;
  --eta-border:       #334155;
  --eta-border-focus: #3b82f6;

  --eta-text:         #f1f5f9;
  --eta-text-2:       #94a3b8;
  --eta-text-3:       #64748b;
  --eta-text-inv:     #0f172a;

  --eta-shadow-lg:    0 20px 48px rgba(0,0,0,.5), 0 4px 12px rgba(0,0,0,.3);
  --eta-shadow-md:    0 4px 16px rgba(0,0,0,.45), 0 1px 4px rgba(0,0,0,.3);
  --eta-shadow-sm:    0 1px 3px rgba(0,0,0,.4), 0 1px 2px rgba(0,0,0,.3);

  --eta-green-bg: #052e16; --eta-green-border: #166534;
  --eta-red-bg:   #450a0a; --eta-red-border:   #991b1b;
  --eta-blue-bg:  #082f49; --eta-blue-border:  #075985;
  --eta-amber-bg: #451a03; --eta-amber-border: #92400e;
}

*, *::before, *::after { box-sizing: inherit; }

/* ── Launcher Button ─────────────────────────────────────────────────────── */
#eta-expert-panel .eta-launcher-btn {
  position:        fixed;
  top:             50%;
  right:           0;
  transform:       translateY(-50%);
  width:           44px;
  padding:         12px 0;
  border:          none;
  border-radius:   var(--eta-radius-lg) 0 0 var(--eta-radius-lg);
  background:      var(--eta-accent);
  color:           var(--eta-text-inv);
  box-shadow:      -4px 0 20px rgba(37,99,235,.35);
  display:         flex;
  flex-direction:  column;
  align-items:     center;
  gap:             6px;
  cursor:          pointer;
  transition:      width 0.2s ease, box-shadow 0.2s ease, right 0.24s ease;
  overflow:        visible;
}
#eta-expert-panel .eta-launcher-btn:hover {
  width:       52px;
  box-shadow: -6px 0 24px rgba(37,99,235,.5);
}
#eta-expert-panel .eta-launcher-icon svg { width: 22px; height: 22px; }
#eta-expert-panel .eta-launcher-label {
  font-size:   10px;
  font-weight: 800;
  letter-spacing: 0.5px;
  writing-mode: vertical-lr;
  transform:   rotate(180deg);
  line-height: 1;
}
#eta-expert-panel .eta-launcher-pulse {
  position:      absolute;
  top:           8px;
  right:         8px;
  width:         7px;
  height:        7px;
  border-radius: 50%;
  background:    #4ade80;
  box-shadow:    0 0 0 0 rgba(74,222,128,.5);
  animation:     eta-pulse 2s ease infinite;
}
@keyframes eta-pulse {
  0%  { box-shadow: 0 0 0 0   rgba(74,222,128,.5); }
  70% { box-shadow: 0 0 0 5px rgba(74,222,128,0);  }
  100%{ box-shadow: 0 0 0 0   rgba(74,222,128,0);  }
}

/* ── Overlay mask ────────────────────────────────────────────────────────── */
#eta-expert-panel .eta-drawer-mask {
  position:        fixed;
  inset:           0;
  background:      rgba(15,23,42,.35);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
  opacity:         0;
  pointer-events:  none;
  transition:      opacity 0.22s ease;
}

/* ── Side Drawer ─────────────────────────────────────────────────────────── */
#eta-expert-panel .eta-drawer {
  position:   fixed;
  top:        0;
  right:      0;
  width:      min(440px, 95vw);
  height:     100vh;      /* fallback for browsers without dvh */
  height:     100dvh;
  background: var(--eta-bg);
  border-left:1px solid var(--eta-border);
  box-shadow: var(--eta-shadow-lg);
  transform:  translateX(110%);
  transition: transform 0.26s cubic-bezier(.4,0,.2,1);
  display:    flex;
  flex-direction: column;
  overflow:   hidden;
}

#eta-expert-panel.eta-open .eta-drawer-mask { opacity: 1; pointer-events: auto; }
#eta-expert-panel.eta-open .eta-drawer      { transform: translateX(0); }
#eta-expert-panel.eta-open .eta-launcher-btn {
  right: min(440px, 95vw);
  border-radius: var(--eta-radius-lg);
  box-shadow: var(--eta-shadow-md);
}

/* ── Panel Header ────────────────────────────────────────────────────────── */
.eta-panel-header {
  display:         flex;
  align-items:     center;
  justify-content: space-between;
  padding:         0 16px;
  height:          60px;
  background:      var(--eta-bg);
  border-bottom:   1px solid var(--eta-border);
  flex-shrink:     0;
}
.eta-panel-brand  { display: flex; align-items: center; gap: 10px; }
.eta-brand-logo   {
  width:           36px;
  height:          36px;
  border-radius:   var(--eta-radius);
  background:      var(--eta-accent-soft);
  border:          1px solid var(--eta-accent-mid);
  display:         flex;
  align-items:     center;
  justify-content: center;
  color:           var(--eta-accent);
  flex-shrink:     0;
}
.eta-brand-logo svg { width: 20px; height: 20px; }
.eta-brand-text  { display: flex; flex-direction: column; gap: 1px; }
.eta-brand-name  { font-size: 14px; font-weight: 800; color: var(--eta-text); letter-spacing: -.2px; line-height: 1.2; }
.eta-brand-tagline { font-size: 11px; color: var(--eta-text-3); }

.eta-panel-actions { display: flex; gap: 4px; }
.eta-hdr-btn {
  width:           32px;
  height:          32px;
  border-radius:   var(--eta-radius-sm);
  border:          1px solid var(--eta-border);
  background:      var(--eta-bg-surface);
  color:           var(--eta-text-2);
  display:         flex;
  align-items:     center;
  justify-content: center;
  cursor:          pointer;
  transition:      all 0.15s ease;
}
.eta-hdr-btn svg { width: 14px; height: 14px; }
.eta-hdr-btn:hover { background: var(--eta-bg-hover); color: var(--eta-text); border-color: var(--eta-border-focus); }
.eta-hdr-btn.active { background: var(--eta-accent-soft); color: var(--eta-accent); border-color: var(--eta-accent-mid); }
.eta-close-btn:hover { background: var(--eta-red-bg); color: var(--eta-red); border-color: var(--eta-red-border); }

/* ── Panel Body ──────────────────────────────────────────────────────────── */
.eta-panel-body {
  flex:        1;
  min-height:  0;              /* lets the flex child actually scroll */
  overflow-y:  auto;
  padding:     14px;
  display:     flex;
  flex-direction: column;
  gap:         12px;           /* breathing room between section cards */
  scrollbar-width: thin;
  scrollbar-color: var(--eta-border) transparent;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scroll-padding: 14px;
}
.eta-panel-body::-webkit-scrollbar { width: 6px; }
.eta-panel-body::-webkit-scrollbar-track { background: transparent; }
.eta-panel-body::-webkit-scrollbar-thumb { background: var(--eta-border); border-radius: 4px; }
/* Flex children default to flex-shrink:1 — inside a fixed-height flex column that
   squashes every card and clips its content (because sections are
   overflow:hidden) instead of letting the body scroll. Pin their height so the
   panel scrolls normally. */
.eta-panel-body > * { flex-shrink: 0; }

/* ── Sections ────────────────────────────────────────────────────────────── */
.eta-section {
  background:    var(--eta-bg-surface);
  border:        1px solid var(--eta-border);
  border-radius: var(--eta-radius-lg);
  overflow:      hidden;
}
/* The ETA portal ships its own "eta-section" class (display:flex,
   width:fit-content, margin-bottom:24px). Because the shared class name
   matched our cards too, they collapsed to their content width and looked
   cramped. Re-assert the layout we need with id-level specificity so the page
   stylesheet can never shrink or over-space our cards. */
#eta-expert-panel .eta-section {
  display:  block;
  width:    auto;
  margin:   0;
}
.eta-section-header {
  display:     flex;
  align-items: center;
  justify-content: space-between;
  padding:     12px 14px 8px;
  flex-wrap:   wrap;
  gap:         6px;
}
.eta-section-title {
  font-size:   12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: .5px;
  color:       var(--eta-text-3);
}
.eta-cols-section { }
.eta-cols-links {
  display:     flex;
  align-items: center;
  gap:         5px;
  flex-wrap:   wrap;
}
.eta-text-btn {
  background:  none;
  border:      none;
  font-size:   11px;
  font-weight: 600;
  color:       var(--eta-accent);
  cursor:      pointer;
  padding:     2px 0;
  font-family: inherit;
  transition:  opacity .15s;
}
.eta-text-btn:hover { opacity: .75; text-decoration: underline; }
.eta-divider { color: var(--eta-border); font-size: 10px; }

/* ── Quick date-range presets ────────────────────────────────────────────── */
.eta-presets {
  display:    flex;
  flex-wrap:  wrap;
  gap:        6px;
  padding:    0 14px 14px;
}
.eta-preset-btn {
  border:        1px solid var(--eta-border);
  background:    var(--eta-bg);
  color:         var(--eta-text-2);
  border-radius: 999px;
  padding:       5px 11px;
  font-size:     11px;
  font-weight:   600;
  cursor:        pointer;
  font-family:   inherit;
  transition:    all 0.15s ease;
  white-space:   nowrap;
}
.eta-preset-btn:hover {
  background:   var(--eta-accent-soft);
  color:        var(--eta-accent);
  border-color: var(--eta-accent-mid);
}
.eta-preset-btn.active {
  background:   var(--eta-accent-soft);
  color:        var(--eta-accent);
  border-color: var(--eta-accent-mid);
  box-shadow:   0 0 0 1px var(--eta-accent-mid) inset;
}

/* ── Export tools row (fetch-all-details + refresh) ──────────────────────── */
.eta-tools-row {
  display:     flex;
  align-items: center;
  gap:         10px;
  flex-wrap:   wrap;
  padding:     0 14px 10px;
}
.eta-tools-spacer { flex: 1; }
.eta-tools-label  { font-size: 12px; color: var(--eta-text-2); line-height: 1.3; user-select: none; }
.eta-check-inline {
  display:     flex;
  align-items: center;
  gap:         8px;
  cursor:      pointer;
  position:    relative;
}
.eta-check-inline input[type="checkbox"] {
  position:   absolute;
  width:      1px;
  height:     1px;
  margin:     -1px;
  padding:    0;
  border:     0;
  overflow:   hidden;
  clip:       rect(0 0 0 0);
  clip-path:  inset(50%);
  white-space: nowrap;
}
.eta-check-inline input:focus-visible + .eta-checkmark {
  outline:        2px solid var(--eta-accent);
  outline-offset: 2px;
}
.eta-check-inline input:checked + .eta-checkmark {
  background:   var(--eta-accent);
  border-color: var(--eta-accent);
  color:        white;
}
.eta-cache-note {
  display:     flex;
  align-items: center;
  gap:         6px;
  margin:      0 14px 10px;
  padding:     7px 10px;
  border-radius: var(--eta-radius-sm);
  background:  var(--eta-accent-soft);
  border:      1px solid var(--eta-accent-mid);
  color:       var(--eta-text-2);
  font-size:   11px;
  font-weight: 600;
}

/* ── Credits (bottom of the scrollable body) ─────────────────────────────── */
.eta-panel-credit {
  display:         flex;
  align-items:     center;
  justify-content: center;
  gap:             5px;
  flex-wrap:       wrap;
  padding:         2px 4px 4px;
  font-size:       10.5px;
  color:           var(--eta-text-3);
  text-align:      center;
}
.eta-credit-link {
  color:           var(--eta-accent);
  font-weight:     700;
  text-decoration: none;
  border-bottom:   1px solid transparent;
  transition:      color .15s, border-bottom-color .15s;
}
.eta-credit-link:hover { border-bottom-color: currentColor; }
.eta-credit-link:focus-visible { outline: 2px solid var(--eta-accent); outline-offset: 2px; border-radius: 3px; }

/* Column Checkboxes */
.eta-cols-grid {
  display:               grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap:                   1px;
  background:            var(--eta-border);
  border-top:            1px solid var(--eta-border);
}
.eta-col-check {
  display:         flex;
  align-items:     center;
  gap:             8px;
  cursor:          pointer;
  padding:         9px 12px;
  background:      var(--eta-bg-surface);
  transition:      background 0.12s;
  position:        relative;
}
.eta-col-check:hover { background: var(--eta-bg-hover); }

/* Visually hidden, NOT display:none — a display:none checkbox is removed from
   the tab order and cannot be toggled with the keyboard at all. */
.eta-col-check input[type="checkbox"] {
  position:   absolute;
  width:      1px;
  height:     1px;
  margin:     -1px;
  padding:    0;
  border:     0;
  overflow:   hidden;
  clip:       rect(0 0 0 0);
  clip-path:  inset(50%);
  white-space: nowrap;
}
.eta-col-check input:focus-visible + .eta-checkmark {
  outline:        2px solid var(--eta-accent);
  outline-offset: 2px;
}
.eta-checkmark {
  width:           16px;
  height:          16px;
  border-radius:   4px;
  border:          1.5px solid var(--eta-border);
  flex-shrink:     0;
  background:      var(--eta-bg);
  transition:      all 0.15s ease;
  display:         flex;
  align-items:     center;
  justify-content: center;
  color:           transparent;
}
.eta-checkmark svg { width: 9px; height: 8px; }
.eta-col-check input:checked + .eta-checkmark {
  background:  var(--eta-accent);
  border-color:var(--eta-accent);
  color:       white;
}
.eta-col-label { font-size: 12px; color: var(--eta-text); line-height: 1.3; user-select: none; }

/* ── Filters Grid ────────────────────────────────────────────────────────── */
.eta-filters-grid {
  display:               grid;
  /* Flexible form grid: paired fields (from/to, min/max) sit side by side and
     the status select spans the full row. auto-fit lets it fall back to a
     single column on very narrow panels. */
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap:                   10px;
  padding:               4px 14px 14px;
}
.eta-field { display: flex; flex-direction: column; gap: 5px; }
.eta-field-full { grid-column: 1 / -1; }
.eta-field-label { font-size: 11.5px; font-weight: 600; color: var(--eta-text-3); }
.eta-input {
  width:        100%;
  min-height:   38px;
  background:   var(--eta-bg);
  color:        var(--eta-text);
  border:       1px solid var(--eta-border);
  border-radius:var(--eta-radius-sm);
  padding:      9px 11px;
  font-size:    13px;
  font-family:  inherit;
  outline:      none;
  transition:   border-color .15s, box-shadow .15s;
  appearance:   none;
}
.eta-input:focus {
  border-color: var(--eta-accent);
  box-shadow:   0 0 0 3px var(--eta-accent-soft);
}
.eta-input::placeholder { color: var(--eta-text-3); }

/* ── Scope Tabs ──────────────────────────────────────────────────────────── */
.eta-scope-row {
  display:       grid;
  grid-template-columns: 1fr;   /* full-width boxes, like the assistant box */
  gap:           8px;
  padding:       4px 14px 10px;
}
.eta-scope-btn {
  display:     flex;
  align-items: center;
  justify-content: center;
  gap:         6px;
  width:       100%;
  min-height:  40px;
  padding:     8px 10px;
  border:      1.5px solid var(--eta-border);
  border-radius:var(--eta-radius);
  background:  var(--eta-bg);
  color:       var(--eta-text-2);
  font-size:   12px;
  font-weight: 600;
  cursor:      pointer;
  transition:  all 0.15s ease;
  font-family: inherit;
}
.eta-scope-btn svg { width: 13px; height: 13px; flex-shrink: 0; }
.eta-scope-btn:hover  { background: var(--eta-bg-hover); color: var(--eta-text); border-color: var(--eta-border-focus); }
.eta-scope-btn.active {
  background:  var(--eta-accent-soft);
  color:       var(--eta-accent);
  border-color:var(--eta-accent-mid);
  box-shadow:  0 0 0 1px var(--eta-accent-mid) inset;
}

/* ── Export Buttons ──────────────────────────────────────────────────────── */
.eta-export-grid {
  display: grid;
  grid-template-columns: 1fr;   /* full-width boxes, like the assistant box */
  gap:    10px;
  padding:4px 14px 14px;
}
/* Full-width card that FILLS its space: icon on top, label below, centred.
   (A compact horizontal row left the buttons looking too short inside the
   wide panel; the card keeps a comfortable, filled height.) */
.eta-export-btn {
  display:         flex;
  flex-direction:  column;
  align-items:     center;
  justify-content: center;
  gap:             6px;
  width:           100%;
  min-height:      76px;
  padding:         10px 12px;
  border:          1.5px solid var(--eta-border);
  border-radius:   var(--eta-radius);
  background:      var(--eta-bg);
  cursor:          pointer;
  transition:      all 0.18s ease;
  font-family:     inherit;
  text-align:      center;
}
.eta-export-btn:hover { transform: translateY(-2px); box-shadow: var(--eta-shadow-md); }
.eta-export-btn:active { transform: translateY(0); }
.eta-export-btn:disabled { opacity: .45; cursor: not-allowed; transform: none; box-shadow: none; }

.eta-export-icon {
  width:           38px;
  height:          38px;
  flex-shrink:     0;
  border-radius:   var(--eta-radius);
  display:         flex;
  align-items:     center;
  justify-content: center;
  transition:      transform 0.18s ease;
}
.eta-export-btn:hover .eta-export-icon { transform: scale(1.06); }
.eta-export-icon svg { width: 24px; height: 24px; border-radius: 6px; }

.eta-export-text { display: flex; flex-direction: column; gap: 1px; align-items: center; text-align: center; }
.eta-export-text strong { font-size: 12.5px; font-weight: 800; color: var(--eta-text); letter-spacing: .2px; }
.eta-export-text small  { font-size: 10px; color: var(--eta-text-3); }

.eta-excel { border-color: #bbf7d0; }
.eta-excel:hover { border-color: #16a34a; background: #f0fdf4; }
.eta-excel .eta-export-icon { background: #f0fdf4; }

.eta-pdf { border-color: #fecaca; }
.eta-pdf:hover { border-color: #dc2626; background: #fef2f2; }
.eta-pdf .eta-export-icon { background: #fef2f2; }

.eta-csv { border-color: #bae6fd; }
.eta-csv:hover { border-color: #0284c7; background: #f0f9ff; }
.eta-csv .eta-export-icon { background: #f0f9ff; }

.eta-official { border-color: #ddd6fe; }
.eta-official:hover { border-color: #7c3aed; background: #f5f3ff; }
.eta-official .eta-export-icon { background: #f5f3ff; }

.eta-vat { border-color: #99f6e4; }
.eta-vat:hover { border-color: #0d9488; background: #f0fdfa; }
.eta-vat .eta-export-icon { background: #f0fdfa; }

/* ── Modal (VAT dialog) ──────────────────────────────────────────────────── */
#eta-expert-panel .eta-modal-mask {
  position:         fixed;
  inset:            0;
  z-index:          1;
  background:       rgba(15,23,42,.5);
  backdrop-filter:  blur(2px);
  -webkit-backdrop-filter: blur(2px);
}
#eta-expert-panel .eta-modal {
  position:         fixed;
  z-index:          2;
  top:              50%;
  left:             50%;
  transform:        translate(-50%, -50%);
  width:            min(430px, 94vw);
  max-height:       88vh;
  display:          flex;
  flex-direction:   column;
  background:       var(--eta-bg);
  color:            var(--eta-text);
  border:           1px solid var(--eta-border);
  border-radius:    var(--eta-radius-xl);
  box-shadow:       var(--eta-shadow-lg);
  overflow:         hidden;
  font-family:      var(--eta-font);
}
.eta-modal-head {
  display:          flex;
  align-items:      flex-start;
  justify-content:  space-between;
  gap:              10px;
  padding:          16px 16px 12px;
  border-bottom:    1px solid var(--eta-border);
}
.eta-modal-head-text { display: flex; flex-direction: column; gap: 2px; }
.eta-modal-title { font-size: 15px; font-weight: 800; color: var(--eta-text); }
.eta-modal-sub   { font-size: 11px; color: var(--eta-text-3); }
.eta-modal-x {
  width:            30px;
  height:           30px;
  border-radius:    8px;
  border:           1px solid var(--eta-border);
  background:       var(--eta-bg-surface);
  color:            var(--eta-text-2);
  display:          flex;
  align-items:      center;
  justify-content:  center;
  cursor:           pointer;
  flex-shrink:      0;
}
.eta-modal-x svg { width: 12px; height: 12px; }
.eta-modal-body {
  padding:          14px 16px;
  overflow-y:       auto;
  display:          flex;
  flex-direction:   column;
  gap:              14px;
}
.eta-modal-field { display: flex; flex-direction: column; gap: 7px; }
.eta-modal-label { font-size: 11.5px; font-weight: 700; color: var(--eta-text-3); }
.eta-modal-hint  { font-size: 10.5px; color: var(--eta-text-3); line-height: 1.5; }
.eta-modal-note {
  display:          flex;
  flex-direction:   column;
  gap:              4px;
  font-size:        10.5px;
  color:            var(--eta-text-3);
  background:       var(--eta-accent-soft);
  border:           1px solid var(--eta-accent-mid);
  border-radius:    var(--eta-radius);
  padding:          9px 11px;
  line-height:      1.5;
}
.eta-modal-foot { padding: 12px 16px 16px; border-top: 1px solid var(--eta-border); }
.eta-btn-primary {
  width:            100%;
  min-height:       42px;
  border:           none;
  border-radius:    var(--eta-radius);
  background:       var(--eta-accent);
  color:            #fff;
  font-size:        13px;
  font-weight:      800;
  font-family:      inherit;
  cursor:           pointer;
  transition:       filter .15s, transform .1s;
}
.eta-btn-primary:hover   { filter: brightness(1.06); }
.eta-btn-primary:active  { transform: translateY(1px); }
.eta-btn-primary:disabled{ opacity: .5; cursor: progress; }

/* Segmented control */
.eta-seg {
  display:          grid;
  grid-auto-flow:   column;
  grid-auto-columns: 1fr;
  border:           1.5px solid var(--eta-border);
  border-radius:    var(--eta-radius);
  overflow:         hidden;
}
.eta-seg-btn {
  min-height:       36px;
  border:           none;
  border-inline-end: 1px solid var(--eta-border);
  background:       var(--eta-bg);
  color:            var(--eta-text-2);
  font-family:      inherit;
  font-size:        11.5px;
  font-weight:      700;
  cursor:           pointer;
  padding:          6px 8px;
  transition:       background .12s, color .12s;
}
.eta-seg-btn:last-child { border-inline-end: none; }
.eta-seg-btn:hover  { background: var(--eta-bg-hover); color: var(--eta-text); }
.eta-seg-btn.active {
  background:  var(--eta-accent-soft);
  color:       var(--eta-accent);
  box-shadow:  0 0 0 1px var(--eta-accent-mid) inset;
}

/* Dark mode: the export cards above use fixed light tints; on a dark surface
   that produced light text on a light hover background (unreadable). Re-tint
   them with their dark counterparts. */
#eta-expert-panel.eta-dark .eta-excel       { border-color: #166534; }
#eta-expert-panel.eta-dark .eta-excel:hover { background: #052e16; border-color: #22c55e; }
#eta-expert-panel.eta-dark .eta-excel .eta-export-icon { background: #052e16; }

#eta-expert-panel.eta-dark .eta-pdf       { border-color: #7f1d1d; }
#eta-expert-panel.eta-dark .eta-pdf:hover { background: #450a0a; border-color: #f87171; }
#eta-expert-panel.eta-dark .eta-pdf .eta-export-icon { background: #450a0a; }

#eta-expert-panel.eta-dark .eta-csv       { border-color: #075985; }
#eta-expert-panel.eta-dark .eta-csv:hover { background: #082f49; border-color: #38bdf8; }
#eta-expert-panel.eta-dark .eta-csv .eta-export-icon { background: #082f49; }

#eta-expert-panel.eta-dark .eta-official       { border-color: #4c1d95; }
#eta-expert-panel.eta-dark .eta-official:hover { background: #2e1065; border-color: #a78bfa; }
#eta-expert-panel.eta-dark .eta-official .eta-export-icon { background: #2e1065; }

#eta-expert-panel.eta-dark .eta-vat       { border-color: #115e59; }
#eta-expert-panel.eta-dark .eta-vat:hover { background: #042f2e; border-color: #2dd4bf; }
#eta-expert-panel.eta-dark .eta-vat .eta-export-icon { background: #042f2e; }

#eta-expert-panel.eta-dark .eta-status-close:hover { background: rgba(255,255,255,.12); }

/* ── Progress Bar ────────────────────────────────────────────────────────── */
.eta-progress-wrap {
  background:    var(--eta-bg-surface);
  border:        1px solid var(--eta-border);
  border-radius: var(--eta-radius-lg);
  padding:       12px 14px;
}
.eta-progress-header {
  display:         flex;
  justify-content: space-between;
  align-items:     center;
  margin-bottom:   8px;
}
.eta-progress-title { font-size: 12px; font-weight: 600; color: var(--eta-text-2); }
.eta-progress-label { font-size: 11px; color: var(--eta-accent); font-weight: 700; }
.eta-cancel-btn {
  border:        1px solid var(--eta-red-border);
  background:    var(--eta-red-bg);
  color:         var(--eta-red);
  font-size:     11px;
  font-weight:   700;
  border-radius: 999px;
  padding:       3px 10px;
  cursor:        pointer;
  font-family:   inherit;
  align-items:   center;
  gap:           4px;
}
.eta-cancel-btn:hover  { filter: brightness(.96); }
.eta-cancel-btn:disabled { opacity: .55; cursor: default; }
.eta-progress-track {
  height:        8px;
  background:    var(--eta-bg-hover);
  border-radius: 999px;
  overflow:      hidden;
  position:      relative;
}
.eta-progress-bar {
  height:           100%;
  width:            0%;
  background:       linear-gradient(90deg, var(--eta-accent-dark), var(--eta-accent), #60a5fa);
  background-size:  200% 100%;
  border-radius:    999px;
  transition:       width 0.35s cubic-bezier(.4,0,.2,1);
  animation:        eta-shimmer 1.5s ease infinite;
}
/* Unknown total (portal does not expose a page count) → sweeping bar */
.eta-progress-bar.eta-progress-indeterminate {
  width:      35% !important;
  transition: none;
  animation:  eta-indeterminate 1.2s ease-in-out infinite, eta-shimmer 1.5s ease infinite;
}
@keyframes eta-indeterminate {
  0%   { transform: translateX(-100%); }
  100% { transform: translateX(300%); }
}
@keyframes eta-shimmer {
  0%   { background-position: 200% center; }
  100% { background-position: -200% center; }
}

/* ── Status Message (pinned drawer footer) ───────────────────────────────── */
.eta-status-msg {
  display:       flex;
  align-items:   flex-start;
  gap:           8px;
  flex-shrink:   0;              /* never squashed by the flex column */
  margin:        0 14px 14px;
  padding:       10px 12px 10px 14px;
  border-radius: var(--eta-radius-lg);
  font-size:     12px;
  font-weight:   600;
  border:        1px solid transparent;
  max-height:    42vh;           /* long warning lists stay scrollable */
  overflow-y:    auto;
  cursor:        default;
  animation:     eta-status-in 0.18s ease;
  box-shadow:    var(--eta-shadow-md);
}
.eta-status-msg::before {
  content:       '';
  width:         7px;
  height:        7px;
  border-radius: 50%;
  flex-shrink:   0;
  margin-top:    5px;            /* line up with the first text line */
}
.eta-status-text {
  flex:        1;
  min-width:   0;
  line-height: 1.55;
  white-space: normal;
  overflow-wrap: anywhere;
  user-select: text;             /* warnings can be copied */
}
.eta-status-close {
  flex-shrink:    0;
  width:          22px;
  height:         22px;
  margin:         -2px -4px 0 0;
  padding:        0;
  border:         none;
  border-radius:  6px;
  background:     transparent;
  color:          currentColor;
  opacity:        0.7;
  display:        flex;
  align-items:    center;
  justify-content: center;
  cursor:         pointer;
  transition:     opacity 0.15s, background 0.15s;
}
.eta-status-close svg { width: 11px; height: 11px; }
.eta-status-close:hover { opacity: 1; background: rgba(0,0,0,.08); }
.eta-status-close:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }

@keyframes eta-status-in {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}

.eta-status-info    { background: var(--eta-blue-bg);  color: var(--eta-blue);  border-color: var(--eta-blue-border);  }
.eta-status-info::before    { background: var(--eta-blue);  }
.eta-status-success { background: var(--eta-green-bg); color: var(--eta-green); border-color: var(--eta-green-border); }
.eta-status-success::before { background: var(--eta-green); }
.eta-status-error   { background: var(--eta-red-bg);   color: var(--eta-red);   border-color: var(--eta-red-border);   }
.eta-status-error::before   { background: var(--eta-red);   }
.eta-status-warning { background: var(--eta-amber-bg); color: var(--eta-amber); border-color: var(--eta-amber-border); }
.eta-status-warning::before { background: var(--eta-amber); }

/* ── Responsive ──────────────────────────────────────────────────────────── */
@media (max-width: 480px) {
  #eta-expert-panel .eta-drawer { width: 100vw; }
  #eta-expert-panel.eta-open .eta-launcher-btn { right: 100vw; }
  .eta-export-grid { grid-template-columns: 1fr; }
  .eta-panel-body   { padding: 12px; gap: 10px; }
  .eta-cols-grid    { grid-template-columns: 1fr; }
  .eta-filters-grid,
  .eta-export-grid  { padding-left: 12px; padding-right: 12px; }
  .eta-scope-row    { padding-left: 12px; padding-right: 12px; }
  .eta-section-header { padding-left: 12px; padding-right: 12px; }
}

/* Short viewports (small laptops): pack the cards tighter so the whole panel
   stays reachable with minimal scrolling. Only the density changes — nothing
   is hidden. */
@media (max-height: 800px) {
  .eta-panel-body     { padding: 12px; gap: 10px; }
  .eta-section-header { padding: 10px 12px 6px; }
  .eta-input          { min-height: 34px; padding: 7px 10px; }
  .eta-scope-btn      { min-height: 34px; }
  .eta-export-btn     { min-height: 60px; padding: 8px 12px; gap: 5px; }
  .eta-export-icon    { width: 30px; height: 30px; }
  .eta-export-icon svg { width: 20px; height: 20px; }
}

/* ── Reduced motion ──────────────────────────────────────────────────────── */
@media (prefers-reduced-motion: reduce) {
  .eta-progress-bar  { animation: none; }
  .eta-launcher-pulse { animation: none; }
  * { transition-duration: .01ms !important; }
}
`;
}

// ─── Exports ───────────────────────────────────────────────────────────────────
window.ETAPanel = {
  injectPanel,
  togglePanel,
  applyDarkMode,
  updateProgress,
  getSelectedColumns,
  getFilters,
  getFetchAllDetails,
  getTaxColumns,
  getVatOptions,
  openVatModal,
  closeVatModal,
  showStatusMessage,
  showCacheNote,
  applyDatePreset,
  openColumnSelector,
  setCancelHandler,
  clearCancelHandler,
  hideProgress,
};