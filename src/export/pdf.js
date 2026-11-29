/**
 * pdf.js — Egypt ETA Expert
 *
 * Generates a professional Arabic/bilingual PDF invoice report using jsPDF.
 *
 * Layout:
 *  - A4 landscape for wide tables.
 *  - Header: logo mark, report title, company name, date.
 *  - Table: auto-paginating, alternating row shading, status colour coding.
 *  - Totals row under the last data row.
 *  - Footer: page number on every page.
 *
 * ── Arabic support (the important part) ─────────────────────────────────────
 *  jsPDF has no OpenType shaping and no bidi algorithm, and its built-in
 *  fonts are WinAnsi-only — so Arabic needs three things:
 *
 *   1. A font that CONTAINS the Arabic Presentation Forms-B block
 *      (U+FE70–U+FEFF). Amiri (assets/fonts, SIL OFL) does. Most modern
 *      fonts (Cairo, Tajawal, Almarai, Noto Sans Arabic) do NOT and would
 *      render as empty boxes.
 *   2. Contextual shaping  → src/export/arabic.js
 *   3. Visual reordering   → src/export/arabic.js
 *
 *  The font is fetched from the extension package on first export and cached
 *  for the lifetime of the page, so neither the content-script bundle nor the
 *  user's first page load pays for it.
 *
 *  If the font cannot be loaded while exporting in Arabic, the export FAILS
 *  with a clear message instead of silently producing unreadable text.
 */

'use strict';

const ETAPDF = {

  // ── Page Setup ─────────────────────────────────────────────────────────────
  PAGE: {
    orientation: 'landscape',
    format:      'a4',
    unit:        'mm',
    // A4 landscape: 297mm × 210mm
    width:       297,
    height:      210,
    margin:      { top: 20, right: 14, bottom: 16, left: 14 },
  },

  // ── Design Tokens ─────────────────────────────────────────────────────────
  COLORS: {
    navy:        [13,  27,  46],   // #0D1B2E
    navyMid:     [26,  46,  74],   // #1A2E4A
    totalFill:   [26,  46,  74],   // Totals row background
    totalFont:   [255, 255, 255],  // Totals row text
    gold:        [201, 168, 76],   // #C9A84C
    goldLight:   [224, 194, 112],  // #E0C270
    white:       [255, 255, 255],
    offWhite:    [250, 250, 252],
    altRow:      [240, 244, 248],  // Light blue-grey
    textDark:    [17,  24,  39],   // #111827
    textMed:     [55,  65,  81],   // #374151
    textMuted:   [107, 114, 128],  // #6B7280
    negative:    [220, 38,  38],   // Credit-note amounts
    rule:        [220, 220, 225],
    // Status colours
    validBg:     [209, 250, 229],  valid:     [6,   95,  70],
    invalidBg:   [254, 226, 226],  invalid:   [153, 27,  27],
    pendingBg:   [254, 249, 195],  pending:   [146, 64,  14],
    cancelledBg: [243, 244, 246],  cancelled: [55,  65,  81],
    // "valid, but a cancel/reject request is pending"
    cancelReqBg: [253, 240, 220],  cancelReq: [138, 83,   0],
    rejectReqBg: [239, 234, 251],  rejectReq: [75,  53, 150],
  },

  // ── Font ──────────────────────────────────────────────────────────────────
  FONT_NAME: 'ETAArabicFont',
  FONT_FILES: {
    normal: 'assets/fonts/Amiri-Regular.ttf',
    bold:   'assets/fonts/Amiri-Bold.ttf',
  },
  _fontBase64: { normal: null, bold: null }, // cache: file → base64
  _jsPdfArabicDetached: false,               // see _detachJsPdfArabic

  /**
   * _detachJsPdfArabic — removes jsPDF's OWN Arabic shaper (`preProcessText`)
   * and Unicode Bidi engine (`postProcessText`) hooks.
   *
   * They must not run. This extension prepares text itself in arabic.js
   * (shape + visual reorder); leaving jsPDF's hooks attached re-processed that
   * already-visual string as if it were logical, which mirrored every line.
   * See the arabic.js header for the full explanation.
   *
   * Idempotent — safe to call before every export.
   */
  _detachJsPdfArabic() {
    if (ETAPDF._jsPdfArabicDetached) return;

    const API = jspdf.jsPDF && jspdf.jsPDF.API;
    if (!API || !Array.isArray(API.events)) return; // unexpected build → leave alone
    const api = API;

    API.events = API.events.filter(([name, fn]) => {
      const src = String(fn);
      // jsPDF's Arabic shaper (the equivalent of our arabic.js shaping pass)
      if (name === 'preProcessText' &&
          (fn === api.processArabic || src.indexOf('__arabicParser__') !== -1)) {
        return false;
      }
      // jsPDF's Unicode Bidi engine (would reorder our already-visual text)
      if (name === 'postProcessText' && src.indexOf('isInputVisual') !== -1) {
        return false;
      }
      return true;
    });

    ETAPDF._jsPdfArabicDetached = true;
  },

  // ── Column display config (widths in mm for landscape A4) ─────────────────
  // Total usable width: 297 - 14 - 14 = 269mm
  COLUMN_CONFIG: {
    serial:                  { width: 10, align: 'center' },
    detailsLink:             { width: 14, align: 'center' },
    electronicId:            { width: 34, align: 'center' },
    internalId:              { width: 30, align: 'center' },
    submissionDate:          { width: 24, align: 'center' },
    receivedTime:            { width: 16, align: 'center' },
    issuedDate:              { width: 24, align: 'center' },
    issuedTime:              { width: 16, align: 'center' },
    invoiceType:             { width: 18, align: 'center' },
    version:                 { width: 12, align: 'center' },
    currency:                { width: 14, align: 'center' },
    currencyRate:            { width: 16, align: 'right'  },
    currencyAmount:          { width: 20, align: 'right'  },
    totalSalesAmount:        { width: 22, align: 'right'  },
    discountAmount:          { width: 18, align: 'right'  },
    discountRate:            { width: 16, align: 'right'  },
    netAmount:               { width: 18, align: 'right'  },
    totalAmount:             { width: 24, align: 'right'  },
    vatAmount:               { width: 20, align: 'right'  },
    vatDiscountAmount:       { width: 22, align: 'right'  },
    vatDiscountRate:         { width: 18, align: 'right'  },
    vatRate:                 { width: 14, align: 'right'  },
    extraDiscountAmount:     { width: 18, align: 'right'  },
    salesOrderReference:     { width: 24, align: 'left'   },
    purchaseOrderReference:  { width: 24, align: 'left'   },
    sellerName:              { width: 40, align: 'left'   },
    sellerAddress:           { width: 40, align: 'left'   },
    sellerTaxId:             { width: 24, align: 'center' },
    buyerName:               { width: 40, align: 'left'   },
    buyerAddress:            { width: 40, align: 'left'   },
    buyerTaxId:              { width: 24, align: 'center' },
    status:                  { width: 18, align: 'center' },
    portfolio:               { width: 20, align: 'center' },
    documentUrl:             { width: 36, align: 'left'   },
  },

  // Columns rendered as numbers (summed in the totals row).
  NUMERIC_COLUMNS: [
    'totalAmount', 'vatAmount', 'totalSalesAmount', 'discountAmount',
    'netAmount', 'vatDiscountAmount', 'extraDiscountAmount',
    'currencyRate', 'currencyAmount',
  ],

  // Columns rendered as percentages (numeric value + "%").
  PERCENT_COLUMNS: ['discountRate', 'vatRate', 'vatDiscountRate'],

  /** Is this a dynamic tax column ("tax_T1")? */
  isTaxColumn(key) {
    return typeof ETA_TAX_TYPES !== 'undefined'
      ? ETA_TAX_TYPES.isColumnKey(key)
      : /^tax_T\d+$/.test(String(key || ''));
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * build — generates the PDF and returns it as a base64 data URL.
   *
   * @param {object}   options
   * @param {object[]} options.invoices
   * @param {string[]} options.selectedColumns
   * @param {string}   options.companyName
   * @param {string}   options.language
   * @returns {Promise<string>}  data URL (data:application/pdf;base64,...)
   */
  async build({ invoices, selectedColumns, companyName, language }) {
    if (!selectedColumns || selectedColumns.length === 0) {
      throw new Error(ETAi18n.t('noColumnsSelected'));
    }

    // jsPDF's built-in Arabic/bidi hooks must be off: this module prepares all
    // text itself (arabic.js). Leaving them on double-transformed it.
    ETAPDF._detachJsPdfArabic();

    const doc = new jspdf.jsPDF({
      orientation: ETAPDF.PAGE.orientation,
      unit:        ETAPDF.PAGE.unit,
      format:      ETAPDF.PAGE.format,
    });

    // 1. Register a Unicode font (required for Arabic)
    await ETAPDF._ensureFonts(doc, language);

    // 2. Calculate column layout for selected columns
    const colLayout = ETAPDF._calcColumnLayout(selectedColumns);

    // 3. Draw the first page header
    let yPos = ETAPDF._drawHeader(doc, companyName, invoices.length, language);

    // 4. Draw column headers
    yPos = ETAPDF._drawTableHeaders(doc, selectedColumns, colLayout, yPos, language);

    // 5. Draw data rows (auto-paginates)
    const rows = ETAPDF._drawDataRows(
      doc, invoices, selectedColumns, colLayout, yPos, language
    );

    // 6. Draw totals row — right under the last data row
    const afterTotals = ETAPDF._drawTotalsRow(
      doc, selectedColumns, colLayout, rows.yPos,
      rows.totals, language, invoices.length
    );

    // 6b. Tafqeet — the grand total written out in words, under the figures
    ETAPDF._drawTafqeet(
      doc, afterTotals, ETAPDF._sumTotal(invoices),
      ETAPDF._dominantCurrency(invoices), language, invoices.length
    );

    // 7. Add footer to every page
    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      ETAPDF._drawFooter(doc, i, totalPages, language);
    }

    // 8. Return as base64 data URL
    return doc.output('datauristring');
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — FONT LOADING
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _ensureFonts — loads and registers the TTF files with jsPDF.
   * Falls back to Helvetica only when the export is not in Arabic.
   */
  async _ensureFonts(doc, language) {
    let regular, bold;

    try {
      regular = await ETAPDF._loadFont('normal');
      bold    = await ETAPDF._loadFont('bold');
    } catch (err) {
      console.error('[ETA PDF] Font load failed:', err);
      if (language === 'ar') {
        // Better to fail loudly than to hand the user unreadable Arabic.
        throw new Error(ETAi18n.t('pdfFontMissing'));
      }
      doc.setFont('helvetica', 'normal');
      return;
    }

    doc.addFileToVFS('Amiri-Regular.ttf', regular);
    doc.addFont('Amiri-Regular.ttf', ETAPDF.FONT_NAME, 'normal');

    if (bold) {
      doc.addFileToVFS('Amiri-Bold.ttf', bold);
      doc.addFont('Amiri-Bold.ttf', ETAPDF.FONT_NAME, 'bold');
    }

    doc.setFont(ETAPDF.FONT_NAME, 'normal');
  },

  /** Fetch a font from the extension package and cache it as base64. */
  async _loadFont(style) {
    if (ETAPDF._fontBase64[style]) return ETAPDF._fontBase64[style];

    const path = ETAPDF.FONT_FILES[style];
    const url  = chrome.runtime.getURL(path);
    const res  = await fetch(url);
    if (!res.ok) throw new Error(`Cannot read ${path} (${res.status})`);

    const buffer = await res.arrayBuffer();
    const base64 = ETAPDF._arrayBufferToBase64(buffer);
    ETAPDF._fontBase64[style] = base64;
    return base64;
  },

  /** ArrayBuffer → base64 (chunked to stay clear of call-stack limits) */
  _arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — HEADER
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _drawHeader — draws the branded header block on the current page.
   * Returns the Y position after the header (where the table starts).
   */
  _drawHeader(doc, companyName, recordCount, language) {
    const P = ETAPDF.PAGE;
    const C = ETAPDF.COLORS;

    // ── Background strip ────────────────────────────────────────────────────
    doc.setFillColor(...C.navy);
    doc.rect(0, 0, P.width, 36, 'F');

    // ── Gold accent bar ──────────────────────────────────────────────────────
    doc.setFillColor(...C.gold);
    doc.rect(0, 36, P.width, 2, 'F');

    // ── Shield icon (simplified: filled circle with a check) ─────────────────
    doc.setFillColor(...C.navyMid);
    doc.circle(P.margin.left + 8, 18, 8, 'F');
    doc.setDrawColor(...C.gold);
    doc.setLineWidth(0.6);
    doc.circle(P.margin.left + 8, 18, 8, 'S');
    // Checkmark
    doc.setLineWidth(1.0);
    doc.line(P.margin.left + 5, 18, P.margin.left + 7.5, 21);
    doc.line(P.margin.left + 7.5, 21, P.margin.left + 12, 15);

    // ── Report title ────────────────────────────────────────────────────────
    doc.setFont(ETAPDF.FONT_NAME, 'bold');
    doc.setFontSize(16);
    doc.setTextColor(...C.goldLight);
    doc.text(ETAPDF._t(ETAi18n.t('pdfTitle')), P.margin.left + 20, 14);

    // ── Subtitle ────────────────────────────────────────────────────────────
    doc.setFont(ETAPDF.FONT_NAME, 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...C.gold);
    doc.text(ETAPDF._t(ETAi18n.t('pdfSubtitle')), P.margin.left + 20, 21);

    // ── Metadata line (company | date | count) ───────────────────────────────
    const metaParts = [
      companyName,
      `${ETAi18n.t('pdfGeneratedOn')}: ${ETAFilename._todayISO()}`,
      `${ETAi18n.t('pdfTotalRecords')}: ${recordCount}`,
    ].filter(Boolean);

    doc.setFontSize(8.5);
    doc.setTextColor(...C.gold);
    doc.text(ETAPDF._t(metaParts.join('   ·   ')), P.margin.left + 20, 29);

    return 44; // Y position after header (36 header + 2 gold bar + 6 padding)
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — TABLE HEADERS
  // ═══════════════════════════════════════════════════════════════════════════

  _drawTableHeaders(doc, selectedColumns, colLayout, yPos, language) {
    const C    = ETAPDF.COLORS;
    const rowH = 8; // mm

    // Header row background
    doc.setFillColor(...C.navyMid);
    doc.rect(
      ETAPDF.PAGE.margin.left, yPos,
      ETAPDF.PAGE.width - ETAPDF.PAGE.margin.left - ETAPDF.PAGE.margin.right,
      rowH, 'F'
    );

    doc.setFont(ETAPDF.FONT_NAME, 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...C.gold);

    let xPos = ETAPDF.PAGE.margin.left;
    selectedColumns.forEach((colKey, i) => {
      const col   = colLayout[i];
      const label = ETAi18n.t(`col_${colKey}`);
      const align = ETAPDF.COLUMN_CONFIG[colKey]?.align ?? 'center';

      ETAPDF._drawCell(doc, label, xPos, yPos, col.width, rowH, align, null, C.gold);
      xPos += col.width;
    });

    // Bottom border
    doc.setDrawColor(...C.gold);
    doc.setLineWidth(0.4);
    doc.line(
      ETAPDF.PAGE.margin.left, yPos + rowH,
      ETAPDF.PAGE.width - ETAPDF.PAGE.margin.right, yPos + rowH
    );

    return yPos + rowH;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DATA ROWS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _drawDataRows — renders all invoice rows, paginating automatically
   * when the Y position exceeds the page bottom margin.
   *
   * Returns { yPos, totals } — totals keyed by numeric column.
   */
  _drawDataRows(doc, invoices, selectedColumns, colLayout, startY, language) {
    const P        = ETAPDF.PAGE;
    const C        = ETAPDF.COLORS;
    const rowH     = 7;    // mm per row
    const pageMaxY = P.height - P.margin.bottom - 12; // Leave room for footer

    let yPos        = startY;
    const totals    = {};

    invoices.forEach((invoice, rowIndex) => {
      // ── Page break check ────────────────────────────────────────────────
      if (yPos + rowH > pageMaxY) {
        doc.addPage();
        // Compact header on continuation pages (no company name repeat)
        yPos = ETAPDF._drawHeader(doc, '', invoices.length, language);
        yPos = ETAPDF._drawTableHeaders(doc, selectedColumns, colLayout, yPos, language);
      }

      // ── Alternating row background ───────────────────────────────────────
      if (rowIndex % 2 === 1) {
        doc.setFillColor(...C.altRow);
        doc.rect(P.margin.left, yPos,
          P.width - P.margin.left - P.margin.right, rowH, 'F');
      }

      // ── Draw each cell ───────────────────────────────────────────────────
      let xPos = P.margin.left;

      selectedColumns.forEach((colKey, colIdx) => {
        const col    = colLayout[colIdx];
        const value  = invoice[colKey];
        const align  = ETAPDF.COLUMN_CONFIG[colKey]?.align ?? 'left';
        let   displayVal = '';
        let   bgColor    = null;
        let   textColor  = C.textDark;

        if (ETAPDF.PERCENT_COLUMNS.includes(colKey)) {
          const num = (value === null || value === undefined || value === '')
            ? null
            : Number(value);

          displayVal = Number.isFinite(num)
            ? num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
            : '—';

        } else if (ETAPDF.NUMERIC_COLUMNS.includes(colKey) || ETAPDF.isTaxColumn(colKey)) {
          const num = (value === null || value === undefined || value === '')
            ? null
            : Number(value);

          displayVal = Number.isFinite(num)
            ? num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : '—';

          // Negative = credit note → red text
          if (Number.isFinite(num) && num < 0) textColor = C.negative;

          totals[colKey] = (totals[colKey] || 0) + (Number.isFinite(num) ? num : 0);

        } else if (colKey === 'status') {
          displayVal = ETAPDF._localizeStatus(value, language);
          bgColor    = ETAPDF._getStatusBg(value);
          textColor  = ETAPDF._getStatusFg(value);

        } else {
          displayVal = value ?? '';
        }

        ETAPDF._drawCell(doc, String(displayVal), xPos, yPos, col.width, rowH,
          align, bgColor, textColor);
        xPos += col.width;
      });

      // ── Row bottom border (subtle) ───────────────────────────────────────
      doc.setDrawColor(...C.rule);
      doc.setLineWidth(0.1);
      doc.line(P.margin.left, yPos + rowH, P.width - P.margin.right, yPos + rowH);

      yPos += rowH;
    });

    return { yPos, totals };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — TOTALS ROW
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _drawTotalsRow — renders the "TOTAL" row directly below the last invoice
   * row and returns the Y position after it.
   *
   * (This function used to be an empty stub — the totals were computed and
   * then thrown away, so the PDF had no totals at all.)
   */
  _drawTotalsRow(doc, selectedColumns, colLayout, yPos, totals = {}, language, recordCount = 0) {
    const P    = ETAPDF.PAGE;
    const C    = ETAPDF.COLORS;
    const rowH = 8;

    // Not enough room left on the page → move the totals to a fresh page
    // together with a repeated table header so the numbers stay readable.
    const pageMaxY = P.height - P.margin.bottom - 12;
    if (yPos + rowH > pageMaxY) {
      doc.addPage();
      yPos = ETAPDF._drawHeader(doc, '', recordCount, language);
      yPos = ETAPDF._drawTableHeaders(doc, selectedColumns, colLayout, yPos, language);
    }

    doc.setFillColor(...C.totalFill);
    doc.rect(
      P.margin.left, yPos,
      P.width - P.margin.left - P.margin.right, rowH, 'F'
    );

    doc.setFont(ETAPDF.FONT_NAME, 'bold');
    doc.setFontSize(8.5);

    let xPos = P.margin.left;
    selectedColumns.forEach((colKey, colIdx) => {
      const col = colLayout[colIdx];
      let   text = '';
      let   align = 'center';

      if (colIdx === 0) {
        text = language === 'ar' ? 'الإجمالي' : 'TOTAL';
      } else if ((ETAPDF.NUMERIC_COLUMNS.includes(colKey) || ETAPDF.isTaxColumn(colKey))
                 && Number.isFinite(totals[colKey])) {
        text  = totals[colKey].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        align = 'right';
      }

      if (text) {
        ETAPDF._drawCell(doc, text, xPos, yPos, col.width, rowH, align, null, C.totalFont);
      }
      xPos += col.width;
    });

    // Thicker closing rule under the totals
    doc.setDrawColor(...C.gold);
    doc.setLineWidth(0.5);
    doc.line(P.margin.left, yPos + rowH, P.width - P.margin.right, yPos + rowH);

    return yPos + rowH;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — TAFQEET (amount in words)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _drawTafqeet — writes the grand total out in words, the way every Arabic
   * accounting statement does. Drawn as a signed band directly under the totals
   * rule so the two readings of the same amount sit together.
   *
   * @returns {number} the Y position after the band
   */
  _drawTafqeet(doc, yPos, total, currency, language, recordCount = 0) {
    if (typeof ETATafqeet === 'undefined' || total == null) return yPos;

    const text = ETATafqeet.toWords(total, { currency: currency || 'EGP', language });
    if (!text) return yPos;

    const P = ETAPDF.PAGE;
    const C = ETAPDF.COLORS;
    const usable  = P.width - P.margin.left - P.margin.right;
    const label   = `${ETAi18n.t('tafqeetLabel')}: ${text}`;

    doc.setFont(ETAPDF.FONT_NAME, 'bold');
    doc.setFontSize(7.8);

    const lines  = ETAPDF._wrapLogical(doc, label, usable - 6, 2);
    const lineH  = 4.6;
    const bandH  = Math.max(8, lines.length * lineH + 3.2);
    const pageMaxY = P.height - P.margin.bottom - 12;

    if (yPos + bandH > pageMaxY) {
      doc.addPage();
      yPos = ETAPDF._drawHeader(doc, '', recordCount, language);
    }

    doc.setFillColor(...C.offWhite);
    doc.rect(P.margin.left, yPos, usable, bandH, 'F');
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.15);
    doc.rect(P.margin.left, yPos, usable, bandH, 'S');

    doc.setTextColor(...C.textDark);
    lines.forEach((line, index) => {
      doc.text(
        ETAPDF._t(line),
        P.margin.left + 3,
        yPos + (bandH / lines.length) * (index + 0.5),
        { align: 'left', baseline: 'middle' }
      );
    });

    return yPos + bandH;
  },

  /**
   * _wrapLogical — greedily wraps a LOGICAL (unshaped) string into at most
   * `maxLines` lines, measuring each candidate AFTER shaping.
   *
   * Wrapping the already-visual string (as splitTextToSize would) put the end
   * of the sentence on the first line for RTL text; wrapping the logical string
   * on word boundaries and shaping each line keeps the reading order right.
   */
  _wrapLogical(doc, text, maxWidth, maxLines = 2) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';

    for (let i = 0; i < words.length; i++) {
      const candidate = current ? `${current} ${words[i]}` : words[i];

      if (!current || doc.getTextWidth(ETAPDF._t(candidate)) <= maxWidth) {
        current = candidate;
        continue;
      }

      lines.push(current);
      if (lines.length === maxLines - 1) {
        current = words.slice(i).join(' ');
        break;
      }
      current = words[i];
    }

    if (current) lines.push(current);
    return lines.slice(0, Math.max(1, maxLines));
  },

  /** Sum of totalAmount — the figure the tafqeet sentence spells out. */
  _sumTotal(invoices) {
    let sum = 0;
    let any = false;
    for (const invoice of invoices || []) {
      const n = Number(invoice.totalAmount);
      if (Number.isFinite(n)) { sum += n; any = true; }
    }
    return any ? sum : null;
  },

  /** The currency most rows are billed in (names the money in tafqeet). */
  _dominantCurrency(invoices) {
    const counts = new Map();
    for (const invoice of invoices || []) {
      const code = String(invoice.currency || '').trim().toUpperCase();
      if (code) counts.set(code, (counts.get(code) || 0) + 1);
    }
    let best = 'EGP';
    let bestCount = 0;
    for (const [code, n] of counts) {
      if (n > bestCount) { best = code; bestCount = n; }
    }
    return best;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — FOOTER
  // ═══════════════════════════════════════════════════════════════════════════

  _drawFooter(doc, pageNum, totalPages, language) {
    const P = ETAPDF.PAGE;
    const C = ETAPDF.COLORS;

    // Footer rule
    doc.setDrawColor(...C.gold);
    doc.setLineWidth(0.5);
    doc.line(P.margin.left, P.height - P.margin.bottom,
             P.width - P.margin.right, P.height - P.margin.bottom);

    // Page number
    doc.setFont(ETAPDF.FONT_NAME, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...C.textMuted);

    const pageText = `${ETAi18n.t('pdfPage')} ${pageNum} ${ETAi18n.t('pdfOf')} ${totalPages}`;
    doc.text(ETAPDF._t(pageText), P.width / 2, P.height - P.margin.bottom + 5, { align: 'center' });

    // Extension credit
    doc.setFontSize(7);
    doc.text('Egypt ETA Expert', P.margin.left, P.height - P.margin.bottom + 5);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — CELL RENDERER
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _drawCell — renders a single table cell: optional background fill,
   * then text clipped to the cell width with padding.
   *
   * @param {jsPDF}    doc
   * @param {string}   text
   * @param {number}   x, y      — top-left of cell in mm
   * @param {number}   w, h      — width, height in mm
   * @param {string}   align     — 'left' | 'center' | 'right'
   * @param {number[]|null} bgColor — RGB array or null for transparent
   * @param {number[]} textColor — RGB array
   */
  _drawCell(doc, text, x, y, w, h, align = 'left', bgColor = null, textColor = [17,24,39]) {
    const padding = 2; // mm

    // Background
    if (bgColor) {
      doc.setFillColor(...bgColor);
      doc.rect(x, y, w, h, 'F');
    }

    // Clip text to the cell width (single line).
    // splitTextToSize() keeps the LEFT part of an over-long line, which is
    // right for Latin but WRONG for Arabic: our visual string is reversed, so
    // its left end is the *end* of the sentence. For Arabic we keep the RIGHT
    // end instead (the real beginning) and ellipsise on the left, so a clipped
    // name still opens with the words the reader recognises.
    const maxWidth   = w - padding * 2;
    const visualText = ETAPDF._t(text);
    const overflows  = doc.getTextWidth(visualText) > maxWidth;
    const clippedText = overflows
      ? (ETAArabic.hasArabic(text)
          ? ETAPDF._fitRtl(doc, visualText, maxWidth)
          : (doc.splitTextToSize(visualText, maxWidth)[0] ?? ''))
      : visualText;

    // Text position
    doc.setTextColor(...textColor);
    let textX;
    if (align === 'right') {
      textX = x + w - padding;
    } else if (align === 'center') {
      textX = x + w / 2;
    } else {
      textX = x + padding;
    }

    doc.text(clippedText, textX, y + h / 2, { align, baseline: 'middle' });
  },

  /**
   * _fitRtl — clips an already-reversed (visual) Arabic string to maxWidth by
   * dropping characters from the LEFT and prefixing an ellipsis.
   *
   * The right-hand end of our visual string is the logical beginning of the
   * text, so keeping the tail means a truncated cell still starts with the
   * first words of the original string.
   */
  _fitRtl(doc, visual, maxWidth) {
    const chars = Array.from(visual);
    for (let keep = chars.length - 1; keep > 0; keep--) {
      const candidate = '\u2026' + chars.slice(chars.length - keep).join('');
      if (doc.getTextWidth(candidate) <= maxWidth) return candidate;
    }
    return '\u2026';
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — STATUS COLOUR HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  _getStatusBg(status) {
    const C = ETAPDF.COLORS;
    return { valid: C.validBg, invalid: C.invalidBg,
             pending: C.pendingBg, cancelled: C.cancelledBg,
             validCancelled: C.cancelReqBg, validReject: C.rejectReqBg }[status] ?? C.offWhite;
  },

  _getStatusFg(status) {
    const C = ETAPDF.COLORS;
    return { valid: C.valid, invalid: C.invalid,
             pending: C.pending, cancelled: C.cancelled,
             validCancelled: C.cancelReq, validReject: C.rejectReq }[status] ?? C.textDark;
  },

  _localizeStatus(status, language) {
    const labels = {
      ar: {
        valid: 'صالح', invalid: 'غير صالح', pending: 'قيد الانتظار', cancelled: 'ملغي',
        validCancelled: 'صحيحة ملغية', validReject: 'صحيحة مطلوب ردها', unknown: 'غير محدد',
      },
      en: {
        valid: 'Valid', invalid: 'Invalid', pending: 'Pending', cancelled: 'Cancelled',
        validCancelled: 'Valid (cancel req.)', validReject: 'Valid (reject req.)', unknown: 'Unknown',
      },
    };
    return labels[language]?.[status] ?? status;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ARABIC TEXT HELPER
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _t — prepares a string for jsPDF: shapes Arabic letters into presentation
   * forms and reorders the result into VISUAL order.
   *
   * This is the ONLY text transform applied — jsPDF's own Arabic shaper and
   * bidi engine are detached in _detachJsPdfArabic(), so the string is drawn
   * verbatim. Latin-only strings pass through untouched, so it is safe to call
   * on every string.
   */
  _t(text) {
    if (text === null || text === undefined) return '';
    return ETAArabic.toVisual(String(text));
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — COLUMN LAYOUT CALCULATOR
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _calcColumnLayout — distributes available page width proportionally
   * among the selected columns, respecting each column's configured width.
   * If the total exceeds the page, columns are scaled down uniformly.
   */
  _calcColumnLayout(selectedColumns) {
    const P           = ETAPDF.PAGE;
    const available   = P.width - P.margin.left - P.margin.right;
    const rawWidths   = selectedColumns.map((key) => {
      const configured = ETAPDF.COLUMN_CONFIG[key];
      if (configured) return configured.width;
      // Dynamic tax columns are narrow figures, not text columns.
      return ETAPDF.isTaxColumn(key) ? 18 : 30;
    });
    const rawTotal    = rawWidths.reduce((a, b) => a + b, 0);
    const scaleFactor = rawTotal > available ? available / rawTotal : 1;

    return rawWidths.map(w => ({ width: w * scaleFactor }));
  },
};

window.ETAPDF = ETAPDF;