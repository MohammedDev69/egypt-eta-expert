/**
 * excel.js — Egypt ETA Expert
 *
 * Builds a styled Excel workbook from invoice data.
 *
 * Engine: xlsx-js-style (a SheetJS-community fork that actually WRITES cell
 * styles). Plain SheetJS CE silently drops the `s` style object, which is why
 * a previous build produced an unstyled file while looking correct in code.
 *
 * ── Design language (matches professional accounting practice) ───────────────
 * Modelled on how finance teams format statements:
 *   • A three-line title block — company, report title, generated date/records.
 *   • A single KPI strip (count / sales / discount / VAT / total).
 *   • A dark, wrapped, bold column-header band with a medium rule beneath it.
 *   • Text left-aligned (RTL-aware), numbers right-aligned, dates/percentages
 *     centred, and `wrapText` on long text columns.
 *   • Accounting number format: thousands separators, negatives in parentheses,
 *     zero shown as a dash — no colour-only encoding (survives B&W printing).
 *   • Minimal borders: subtle row rules and a single rule above the total plus a
 *     DOUBLE rule below it (the accounting convention for a grand total).
 *   • Frozen header row, AutoFilter, print margins — ready to print/share.
 *   • A second worksheet, one row per invoice line (item code, description,
 *     unit, qty, price, per-line VAT/totals), same visual system.
 *
 * Implementation notes:
 *  - Numeric cells use type 'n' so Excel recognises them as numbers.
 *  - Date cells are strings in YYYY-MM-DD format (portal values are preformatted).
 *  - RTL is set the ONLY way Excel honours it: wb.Workbook.Views[0].RTL.
 *  - Freeze panes are not supported by the writer, so the sheet XML is patched
 *    with JSZip (already bundled) after writing. If the patch fails the export
 *    still succeeds — just unfrozen.
 *  - Font: Arial. It exists on Windows/macOS and has full Arabic coverage, so
 *    the file never silently falls back to a font without Arabic glyphs.
 */

'use strict';

const ETAExcel = {

  FONT: 'Arial',

  // ── Design Tokens (corporate / accounting palette) ────────────────────────
  COLORS: {
    ink:          '0F172A',   // near-black body text
    inkSoft:      '334155',   // secondary text
    muted:        '64748B',   // meta / captions
    brand:        '1E3A5F',   // deep navy — titles + header band
    brandRule:    'CBD5E1',   // hairline under the title block
    bandFill:     'F7F9FC',   // zebra banding (very light)
    headerFill:   '1E3A5F',   // header band background
    headerFont:   'FFFFFF',   // header text
    headerRule:   '0F2740',   // medium rule under the header band
    kpiFill:      'F1F5F9',   // KPI strip background
    totalFill:    'EDF1F7',   // totals row background
    totalRule:    '0F172A',   // single-above / double-below rule
    border:       'E2E8F0',   // hairline data-row border
    borderSoft:   'F1F5F9',   // vertical separator (almost invisible)
    link:         '1155CC',   // hyperlink blue
    validFill:    'E7F4EC',   validFont:     '1E6B3A',
    invalidFill:  'FBEAE8',   invalidFont:   'A3261B',
    pendingFill:  'FBF3E2',   pendingFont:   '8A5A0B',
    cancelledFill:'F1F3F5',   cancelledFont: '495057',
    // "valid but a request is pending" — amber for cancel, violet for reject
    cancelReqFill:'FDF0DC',   cancelReqFont: '8A5300',
    rejectReqFill:'EFEAFB',   rejectReqFont: '4B3596',
    tafqeetFill:  'FBFCFE',   tafqeetFont:   '1E3A5F',
  },

  // ── Number formats (accounting conventions) ───────────────────────────────
  NUMBER_FORMATS: {
    money:   '#,##0.00;(#,##0.00);"-"',   // negatives in ( ), zero as a dash
    percent: '0.00"%"',
    integer: '0',
  },

  // Columns rendered as real numbers (accounting money format).
  NUMERIC_COLUMNS: [
    'totalAmount', 'vatAmount', 'totalSalesAmount', 'discountAmount',
    'netAmount', 'vatDiscountAmount', 'extraDiscountAmount',
    'currencyRate', 'currencyAmount',
  ],

  // Of those, only the ones a totals row may SUM — summing an exchange RATE is
  // meaningless, so it is excluded.
  SUM_COLUMNS: [
    'totalAmount', 'vatAmount', 'totalSalesAmount', 'discountAmount',
    'netAmount', 'vatDiscountAmount', 'extraDiscountAmount', 'currencyAmount',
  ],

  // Columns rendered as percentages (numeric value + "%").
  PERCENT_COLUMNS: ['discountRate', 'vatRate', 'vatDiscountRate'],

  // ═══════════════════════════════════════════════════════════════════════════
  // ITEM-LINES WORKSHEET — mirrors a real company purchases workbook
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // type: 'text' | 'num' | 'pct' | 'status' | 'link' | 'int'
  // sum : include this column in the totals row (only meaningful amounts)
  LINE_COLUMNS: [
    { key: 'serial',            label: 'line_serial',            type: 'int'    },
    { key: 'invoiceType',       label: 'line_invoiceType',       type: 'text'   },
    { key: 'status',            label: 'line_status',            type: 'status' },
    { key: 'electronicId',      label: 'line_electronicId',      type: 'link'   },
    { key: 'issuedDate',        label: 'line_issuedDate',        type: 'text'   },
    { key: 'submissionDate',    label: 'line_submissionDate',    type: 'text'   },
    { key: 'itemCode',          label: 'line_itemCode',          type: 'text'   },
    { key: 'internalCode',      label: 'line_internalCode',      type: 'text'   },
    { key: 'codeName',          label: 'line_codeName',          type: 'text'   },
    { key: 'description',       label: 'line_description',       type: 'text'   },
    { key: 'unitType',          label: 'line_unitType',          type: 'text'   },
    { key: 'unitName',          label: 'line_unitName',          type: 'text'   },
    { key: 'unitPrice',         label: 'line_unitPrice',         type: 'num'    },
    { key: 'quantity',          label: 'line_quantity',          type: 'num', sum: true },
    { key: 'sales',             label: 'line_sales',             type: 'num', sum: true },
    { key: 'net',               label: 'line_net',               type: 'num', sum: true },
    { key: 'vat',               label: 'line_vat',               type: 'num', sum: true },
    { key: 'vatRate',           label: 'line_vatRate',           type: 'pct'    },
    { key: 'taxDiscount',       label: 'line_taxDiscount',       type: 'num', sum: true },
    { key: 'taxDiscountRate',   label: 'line_taxDiscountRate',   type: 'pct'    },
    { key: 'discount',          label: 'line_discount',          type: 'num', sum: true },
    { key: 'extraDiscount',     label: 'line_extraDiscount',     type: 'num', sum: true },
    { key: 'total',             label: 'line_total',             type: 'num', sum: true },
    { key: 'currency',          label: 'line_currency',          type: 'text'   },
    { key: 'currencyRate',      label: 'line_currencyRate',      type: 'num'    },
    { key: 'sellerTaxId',       label: 'line_sellerTaxId',       type: 'text'   },
    { key: 'sellerName',        label: 'line_sellerName',        type: 'text'   },
    { key: 'sellerAddress',     label: 'line_sellerAddress',     type: 'text'   },
    { key: 'buyerTaxId',        label: 'line_buyerTaxId',        type: 'text'   },
    { key: 'buyerName',         label: 'line_buyerName',         type: 'text'   },
    { key: 'buyerAddress',      label: 'line_buyerAddress',      type: 'text'   },
    { key: 'orderReference',    label: 'line_orderReference',    type: 'text'   },
  ],

  // Fixed vertical rhythm shared by both worksheets.
  LAYOUT: { company: 0, title: 1, meta: 2, kpi: 3, spacer: 4, header: 5, data: 6 },
  ROW_HEIGHTS: { 0: 26, 1: 18, 2: 15, 3: 20, 4: 6, 5: 34 },

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * build — creates the Excel workbook and returns it as a base64 data URL.
   *
   * @param {object}   options
   * @param {object[]} options.invoices        — column-filtered invoice objects
   * @param {object[]} [options.allInvoices]   — full rows (for the items sheet)
   * @param {string[]} options.selectedColumns — column keys to include
   * @param {string}   options.companyName
   * @param {string}   options.language        — 'ar' | 'en'
   * @returns {Promise<string>}  data URL (data:application/vnd.openxmlformats...)
   */
  async build({ invoices, allInvoices, selectedColumns, companyName, language }) {
    if (!selectedColumns || selectedColumns.length === 0) {
      throw new Error(ETAi18n.t('noColumnsSelected'));
    }

    const wb = XLSX.utils.book_new();
    const ws = {};
    const rows = allInvoices || invoices;
    const kpi = ETAExcel._computeKpi(rows, invoices.length);
    // One currency for the whole sheet: the tafqeet sentence must name the
    // money, and a mixed-currency sheet still gets the dominant one.
    const currency = ETAExcel._dominantCurrency(rows);

    // 1. Build the cell grid
    const built = ETAExcel._buildCells({
      invoices, selectedColumns, companyName, language, kpi, currency,
    });
    Object.assign(ws, built.cells);

    ws['!ref'] = XLSX.utils.encode_range(
      { r: 0, c: 0 },
      { r: built.rowCount - 1, c: built.colCount - 1 }
    );

    ws['!cols'] = ETAExcel._calcColumnWidths(invoices, selectedColumns, language);
    ws['!rows'] = ETAExcel._rowHeights(built, 16);
    ws['!merges'] = ETAExcel._titleMerges(built.colCount);
    if (built.tafqeetRow != null) {
      ws['!merges'].push({
        s: { r: built.tafqeetRow, c: 0 },
        e: { r: built.tafqeetRow, c: built.colCount - 1 },
      });
    }

    // AutoFilter over the header + data (not the title/totals rows).
    if (built.dataEndRow >= built.headerRow + 1) {
      ws['!autofilter'] = {
        ref: `A${built.headerRow + 1}:${XLSX.utils.encode_col(built.colCount - 1)}${built.dataEndRow + 1}`,
      };
    }

    // Print margins — comfortable for A4, landscape-friendly.
    ws['!margins'] = { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };

    XLSX.utils.book_append_sheet(wb, ws, language === 'ar' ? 'الفواتير' : 'Invoices');

    // 2. Item-lines worksheet (only when detail data was captured)
    const lineSheet = ETAExcel._buildLineSheet({
      invoices: allInvoices || invoices,
      companyName,
      language,
    });
    if (lineSheet) {
      XLSX.utils.book_append_sheet(
        wb, lineSheet.ws, language === 'ar' ? 'بيانات الفواتير' : 'Invoice Details'
      );
    }

    // 3. Workbook-level views (RTL lives here)
    wb.Workbook = wb.Workbook || {};
    wb.Workbook.Views = [{ RTL: language === 'ar' }];

    // 4. Serialise
    const buffer = XLSX.write(wb, {
      bookType:   'xlsx',
      type:       'array',
      cellStyles: true,
    });

    // 5. Freeze the header band on every sheet
    const freeze = { 'xl/worksheets/sheet1.xml': built.dataStartRow };
    if (lineSheet) freeze['xl/worksheets/sheet2.xml'] = lineSheet.dataStartRow;
    const base64 = await ETAExcel._patchFreeze(buffer, freeze);

    return `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}`;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — KPI SUMMARY
  // ═══════════════════════════════════════════════════════════════════════════

  /** Sum a field across rows, or null when no row carries a real number. */
  _sumOrNull(rows, key) {
    let sum = 0;
    let any = false;
    for (const row of rows) {
      const n = Number(row[key]);
      if (Number.isFinite(n)) { sum += n; any = true; }
    }
    return any ? sum : null;
  },

  _computeKpi(rows, count) {
    return {
      count,
      totalSales: ETAExcel._sumOrNull(rows, 'totalSalesAmount'),
      discount:   ETAExcel._sumOrNull(rows, 'discountAmount'),
      vat:        ETAExcel._sumOrNull(rows, 'vatAmount'),
      total:      ETAExcel._sumOrNull(rows, 'totalAmount'),
    };
  },

  /** Is this a dynamic tax column ("tax_T1")? */
  isTaxColumn(key) {
    return typeof ETA_TAX_TYPES !== 'undefined'
      ? ETA_TAX_TYPES.isColumnKey(key)
      : /^tax_T\d+$/.test(String(key || ''));
  },

  /**
   * _dominantCurrency — the currency most rows are billed in. Used only to name
   * the money in the tafqeet sentence; the rows keep their own currency column.
   */
  _dominantCurrency(rows) {
    const counts = new Map();
    for (const row of rows || []) {
      const code = String(row.currency || '').trim().toUpperCase();
      if (code) counts.set(code, (counts.get(code) || 0) + 1);
    }
    let best = 'EGP';
    let bestCount = 0;
    for (const [code, n] of counts) {
      if (n > bestCount) { best = code; bestCount = n; }
    }
    return best;
  },

  /** The tafqeet sentence for a total, or '' when there is nothing to say. */
  _tafqeetText(total, currency, language) {
    if (total == null || typeof ETATafqeet === 'undefined') return '';
    return ETATafqeet.toWords(total, { currency: currency || 'EGP', language });
  },

  /** Format a number with thousands separators and 2 decimals (Latin digits). */
  _fmt(n) {
    return Number(n).toLocaleString('en-US', {
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    });
  },

  /** Compose the KPI strip text from [label, value] pairs. */
  _kpiText(pairs) {
    return pairs.filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([label, value]) => `${label}: ${value}`)
      .join('     |     ');
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — FREEZE PANES (sheet XML patch, all sheets)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _patchFreeze — adds <pane> to each worksheet's first view so the header
   * band stays visible while scrolling.
   *
   * @param {ArrayBuffer} buffer      — the generated xlsx
   * @param {object}      rowsByFile  — { 'xl/worksheets/sheet1.xml': 6, ... }
   * @returns {Promise<string>}       — base64 of the (possibly patched) file
   */
  async _patchFreeze(buffer, rowsByFile) {
    const toBase64 = () => ETAExcel._arrayBufferToBase64(buffer);
    if (typeof JSZip === 'undefined') return toBase64();

    try {
      const zip = await JSZip.loadAsync(buffer);
      let changed = false;

      for (const [sheetPath, frozenRows] of Object.entries(rowsByFile || {})) {
        const sheet = zip.file(sheetPath);
        if (!sheet || !frozenRows) continue;

        const xml = await sheet.async('string');
        if (xml.indexOf('<pane') !== -1) continue; // already frozen

        const pane = `<pane ySplit="${frozenRows}" topLeftCell="A${frozenRows + 1}" activePane="bottomLeft" state="frozen"/>`;
        const patched = xml.replace(
          /<sheetView\b([^>]*?)(\/?)>/,
          (_match, attrs, selfClosing) => (selfClosing
            ? `<sheetView${attrs}>${pane}</sheetView>`
            : `<sheetView${attrs}>${pane}`)
        );
        if (patched === xml) continue;

        zip.file(sheetPath, patched);
        changed = true;
      }

      if (!changed) return toBase64();
      return await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    } catch (err) {
      console.warn('[ETA Excel] Freeze-pane patch skipped:', err && err.message);
      return toBase64();
    }
  },

  /** ArrayBuffer/Uint8Array → base64 (chunked to avoid call-stack limits) */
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
  // PRIVATE — CELL BUILDING (main invoice sheet)
  // ═══════════════════════════════════════════════════════════════════════════

  _buildCells({ invoices, selectedColumns, companyName, language, kpi, currency }) {
    const cells    = {};
    const t        = (key) => ETAi18n.t(key);
    const C        = ETAExcel.COLORS;
    const colCount = selectedColumns.length;
    const L        = ETAExcel.LAYOUT;
    const ro       = language === 'ar' ? 2 : 1;

    let rowIdx = 0;

    // ── Row 0: Company name (three-line title block) ───────────────────────
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: companyName || t('pdfTitle'),
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 16, bold: true, color: { rgb: C.brand } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
        border:    { bottom: { style: 'thin', color: { rgb: C.brandRule } } },
      },
    };
    rowIdx++;

    // ── Row 1: Report title ────────────────────────────────────────────────
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: t('pdfTitle'),
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 11, bold: true, color: { rgb: C.inkSoft } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
      },
    };
    rowIdx++;

    // ── Row 2: Meta line (generated date · records) ────────────────────────
    const metaText = [
      `${t('pdfGeneratedOn')}: ${ETAFilename._todayISO()}`,
      `${kpi.count} ${language === 'ar' ? 'سجل' : 'records'}`,
    ].join('   ·   ');
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: metaText,
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 9, color: { rgb: C.muted } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
      },
    };
    rowIdx++;

    // ── Row 3: KPI strip ───────────────────────────────────────────────────
    const kpiText = ETAExcel._kpiText([
      [t('kpiInvoices'),   String(kpi.count)],
      [t('kpiTotalSales'), kpi.totalSales == null ? null : ETAExcel._fmt(kpi.totalSales)],
      [t('kpiDiscount'),   (kpi.discount && kpi.discount > 0) ? ETAExcel._fmt(kpi.discount) : null],
      [t('kpiVat'),        kpi.vat == null ? null : ETAExcel._fmt(kpi.vat)],
      [t('kpiTotal'),      kpi.total == null ? null : ETAExcel._fmt(kpi.total)],
    ]);
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: kpiText,
      t: 's',
      s: {
        fill:      { patternType: 'solid', fgColor: { rgb: C.kpiFill } },
        font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro, wrapText: false },
        border: {
          top:    { style: 'thin', color: { rgb: C.border } },
          bottom: { style: 'thin', color: { rgb: C.border } },
        },
      },
    };
    rowIdx++;

    // ── Row 4: Spacer ──────────────────────────────────────────────────────
    rowIdx++;

    // ── Row 5: Column headers ──────────────────────────────────────────────
    const headerRow = rowIdx;
    selectedColumns.forEach((colKey, colIdx) => {
      cells[XLSX.utils.encode_cell({ r: headerRow, c: colIdx })] = {
        v: t(`col_${colKey}`),
        t: 's',
        s: {
          fill:      { patternType: 'solid', fgColor: { rgb: C.headerFill } },
          font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.headerFont } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true, readingOrder: ro },
          border: {
            bottom: { style: 'medium', color: { rgb: C.headerRule } },
            top:    { style: 'thin',   color: { rgb: C.headerFill } },
            left:   { style: 'thin',   color: { rgb: C.headerFill } },
            right:  { style: 'thin',   color: { rgb: C.headerFill } },
          },
        },
      };
    });
    rowIdx++;

    // ── Data rows ──────────────────────────────────────────────────────────
    const dataStartRow = rowIdx;
    invoices.forEach((invoice, invoiceIdx) => {
      const altFill = invoiceIdx % 2 === 1
        ? { patternType: 'solid', fgColor: { rgb: C.bandFill } }
        : { patternType: 'none' };

      selectedColumns.forEach((colKey, colIdx) => {
        cells[XLSX.utils.encode_cell({ r: rowIdx, c: colIdx })] =
          ETAExcel._buildDataCell(colKey, invoice[colKey], altFill, language, invoice);
      });
      rowIdx++;
    });
    const dataEndRow = rowIdx - 1;

    // ── Totals row (single rule above, double rule below) ──────────────────
    const sumCols   = ETAExcel.SUM_COLUMNS;
    const pctCols   = ETAExcel.PERCENT_COLUMNS;
    const isMoney   = (key) => sumCols.includes(key) || ETAExcel.isTaxColumn(key);
    // Put the label in the first textual column that is not the narrow
    // serial/details columns, so it never lands on a SUM cell.
    let labelColIdx = selectedColumns.findIndex(
      (k) => !isMoney(k) && !pctCols.includes(k) && k !== 'serial' && k !== 'detailsLink'
    );
    if (labelColIdx < 0) labelColIdx = 0;

    const totalLabelStyle = {
      fill:      { patternType: 'solid', fgColor: { rgb: C.totalFill } },
      font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
      alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
      border:    ETAExcel._totalBorder(),
    };
    const totalNumStyle = {
      fill:      { patternType: 'solid', fgColor: { rgb: C.totalFill } },
      font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
      alignment: { horizontal: 'right', vertical: 'center' },
      border:    ETAExcel._totalBorder(),
      numFmt:    ETAExcel.NUMBER_FORMATS.money,
    };
    const totalEmptyStyle = {
      fill:   { patternType: 'solid', fgColor: { rgb: C.totalFill } },
      border: ETAExcel._totalBorder(),
    };

    selectedColumns.forEach((colKey, colIdx) => {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });

      if (colIdx === labelColIdx) {
        cells[addr] = { v: language === 'ar' ? 'الإجمالي' : 'TOTAL', t: 's', s: totalLabelStyle };
        return;
      }

      if (isMoney(colKey)) {
        const letter = XLSX.utils.encode_col(colIdx);
        const cached = invoices.reduce((sum, inv) => {
          const num = Number(inv[colKey]);
          return sum + (Number.isFinite(num) ? num : 0);
        }, 0);
        cells[addr] = {
          f: `SUM(${letter}${dataStartRow + 1}:${letter}${dataEndRow + 1})`,
          v: Math.round(cached * 100) / 100,
          t: 'n',
          z: ETAExcel.NUMBER_FORMATS.money,
          s: totalNumStyle,
        };
        return;
      }

      cells[addr] = { v: '', t: 's', s: totalEmptyStyle };
    });

    const totalRow = rowIdx;
    rowIdx++;

    // ── Tafqeet line — the grand total written out in words ────────────────
    // An accounting statement states the amount twice: figures and words.
    const tafqeetText = ETAExcel._tafqeetText(kpi.total, currency, language);
    let tafqeetRow = null;
    if (tafqeetText) {
      tafqeetRow = rowIdx;
      cells[XLSX.utils.encode_cell({ r: tafqeetRow, c: 0 })] = {
        v: `${t('tafqeetLabel')}: ${tafqeetText}`,
        t: 's',
        s: {
          fill:      { patternType: 'solid', fgColor: { rgb: C.tafqeetFill } },
          font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.tafqeetFont } },
          alignment: { horizontal: 'left', vertical: 'center', wrapText: true, readingOrder: ro },
          border: {
            top:    { style: 'thin', color: { rgb: C.border } },
            bottom: { style: 'thin', color: { rgb: C.border } },
          },
        },
      };
      rowIdx++;
    }

    return {
      cells,
      rowCount: rowIdx,
      colCount,
      headerRow,
      dataStartRow,
      dataEndRow,
      totalRow,
      tafqeetRow,
    };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ITEM-LINES WORKSHEET
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _buildLineSheet — the second worksheet: one row per invoice line item.
   * Returns null when no invoice carries line data, so a workbook without
   * fetched details keeps a single sheet exactly as before.
   */
  _buildLineSheet({ invoices, companyName, language }) {
    const t = (key) => ETAi18n.t(key);
    const C = ETAExcel.COLORS;
    const L = ETAExcel.LAYOUT;
    const ro = language === 'ar' ? 2 : 1;
    const rows = [];

    (invoices || []).forEach((inv) => {
      const lines = Array.isArray(inv.__etaLines) ? inv.__etaLines : [];
      if (lines.length === 0) return;

      const orderReference = [inv.salesOrderReference, inv.purchaseOrderReference]
        .filter(Boolean).join(' / ');

      lines.forEach((line) => {
        rows.push({
          invoiceType:    inv.invoiceType ?? '',
          status:         inv.status ?? '',
          electronicId:   inv.electronicId ?? '',
          documentUrl:    inv.documentUrl ?? '',
          issuedDate:     inv.issuedDate ?? '',
          submissionDate: inv.submissionDate ?? '',
          currency:       line.currency || inv.currency || '',
          currencyRate:   line.currencyRate ?? inv.currencyRate ?? null,
          sellerTaxId:    inv.sellerTaxId ?? '',
          sellerName:     inv.sellerName ?? '',
          sellerAddress:  inv.sellerAddress ?? '',
          buyerTaxId:     inv.buyerTaxId ?? '',
          buyerName:      inv.buyerName ?? '',
          buyerAddress:   inv.buyerAddress ?? '',
          orderReference,
          ...line,
        });
      });
    });

    if (rows.length === 0) return null;

    const cols  = ETAExcel.LINE_COLUMNS;
    const cells = {};
    let   rowIdx = 0;

    // ── Row 0: Company ─────────────────────────────────────────────────────
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: companyName || t('lineSheetTitle'),
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 16, bold: true, color: { rgb: C.brand } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
        border:    { bottom: { style: 'thin', color: { rgb: C.brandRule } } },
      },
    };
    rowIdx++;

    // ── Row 1: Report title ────────────────────────────────────────────────
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: t('lineSheetTitle'),
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 11, bold: true, color: { rgb: C.inkSoft } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
      },
    };
    rowIdx++;

    // ── Row 2: Meta ────────────────────────────────────────────────────────
    const metaText = [
      `${t('pdfGeneratedOn')}: ${ETAFilename._todayISO()}`,
      `${rows.length} ${language === 'ar' ? 'بند' : 'lines'}`,
    ].join('   ·   ');
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: metaText,
      t: 's',
      s: {
        font:      { name: ETAExcel.FONT, sz: 9, color: { rgb: C.muted } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
      },
    };
    rowIdx++;

    // ── Row 3: KPI strip (lines · quantity · sales · total) ────────────────
    const qtySum = rows.reduce((s, r) => {
      const n = Number(r.quantity); return s + (Number.isFinite(n) ? n : 0);
    }, 0);
    const salesSum = rows.reduce((s, r) => {
      const n = Number(r.sales); return s + (Number.isFinite(n) ? n : 0);
    }, 0);
    const totalSum = rows.reduce((s, r) => {
      const n = Number(r.total); return s + (Number.isFinite(n) ? n : 0);
    }, 0);

    const kpiText = ETAExcel._kpiText([
      [t('kpiLines'),    String(rows.length)],
      [t('kpiQty'),      qtySum ? String(qtySum) : null],
      [t('kpiTotalSales'), ETAExcel._fmt(salesSum)],
      [t('kpiTotal'),    ETAExcel._fmt(totalSum)],
    ]);
    cells[XLSX.utils.encode_cell({ r: rowIdx, c: 0 })] = {
      v: kpiText,
      t: 's',
      s: {
        fill:      { patternType: 'solid', fgColor: { rgb: C.kpiFill } },
        font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
        alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
        border: {
          top:    { style: 'thin', color: { rgb: C.border } },
          bottom: { style: 'thin', color: { rgb: C.border } },
        },
      },
    };
    rowIdx++;

    // ── Row 4: Spacer ──────────────────────────────────────────────────────
    rowIdx++;

    // ── Row 5: Header ──────────────────────────────────────────────────────
    const headerRow = rowIdx;
    cols.forEach((col, colIdx) => {
      cells[XLSX.utils.encode_cell({ r: headerRow, c: colIdx })] = {
        v: t(col.label),
        t: 's',
        s: {
          fill:      { patternType: 'solid', fgColor: { rgb: C.headerFill } },
          font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.headerFont } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true, readingOrder: ro },
          border: {
            bottom: { style: 'medium', color: { rgb: C.headerRule } },
            top:    { style: 'thin',   color: { rgb: C.headerFill } },
            left:   { style: 'thin',   color: { rgb: C.headerFill } },
            right:  { style: 'thin',   color: { rgb: C.headerFill } },
          },
        },
      };
    });
    rowIdx++;

    // ── Data ───────────────────────────────────────────────────────────────
    const dataStartRow = rowIdx;
    rows.forEach((row, lineIdx) => {
      row.serial = lineIdx + 1;
      const altFill = lineIdx % 2 === 1
        ? { patternType: 'solid', fgColor: { rgb: C.bandFill } }
        : { patternType: 'none' };

      cols.forEach((col, colIdx) => {
        cells[XLSX.utils.encode_cell({ r: rowIdx, c: colIdx })] =
          ETAExcel._buildLineCell(col, row, altFill, language);
      });
      rowIdx++;
    });
    const dataEndRow = rowIdx - 1;

    // ── Totals ─────────────────────────────────────────────────────────────
    let labelColIdx = cols.findIndex((c) => !c.sum && c.type !== 'pct' && c.key !== 'serial');
    if (labelColIdx < 0) labelColIdx = 0;

    cols.forEach((col, colIdx) => {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });

      if (colIdx === labelColIdx) {
        cells[addr] = {
          v: language === 'ar' ? 'الإجمالي' : 'TOTAL',
          t: 's',
          s: {
            fill:      { patternType: 'solid', fgColor: { rgb: C.totalFill } },
            font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
            alignment: { horizontal: 'left', vertical: 'center', readingOrder: ro },
            border:    ETAExcel._totalBorder(),
          },
        };
        return;
      }

      if (col.sum) {
        const letter = XLSX.utils.encode_col(colIdx);
        const cached = rows.reduce((sum, r) => {
          const n = Number(r[col.key]);
          return sum + (Number.isFinite(n) ? n : 0);
        }, 0);
        cells[addr] = {
          f: `SUM(${letter}${dataStartRow + 1}:${letter}${dataEndRow + 1})`,
          v: Math.round(cached * 100) / 100,
          t: 'n',
          z: ETAExcel.NUMBER_FORMATS.money,
          s: {
            fill:      { patternType: 'solid', fgColor: { rgb: C.totalFill } },
            font:      { name: ETAExcel.FONT, sz: 10, bold: true, color: { rgb: C.ink } },
            alignment: { horizontal: 'right', vertical: 'center' },
            border:    ETAExcel._totalBorder(),
            numFmt:    ETAExcel.NUMBER_FORMATS.money,
          },
        };
        return;
      }

      cells[addr] = {
        v: '', t: 's',
        s: { fill: { patternType: 'solid', fgColor: { rgb: C.totalFill } },
             border: ETAExcel._totalBorder() },
      };
    });
    const totalRow = rowIdx;
    rowIdx++;

    // ── Worksheet metadata ─────────────────────────────────────────────────
    const ws = Object.assign({}, cells);
    ws['!ref'] = XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rowIdx - 1, c: cols.length - 1 });
    ws['!merges'] = ETAExcel._titleMerges(cols.length);
    ws['!cols'] = ETAExcel._calcLineWidths(cols, rows, t);
    ws['!rows'] = ETAExcel._rowHeights(
      { headerRow, dataStartRow, dataEndRow, totalRow }, 16
    );
    ws['!autofilter'] = {
      ref: `A${headerRow + 1}:${XLSX.utils.encode_col(cols.length - 1)}${dataEndRow + 1}`,
    };
    ws['!margins'] = { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };

    return { ws, dataStartRow };
  },

  /** Row-height map: title block + header + totals; data rows left auto. */
  _rowHeights(built, dataHeight) {
    const R = ETAExcel.ROW_HEIGHTS;
    const out = [];
    for (let i = 0; i <= built.headerRow; i++) out[i] = { hpt: R[i] ?? dataHeight };
    if (Number.isInteger(built.totalRow)) out[built.totalRow] = { hpt: 20 };
    // The tafqeet sentence is long: give it room to wrap onto two lines.
    if (Number.isInteger(built.tafqeetRow)) out[built.tafqeetRow] = { hpt: 30 };
    return out;
  },

  /** Merges for the four title-block rows across every column. */
  _titleMerges(colCount) {
    const last = colCount - 1;
    return [0, 1, 2, 3].map((r) => ({ s: { r, c: 0 }, e: { r, c: last } }));
  },

  /** _buildLineCell — one styled cell in the items worksheet. */
  _buildLineCell(col, row, altFill, language) {
    const C = ETAExcel.COLORS;
    const ro = language === 'ar' ? 2 : 1;
    const baseStyle = {
      fill:      altFill,
      font:      { name: ETAExcel.FONT, sz: 10, color: { rgb: C.ink } },
      alignment: { vertical: 'center', wrapText: false, readingOrder: ro },
      border:    ETAExcel._dataBorder(),
    };
    const value = row[col.key];

    if (col.type === 'int') {
      const n = Number(value);
      return {
        v: Number.isFinite(n) ? n : '',
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.integer,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center', readingOrder: 1 } },
      };
    }

    if (col.type === 'status') {
      return {
        v: ETAExcel._localizeStatus(value, language),
        t: 's',
        s: {
          ...baseStyle,
          fill:      { patternType: 'solid', fgColor: { rgb: ETAExcel._getStatusFill(value) } },
          font:      { ...baseStyle.font, bold: true, color: { rgb: ETAExcel._getStatusFont(value) } },
          alignment: { ...baseStyle.alignment, horizontal: 'center' },
        },
      };
    }

    if (col.type === 'link') {
      const target = ETAExcel._linkTarget(row.documentUrl);
      const text   = value || '';
      if (!target) {
        return { v: text, t: 's',
                 s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' } } };
      }
      return {
        v: text,
        t: 's',
        l: { Target: target, Tooltip: target },
        s: {
          ...baseStyle,
          font:      { ...baseStyle.font, color: { rgb: C.link }, underline: true },
          alignment: { ...baseStyle.alignment, horizontal: 'center' },
        },
      };
    }

    if (col.type === 'pct') {
      const n = (value === null || value === undefined || value === '') ? null : Number(value);
      return {
        v: Number.isFinite(n) ? n : 0,
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.percent,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' },
             numFmt: ETAExcel.NUMBER_FORMATS.percent },
      };
    }

    if (col.type === 'num') {
      const n = (value === null || value === undefined || value === '') ? 0 : Number(value);
      return {
        v: Number.isFinite(n) ? n : 0,
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.money,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'right' },
             numFmt: ETAExcel.NUMBER_FORMATS.money },
      };
    }

    const wrapKeys = ['description', 'sellerAddress', 'buyerAddress', 'sellerName', 'buyerName'];
    return {
      v: value || '',
      t: 's',
      s: {
        ...baseStyle,
        alignment: {
          ...baseStyle.alignment,
          horizontal: 'right',
          wrapText: wrapKeys.includes(col.key),
        },
      },
    };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — INDIVIDUAL CELL BUILDERS (main sheet)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _buildDataCell — creates a single cell object with correct type, value,
   * number format and styling based on the column type.
   */
  _buildDataCell(colKey, value, altFill, language, invoice) {
    const C  = ETAExcel.COLORS;
    const ro = language === 'ar' ? 2 : 1;
    const baseStyle = {
      fill:      altFill,
      font:      { name: ETAExcel.FONT, sz: 10, color: { rgb: C.ink } },
      alignment: { vertical: 'center', wrapText: false, readingOrder: ro },
      border:    ETAExcel._dataBorder(),
    };

    // ── Serial number — centred integer, never summed ──────────────────────
    if (colKey === 'serial') {
      const n = Number(value);
      return {
        v: Number.isFinite(n) ? n : '',
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.integer,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center', readingOrder: 1 } },
      };
    }

    // ── "Details" link — a clickable 🔗 عرض cell that opens the invoice ────
    if (colKey === 'detailsLink') {
      const target = ETAExcel._linkTarget(value);
      if (!target) {
        return { v: '', t: 's',
                 s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' } } };
      }
      return {
        v: ETAi18n.t('detailsView'),
        t: 's',
        l: { Target: target, Tooltip: target },
        s: {
          ...baseStyle,
          font:      { ...baseStyle.font, color: { rgb: C.link }, underline: true },
          alignment: { ...baseStyle.alignment, horizontal: 'center' },
        },
      };
    }

    // ── Document link columns — real, clickable Excel hyperlinks ───────────
    if (colKey === 'electronicId' || colKey === 'documentUrl') {
      const target = colKey === 'electronicId'
        ? ETAExcel._linkTarget(invoice && invoice.documentUrl)
        : ETAExcel._linkTarget(value);

      const text = colKey === 'documentUrl'
        ? (ETAExcel._linkText(target) || value || '')
        : (value || '');

      if (!target) {
        return {
          v: text || '',
          t: 's',
          s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' } },
        };
      }
      return {
        v: text || target,
        t: 's',
        l: { Target: target, Tooltip: target },
        s: {
          ...baseStyle,
          font:      { ...baseStyle.font, color: { rgb: C.link }, underline: true },
          alignment: { ...baseStyle.alignment, horizontal: 'center' },
        },
      };
    }

    // ── Dynamic tax columns (tax_T1, tax_T4, …) ───────────────────────────
    // A document that does not carry this tax keeps an EMPTY cell: "this tax
    // does not apply" is a different fact from "the tax is zero".
    if (ETAExcel.isTaxColumn(colKey)) {
      const taxNum = (value === null || value === undefined || value === '')
        ? null
        : Number(value);

      if (!Number.isFinite(taxNum)) {
        return {
          v: '',
          t: 's',
          s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'right' } },
        };
      }
      return {
        v: taxNum,
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.money,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'right' },
             numFmt: ETAExcel.NUMBER_FORMATS.money },
      };
    }

    // ── Percentage columns ────────────────────────────────────────────────
    if (ETAExcel.PERCENT_COLUMNS.includes(colKey)) {
      const num = (value === null || value === undefined || value === '') ? null : Number(value);
      return {
        v: Number.isFinite(num) ? num : 0,
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.percent,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' },
             numFmt: ETAExcel.NUMBER_FORMATS.percent },
      };
    }

    // ── Numeric money columns (accounting format) ─────────────────────────
    if (ETAExcel.NUMERIC_COLUMNS.includes(colKey)) {
      const num = (value === null || value === undefined || value === '') ? 0 : Number(value);
      return {
        v: Number.isFinite(num) ? num : 0,
        t: 'n',
        z: ETAExcel.NUMBER_FORMATS.money,
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'right' },
             numFmt: ETAExcel.NUMBER_FORMATS.money },
      };
    }

    // ── Date / time columns — centred ─────────────────────────────────────
    if (colKey === 'submissionDate' || colKey === 'issuedDate' ||
        colKey === 'receivedTime' || colKey === 'issuedTime') {
      return {
        v: value || '',
        t: 's',
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' } },
      };
    }

    // ── Status — soft semantic tint (prints as light grey) ────────────────
    if (colKey === 'status') {
      return {
        v: ETAExcel._localizeStatus(value, language),
        t: 's',
        s: {
          ...baseStyle,
          fill:      { patternType: 'solid', fgColor: { rgb: ETAExcel._getStatusFill(value) } },
          font:      { ...baseStyle.font, bold: true, color: { rgb: ETAExcel._getStatusFont(value) } },
          alignment: { ...baseStyle.alignment, horizontal: 'center' },
        },
      };
    }

    // ── Tax ID columns — centred ──────────────────────────────────────────
    if (colKey === 'sellerTaxId' || colKey === 'buyerTaxId') {
      return {
        v: value || '',
        t: 's',
        s: { ...baseStyle, alignment: { ...baseStyle.alignment, horizontal: 'center' } },
      };
    }

    // ── Default: text, wrapping the long free-text columns ────────────────
    const wrapKeys = [
      'sellerAddress', 'buyerAddress', 'sellerName', 'buyerName',
      'salesOrderReference', 'purchaseOrderReference',
    ];
    return {
      v: value || '',
      t: 's',
      s: {
        ...baseStyle,
        alignment: {
          ...baseStyle.alignment,
          horizontal: 'right',
          wrapText: wrapKeys.includes(colKey),
        },
      },
    };
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — COLUMN WIDTHS
  // ═══════════════════════════════════════════════════════════════════════════

  _calcColumnWidths(invoices, selectedColumns, language) {
    const WIDE = { sellerAddress: 40, buyerAddress: 40, sellerName: 30, buyerName: 30 };
    return selectedColumns.map((colKey) => {
      const headerLen = ETAi18n.t(`col_${colKey}`).length;

      if (colKey === 'serial') return { wch: 7 };
      if (colKey === 'detailsLink') return { wch: 12 };

      if (colKey === 'documentUrl' || colKey === 'electronicId') {
        const maxLinkLen = invoices.reduce((max, inv) => {
          const text = colKey === 'electronicId'
            ? String(inv.electronicId || '').length
            : ETAExcel._linkText(inv.documentUrl).length;
          return Math.max(max, text);
        }, 0);
        return { wch: Math.min(Math.max(headerLen, maxLinkLen) + 4, 38) };
      }

      const maxDataLen = invoices.reduce((max, inv) => {
        const val = inv[colKey];
        return Math.max(max, val !== null && val !== undefined ? String(val).length : 0);
      }, 0);

      const rawWidth = Math.max(headerLen, maxDataLen);
      const cap      = WIDE[colKey] || 34;
      return { wch: Math.min(Math.max(rawWidth + 3, 11), cap) };
    });
  },

  _calcLineWidths(cols, rows, t) {
    const WIDE = { description: 52, sellerAddress: 42, buyerAddress: 42, sellerName: 30, buyerName: 30 };
    return cols.map((col) => {
      const headerLen = t(col.label).length;
      const maxDataLen = rows.reduce((max, row) => {
        const v = row[col.key];
        return Math.max(max, v === null || v === undefined ? 0 : String(v).length);
      }, 0);
      const cap = WIDE[col.key] || 28;
      return { wch: Math.min(Math.max(Math.max(headerLen, maxDataLen) + 3, 10), cap) };
    });
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — STYLE HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  /** Subtle data-row border: a hairline under each row, faint vertical separators. */
  _dataBorder() {
    const C = ETAExcel.COLORS;
    return {
      bottom: { style: 'thin', color: { rgb: C.border } },
      left:   { style: 'thin', color: { rgb: C.borderSoft } },
      right:  { style: 'thin', color: { rgb: C.borderSoft } },
    };
  },

  /** Totals-row border: a single rule ABOVE and a DOUBLE rule BELOW (accounting). */
  _totalBorder() {
    const C = ETAExcel.COLORS;
    return {
      top:    { style: 'thin',   color: { rgb: C.totalRule } },
      bottom: { style: 'double', color: { rgb: C.totalRule } },
      left:   { style: 'thin',   color: { rgb: C.border } },
      right:  { style: 'thin',   color: { rgb: C.border } },
    };
  },

  /** Legacy helper kept for callers/tests that expect a full thin border. */
  _thinBorder() {
    const side = { style: 'thin', color: { rgb: ETAExcel.COLORS.border } };
    return { top: side, bottom: side, left: side, right: side };
  },

  /**
   * _linkTarget — normalises a document href into an absolute URL that Excel
   * can open. Never throws.
   */
  _linkTarget(raw) {
    const url = String(raw || '').trim();
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith('/')) return `https://invoicing.eta.gov.eg${url}`;
    return url;
  },

  /** _linkText — compact display text for a link cell (last path segment). */
  _linkText(url) {
    const clean = String(url || '').split('#')[0].split('?')[0];
    const segments = clean.split('/').filter(Boolean);
    return segments.length ? segments[segments.length - 1] : clean;
  },

  /** Maps status key → soft fill colour. */
  _getStatusFill(status) {
    const C = ETAExcel.COLORS;
    const map = {
      valid:          C.validFill,
      invalid:        C.invalidFill,
      pending:        C.pendingFill,
      cancelled:      C.cancelledFill,
      validCancelled: C.cancelReqFill,
      validReject:    C.rejectReqFill,
    };
    return map[status] ?? 'F8FAFC';
  },

  /** Maps status key → font colour (dark, readable shade). */
  _getStatusFont(status) {
    const C = ETAExcel.COLORS;
    const map = {
      valid:          C.validFont,
      invalid:        C.invalidFont,
      pending:        C.pendingFont,
      cancelled:      C.cancelledFont,
      validCancelled: C.cancelReqFont,
      validReject:    C.rejectReqFont,
    };
    return map[status] ?? '334155';
  },

  /** Localises a normalised status key to the display language. */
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
};

window.ETAExcel = ETAExcel;