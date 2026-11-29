/**
 * pagination.js — Egypt ETA Expert
 *
 * Handles automatic multi-page scraping.
 * Strategy:
 *  1. Scrape the current page.
 *  2. Click "Next Page".
 *  3. Wait for the DOM to update (MutationObserver + polling fallback).
 *  4. Repeat until there is no "Next" button or the page limit is reached.
 *
 * Safety:
 *  - Max 500 pages per session (prevents runaway loops).
 *  - Configurable delay between page turns to avoid rate limiting.
 *  - AbortSignal support: the user can cancel mid-scrape from the panel.
 *  - `cancelled` is reported back so the caller never presents a partial
 *    dataset as if it were complete.
 */

'use strict';

const ETAPaginator = {

  // Safety cap — prevents infinite loops if "Next" never disables
  MAX_PAGES: 500,
  MAX_NEXT_RETRIES: 2,

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * scrapeAllPages — scrapes every page and returns the combined dataset.
   *
   * @param {object}   options
   * @param {number}   options.delayMs       — ms to wait between page turns
   * @param {Function} options.onPageScraped — progress callback(current, total, invoices)
   * @param {AbortSignal} options.signal     — allows cancellation
   *
   * @returns {Promise<{invoices: object[], pageCount: number, warnings: string[], cancelled: boolean}>}
   */
  async scrapeAllPages({ delayMs = 1200, onPageScraped, signal } = {}) {
    const allInvoices = [];
    const allWarnings = [];
    let   pageNumber  = 1;
    let   cancelled   = false;

    // ★ Rewind to the first page before scraping.
    // The panel re-scrapes on every export click, and a full scrape leaves the
    // list on its last page. Without this, the second export (e.g. PDF after
    // Excel) started from page N and silently exported only the last page's
    // rows — verified: 45 rows for Excel, then 5 for PDF/CSV.
    await ETAPaginator._goToFirstPage({ delayMs, signal });

    if (signal?.aborted) {
      return { invoices: [], pageCount: 0, warnings: [], cancelled: true };
    }

    // Detect total page count upfront (best-effort; may be null)
    const totalPages = ETAScraper._detectTotalPages();

    while (pageNumber <= ETAPaginator.MAX_PAGES) {

      // ── Abort check ──────────────────────────────────────────────────────
      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      // ── Scrape the current page ───────────────────────────────────────────
      console.log(`[ETA Paginator] Scraping page ${pageNumber}...`);
      const { invoices, warnings } = ETAScraper.scrapeCurrentPage();
      allInvoices.push(...invoices);
      allWarnings.push(...warnings);

      // ── Fire progress callback ────────────────────────────────────────────
      if (onPageScraped) {
        onPageScraped(pageNumber, totalPages, invoices);
      }

      // Update the injected panel's progress bar
      if (window.ETAPanel) {
        const msg = ETAi18n.t('scrapingPage', {
          current: pageNumber,
          total:   totalPages ?? '?',
        });
        ETAPanel.updateProgress(pageNumber, totalPages ?? 0, msg);
      }

      // ── Try to go to the next page ────────────────────────────────────────
      const nextBtn = ETAPaginator._findNextButton();

      if (!nextBtn || ETAPaginator._isButtonDisabled(nextBtn)) {
        console.log(`[ETA Paginator] Reached last page at page ${pageNumber}.`);
        break;
      }

      // Snapshot the first row so we can detect when the DOM has updated.
      const firstRowSnapshot = ETAPaginator._getFirstRowText();

      const updated = await ETAPaginator._goToNextPageWithRetry({
        nextBtn,
        firstRowSnapshot,
        delayMs,
        signal,
      });

      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      if (!updated) {
        // DOM didn't change — something went wrong on the portal side
        allWarnings.push(ETAi18n.t('paginationError'));
        console.warn('[ETA Paginator] Table did not update after next-page click.');
        break;
      }

      pageNumber++;

      // Short polite delay keeps the UI responsive without over-waiting.
      await ETAPaginator._sleep(Math.min(350, Math.max(120, Math.floor(delayMs / 3))));
    }

    // Final progress update
    if (window.ETAPanel && !cancelled) {
      const finalMsg = ETAi18n.t('scrapingDone', {
        count: allInvoices.length,
        pages: pageNumber,
      });
      ETAPanel.updateProgress(pageNumber, pageNumber, finalMsg);
    }

    return {
      invoices:  typeof ETAScraper._dedupe === 'function' ? ETAScraper._dedupe(allInvoices) : allInvoices,
      pageCount: pageNumber,
      // The same warning (e.g. "1 credit note converted") is produced on every
      // page that has one; identical repeats are noise, not information.
      warnings:  [...new Set(allWarnings)],
      cancelled,
    };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — PAGE POSITION
  // ═══════════════════════════════════════════════════════════════════════════

  /** Read the pager's page-number buttons, with their number and active flag. */
  _getPageButtons() {
    const pager = document.querySelector('.eta-pagination-pageselector');
    if (!pager) return [];

    const visible = (el) => el.offsetWidth > 0 || el.offsetHeight > 0;
    let els = [...pager.querySelectorAll('button, a, [role="button"]')].filter(visible);
    if (els.length === 0) {
      // Some pagers put the click handler on an <li> wrapper.
      els = [...pager.querySelectorAll('li')].filter(visible);
    }

    return els.map((el) => {
      const digits = ETAScraper._toWesternDigits((el.textContent || '').trim())
        .replace(/[^\d]/g, '');
      return {
        el,
        page: digits ? parseInt(digits, 10) : null,
        active:
          el.getAttribute('aria-current') === 'page' ||
          el.getAttribute('aria-selected') === 'true' ||
          /\b(active|selected|is-selected|current)\b/i.test(String(el.className)),
      };
    });
  },

  /**
   * _goToFirstPage — rewinds the list to page 1 before a full scrape.
   *
   * Returns true when the list is on page 1 (or has only one page). Never
   * throws: if the pager cannot be driven, the scrape still proceeds from
   * wherever it is.
   */
  async _goToFirstPage({ delayMs = 800, signal } = {}) {
    const numbered = ETAPaginator._getPageButtons().filter((b) => b.page != null);
    if (numbered.length === 0) return true;         // single page / no pager

    const active = numbered.find((b) => b.active);
    if (active && active.page <= 1) return true;

    // A rendered "1" button is the cheapest and most reliable way back.
    if (active) {
      const firstPage = numbered
        .filter((b) => b.page === 1)
        .sort((a, b) => a.page - b.page)[0];

      if (firstPage) {
        const snapshot = ETAPaginator._getFirstRowText();
        firstPage.el.click();
        await ETAPaginator._waitForTableUpdate(snapshot, Math.max(4000, delayMs * 3), signal);
        return true;
      }
    }

    // Windowed pager ("4 5 6 … 20") with no page 1 in view, or no active
    // marker at all: step backwards until "previous" disables.
    for (let i = 0; i < 100; i++) {
      if (signal?.aborted) return false;

      const prev = ETAPaginator._findPrevButton();
      if (!prev || ETAPaginator._isButtonDisabled(prev)) break;

      const snapshot = ETAPaginator._getFirstRowText();
      prev.click();
      const moved = await ETAPaginator._waitForTableUpdate(
        snapshot, Math.max(4000, delayMs * 3), signal
      );
      if (!moved) break;
    }

    return true;
  },

  /** The "previous page" control, by label or by page number. */
  _findPrevButton() {
    for (const selector of ETA_SELECTORS.prevPageBtn) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const btn = el.closest('button, a, [role="button"]') || el;
      if (btn.offsetWidth === 0 && btn.offsetHeight === 0) continue;
      return btn;
    }

    const numbered = ETAPaginator._getPageButtons().filter((b) => b.page != null);
    const active = numbered.find((b) => b.active);
    const current = active ? active.page : null;
    if (current == null || current <= 1) return null;

    const prevPage = numbered.find((b) => b.page === current - 1);
    return prevPage ? prevPage.el : null;
  },

  async _goToNextPageWithRetry({ nextBtn, firstRowSnapshot, delayMs, signal }) {
    const maxAttempts = ETAPaginator.MAX_NEXT_RETRIES + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) return false;

      if (attempt > 1) {
        const freshBtn = ETAPaginator._findNextButton();
        if (!freshBtn || ETAPaginator._isButtonDisabled(freshBtn)) return false;
        nextBtn = freshBtn;
      }

      nextBtn.click();

      const waitMs = Math.max(4000, delayMs * (attempt + 2));
      const updated = await ETAPaginator._waitForTableUpdate(firstRowSnapshot, waitMs, signal);
      if (updated) return true;

      console.warn(`[ETA Paginator] Next-page attempt ${attempt}/${maxAttempts} failed.`);
      await ETAPaginator._sleep(200 * attempt);
    }

    return false;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — BUTTON DETECTION
  // ═══════════════════════════════════════════════════════════════════════════

  /** Try each next-page selector in order; return the first usable control */
  _findNextButton() {
    for (const selector of ETA_SELECTORS.nextPageBtn) {
      const el = document.querySelector(selector);
      if (!el) continue;

      // Some selectors match the icon inside the button, not the button itself.
      const btn = el.closest('button, a, [role="button"]') || el;

      // Skip controls that are not rendered at all (Fluent keeps empty
      // wrappers in the DOM, e.g. .eta-pagination-pageselector on a 1-page list).
      if (btn.offsetWidth === 0 && btn.offsetHeight === 0) continue;

      return btn;
    }

    // Structural fallback: the ETA pager renders page-number buttons inside
    // .eta-pagination-pageselector (empty when there is a single page). Pick
    // the first page number AFTER the active one — that is always "next",
    // whatever the button's label or icon happens to be.
    return ETAPaginator._findNextPageNumberButton();
  },

  /** Page-number heuristic for the portal's own pager. Returns null when 1 page. */
  _findNextPageNumberButton() {
    const numbered = ETAPaginator._getPageButtons().filter((b) => b.page != null);
    if (numbered.length === 0) return null;

    const active = numbered.find((b) => b.active);
    const activePage = active && active.page != null ? active.page : 1;

    const candidates = numbered
      .filter((b) => b.page > activePage)
      .sort((a, b) => a.page - b.page);

    return candidates.length ? candidates[0].el : null;
  },

  /**
   * _isButtonDisabled — checks all the ways a "Next" button can be disabled.
   * The ETA portal uses several patterns (disabled attr, aria-disabled, CSS
   * class, and Angular Material's reduced opacity).
   *
   * The opacity check is deliberately lenient: a button fading in/out during
   * an animation is not disabled, and treating it as disabled silently stops
   * the scrape one page early.
   */
  _isButtonDisabled(btn) {
    if (!btn) return true;
    if (btn.disabled) return true;
    if (btn.getAttribute('aria-disabled') === 'true') return true;
    if (btn.classList.contains('disabled')) return true;
    if (btn.classList.contains('is-disabled')) return true;          // Fluent UI
    if (btn.classList.contains('mat-button-disabled')) return true;  // Angular Material

    // A control with pointer-events:none cannot be clicked either.
    const style = window.getComputedStyle(btn);
    if (style.pointerEvents === 'none') return true;

    // Angular Material adds opacity to disabled buttons (usually 0.38–0.5).
    // Ignore anything that could just be a transition.
    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity <= 0.3) return true;

    if (style.visibility === 'hidden') return true;

    return false;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DOM CHANGE DETECTION
  // ═══════════════════════════════════════════════════════════════════════════

  /** Get the text of the first data row (used as a change-detection snapshot) */
  _getFirstRowText() {
    const found = typeof ETAScraper !== 'undefined' && ETAScraper._findList
      ? ETAScraper._findList()
      : null;
    const rows = found ? ETAScraper._getRows(found) : [];
    return rows[0]?.textContent?.trim() ?? '';
  },

  /**
   * _waitForTableUpdate — waits until the first row's text changes
   * (meaning the new page has loaded), or until the timeout expires.
   *
   * @param {string}      oldFirstRowText — snapshot before the click
   * @param {number}      maxWait         — max ms to wait
   * @param {AbortSignal} signal          — optional cancellation
   * @returns {Promise<boolean>}          — true if the table updated
   */
  _waitForTableUpdate(oldFirstRowText, maxWait = 8000, signal) {
    return new Promise((resolve) => {
      // Observe the list's PARENT: Fluent replaces the whole .ms-DetailsList
      // node when it re-renders, so observing the list itself would never see
      // the swap. The polling fallback below covers any remaining case.
      const listEl = document.querySelector(ETA_SELECTORS.gridContainer) ||
                     document.querySelector(ETA_SELECTORS.tableContainer);
      const tableContainer = listEl?.parentElement || listEl || document.body;

      let resolved  = false;
      let observer  = null;
      let pollTimer = null;
      let timer     = null;
      let onAbort   = null;

      // ★ All timers are declared BEFORE finish() can run. Calling
      //   clearTimeout(timer) while `timer` was still in its temporal dead
      //   zone threw a ReferenceError on every cancelled scrape.
      const finish = (updated) => {
        if (resolved) return;
        resolved = true;
        if (observer)  observer.disconnect();
        if (pollTimer) clearInterval(pollTimer);
        if (timer)     clearTimeout(timer);
        if (onAbort)   signal.removeEventListener('abort', onAbort);
        resolve(updated);
      };

      const hasUpdated = () => {
        const newFirstRowText = ETAPaginator._getFirstRowText();
        return !!newFirstRowText && newFirstRowText !== oldFirstRowText;
      };

      if (signal?.aborted) {
        resolve(false);
        return;
      }

      if (signal) {
        onAbort = () => finish(false);
        signal.addEventListener('abort', onAbort, { once: true });
      }

      // MutationObserver — reduced noise (childList only).
      observer = new MutationObserver(() => {
        if (hasUpdated()) finish(true);
      });

      observer.observe(tableContainer, { childList: true, subtree: true });

      // Light polling fallback for portals that patch DOM in place.
      pollTimer = setInterval(() => {
        if (hasUpdated()) finish(true);
      }, 250);

      // Safety timeout
      timer = setTimeout(() => finish(hasUpdated()), maxWait);
    });
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — UTILITIES
  // ═══════════════════════════════════════════════════════════════════════════

  /** Promise-based sleep */
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  },
};

window.ETAPaginator = ETAPaginator;