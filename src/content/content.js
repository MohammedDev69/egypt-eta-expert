/**
 * content.js — Egypt ETA Expert
 *
 * Main orchestrator for the content script world.
 * This file wires together all modules:
 *   ETAStorage  → load settings
 *   ETAi18n     → set language
 *   ETAPanel    → inject the UI
 *   ETAScraper  → read invoice data
 *   ETAPaginator→ handle multi-page scraping
 *
 * It also handles all incoming chrome.runtime messages from the popup.
 *
 * ── SPA Resilience ────────────────────────────────────────────────────────
 * The ETA portal is a SPA (Angular). The URL may change without a full
 * page reload. We use a MutationObserver on document.title (which the SPA
 * updates on every route change) to re-inject the panel after navigation.
 */

'use strict';

let settingsCache = null;

// Scrape cache (in-memory, per session), keyed by export scope.
//
// A full "all pages" scrape can walk dozens of pages; the panel previously
// re-scraped on EVERY export click (Excel, then PDF, then CSV = three full
// passes). The cache keeps the last scrape of each scope so a second export is
// instant; the panel's "Refresh" button (and every SPA navigation) clears it so
// the user is always in control of when fresh data is read. It is deliberately
// NOT persisted — the data leaves memory when the tab closes.
const scrapeCache = new Map();

// How long a cached scrape stays usable. Long enough for the common
// Excel → PDF → CSV sequence, short enough that switching the portal's tab
// (sent/received/search) without a URL change cannot serve stale rows for long.
const SCRAPE_CACHE_TTL_MS = 5 * 60 * 1000;

// ─── Bootstrap ────────────────────────────────────────────────────────────────
(async function init() {
  // 1. Load all settings from storage
  const settings = await getSettings();

  // 2. Configure i18n
  ETAi18n.setLanguage(settings.language);

  // 2b. Start capturing the portal's own documents API so the export can
  //     include the fields the list grid does not render (currency, discounts,
  //     VAT breakdown, addresses, order references).
  if (window.ETAApiCapture) ETAApiCapture.install();

  // 3. Wait for the ETA table to be present in the DOM, then inject the panel
  await waitForTable();
  ETAPanel.injectPanel(settings);
  updateCacheNote();

  // 3b. Per-row "official PDF" button (documents grid only; no-ops elsewhere)
  if (typeof ETAGridActions !== 'undefined') ETAGridActions.install();

  // 4. Listen for SPA navigation and re-inject if needed
  watchForNavigation();

  // 5. Listen for settings changes from popup
  ETAStorage.onChange(handleSettingsChange);

  // 6. Listen for chrome.runtime messages from popup
  chrome.runtime.onMessage.addListener(handlePopupMessage);

  // 7. Listen for export events dispatched by the panel buttons
  document.addEventListener('eta:export', handleExportEvent);

  // 7a. The "official PDF" card downloads the portal's own documents instead
  document.addEventListener('eta:export-official-pdf', handleOfficialPdfEvent);

  // 7c. VAT return report (its own dialog supplies the options)
  document.addEventListener('eta:export-vat', handleVatEvent);

  // 7b. Listen for the panel's refresh button (clears the scrape cache)
  document.addEventListener('eta:refresh-cache', handleRefreshCache);

  // 8. Update badge to show we're active on this tab
  chrome.runtime.sendMessage({
    action: 'SET_BADGE',
    text:   '✓',
    color:  '#1D6F42',
  });

  console.log('[ETA Content] Initialised successfully.');
})();

// ═════════════════════════════════════════════════════════════════════════════
// TABLE DETECTION — wait for the Angular/React SPA to render the table
// ═════════════════════════════════════════════════════════════════════════════

/**
 * waitForTable — returns a Promise that resolves when the invoice table
 * appears in the DOM. Uses MutationObserver with a 15-second timeout.
 */
function waitForTable(timeout = 15000) {
  // The real portal renders a Fluent UI DetailsList (divs), not a <table>.
  // Checking only for <table> made every real page wait the full 15s timeout
  // before the panel appeared; both layouts must satisfy this check.
  const isReady = () =>
    !!document.querySelector(ETA_SELECTORS.gridContainer) ||
    !!document.querySelector(ETA_SELECTORS.table);

  return new Promise((resolve) => {
    // Already there?
    if (isReady()) {
      resolve(true);
      return;
    }

    const observer = new MutationObserver(() => {
      if (isReady()) {
        observer.disconnect();
        clearTimeout(timer);
        resolve(true);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    // Timeout fallback — inject the panel anyway (panel handles missing table gracefully)
    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(false);
    }, timeout);
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// SPA NAVIGATION WATCHER
// ═════════════════════════════════════════════════════════════════════════════

function watchForNavigation() {
  let lastUrl = location.href;

  // Watch for URL changes (pushState / replaceState don't fire popstate)
  const navObserver = new MutationObserver(async () => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      console.log('[ETA Content] SPA navigation detected:', lastUrl);

      // Remove old panel if it exists
      document.getElementById('eta-expert-panel')?.remove();

      // The list on screen belongs to a different route — the cached scrape no
      // longer describes what the user sees, so drop it.
      clearScrapeCache();

      // Wait for new table to render, then re-inject
      await waitForTable(10000);
      const settings = await getSettings(true);
      ETAi18n.setLanguage(settings.language);
      ETAPanel.injectPanel(settings);
    }
  });

  // Observe document.title changes — the most reliable SPA nav signal
  navObserver.observe(document.querySelector('title') || document.head, {
    subtree:   true,
    childList: true,
    characterData: true,
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// MESSAGE HANDLER — from popup.js via chrome.tabs.sendMessage
// ═════════════════════════════════════════════════════════════════════════════

function handlePopupMessage(message, _sender, sendResponse) {
  console.log('[ETA Content] Message from popup:', message.action);

  switch (message.action) {

    // Popup requesting live stats
    case 'GET_STATS': {
      const stats = ETAScraper.getPageStats();
      sendResponse({ success: true, data: stats });
      break;
    }

    case 'RUN_SELECTOR_DIAGNOSTIC': {
      const report = ETAScraper.diagnoseSelectors();
      sendResponse({ success: true, data: report });
      break;
    }

    // Popup toggling the panel visibility
    case 'TOGGLE_PANEL': {
      ETAPanel.togglePanel();
      sendResponse({ success: true });
      break;
    }

    // Popup triggering a quick export of the current page
    case 'EXPORT_CURRENT_PAGE': {
      // The popup decides the format; fall back to Excel.
      const format = message.format === 'pdf' || message.format === 'csv'
        ? message.format
        : 'excel';

      handleExport(format, 'current')
        .then(() => sendResponse({ success: true }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true; // async
    }

    // Popup relaying dark mode toggle
    case 'SET_DARK_MODE': {
      ETAPanel.applyDarkMode(message.value);
      sendResponse({ success: true });
      break;
    }

    // Popup relaying language change
    case 'SET_LANGUAGE': {
      // The popup persists the language before sending this message, so the
      // storage.onChanged handler below rebuilds the panel exactly once.
      // Keep the runtime translator in sync here without a second rebuild.
      ETAi18n.setLanguage(message.value);
      sendResponse({ success: true });
      break;
    }

    default:
      sendResponse({ success: false, error: `Unknown action: ${message.action}` });
  }

  return false;
}

// ═════════════════════════════════════════════════════════════════════════════
// EXPORT EVENT HANDLER — dispatched by panel buttons
// ═════════════════════════════════════════════════════════════════════════════

async function handleExportEvent(event) {
  const { format, scope } = event.detail;
  try {
    await handleExport(format, scope);
  } catch (_err) {
    // handleExport already reported the failure in the panel; rethrowing here
    // would only produce an unhandled promise rejection.
  }
}

async function handleOfficialPdfEvent(event) {
  try {
    await handleOfficialPdfExport(event.detail.scope);
  } catch (_err) {
    // Already reported inside handleOfficialPdfExport.
  }
}

async function handleVatEvent(event) {
  try {
    await handleVatExport(event.detail || {});
  } catch (_err) {
    // Already reported inside handleVatExport.
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// SCRAPE CACHE — avoids re-reading every page on a second export
// ═════════════════════════════════════════════════════════════════════════════

/** The cached scrape for a scope, or null (also drops an expired entry). */
function getCachedScrape(scope) {
  const entry = scrapeCache.get(scope);
  if (!entry) return null;
  if (Date.now() - entry.at > SCRAPE_CACHE_TTL_MS) {
    scrapeCache.delete(scope);
    return null;
  }
  return entry;
}

/** Store a scope's scraped rows + warnings (raw DOM data, before API merge). */
function setCachedScrape(scope, invoices, warnings) {
  // Copy both: the caller keeps mutating `invoices` (API merge, __eta flags)
  // and `warnings` (extra notes per export). Storing the live references would
  // let those mutations leak into the cache and pollute later exports.
  scrapeCache.set(scope, {
    invoices: invoices.map((inv) => ({ ...inv })),
    warnings: [...warnings],
    at: Date.now(),
  });
  updateCacheNote();
}

/** Drop one scope's cache, or the whole cache when scope is omitted. */
function clearScrapeCache(scope) {
  if (scope) scrapeCache.delete(scope);
  else scrapeCache.clear();
}

/** Refresh the small "cached: N — time" line in the panel. */
function updateCacheNote() {
  if (!window.ETAPanel || typeof ETAPanel.showCacheNote !== 'function') return;
  const entry = getCachedScrape('all') || getCachedScrape('current');
  if (!entry) {
    ETAPanel.showCacheNote('');
    return;
  }
  ETAPanel.showCacheNote(ETAi18n.t('cacheStatus', {
    count: entry.invoices.length,
    time:  new Date(entry.at).toLocaleTimeString(),
  }));
}

/** Panel "Refresh" button — forget the cache so the next export re-reads. */
function handleRefreshCache() {
  clearScrapeCache();
  updateCacheNote();
  ETAPanel.showStatusMessage(ETAi18n.t('cacheCleared'), 'success');
}

/**
 * handleExport — the main export orchestration function.
 * Decides whether to scrape one page or all pages, then calls the exporter.
 *
 * @param {'excel'|'pdf'|'csv'} format
 * @param {'current'|'all'} scope
 */
async function handleExport(format, scope) {
  // Disable export buttons during scraping to prevent double-clicks
  setExportButtonsDisabled(true);

  // Cancellation only matters for the multi-page path
  const controller = new AbortController();

  try {
    const settings = await getSettings();

    let invoices = [];
    let warnings = [];
    let cancelled = false;
    let fromCache = false;

    const cached = getCachedScrape(scope);

    if (cached) {
      // ── Cached scrape ────────────────────────────────────────────────────
      // A previous export in this session already read these pages; reuse it
      // instead of walking them again. The panel's "Refresh" re-reads.
      invoices  = cached.invoices.map((inv) => ({ ...inv }));
      warnings  = [...cached.warnings];
      fromCache = true;
      ETAPanel.showStatusMessage(ETAi18n.t('usingCache', { count: invoices.length }), 'info');

    } else if (scope === 'all' && settings.autoPages) {
      // ── Multi-page scraping ──────────────────────────────────────────────
      ETAPanel.showStatusMessage(ETAi18n.t('scrapingPage', { current: 1, total: '?' }), 'info');
      ETAPanel.setCancelHandler(() => controller.abort());

      const result = await ETAPaginator.scrapeAllPages({
        delayMs:      settings.scrapeDelay ?? 1200,
        onPageScraped: (current, total) => {
          ETAPanel.updateProgress(current, total ?? 0);
        },
        signal: controller.signal,
      });

      ETAPanel.clearCancelHandler();

      invoices  = result.invoices;
      warnings  = result.warnings;
      cancelled = result.cancelled;

      if (cancelled) {
        ETAPanel.hideProgress();
        ETAPanel.showStatusMessage(ETAi18n.t('cancelled'), 'warning');
        return;
      }

      setCachedScrape(scope, invoices, warnings);

    } else {
      // ── Single page scraping ─────────────────────────────────────────────
      const result = ETAScraper.scrapeCurrentPage();
      invoices = result.invoices;
      warnings = result.warnings;

      // The user asked for every page but auto-pagination is switched off —
      // say so instead of silently exporting one page.
      if (scope === 'all' && !settings.autoPages) {
        warnings.push(ETAi18n.t('autoPagesOff'));
      }

      setCachedScrape(scope, invoices, warnings);
    }

    if (invoices.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('noDataFound'), 'warning');
      return;
    }

    // Warnings are surfaced to the user — not just logged. A silently
    // truncated export is worse than a noisy one.
    if (warnings.length > 0) {
      console.warn('[ETA Content] Scraping warnings:', warnings);
    }

    // Get the columns the user selected
    const selectedColumns = ETAPanel.getSelectedColumns();
    if (!selectedColumns || selectedColumns.length === 0) {
      ETAPanel.openColumnSelector?.();
      ETAPanel.showStatusMessage(ETAi18n.t('noColumnsSelected'), 'error');
      return;
    }

    // Enrich with the portal's own API data. The search response (captured as
    // the list loads) supplies the totals and party names/tax ids; the fields
    // that only exist in the per-document DETAIL response (currency, VAT,
    // addresses, order references) are fetched on demand — when the user
    // selected one of those columns, or when they ticked "fetch details for
    // all invoices".
    let needDetail = false;
    if (window.ETAApiCapture) {
      needDetail = ETAApiCapture.needsDetail(selectedColumns) ||
                   (typeof ETAPanel.getFetchAllDetails === 'function' && ETAPanel.getFetchAllDetails());
      invoices = await ETAApiCapture.enrich(invoices, {
        needDetail,
        onProgress: (done, total) => {
          ETAPanel.updateProgress(done, total,
            ETAi18n.t('fetchingDetails', { current: done, total }));
        },
      });
      if (needDetail) ETAPanel.hideProgress();
    }

    // ── Dynamic tax columns ──────────────────────────────────────────────────
    // One column per tax type that actually occurs in the captured tax totals
    // (tax_T1, tax_T2, … tax_T4). A document without that tax keeps an empty
    // cell, so nothing is ever invented.
    let exportColumns = selectedColumns;
    if (window.ETAApiCapture && needDetail &&
        (typeof ETAPanel.getTaxColumns !== 'function' || ETAPanel.getTaxColumns())) {
      const taxColumns = ETAApiCapture.collectTaxColumns(invoices)
        .filter((key) => !selectedColumns.includes(key));
      if (taxColumns.length > 0) exportColumns = selectedColumns.concat(taxColumns);
    }

    // If the user asked for API-derived columns but the portal never handed us
    // its documents payload, those cells will be empty — say so up front
    // instead of silently exporting half-empty rows.
    if (!(window.ETAApiCapture && ETAApiCapture.hasAny())) {
      if (needDetail || selectedColumns.some((k) => ['totalSalesAmount', 'discountAmount', 'netAmount', 'vatAmount'].includes(k))) {
        warnings.push(ETAi18n.t('apiCaptureMissing'));
      }
    } else if (needDetail && ETAApiCapture.lastDetailFailures > 0) {
      warnings.push(ETAi18n.t('detailFetchPartial', { count: ETAApiCapture.lastDetailFailures }));
    }

    const filters = ETAPanel.getFilters ? ETAPanel.getFilters() : {};

    // Filters that match nothing are not an error — say so plainly instead of
    // letting the exporter throw and reporting "export failed".
    const matching = ETAExporter.applyFilters(invoices, filters);
    if (matching.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('noDataAfterFilters'), 'warning');
      return;
    }
    if (matching.length < invoices.length) {
      warnings.push(ETAi18n.t('filtersApplied', { kept: matching.length, total: invoices.length }));
    }

    // Detect company name for smart filename
    const companyName = await detectCompanyName(settings);

    // Build export options
    const exportOptions = {
      invoices,
      selectedColumns: exportColumns,
      filters,
      companyName,
      language: settings.language,
      format,
    };

    // ── Trigger export ────────────────────────────────────────────────────
    ETAPanel.showStatusMessage(
      ETAi18n.t(
        format === 'excel'
          ? 'exportingExcel'
          : (format === 'pdf' ? 'exportingPdf' : 'exportingCsv')
      ),
      'info'
    );

    await ETAExporter.export(exportOptions);

    // ── Record this export in storage ─────────────────────────────────────
    await ETAStorage.recordExport({
      rowCount: matching.length,
      format,
      scope,
      filters,
    });

    // Success + any warnings, in one message so nothing overwrites anything.
    const successText = ETAi18n.t('exportSuccess', { count: matching.length })
      + (fromCache ? ` · ${ETAi18n.t('usedCache')}` : '')
      + (warnings.length ? ` — ${warnings.join(' · ')}` : '');

    ETAPanel.showStatusMessage(
      successText,
      warnings.length ? 'warning' : 'success'
    );

    // Update badge to show export count
    chrome.runtime.sendMessage({
      action: 'SET_BADGE',
      text:   String(matching.length > 999 ? '999+' : matching.length),
      color:  '#1D6F42',
    });

  } catch (err) {
    console.error('[ETA Content] Export failed:', err);
    ETAPanel.showStatusMessage(
      ETAi18n.t('exportError', { error: err.message }), 'error'
    );
    throw err;
  } finally {
    ETAPanel.clearCancelHandler();
    setExportButtonsDisabled(false);
  }
}

/**
 * handleOfficialPdfExport — downloads the portal's OWN PDF for every invoice in
 * scope and lets the exporter pack them into one ZIP.
 *
 * Different from `handleExport('pdf')`: that renders a report from the scraped
 * fields; this fetches the signed document the tax authority issues.
 *
 * @param {'current'|'all'} scope
 */
async function handleOfficialPdfExport(scope) {
  setExportButtonsDisabled(true);
  const controller = new AbortController();

  try {
    const settings = await getSettings();
    let invoices = [];

    const cached = getCachedScrape(scope);

    if (cached) {
      invoices = cached.invoices.map((inv) => ({ ...inv }));
    } else if (scope === 'all' && settings.autoPages) {
      ETAPanel.setCancelHandler(() => controller.abort());

      const result = await ETAPaginator.scrapeAllPages({
        delayMs: settings.scrapeDelay ?? 1200,
        onPageScraped: (current, total) => {
          ETAPanel.updateProgress(current, total ?? 0);
        },
        signal: controller.signal,
      });

      ETAPanel.clearCancelHandler();

      if (result.cancelled) {
        ETAPanel.hideProgress();
        ETAPanel.showStatusMessage(ETAi18n.t('cancelled'), 'warning');
        return;
      }
      invoices = result.invoices;
      setCachedScrape(scope, invoices, result.warnings);
    } else {
      const result = ETAScraper.scrapeCurrentPage();
      invoices = result.invoices;
      setCachedScrape(scope, invoices, result.warnings);
    }

    if (invoices.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('noDataFound'), 'warning');
      return;
    }

    const filters  = ETAPanel.getFilters ? ETAPanel.getFilters() : {};
    const matching = ETAExporter.applyFilters(invoices, filters);

    if (matching.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('noDataAfterFilters'), 'warning');
      return;
    }

    const companyName = await detectCompanyName(settings);

    ETAPanel.showStatusMessage(ETAi18n.t('exportingOfficialPdf'), 'info');

    const result = await ETAExporter.exportOfficialPdf({
      invoices: matching,
      companyName,
      language: settings.language,
      onProgress: (done, total) => {
        ETAPanel.updateProgress(done, total,
          ETAi18n.t('officialPdfProgress', { current: done, total }));
      },
    });

    ETAPanel.hideProgress();

    let text = ETAi18n.t('officialPdfDone', { count: result.downloaded });
    if (result.failures > 0) {
      text += ` — ${ETAi18n.t('officialPdfPartial', { count: result.failures })}`;
    }

    ETAPanel.showStatusMessage(text, result.failures > 0 ? 'warning' : 'success');

  } catch (err) {
    console.error('[ETA Content] Official PDF export failed:', err);
    ETAPanel.showStatusMessage(
      ETAi18n.t('exportError', { error: err.message }), 'error'
    );
  } finally {
    ETAPanel.clearCancelHandler();
    setExportButtonsDisabled(false);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// VAT RETURN EXPORT
// ═════════════════════════════════════════════════════════════════════════════

/**
 * handleVatExport — builds the VAT return (تقرير ض.ق.م) in the exact format the
 * chosen ETA platform expects.
 *
 * Differences from a normal export:
 *  • details are ALWAYS fetched (a return needs every line and every tax), and
 *    the detail cache means a second run is instant;
 *  • documents that must not appear in a return (cancelled, invalid, cancel
 *    requested) are excluded and the count is reported;
 *  • the status filter is ignored — the return has its own rules.
 *
 * @param {object} options — { reportType, platform, format, shape,
 *                             productDescription, productName, address, scope }
 */
async function handleVatExport(options) {
  setExportButtonsDisabled(true);
  const controller = new AbortController();

  try {
    const settings = await getSettings();
    const scope    = options.scope || 'current';
    const reportType = options.reportType === 'purchases' ? 'purchases' : 'sales';
    const platform   = options.platform === 'old' ? 'old' : 'new';

    // ── 1. Rows (cached scrape when available) ────────────────────────────
    let invoices = [];
    const cached = getCachedScrape(scope);

    if (cached) {
      invoices = cached.invoices.map((inv) => ({ ...inv }));
    } else if (scope === 'all' && settings.autoPages) {
      ETAPanel.setCancelHandler(() => controller.abort());

      const result = await ETAPaginator.scrapeAllPages({
        delayMs: settings.scrapeDelay ?? 1200,
        onPageScraped: (current, total) => ETAPanel.updateProgress(current, total ?? 0),
        signal: controller.signal,
      });

      ETAPanel.clearCancelHandler();

      if (result.cancelled) {
        ETAPanel.hideProgress();
        ETAPanel.showStatusMessage(ETAi18n.t('cancelled'), 'warning');
        return;
      }
      invoices = result.invoices;
      setCachedScrape(scope, invoices, result.warnings);
    } else {
      const result = ETAScraper.scrapeCurrentPage();
      invoices = result.invoices;
      setCachedScrape(scope, invoices, result.warnings);
    }

    if (invoices.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('noDataFound'), 'warning');
      return;
    }

    // ── 2. Details for every document (the return needs lines + taxes) ────
    if (!window.ETAApiCapture) {
      ETAPanel.showStatusMessage(ETAi18n.t('apiCaptureMissing'), 'error');
      return;
    }

    invoices = await ETAApiCapture.enrich(invoices, {
      needDetail: true,
      onProgress: (done, total) => {
        ETAPanel.updateProgress(done, total,
          ETAi18n.t('fetchingDetails', { current: done, total }));
      },
    });
    ETAPanel.hideProgress();

    // ── 3. Date filter + the return's own exclusion rules ─────────────────
    const filters = ETAPanel.getFilters ? ETAPanel.getFilters() : {};
    let pool = ETAExporter.applyFilters(invoices, {
      fromDate: filters.fromDate,
      toDate:   filters.toDate,
    });

    let excluded = 0;
    pool = pool.filter((invoice) => {
      const status = String(invoice.status || '');
      // A cancelled / invalid document must not appear in a VAT return, and
      // neither must one whose cancellation is still pending.
      if (status === 'cancelled' || status === 'invalid' || status === 'validCancelled') {
        excluded++;
        return false;
      }
      return true;
    });

    if (pool.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('vatNoRows'), 'warning');
      return;
    }

    // ── 4. Build the rows ─────────────────────────────────────────────────
    const built = ETAVAT.buildRows({
      invoices: pool,
      reportType,
      platform,
      detailed: options.shape !== 'summary',
      defaults: {
        productName:        options.productName || '',
        address:            options.address || '',
        productDescription: options.productDescription || 'auto',
      },
    });

    if (built.rows.length === 0) {
      ETAPanel.showStatusMessage(ETAi18n.t('vatNoRows'), 'warning');
      return;
    }

    const taxId       = detectTaxpayerId(pool, reportType);
    const companyName = await detectCompanyName(settings);

    ETAPanel.showStatusMessage(ETAi18n.t('vatBuilding'), 'info');

    // ── 5. Emit ───────────────────────────────────────────────────────────
    let dataUrl;
    let filename;

    if (options.format === 'excel') {
      dataUrl  = await ETAVAT.buildExcel({ rows: built.rows, reportType, platform, companyName, taxId });
      filename = ETAVAT.lastFilename;
    } else {
      const csv = ETAVAT.toCsv(built.rows, { reportType, platform, taxId });
      dataUrl  = `data:text/csv;charset=utf-8,${encodeURIComponent(csv.content)}`;
      filename = csv.filename;
    }

    await ETAExporter.downloadDataUrl(dataUrl, filename);

    // ── 6. Report the result, including everything that needs review ──────
    const totals = built.totals;
    let text = ETAi18n.t('vatDone', {
      count: totals.count,
      net:   _fmtAmount(totals.netAmount),
      tax:   _fmtAmount(totals.taxAmount),
      total: _fmtAmount(totals.total),
    });

    const notes = [];
    if (excluded)                          notes.push(ETAi18n.t('vatSkippedDocs', { count: excluded }));
    if (built.warnings.noLines)            notes.push(ETAi18n.t('vatWarnNoLines', { count: built.warnings.noLines }));
    if (built.warnings.noTaxData)          notes.push(ETAi18n.t('vatWarnNoTaxData', { count: built.warnings.noTaxData }));
    if (built.warnings.unknownProductType) notes.push(ETAi18n.t('vatWarnProductType', { count: built.warnings.unknownProductType }));
    if (built.nationalIdFilled)            notes.push(ETAi18n.t('vatWarnNationalId', { count: built.nationalIdFilled }));
    if (built.warnings.missingVatId)       notes.push(ETAi18n.t('vatWarnMissingVatId', { count: built.warnings.missingVatId }));

    if (notes.length > 0) text += ` — ${notes.join(' · ')}`;

    ETAPanel.showStatusMessage(text, notes.length ? 'warning' : 'success', { duration: 12000 });

    await ETAStorage.recordExport({
      rowCount: totals.count,
      format: 'vat',
      scope,
      filters,
    });

    chrome.runtime.sendMessage({
      action: 'SET_BADGE',
      text:   String(totals.count > 999 ? '999+' : totals.count),
      color:  '#1D6F42',
    });

  } catch (err) {
    console.error('[ETA Content] VAT export failed:', err);
    ETAPanel.showStatusMessage(ETAi18n.t('exportError', { error: err.message }), 'error');
  } finally {
    ETAPanel.clearCancelHandler();
    setExportButtonsDisabled(false);
  }
}

/**
 * detectTaxpayerId — the taxpayer's own registration number, used in the report
 * filename. For a sales return that is the issuer; for purchases it is the
 * receiver (us). The most frequent value wins.
 */
function detectTaxpayerId(invoices, reportType) {
  const key = reportType === 'purchases' ? 'buyerTaxId' : 'sellerTaxId';
  const counts = new Map();

  for (const invoice of invoices || []) {
    const id = String(invoice[key] || '').replace(/\D/g, '');
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }

  let best = '';
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) { best = id; bestCount = count; }
  }
  return best;
}

/** Thousands-separated amount for status messages. */
function _fmtAmount(value) {
  return Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// SETTINGS CHANGE HANDLER — storage.onChanged relay
// ═════════════════════════════════════════════════════════════════════════════

function handleSettingsChange(changes) {
  settingsCache = { ...(settingsCache || {}), ...changes };

  if ('darkMode' in changes) {
    ETAPanel.applyDarkMode(changes.darkMode);
  }
  if ('language' in changes) {
    ETAi18n.setLanguage(changes.language);
    // The panel's static labels come from getStrings(lang) at build time, so a
    // language change needs a rebuild — otherwise only dynamic messages switch.
    reinjectPanel(changes.language);
  }
}

/**
 * reinjectPanel — removes and rebuilds the injected panel.
 * Used when a setting that is baked into the panel markup changes (language).
 */
function reinjectPanel(languageOverride) {
  if (!document.getElementById('eta-expert-panel')) return;

  document.getElementById('eta-expert-panel').remove();
  getSettings(true).then((settings) => {
    ETAPanel.injectPanel({
      ...settings,
      ...(languageOverride ? { language: languageOverride } : {}),
    });
    updateCacheNote();
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// HELPERS
// ═════════════════════════════════════════════════════════════════════════════

/** Disable or re-enable the panel's export buttons */
function setExportButtonsDisabled(disabled) {
  const panel = document.getElementById('eta-expert-panel');
  if (!panel) return;
  panel.querySelectorAll('.eta-export-btn').forEach(btn => {
    btn.disabled = disabled;
    btn.style.opacity = disabled ? '0.5' : '1';
  });
}

/**
 * detectCompanyName — tries to read the logged-in company name from the
 * ETA portal's header/nav. Used for smart filename generation.
 * Falls back to the stored name, then to a generic fallback.
 */
async function detectCompanyName(settings) {
  // Common ETA portal selectors for the company name in the header.
  // First entry is verified against the live portal: the taxpayer's own name
  // renders in a Fluent Persona in the header user menu.
  const nameSelectors = [
    '.header-user-menu-avatar .ms-Persona-primaryText',
    '[class*="header-user-menu"] .ms-Persona-primaryText',
    '[class*="company-name"]',
    '[class*="taxpayer-name"]',
    'header [class*="taxpayer"]',
    '[class*="user-info"] span[class*="name"]',
    '.navbar [class*="company"]',
  ];

  for (const selector of nameSelectors) {
    const el = document.querySelector(selector);
    const name = el?.textContent?.trim();

    // Only accept something that actually looks like a party name. The old
    // code cached the first match — including menu labels like "Profile" —
    // into storage permanently, so every future filename was wrong.
    if (!name || name.length < 3 || name.length > 80) continue;
    if (!/[\u0600-\u06FFA-Za-z]/.test(name)) continue;
    if (/^(home|dashboard|profile|settings|logout|تسجيل|الرئيسية|حسابي)$/i.test(name)) continue;

    // Save it for future sessions
    await ETAStorage.set({ companyName: name });
    return name;
  }

  // Fall back to stored name
  return settings.companyName || 'ETA';
}

async function getSettings(forceRefresh = false) {
  if (!forceRefresh && settingsCache) return settingsCache;
  settingsCache = await ETAStorage.getAllSettings();
  return settingsCache;
}