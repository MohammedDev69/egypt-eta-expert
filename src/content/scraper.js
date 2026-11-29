/**
 * scraper.js — Egypt ETA Expert
 *
 * Reads the documents list from the current DOM state and returns a clean,
 * validated array of invoice objects.
 *
 * The module is STATELESS — it reads the DOM at call time. Pagination
 * (calling this repeatedly across pages) lives in pagination.js.
 *
 * ── TWO LAYOUTS, ONE OUTPUT ──────────────────────────────────────────────────
 * The real portal renders a Microsoft Fluent UI DetailsList (divs), while
 * older/other builds render a normal <table>. Both are supported and they
 * produce the exact same invoice object, so every consumer downstream
 * (Excel, PDF, CSV, filters) is layout-agnostic.
 */

'use strict';

const ETAScraper = {

  // Built once per page by _detectColumnOrder(), then reused for every row.
  _colIndexMap: null,
  _layout: null,                 // 'fluent' | 'table'
  _normalizedColumnMatchers: null,
  _normalizedFluentTextMap: null,
  _normalizedStatusMatchers: null,
  _normalizedCreditIndicators: null,

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * scrapeCurrentPage — extracts every document row currently rendered.
   *
   * @returns {{ invoices: object[], warnings: string[] }}
   */
  scrapeCurrentPage() {
    const warnings = [];

    const found = ETAScraper._findList();
    if (!found) {
      console.warn('[ETA Scraper] Document list not found.');
      return { invoices: [], warnings: [ETAi18n.t('tableNotFound')] };
    }

    ETAScraper._layout = found.layout;
    ETAScraper._colIndexMap = ETAScraper._detectColumnOrder(found);

    const rows = ETAScraper._getRows(found);
    const invoices = [];
    let creditNoteCount = 0;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      try {
        const raw = found.layout === 'fluent'
          ? ETAScraper._extractFluentRow(row)
          : ETAScraper._extractTableRow(row);

        if (!raw) continue;

        const invoice = ETAScraper._validateAndClean(raw);
        if (!invoice) continue;

        if (ETAScraper._isCreditNote(invoice)) {
          // Only negate values that exist: Math.abs(null) is 0, which would
          // turn a missing amount into -0 and look like a real zero.
          if (Number.isFinite(invoice.totalAmount)) {
            invoice.totalAmount = -Math.abs(invoice.totalAmount);
          }
          if (Number.isFinite(invoice.vatAmount)) {
            invoice.vatAmount = -Math.abs(invoice.vatAmount);
          }
          creditNoteCount++;
        }

        invoices.push(invoice);
      } catch (err) {
        console.warn(`[ETA Scraper] Error on row ${rowIndex}:`, err.message);
        warnings.push(`row_${rowIndex}: ${err.message}`);
      }
    }

    // The Fluent list can briefly render the same row twice (one stale, one
    // fresh) while React swaps pages. Duplicates would double-count totals.
    const unique = ETAScraper._dedupe(invoices);
    if (unique.length !== invoices.length) {
      console.warn(`[ETA Scraper] Dropped ${invoices.length - unique.length} duplicate row(s).`);
    }

    if (creditNoteCount > 0) {
      warnings.push(ETAi18n.t('creditNoteConverted', { count: creditNoteCount }));
    }

    const incompleteCount = unique.filter(inv =>
      !inv.internalId || !inv.submissionDate || inv.totalAmount === null
    ).length;

    if (incompleteCount > 0) {
      warnings.push(ETAi18n.t('validationWarning', { count: incompleteCount }));
    }

    return { invoices: unique, warnings };
  },

  /**
   * getPageStats — quick read of the current page without full scraping.
   *
   * @returns {{ invoiceCount: number, pageCount: number|null, totalRecords: number|null }}
   */
  getPageStats() {
    const found = ETAScraper._findList();
    if (!found) return { invoiceCount: 0, pageCount: null, totalRecords: null };

    const rows = ETAScraper._getRows(found);
    const totalRecords = ETAScraper._detectTotalRecords();
    const pageCount = ETAScraper._detectTotalPages();

    return {
      invoiceCount: rows.length,
      pageCount,
      totalRecords,
    };
  },

  diagnoseSelectors() {
    const found = ETAScraper._findList();
    const report = {
      layout: found?.layout ?? null,
      list: !!found,
      headerRow: !!document.querySelector(ETA_SELECTORS.gridHeader) ||
                 !!document.querySelector(ETA_SELECTORS.headerRow),
      dataRowsCount: found ? ETAScraper._getRows(found).length : 0,
      headerCells: document.querySelectorAll(ETA_SELECTORS.gridHeaderCell).length,
      nextPageBtn: typeof ETAPaginator !== 'undefined' && !!ETAPaginator._findNextButton?.(),
      paginationInfo: ETA_SELECTORS.totalRecords.some(s => !!document.querySelector(s)),
    };

    report.ok = report.list && report.dataRowsCount > 0;
    return report;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — LIST DISCOVERY
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _findList — locates the document list, preferring the Fluent DetailsList.
   * Returns { layout, el } or null.
   */
  _findList() {
    // 1. Fluent DetailsList (the real portal). If several grids exist, the one
    //    with the most rows is the document list.
    const grids = [...document.querySelectorAll(ETA_SELECTORS.gridContainer)];
    let bestGrid = null;
    let bestRows = 0;
    for (const grid of grids) {
      const count = grid.querySelectorAll(ETA_SELECTORS.gridRows).length;
      if (count > bestRows) { bestRows = count; bestGrid = grid; }
    }
    if (bestGrid) return { layout: 'fluent', el: bestGrid };

    // 2. Legacy <table>
    const tables = [...document.querySelectorAll(ETA_SELECTORS.table)];
    let bestTable = null;
    let bestTableRows = 0;
    for (const t of tables) {
      const count = t.querySelectorAll(ETA_SELECTORS.dataRows).length;
      if (count > bestTableRows) { bestTableRows = count; bestTable = t; }
    }
    if (bestTable) return { layout: 'table', el: bestTable };

    return null;
  },

  /** The row elements for the detected layout. */
  _getRows(found) {
    if (!found) return [];
    const selector = found.layout === 'fluent'
      ? ETA_SELECTORS.gridRows
      : ETA_SELECTORS.dataRows;
    return [...found.el.querySelectorAll(selector)];
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — COLUMN DETECTION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _detectColumnOrder — maps each field to a cell index.
   *
   * Fluent headers carry `data-item-key`, which is the portal's own column id.
   * That is the primary source of truth; header TEXT is only a fallback,
   * because the portal renames and reorders columns between releases.
   *
   * @returns {object} e.g. { uuidCell: 0, submissionDate: 1, totalAmount: 4, … }
   */
  _detectColumnOrder(found) {
    const map = {};

    if (found.layout === 'fluent') {
      const headerCells = [
        ...found.el.querySelectorAll(ETA_SELECTORS.gridHeaderCell),
      ];
      const keyMap = ETA_SELECTORS.FLUENT_KEY_MAP;

      headerCells.forEach((cell, index) => {
        const key = cell.getAttribute('data-item-key');
        const field = key ? keyMap[key] : undefined;
        if (field && field !== '_action' && map[field] === undefined) {
          map[field] = index;
          return;
        }
        // No usable data-item-key → fall back to the header's text.
        const text = ETAScraper._cleanString(cell.textContent).toLowerCase();
        const byText = ETAScraper._matchField(text, ETAScraper._getNormalizedFluentTextMap());
        if (byText && map[byText] === undefined) map[byText] = index;
      });

      console.log('[ETA Scraper] Fluent column map:', map);
      return map;
    }

    // Legacy table: header text only.
    const headerRow = found.el.querySelector(ETA_SELECTORS.headerRow);
    if (!headerRow) return map;

    const matchers = ETAScraper._getNormalizedColumnMatchers();
    headerRow.querySelectorAll(ETA_SELECTORS.headerCell).forEach((cell, index) => {
      const text = ETAScraper._cleanString(cell.textContent).toLowerCase();
      const field = ETAScraper._matchField(text, matchers);
      if (field && map[field] === undefined) map[field] = index;
    });

    console.log('[ETA Scraper] Table column map:', map);
    return map;
  },

  /**
   * _matchField — longest-pattern-wins lookup of a header string.
   *
   * Longest wins is not cosmetic: "غير صالح" contains "صالح" and
   * "Seller Tax ID" contains "id". With first-match-wins, invalid invoices
   * were exported as valid and the Internal ID column was stolen.
   */
  _matchField(text, normalizedMatchers) {
    if (!text) return null;
    let bestField = null;
    let bestLength = -1;

    for (const [field, patterns] of Object.entries(normalizedMatchers)) {
      for (const pattern of patterns) {
        if (pattern && text.includes(pattern) && pattern.length > bestLength) {
          bestField  = field;
          bestLength = pattern.length;
        }
      }
    }

    return bestField;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ROW EXTRACTION (FLUENT)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _extractFluentRow — reads one .ms-DetailsRow.
   *
   * Every cell follows the same shape: a title (.griCellTitleGray) and an
   * optional subtitle (.griCellSubTitle) that carries a *different* fact —
   * the time for a date, the tax number for a party, the version for the type.
   */
  _extractFluentRow(row) {
    const cells = [...row.querySelectorAll(ETA_SELECTORS.gridRowCell)];
    if (cells.length === 0) return null;

    // Fast path: every cell carries the portal's own column key
    // (data-automation-key="uuid" | "total" | ...). Reading by key survives
    // hidden, resized and reordered columns, where positional mapping would
    // silently read the neighbouring cell instead.
    const byKey = {};
    for (const cell of cells) {
      const key = cell.getAttribute('data-automation-key');
      if (key) byKey[key] = cell;
    }

    const map = ETAScraper._colIndexMap || {};

    const cellAt = (field) => {
      const key = ETAScraper._fieldToFluentKey(field);
      if (key && byKey[key]) return byKey[key];
      const i = map[field];
      return (i === undefined || i >= cells.length) ? null : cells[i];
    };

    const title = (el) => el?.querySelector(ETA_SELECTORS.cellTitle)?.textContent ?? '';
    const sub   = (el) => el?.querySelector(ETA_SELECTORS.cellSubTitle)?.textContent ?? '';

    // ── Column 0: electronic UUID (link) + internal ID (subtitle) ───────────
    const uuidCell = cellAt('uuidCell');
    const linkEl = uuidCell?.querySelector(ETA_SELECTORS.cellLink) ||
                   uuidCell?.querySelector(ETA_SELECTORS.cellTitle);

    const documentHref = uuidCell?.querySelector('a')?.getAttribute('href') || '';

    // ── Status: class first (machine-readable), text second ─────────────────
    const statusCell = cellAt('status');
    const statusWrap = statusCell?.querySelector(ETA_SELECTORS.cellStatus)?.firstElementChild;
    const statusClass = [...(statusWrap?.classList || [])]
      .find((c) => ETA_SELECTORS.statusClassMap[c]) || '';
    const statusText = statusCell?.querySelector(ETA_SELECTORS.cellStatusText)?.textContent
      || (statusWrap ? statusWrap.textContent : '')
      || (statusCell ? statusCell.textContent : '');

    // ── Date cells: title = date, subtitle = time ───────────────────────────
    const receivedCell = cellAt('submissionDate');
    const issuedCell   = cellAt('issuedDate');
    const typeCell     = cellAt('invoiceType');
    const totalCell    = cellAt('totalAmount');
    const issuerCell   = cellAt('sellerName');
    const receiverCell = cellAt('buyerName');
    const portfolioCell = cellAt('portfolio');

    const raw = {
      electronicId: linkEl ? ETAScraper._cleanString(linkEl.textContent) : '',
      internalId:   ETAScraper._cleanString(sub(uuidCell)) ||
                    ETAScraper._cleanString(ETAScraper._cellText(cellAt('internalId'))),
      documentUrl:  documentHref,

      submissionDate: ETAScraper._cleanString(title(receivedCell)),
      receivedTime:   ETAScraper._cleanString(sub(receivedCell)),

      issuedDate:   ETAScraper._cleanString(title(issuedCell)),
      issuedTime:   ETAScraper._cleanString(sub(issuedCell)),

      invoiceType:  ETAScraper._cleanString(title(typeCell)) ||
                    ETAScraper._cleanString(ETAScraper._cellText(typeCell)),
      version:      ETAScraper._cleanString(sub(typeCell)),

      totalAmount:  ETAScraper._cleanString(title(totalCell)) ||
                    ETAScraper._cleanString(ETAScraper._cellText(totalCell)),

      sellerName:   ETAScraper._cleanString(title(issuerCell)) ||
                    ETAScraper._cleanString(ETAScraper._cellText(issuerCell)),
      sellerTaxId:  ETAScraper._cleanString(sub(issuerCell)),

      buyerName:    ETAScraper._cleanString(title(receiverCell)) ||
                    ETAScraper._cleanString(ETAScraper._cellText(receiverCell)),
      buyerTaxId:   ETAScraper._cleanString(sub(receiverCell)),

      portfolio:    ETAScraper._cleanString(ETAScraper._cellText(portfolioCell)),
      status:       ETAScraper._cleanString(statusText),
      statusClass,
    };

    // A row with no identifiable content at all is a placeholder — skip it.
    if (!raw.electronicId && !raw.internalId && !raw.totalAmount && !raw.sellerName) {
      return null;
    }

    return raw;
  },

  /** Text of a cell's own title element, or the whole cell as a fallback. */
  _cellText(cell) {
    if (!cell) return '';
    const own = cell.querySelector(ETA_SELECTORS.cellTitle);
    return own ? own.textContent : cell.textContent;
  },

  /**
   * _absoluteUrl — resolves a (possibly relative) document href against the
   * current page so the exported document link is clickable everywhere.
   * Never throws: a bad href is returned untouched.
   */
  _absoluteUrl(href) {
    if (!href) return '';
    const raw = String(href).trim();
    if (!raw) return '';
    try {
      return new URL(raw, window.location.origin).href;
    } catch (_e) {
      return raw;
    }
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ROW EXTRACTION (LEGACY TABLE)
  // ═══════════════════════════════════════════════════════════════════════════

  _extractTableRow(row) {
    const cells = row.cells?.length ? row.cells : row.querySelectorAll(ETA_SELECTORS.dataCell);
    if (cells.length === 0) return null;

    const firstCellText = cells[0]?.textContent?.trim();
    if (!firstCellText || firstCellText === '—' || firstCellText === '...') return null;

    const colMap = ETAScraper._colIndexMap || {};
    const getCell = (key) => {
      const idx = colMap[key];
      if (idx === undefined || idx >= cells.length) return '';
      return cells[idx]?.textContent?.trim() ?? '';
    };

    return {
      internalId:     getCell('internalId') || getCell('electronicId'),
      electronicId:   getCell('electronicId'),
      submissionDate: getCell('submissionDate'),
      issuedDate:     getCell('issuedDate'),
      sellerName:     getCell('sellerName'),
      buyerName:      getCell('buyerName'),
      sellerTaxId:    getCell('sellerTaxId'),
      buyerTaxId:     getCell('buyerTaxId'),
      totalAmount:    getCell('totalAmount'),
      vatAmount:      getCell('vatAmount'),
      status:         getCell('status'),
      invoiceType:    getCell('invoiceType'),
      portfolio:      getCell('portfolio'),
    };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — VALIDATION & CLEANING
  // ═══════════════════════════════════════════════════════════════════════════

  _validateAndClean(raw) {
    const allEmpty = [
      raw.electronicId, raw.internalId, raw.totalAmount,
      raw.sellerName, raw.buyerName, raw.status, raw.submissionDate,
    ].every((v) => !v);
    if (allEmpty) return null;

    return {
      electronicId:   ETAScraper._cleanString(raw.electronicId),
      internalId:     ETAScraper._cleanId(raw.internalId),
      // The grid renders the document link as a relative href
      // ("/documents/<uuid>"); store it absolute so the exported Excel
      // hyperlink still works when the file is opened outside the portal.
      documentUrl:    ETAScraper._absoluteUrl(raw.documentUrl),

      submissionDate: ETAScraper._cleanDate(raw.submissionDate),
      receivedTime:   ETAScraper._cleanTime(raw.receivedTime),
      issuedDate:     ETAScraper._cleanDate(raw.issuedDate),
      issuedTime:     ETAScraper._cleanTime(raw.issuedTime),

      invoiceType:    ETAScraper._cleanString(raw.invoiceType),
      version:        ETAScraper._cleanString(raw.version),

      sellerName:     ETAScraper._cleanString(raw.sellerName),
      buyerName:      ETAScraper._cleanString(raw.buyerName),
      sellerTaxId:    ETAScraper._cleanId(raw.sellerTaxId),
      buyerTaxId:     ETAScraper._cleanId(raw.buyerTaxId),

      // ★ Numbers must be Numbers for the Excel SUM formulas to work.
      totalAmount:    ETAScraper._cleanNumber(raw.totalAmount),
      vatAmount:      ETAScraper._cleanNumber(raw.vatAmount),

      status:         ETAScraper._normalizeStatus(raw.status, raw.statusClass),
      portfolio:      ETAScraper._cleanString(raw.portfolio),
    };
  },

  /** Stable identity for a row, used to drop duplicates across re-renders. */
  _rowKey(invoice) {
    return [
      invoice.electronicId || '',
      invoice.internalId || '',
      invoice.totalAmount ?? '',
      invoice.sellerTaxId || '',
    ].join('|');
  },

  _dedupe(invoices) {
    const seen = new Set();
    const out = [];
    for (const inv of invoices) {
      const key = ETAScraper._rowKey(inv);
      if (key.replace(/\|/g, '') === '') { out.push(inv); continue; }
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(inv);
    }
    return out;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DATA TYPE CLEANERS
  // ═══════════════════════════════════════════════════════════════════════════

  /** Remove extra whitespace, zero-width chars, and RTL marks */
  _cleanString(str) {
    if (!str) return '';
    return String(str)
      .replace(/[\u200B-\u200D\uFEFF\u200F\u200E]/g, '') // invisible unicode
      .replace(/\s+/g, ' ')
      .trim();
  },

  /**
   * _toWesternDigits — the portal renders numbers with Arabic-Indic digits and
   * Arabic separators (٤٫٥ = 4.5, ١٬٢٣٤ = 1,234). Every parser starts here.
   */
  _toWesternDigits(str) {
    return String(str)
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
      .replace(/\u066B/g, '.')
      .replace(/\u066C/g, ',');
  },

  /**
   * _cleanId — normalises an identifier (internal number, tax registration).
   *
   * Identifiers are digits, never prose: Arabic-Indic digits must become
   * ASCII so that Excel treats them as numbers/consistently sorted text and
   * so that the same taxpayer matches across pages and exports.
   */
  _cleanId(str) {
    if (!str) return '';
    return ETAScraper._toWesternDigits(ETAScraper._cleanString(str))
      .replace(/\s+/g, '')
      .replace(/[^A-Za-z0-9_-]/g, '');
  },

  /**
   * _cleanDate — normalises dates to YYYY-MM-DD.
   * Handles what the portal emits (٢٤/٧/٢٠٢٥ → 2025-07-24) plus ISO,
   * "15/03/24" and "Mar 15, 2024".
   *
   * Day-first is the default because the portal is Egyptian; month-first is
   * assumed only when the first number cannot be a day.
   */
  _cleanDate(str) {
    if (!str) return '';
    const s = ETAScraper._toWesternDigits(ETAScraper._cleanString(str));

    // Already ISO (possibly with a time suffix)
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);

    // YYYY/M/D
    const ymd = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/);
    if (ymd) {
      const [, y, mo, d] = ymd;
      return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }

    // D/M/Y or M/D/Y with a 4-digit year
    const numeric = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
    if (numeric) {
      const [, a, b, y] = numeric;
      const first  = parseInt(a, 10);
      const second = parseInt(b, 10);

      const monthFirst = first <= 12 && second > 12;
      const day   = monthFirst ? second : first;
      const month = monthFirst ? first  : second;

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    // D/M/YY (two-digit year → 20xx)
    const short = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2})/);
    if (short) {
      const [, a, b, y] = short;
      const monthFirst = parseInt(a, 10) <= 12 && parseInt(b, 10) > 12;
      const day   = monthFirst ? b : a;
      const month = monthFirst ? a : b;
      return `20${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    // "Mar 15, 2024" / "15 Mar 2024"
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().substring(0, 10);
    }

    return s;
  },

  /**
   * _cleanTime — normalises an Arabic 12-hour clock to 24-hour HH:MM.
   * Portal emits "١:٠٧ م" (PM) and "٣:٠٠ ص" (AM).
   */
  _cleanTime(str) {
    if (!str) return '';
    const s = ETAScraper._toWesternDigits(ETAScraper._cleanString(str)).toUpperCase();

    const m = s.match(/(\d{1,2})\s*[:.]\s*(\d{2})\s*(ص|م|AM|PM)?/);
    if (!m) return '';

    let hour = parseInt(m[1], 10);
    const minute = m[2];
    const marker = m[3] || '';

    const isPM = marker === 'م' || marker === 'PM';
    const isAM = marker === 'ص' || marker === 'AM';

    if (isPM && hour < 12) hour += 12;
    if (isAM && hour === 12) hour = 0;

    if (hour < 0 || hour > 23) return '';
    return `${String(hour).padStart(2, '0')}:${minute}`;
  },

  /**
   * _cleanNumber — parses a portal amount into a Number.
   *
   * Real example: "١٬٦٦١٬٢٥٦٫١٢٦٩" → 1661256.1269
   * Also understands European grouping ("1.234,56") and accounting negatives
   * ("(1,234.56)"). Returns null (never NaN) when there is no number.
   */
  _cleanNumber(str) {
    if (str === null || str === undefined || str === '') return null;

    let s = ETAScraper._toWesternDigits(String(str)).trim();
    if (!s) return null;

    const isParenthesised = /^\(.*\)$/.test(s);

    s = s
      .replace(/[\u00A0\u2000-\u200B\uFEFF]/g, '')
      // Keep ONLY digits and numeric punctuation (drops "ج.م", "EGP", "£"…)
      .replace(/[^\d.,\-+()]/g, '');

    const lastComma = s.lastIndexOf(',');
    const lastDot   = s.lastIndexOf('.');

    if (lastComma > -1 && lastDot > -1) {
      // Both present → the RIGHTMOST one is the decimal separator
      s = lastComma > lastDot
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    } else if (lastComma > -1) {
      // Only commas: "1,234" = thousands, "1,23" = decimals
      const parts = s.split(',');
      s = (parts.length === 2 && parts[1].length !== 3)
        ? `${parts[0]}.${parts[1]}`
        : s.replace(/,/g, '');
    }

    s = s.replace(/[()]/g, '');

    const num = parseFloat(s);
    if (Number.isNaN(num)) return null;

    return isParenthesised ? -Math.abs(num) : num;
  },

  /**
   * _normalizeStatus — maps the portal's status to a consistent English key.
   *
   * The badge's CSS class (.valid / .invalid / …) is authoritative; the Arabic
   * text is the fallback. Matching is longest-pattern-wins, which is required:
   * "غير صحيح" contains "صحيح".
   */
  _normalizeStatus(text, statusClass = '') {
    if (statusClass) {
      const mapped = ETA_SELECTORS.statusClassMap[String(statusClass).toLowerCase()];
      if (mapped) return mapped;
    }

    const clean = ETAScraper._toWesternDigits(ETAScraper._cleanString(text)).toLowerCase();

    let bestKey = 'unknown';
    let bestLength = -1;

    for (const [key, patterns] of Object.entries(ETAScraper._getNormalizedStatusMatchers())) {
      for (const pattern of patterns) {
        if (pattern && clean.includes(pattern) && pattern.length > bestLength) {
          bestKey = key;
          bestLength = pattern.length;
        }
      }
    }

    return bestKey;
  },

  _isCreditNote(invoice) {
    const haystack = `${invoice.invoiceType || ''} ${invoice.portfolio || ''}`.toLowerCase();
    return ETAScraper._getNormalizedCreditIndicators().some((p) => p && haystack.includes(p));
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — PAGE COUNT
  // ═══════════════════════════════════════════════════════════════════════════

  /** Total number of documents the portal reports, e.g. "النتائج: 8" → 8. */
  _detectTotalRecords() {
    for (const selector of ETA_SELECTORS.totalRecords) {
      const el = document.querySelector(selector);
      if (!el) continue;

      const text = ETAScraper._toWesternDigits(el.textContent || '');
      const m = text.match(/(\d[\d,]*)\s*$/);
      if (m) {
        const value = parseInt(m[1].replace(/,/g, ''), 10);
        if (Number.isFinite(value)) return value;
      }
    }
    return null;
  },

  /** Rows per page, from the portal's own dropdown (default 10). */
  _detectItemsPerPage() {
    for (const selector of ETA_SELECTORS.itemsPerPage) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const m = ETAScraper._toWesternDigits(el.textContent || '').match(/(\d+)/);
      if (m) {
        const value = parseInt(m[1], 10);
        if (value > 0) return value;
      }
    }
    return null;
  },

  /**
   * _detectTotalPages — how many pages the current result set spans.
   * Returns null when it cannot be determined (the UI shows an indeterminate
   * progress bar in that case).
   */
  _detectTotalPages() {
    const totalRecords = ETAScraper._detectTotalRecords();
    const perPage = ETAScraper._detectItemsPerPage();

    if (totalRecords != null && perPage) {
      return Math.max(1, Math.ceil(totalRecords / perPage));
    }

    const rowsOnPage = ETAScraper._getRows(ETAScraper._findList()).length;

    for (const selector of ETA_SELECTORS.pageInfo) {
      const el = document.querySelector(selector);
      if (!el) continue;

      const text = ETAScraper._toWesternDigits(el.textContent || '')
        .replace(/\u00A0/g, ' ')
        .trim();
      if (!text) continue;

      // "1 – 20 of 340"
      const range = text.match(/(\d[\d,]*)\s*[–—−-]\s*(\d[\d,]*)\s*(?:of|من|\/)\s*(\d[\d,]*)/i);
      if (range) {
        const start = parseInt(range[1].replace(/,/g, ''), 10);
        const end   = parseInt(range[2].replace(/,/g, ''), 10);
        const total = parseInt(range[3].replace(/,/g, ''), 10);
        const size  = (end >= start) ? end - start + 1 : rowsOnPage;
        if (total > 0) return Math.max(1, Math.ceil(total / (size || 1)));
      }

      // "صفحة 2 من 15" / "Page 2 of 15"
      const paged = text.match(/(?:صفحة|page)\s*\d+\s*(?:من|of|\/)\s*(\d+)/i);
      if (paged) return parseInt(paged[1], 10);

      // Bare "of 45"
      const ofPattern = text.match(/(?:of|من)\s+([\d,]+)/i);
      if (ofPattern && rowsOnPage) {
        const total = parseInt(ofPattern[1].replace(/,/g, ''), 10);
        if (total > 0) return Math.max(1, Math.ceil(total / rowsOnPage));
      }
    }

    return null;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — NORMALISED MATCHER CACHES
  // ═══════════════════════════════════════════════════════════════════════════

  /** Reverse of FLUENT_KEY_MAP: our field name → the portal's column key. */
  _fieldToFluentKey(field) {
    if (!ETAScraper._reverseFluentKeyMap) {
      const rev = {};
      for (const [key, name] of Object.entries(ETA_SELECTORS.FLUENT_KEY_MAP)) {
        if (!(name in rev)) rev[name] = key;
      }
      ETAScraper._reverseFluentKeyMap = rev;
    }
    return ETAScraper._reverseFluentKeyMap[field] || null;
  },

  _normalize(matchers) {
    const out = {};
    for (const [field, patterns] of Object.entries(matchers)) {
      out[field] = patterns.map((p) => String(p).toLowerCase());
    }
    return out;
  },

  _getNormalizedFluentTextMap() {
    if (!ETAScraper._normalizedFluentTextMap) {
      ETAScraper._normalizedFluentTextMap = ETAScraper._normalize(ETA_SELECTORS.FLUENT_TEXT_MAP);
    }
    return ETAScraper._normalizedFluentTextMap;
  },

  _getNormalizedColumnMatchers() {
    if (!ETAScraper._normalizedColumnMatchers) {
      ETAScraper._normalizedColumnMatchers = ETAScraper._normalize(ETA_SELECTORS.columnMatchers);
    }
    return ETAScraper._normalizedColumnMatchers;
  },

  _getNormalizedStatusMatchers() {
    if (!ETAScraper._normalizedStatusMatchers) {
      ETAScraper._normalizedStatusMatchers = ETAScraper._normalize(ETA_SELECTORS.statusNormalization);
    }
    return ETAScraper._normalizedStatusMatchers;
  },

  _getNormalizedCreditIndicators() {
    if (!ETAScraper._normalizedCreditIndicators) {
      ETAScraper._normalizedCreditIndicators = ETA_SELECTORS.creditNoteIndicators.map((p) => String(p).toLowerCase());
    }
    return ETAScraper._normalizedCreditIndicators;
  },
};

window.ETAScraper = ETAScraper;
