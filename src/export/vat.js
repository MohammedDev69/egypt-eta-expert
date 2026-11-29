/**
 * vat.js — Egypt ETA Expert
 *
 * Builds a monthly VAT return file (تقرير ض.ق.م) for sales or purchases, in the
 * exact column layout each ETA filing platform expects — and emits it as CSV
 * (ready to upload) or XLSX (ready to edit, then convert back).
 *
 * ── The two platforms ───────────────────────────────────────────────────────
 *   NEW  (fpascs.eta.gov.eg)  24 columns, two header rows (Arabic + English
 *                             codes such as DOC_TYP_S / TAMMOUNT / DISC), a
 *                             discount column, dd.mm.yyyy dates and INTEGER
 *                             amounts. A national ID is mandatory.
 *   OLD  (tax authority portal) 22 columns, one Arabic header row, dd/mm/yyyy
 *                             dates and 2-decimal amounts. The invoice number
 *                             must be the SHORT internal number (the 37-digit
 *                             ETA document number is rejected).
 *
 * ── Where the numbers come from ─────────────────────────────────────────────
 * Each row is ONE TAX LINE of one document (or one aggregate per tax type in
 * "summary" mode). The base is the line's `netTotal` from the ETA document
 * model — the authoritative post-discount taxable amount — never a
 * reconstruction from the tax rate. When a document has no line items at all,
 * the row is built from the document's own `taxTotals`, and the export reports
 * that it did so.
 *
 * ── What is never invented ──────────────────────────────────────────────────
 * Codes we cannot derive (an unknown VAT rate, a missing product type) are left
 * EMPTY with a warning, instead of writing a placeholder like "جدول، غير محدد"
 * into a numeric column. The ONE deliberate exception is the national ID the
 * NEW platform requires: it is filled with fourteen zeros — as a counted,
 * reported action — because the upload is otherwise rejected outright.
 */

'use strict';

const ETAVAT = {

  // ── Platform + report labels (shared with the panel) ──────────────────────
  PLATFORMS: {
    new: { labelAr: 'الجديدة', labelEn: 'New' },
    old: { labelAr: 'القديمة', labelEn: 'Old' },
  },
  REPORTS: {
    sales:     { labelAr: 'المبيعات', labelEn: 'Sales',     sheetAr: 'مبيعات ق.م',   sheetEn: 'VAT Sales' },
    purchases: { labelAr: 'المشتريات', labelEn: 'Purchases', sheetAr: 'مشتريات ق.م', sheetEn: 'VAT Purchases' },
  },

  // The national ID the NEW platform insists on when the buyer has none.
  PLACEHOLDER_NATIONAL_ID: '00000000000000',

  // Numeric columns in the report (formatted/rounded as money).
  MONEY_KEYS: ['unitPrice', 'taxPercent', 'quantity', 'totalSales', 'discount', 'netAmount', 'taxAmount', 'total'],

  // ═══════════════════════════════════════════════════════════════════════════
  // COLUMN DEFINITIONS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * columns — the exact column list for a platform, in upload order.
   *
   * @param {'sales'|'purchases'} reportType
   * @param {'new'|'old'} platform
   * @returns {Array<{key, header, subHeader?, width, money?}>}
   */
  columns(reportType, platform) {
    const isSales = reportType === 'sales';
    const isNew   = platform !== 'old';

    const party = isSales
      ? { name: 'اسم العميل',                    vat: 'رقم التسجيل الضريبي للعميل', file: 'رقم الملف الضريبي للعميل' }
      : { name: 'اسم المورد',                    vat: 'رقم التسجيل الضريبي للمورد',  file: 'رقم الملف الضريبي للمورد' };

    if (!isNew) {
      return [
        { key: 'documentType',       header: 'نوع المستند',                   width: 14 },
        { key: 'taxType',            header: 'نوع الضريبة',                   width: 12 },
        { key: 'goodsTableType',     header: 'نوع سلع الجدول',                width: 15 },
        { key: 'invoiceNumber',      header: 'رقم الفاتورة',                  width: 18 },
        { key: 'partyName',          header: party.name,                      width: 32 },
        { key: 'partyVatId',         header: party.vat,                       width: 22 },
        { key: 'partyTaxFile',       header: party.file,                      width: 22 },
        { key: 'address',            header: 'العنوان',                       width: 26 },
        { key: 'nationalId',         header: 'الرقم القومي / رقم جواز السفر',   width: 24 },
        { key: 'mobile',             header: 'رقم الموبيل',                   width: 15 },
        { key: 'invoiceDate',        header: 'تاريخ الفاتورة',                width: 14 },
        { key: 'productName',        header: 'إسم المنتج',                    width: 32 },
        { key: 'productCode',        header: 'كود المنتج',                    width: 18 },
        { key: 'productDescription', header: 'نوع البيان',                    width: 12 },
        { key: 'productType',        header: 'نوع السلعة',                    width: 14 },
        { key: 'unitOfMeasure',      header: 'وحدة قياس المنتج',              width: 16 },
        { key: 'unitPrice',          header: 'سعر الوحدة',                    width: 14, money: true },
        { key: 'taxPercent',         header: 'فئة الضريبة',                   width: 12, money: true },
        { key: 'quantity',           header: 'كمية المنتج',                   width: 12, money: true },
        { key: 'netAmount',          header: 'المبلغ الصافي',                 width: 16, money: true },
        { key: 'taxAmount',          header: 'قيمة الضريبة',                  width: 16, money: true },
        { key: 'total',              header: 'إجمالي',                        width: 16, money: true },
      ];
    }

    // NEW platform — two header rows; the English row is what the portal reads.
    const docSub  = isSales ? 'DOC_TYP_S' : 'DOC_TYP_P';
    const statSub = isSales ? 'STAT_TYPE_S' : 'STAT_TYPE_P';
    const commSub = isSales ? 'COMM_TYPE_S' : 'COMM_TYPE_P';

    return [
      { key: 'documentType',       header: 'نوع المستند *',                  subHeader: docSub,       width: 13 },
      { key: 'taxType',            header: 'نوع الضريبة *',                  subHeader: 'TAX_TYP',    width: 13 },
      { key: 'goodsTableType',     header: 'نوع سلع الجدول *',               subHeader: 'TYP_SCH',    width: 15 },
      { key: 'invoiceNumber',      header: 'رقم الفاتورة *',                 subHeader: 'INVNUM',     width: 18 },
      { key: 'partyName',          header: `${party.name} *`,                subHeader: 'CUST_NAME',  width: 32 },
      { key: 'partyVatId',         header: party.vat,                        subHeader: 'CUST_REG_NO', width: 22 },
      { key: 'partyTaxFile',       header: party.file,                       subHeader: 'CUST_FILE_NO', width: 22 },
      { key: 'address',            header: 'العنوان *',                      subHeader: 'ADDRESS',    width: 26 },
      { key: 'nationalId',         header: 'الرقم القومي / رقم جواز السفر',   subHeader: 'ID',         width: 24 },
      { key: 'mobile',             header: 'رقم الموبيل',                    subHeader: 'PHONE',      width: 15 },
      { key: 'invoiceDate',        header: 'تاريخ الفاتورة *',               subHeader: 'DOC_TIN_NUM', width: 14 },
      { key: 'productName',        header: 'إسم المنتج *',                   subHeader: 'PROD_NAME',  width: 30 },
      { key: 'productCode',        header: 'كود المنتج',                     subHeader: 'PROD_CODE',  width: 18 },
      { key: 'productDescription', header: 'نوع البيان *',                   subHeader: statSub,      width: 13 },
      { key: 'productType',        header: 'نوع السلعة *',                   subHeader: commSub,      width: 13 },
      { key: 'unitOfMeasure',      header: 'وحدة قياس المنتج',               subHeader: 'PMU',        width: 15 },
      { key: 'unitPrice',          header: 'سعر الوحدة *',                   subHeader: 'UNITP',      width: 14, money: true },
      { key: 'taxPercent',         header: 'فئة الضريبة *',                  subHeader: 'TAX_CAT',    width: 12, money: true },
      { key: 'quantity',           header: 'كمية المنتج *',                  subHeader: 'QOP',        width: 12, money: true },
      { key: 'totalSales',         header: 'المبلغ الإجمالي *',              subHeader: 'TAMMOUNT',   width: 16, money: true },
      { key: 'discount',           header: 'قيمة الخصم',                     subHeader: 'DISC',       width: 13, money: true },
      { key: 'netAmount',          header: 'المبلغ الصافي *',                subHeader: 'NET_AMM',    width: 16, money: true },
      { key: 'taxAmount',          header: 'قيمة الضريبة *',                 subHeader: 'TAX_VAL',    width: 16, money: true },
      { key: 'total',              header: 'الإجمالي *',                     subHeader: 'TOTAL',      width: 16, money: true },
    ];
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CODE MAPPINGS (exposed for the panel + tests)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * documentTypeCode — 1 invoice · 2 debit note · 3 credit note ·
   * 4 import/export doc · 5 final consumer · 7 foreign consumer.
   */
  documentTypeCode(invoice, isSales) {
    const doc    = (invoice && invoice.__etaDoc) || {};
    const raw     = String(doc.documentType || '').toLowerCase();
    const name    = String(doc.documentTypeNamePrimaryLang || doc.documentTypeNameEn || '');
    const typeText = String((invoice && invoice.invoiceType) || '');

    const isCredit = raw === 'c' || /credit note/i.test(name) || /إشعار\s*دائن/.test(typeText);
    const isDebit  = raw === 'd' || /debit note/i.test(name)  || /إشعار\s*مدين/.test(typeText);

    if (isCredit) return 3;
    if (isDebit)  return 2;

    if (isSales) {
      const receiverType = doc.receiver && doc.receiver.type;
      if (receiverType === 1) return 5;   // B2C (natural person)
      if (receiverType === 2) return 7;   // foreign / export
      return 1;                            // B2B
    }

    if (raw === 'ii') return 4;
    return 1;
  },

  /** taxType column: 1 = VAT (T1), 2 = schedule tax (T2/T3), 0 = none. */
  taxTypeCode(taxType) {
    const t = String(taxType || '').toUpperCase();
    if (t === 'T1') return 1;
    if (t === 'T2' || t === 'T3') return 2;
    return 0;
  },

  /** goodsTableType column: 1 = relative (T2), 2 = specific (T3), 0 = none. */
  goodsTableTypeCode(taxType) {
    const t = String(taxType || '').toUpperCase();
    if (t === 'T2') return 1;
    if (t === 'T3') return 2;
    return 0;
  },

  /**
   * productTypeCode — نوع السلعة.
   *   1 محلي · 2 صادرات · 3 سلعة · 4 خدمة · 5 آلات ومعدات · 7 إعفاءات ·
   *   19 سلع الجدول.
   * Returns '' (and a warning) for a rate we cannot classify — writing a text
   * placeholder into a numeric column is what breaks uploads.
   */
  productTypeCode({ taxType, rate, subType, isSales, documentType, hasWithholdingService }) {
    const tt = String(taxType || '').toUpperCase();
    if (tt === 'T4') return '';

    const r  = (rate === null || rate === undefined || rate === '') ? null : Number(rate);
    const st = String(subType || '').toUpperCase();

    if (isSales) {
      if (tt === 'T2' || tt === 'T3') return '19';
      if (tt === 'T1') {
        if (r === 14) return '1';
        if (documentType === 7 || (r === 0 && (st === 'V001' || st === 'V002'))) return '2';
        if (r === 0)  return '7';
        if (r === 5)  return '5';
        if (r === 10) return '19';
        return '';
      }
      if (r === 0) return '7';
      return '';
    }

    // Purchases
    if (hasWithholdingService) return '4';
    if (r === 0) return '7';
    if (r === null) return '';
    return '3';
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ROW BUILDING
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * buildRows — one row per VAT line (or per tax type in summary mode).
   *
   * @param {object}   options
   * @param {object[]} options.invoices
   * @param {'sales'|'purchases'} options.reportType
   * @param {'new'|'old'} [options.platform]
   * @param {boolean}  [options.detailed=true]  false → مجمّع per tax type
   * @param {object}   [options.defaults] { productName, address, productDescription }
   * @returns {{rows: object[], totals: object, warnings: object, nationalIdFilled: number}}
   */
  buildRows({ invoices, reportType, platform = 'new', detailed = true, defaults = {} }) {
    const isSales = reportType === 'sales';
    const isNew   = platform !== 'old';
    const rows    = [];

    const warnings = {
      noLines: 0,           // document without line items → built from taxTotals
      noTaxData: 0,         // nothing usable → skipped, reported
      unknownProductType: 0,
      missingVatId: 0,
    };
    let nationalIdFilled = 0;

    for (const invoice of invoices || []) {
      if (!invoice) continue;

      const doc      = invoice.__etaDoc || ETAVAT._documentOf(invoice) || {};
      const documentType = ETAVAT.documentTypeCode(invoice, isSales);
      const lines    = Array.isArray(invoice.__etaLines) ? invoice.__etaLines : [];

      const identity = ETAVAT._identity(invoice, doc, isSales, documentType, isNew);

      if (!identity.partyVatId) warnings.missingVatId++;

      const hasWithholdingService = ETAVAT._hasWithholdingOver1(doc, lines);

      // ── Build the document's tax lines ────────────────────────────────────
      let taxLines = [];

      if (lines.length > 0) {
        for (const line of lines) {
          const emitted = ETAVAT._rowsForLine(line, {
            isSales, documentType, hasWithholdingService, defaults, identity,
          }, warnings);
          taxLines.push(...emitted);
        }
      } else {
        warnings.noLines++;
        taxLines = ETAVAT._rowsFromDocument(doc, invoice, { isSales, documentType, defaults, identity }, warnings);
      }

      if (taxLines.length === 0) {
        warnings.noTaxData++;
        continue;
      }

      if (!detailed) taxLines = ETAVAT._summarize(taxLines);

      for (const line of taxLines) {
        const row = Object.assign({}, identity, line);

        // National ID: the NEW platform rejects a blank one. Filling it is a
        // deliberate, counted action — the panel reports how many rows got it.
        if (isNew && !row.nationalId) {
          row.nationalId = ETAVAT.PLACEHOLDER_NATIONAL_ID;
          nationalIdFilled++;
        }

        if (!row.productType) warnings.unknownProductType++;

        rows.push(row);
      }
    }

    return {
      rows,
      totals: ETAVAT._totals(rows),
      warnings,
      nationalIdFilled,
    };
  },

  /** Document-level identity shared by every row of one invoice. */
  _identity(invoice, doc, isSales, documentType, isNew) {
    const partyName = isSales ? invoice.buyerName : invoice.sellerName;
    const partyVat  = isSales ? invoice.buyerTaxId : invoice.sellerTaxId;
    const address   = isSales ? invoice.buyerAddress : invoice.sellerAddress;

    return {
      documentType,
      invoiceNumber: ETAVAT._digits(invoice.internalId) || ETAVAT._digits(invoice.electronicId) || '1',
      partyName:     ETAVAT._cleanText(partyName),
      partyVatId:    ETAVAT._digits(partyVat),
      partyTaxFile:  '',
      address:       ETAVAT._cleanText(address),
      nationalId:    ETAVAT._nationalId(doc, isSales),
      mobile:        '',
      invoiceDate:   ETAVAT._formatDate(invoice.issuedDate, isNew),
    };
  },

  /** One or more report rows for a single item line. */
  _rowsForLine(line, ctx, warnings) {
    const { isSales, documentType, hasWithholdingService, defaults, identity } = ctx;
    const taxItems = Array.isArray(line.taxItems) ? line.taxItems : [];

    const base = ETAVAT._lineBase(line);
    const discount = ETAVAT._round(
      (Number(line.lineDiscount) || 0) + (Number(line.itemsDiscount) || 0), 2
    );

    // VAT-bearing taxes first (T1/T2/T3 with a real amount or a real rate).
    const vatTaxes = taxItems.filter((tx) => {
      const t = String(tx.taxType || '').toUpperCase();
      if (t !== 'T1' && t !== 'T2' && t !== 'T3') return false;
      const amount = ETAVAT._num(tx.amount);
      const rate   = ETAVAT._num(tx.rate);
      return (amount || 0) !== 0 || (rate || 0) !== 0;
    });

    if (vatTaxes.length === 0) {
      // A line with no VAT at all is still reported (0%), otherwise its value
      // vanishes from the return and the totals stop matching the invoices.
      return [ETAVAT._makeRow({
        identity, line, documentType, isSales, hasWithholdingService, defaults,
        taxType: 'T1', rate: 0, taxAmount: 0, base, discount,
      }, warnings)];
    }

    return vatTaxes.map((tx) => ETAVAT._makeRow({
      identity, line, documentType, isSales, hasWithholdingService, defaults,
      taxType: String(tx.taxType).toUpperCase(),
      rate: ETAVAT._num(tx.rate) || 0,
      taxAmount: ETAVAT._num(tx.amount) || 0,
      base, discount,
    }, warnings));
  },

  /** Fallback: build rows from the document's own taxTotals. */
  _rowsFromDocument(doc, invoice, ctx, warnings) {
    const { isSales, documentType, defaults, identity } = ctx;
    const totals = Array.isArray(doc.taxTotals) ? doc.taxTotals : [];
    const out = [];

    const docNet  = ETAVAT._num(doc.netAmount ?? doc.totalSales) ?? null;
    const discount = ETAVAT._round(
      (Number(doc.totalDiscountAmount) || 0) +
      (Number(doc.totalItemsDiscountAmount) || 0) +
      (Number(doc.extraDiscountAmount) || 0), 2
    );

    for (const tax of totals) {
      const t = String(tax.taxType || '').toUpperCase();
      if (t !== 'T1' && t !== 'T2' && t !== 'T3') continue;

      const amount = ETAVAT._num(tax.amount) || 0;
      let rate = ETAVAT._num(tax.rate);
      if (rate === null) {
        // Derive only from the document's OWN figures, never from a guess.
        rate = (docNet && docNet !== 0) ? Math.round((amount / docNet) * 1000) / 10 : 0;
      }
      if ((t === 'T2' || t === 'T3') && (!rate || !amount)) continue;

      out.push(ETAVAT._makeRow({
        identity, line: null, documentType, isSales,
        hasWithholdingService: false, defaults,
        taxType: t, rate, taxAmount: amount,
        base: docNet != null ? docNet : 0,
        discount,
      }, warnings));
    }

    if (out.length === 0) {
      // Last resort: the invoice totals themselves (net = total − VAT).
      const total = ETAVAT._num(invoice.totalAmount);
      const vat   = ETAVAT._num(invoice.vatAmount) || 0;
      if (total !== null) {
        const base = ETAVAT._round(Math.abs(total) - Math.abs(vat), 2);
        const rate = base !== 0 ? Math.round((Math.abs(vat) / base) * 1000) / 10 : 0;
        out.push(ETAVAT._makeRow({
          identity, line: null, documentType, isSales,
          hasWithholdingService: false, defaults,
          taxType: 'T1', rate, taxAmount: Math.abs(vat), base, discount: 0,
        }, warnings));
      }
    }

    return out;
  },

  /** Build one report row from a line/tax pair. */
  _makeRow({ identity, line, documentType, isSales, hasWithholdingService, defaults,
             taxType, rate, taxAmount, base, discount }, warnings) {
    const quantity = line ? (ETAVAT._num(line.quantity) ?? 0) : 0;
    const net      = ETAVAT._round(base, 2);
    const tax      = ETAVAT._round(taxAmount, 2);
    const total    = ETAVAT._round(net + tax, 2);
    const unitPrice = quantity ? ETAVAT._round(total / quantity, 5) : net;

    const productType = ETAVAT.productTypeCode({
      taxType, rate, subType: ETAVAT._subTypeOf(line, taxType),
      isSales, documentType, hasWithholdingService,
    });

    const description = line ? ETAVAT._cleanText(line.description) : '';
    const productName = description
      || ETAVAT._cleanText(defaults.productName)
      || (productType === '4' ? 'خدمة' : 'سلعة');

    // نوع البيان: 3 سلعة · 4 خدمة. "auto" follows the derived product type.
    let productDescription = String(defaults.productDescription || 'auto');
    if (productDescription === 'auto' || !productDescription) {
      productDescription = productType === '4' ? '4' : '3';
    }

    return {
      taxType:            ETAVAT.taxTypeCode(taxType),
      goodsTableType:     ETAVAT.goodsTableTypeCode(taxType),
      productName,
      productCode:        line ? (ETAVAT._digits(line.itemCode) && line.itemCode || line.itemCode || '') : '',
      productDescription,
      productType,
      unitOfMeasure:      line ? ETAVAT._cleanText(line.unitType || line.unitName) : '',
      unitPrice,
      taxPercent:         rate,
      quantity,
      totalSales:         net,
      discount:           discount || 0,
      netAmount:          net,
      taxAmount:          tax,
      total,
      _partyName:         identity.partyName,
      _documentType:      documentType,
    };
  },

  /**
   * _summarize — مجمّع: one row per (taxType, rate) for a document, with the
   * amounts added up and the line-level fields dropped to what still applies.
   */
  _summarize(lines) {
    const groups = new Map();

    for (const row of lines) {
      const key = `${row.taxType}|${row.taxPercent}|${row.productType}`;
      const g = groups.get(key);
      if (!g) {
        groups.set(key, Object.assign({}, row));
        continue;
      }
      g.quantity   = ETAVAT._round((g.quantity || 0) + (row.quantity || 0), 5);
      g.totalSales = ETAVAT._round(g.totalSales + row.totalSales, 2);
      g.discount   = ETAVAT._round(g.discount + row.discount, 2);
      g.netAmount  = ETAVAT._round(g.netAmount + row.netAmount, 2);
      g.taxAmount  = ETAVAT._round(g.taxAmount + row.taxAmount, 2);
      g.total      = ETAVAT._round(g.total + row.total, 2);
    }

    const out = [];
    for (const g of groups.values()) {
      g.unitPrice = g.quantity ? ETAVAT._round(g.total / g.quantity, 5) : g.netAmount;
      out.push(g);
    }
    return out;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CSV OUTPUT (the file that is actually uploaded)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * toCsv — the exact portal format:
   *   • header row, plus the English sub-header row for the NEW platform,
   *   • CRLF line endings and a UTF-8 BOM (both platforms),
   *   • amounts as whole POSITIVE numbers (credit notes are flagged by the
   *     document type, not by a minus sign),
   *   • invoice number = digits only,
   *   • for NEW: `%` → `٪` in every cell, because the portal URI-decodes each
   *     line TWICE and a literal percent sign makes the upload fail.
   *
   * @returns {{content: string, filename: string}}
   */
  toCsv(rows, { reportType, platform = 'new', taxId = '' }) {
    const isNew = platform !== 'old';
    const cols  = ETAVAT.columns(reportType, platform);
    const isSales = reportType === 'sales';

    const data = rows.map((row) => ETAVAT._csvRow(row, { isNew, isSales }));

    const encode = isNew
      ? (v) => encodeURIComponent(String(v == null ? '' : v).replace(/%/g, '٪'))
      : (v) => String(v == null ? '' : v);

    const lines = [];
    lines.push(cols.map((c) => ETAVAT._quote(encode(c.header))).join(','));
    if (cols.some((c) => c.subHeader !== undefined)) {
      lines.push(cols.map((c) => ETAVAT._quote(encode(c.subHeader || ''))).join(','));
    }
    for (const row of data) {
      lines.push(cols.map((c) => ETAVAT._quote(encode(row[c.key] !== undefined ? row[c.key] : ''))).join(','));
    }

    const content = lines.join('\r\n');
    const date = ETAVAT._todayISO();
    const filename = `${ETAVAT._digits(taxId) || 'ETA'}_${isSales ? 'Sales' : 'Purchases'}${isNew ? '_New' : '_Old'}-Doc_${date}.csv`;

    return { content: '\uFEFF' + content, filename };
  },

  /** Apply the portal's CSV normalisation to one row (returns a copy). */
  _csvRow(row, { isNew, isSales }) {
    const out = Object.assign({}, row);

    // Invoice number: digits only. The OLD portal rejects the 37-digit ETA
    // document number, and our identity already uses the short internal id.
    out.invoiceNumber = String(out.invoiceNumber || '').replace(/[^\d]/g, '') || '1';
    if (out.invoiceNumber.length > 12) out.invoiceNumber = out.invoiceNumber.slice(-10);

    // Amounts: no sign, whole numbers (both platforms).
    for (const key of ETAVAT.MONEY_KEYS) {
      if (out[key] === undefined || out[key] === null || out[key] === '') continue;
      out[key] = Math.round(Math.abs(Number(out[key]) || 0));
    }

    // Percent column stays a plain number; the portal parses it as a rate.
    out.taxPercent = ETAVAT._round(Number(out.taxPercent) || 0, 2);

    // A national ID is mandatory on the NEW platform.
    if (isNew && !String(out.nationalId || '').trim()) {
      out.nationalId = ETAVAT.PLACEHOLDER_NATIONAL_ID;
    }

    // The OLD portal rejects all-zero registration numbers.
    if (!isNew) {
      for (const key of ['partyVatId', 'partyTaxFile']) {
        if (out[key] && /^0+$/.test(String(out[key]).replace(/\D/g, ''))) out[key] = '';
      }
    }

    // Tab/newline-free text columns, one space between words.
    for (const key of ['partyName', 'address', 'productName', 'productCode', 'unitOfMeasure']) {
      if (typeof out[key] === 'string') out[key] = ETAVAT._cleanText(out[key]);
    }

    return out;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // EXCEL OUTPUT (the editable copy)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * buildExcel — the same grid, formatted for a human to review and fix before
   * converting back to CSV: frozen header, AutoFilter, print margins, RTL, an
   * accounting-safe number format, and a second sheet with the official code
   * legends so the codes do not have to be memorised.
   *
   * @returns {Promise<string>} data URL
   */
  async buildExcel({ rows, reportType, platform = 'new', companyName = '', taxId = '' }) {
    const isNew   = platform !== 'old';
    const isSales = reportType === 'sales';
    const cols    = ETAVAT.columns(reportType, platform);
    const t       = (key) => ETAi18n.t(key);

    const C = (typeof ETAExcel !== 'undefined') ? ETAExcel.COLORS : {
      headerFill: '1E3A5F', headerFont: 'FFFFFF', headerRule: '0F2740',
      ink: '0F172A', bandFill: 'F7F9FC', border: 'E2E8F0', muted: '64748B',
    };
    const FONT = (typeof ETAExcel !== 'undefined') ? ETAExcel.FONT : 'Arial';
    const ro = 2;   // the report is Arabic-first either way

    const ws = {};
    const data    = rows.map((row) => ETAVAT._csvRow(row, { isNew, isSales }));
    const headerRow = 0;
    const subRow    = isNew ? 1 : null;
    const dataStart = isNew ? 2 : 1;

    // Header band
    cols.forEach((col, index) => {
      ws[XLSX.utils.encode_cell({ r: headerRow, c: index })] = {
        v: col.header,
        t: 's',
        s: {
          fill:      { patternType: 'solid', fgColor: { rgb: C.headerFill } },
          font:      { name: FONT, sz: 10, bold: true, color: { rgb: C.headerFont } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true, readingOrder: ro },
          border: {
            bottom: { style: 'medium', color: { rgb: C.headerRule } },
            left:   { style: 'thin', color: { rgb: C.headerFill } },
            right:  { style: 'thin', color: { rgb: C.headerFill } },
          },
        },
      };
    });

    // English code row (NEW platform)
    if (subRow !== null) {
      cols.forEach((col, index) => {
        ws[XLSX.utils.encode_cell({ r: subRow, c: index })] = {
          v: col.subHeader || '',
          t: 's',
          s: {
            fill:      { patternType: 'solid', fgColor: { rgb: 'E8EDF5' } },
            font:      { name: FONT, sz: 8, bold: true, color: { rgb: '1E3A5F' } },
            alignment: { horizontal: 'center', vertical: 'center', readingOrder: 1 },
            border: {
              bottom: { style: 'thin', color: { rgb: C.border } },
              left:   { style: 'thin', color: { rgb: 'E8EDF5' } },
              right:  { style: 'thin', color: { rgb: 'E8EDF5' } },
            },
          },
        };
      });
    }

    // Data rows
    const numberFormat = isNew ? '0' : '0.00';
    data.forEach((row, rowIndex) => {
      const r = dataStart + rowIndex;
      const alt = rowIndex % 2 === 1
        ? { patternType: 'solid', fgColor: { rgb: C.bandFill } }
        : { patternType: 'none' };

      cols.forEach((col, index) => {
        const value = row[col.key];
        const isMoney = !!col.money || ETAVAT.MONEY_KEYS.includes(col.key);
        const cell = {
          t: 's',
          v: value == null ? '' : String(value),
          s: {
            fill:      alt,
            font:      { name: FONT, sz: 9, color: { rgb: C.ink } },
            alignment: { vertical: 'center', horizontal: isMoney ? 'right' : 'right', readingOrder: ro },
            border:    { bottom: { style: 'thin', color: { rgb: C.border } } },
          },
        };

        if (isMoney && value !== '' && value !== null && value !== undefined) {
          const n = Number(value);
          if (Number.isFinite(n)) {
            cell.t = 'n';
            cell.v = n;
            cell.z = numberFormat;
            cell.s.numFmt = numberFormat;
          }
        }
        ws[XLSX.utils.encode_cell({ r, c: index })] = cell;
      });
    });

    const lastRow = dataStart + Math.max(0, data.length - 1);
    ws['!ref'] = XLSX.utils.encode_range({ r: 0, c: 0 }, { r: Math.max(lastRow, dataStart), c: cols.length - 1 });
    ws['!cols'] = cols.map((col) => ({ wch: col.width || 16 }));
    ws['!rows'] = [{ hpt: 34 }];
    if (subRow !== null) ws['!rows'][subRow] = { hpt: 16 };
    ws['!margins'] = { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };
    if (data.length > 0) {
      ws['!autofilter'] = {
        ref: `A${(subRow !== null ? subRow : headerRow) + 1}:${XLSX.utils.encode_col(cols.length - 1)}${lastRow + 1}`,
      };
    }

    const wb = XLSX.utils.book_new();
    const sheetName = ETAVAT.REPORTS[reportType].sheetAr;
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    // Second sheet: the official code legends.
    XLSX.utils.book_append_sheet(wb, ETAVAT._codeSheet(isSales), t('vatCodesSheet'));

    wb.Workbook = wb.Workbook || {};
    wb.Workbook.Views = [{ RTL: true }];

    const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });

    const freezeRow = dataStart;
    const base64 = (typeof ETAExcel !== 'undefined' && ETAExcel._patchFreeze)
      ? await ETAExcel._patchFreeze(buffer, { 'xl/worksheets/sheet1.xml': freezeRow })
      : ETAVAT._toBase64(buffer);

    const date = ETAVAT._todayISO();
    const name = `${ETAVAT._digits(taxId) || 'ETA'}_${isSales ? 'Sales' : 'Purchases'}${isNew ? '_New' : '_Old'}-Doc_${date}.xlsx`;
    ETAVAT.lastFilename = name;

    return `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}`;
  },

  /** The code-legend worksheet. */
  _codeSheet(isSales) {
    const rows = [
      ['نوع المستند', 'DOC_TYP', '1 فاتورة · 2 إشعار مدين · 3 إشعار دائن · 4 مستند أجنبي · 5 مستهلك نهائي · 7 أجنبي'],
      ['نوع الضريبة', 'TAX_TYP', '1 ضريبة القيمة المضافة · 2 ضريبة الجدول'],
      ['نوع سلع الجدول', 'TYP_SCH', '0 لا يوجد · 1 نسبية (T2) · 2 نوعية (T3)'],
      ['نوع البيان', isSales ? 'STAT_TYPE_S' : 'STAT_TYPE_P', '3 سلعة · 4 خدمة'],
      ['نوع السلعة', isSales ? 'COMM_TYPE_S' : 'COMM_TYPE_P',
        '1 محلي · 2 صادرات · 3 سلعة · 4 خدمة · 5 آلات ومعدات · 7 إعفاءات · 19 سلع الجدول'],
      ['وحدة القياس', 'PMU', 'كود وحدة القياس كما ورد في الفاتورة (EA، CT، KGM …)'],
    ];

    const ws = {};
    rows.forEach((row, r) => {
      row.forEach((value, c) => {
        ws[XLSX.utils.encode_cell({ r, c })] = {
          t: 's',
          v: value,
          s: r === 0
            ? {
                fill: { patternType: 'solid', fgColor: { rgb: '1E3A5F' } },
                font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
                alignment: { horizontal: 'center', vertical: 'center', wrapText: true, readingOrder: 2 },
              }
            : {
                font: { name: 'Arial', sz: 10, color: { rgb: '0F172A' } },
                alignment: { horizontal: 'right', vertical: 'center', wrapText: true, readingOrder: 2 },
                border: { bottom: { style: 'thin', color: { rgb: 'E2E8F0' } } },
              },
        };
      });
    });

    ws['!ref'] = XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rows.length - 1, c: 2 });
    ws['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 74 }];
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
    ws['!rows'] = [{ hpt: 20 }];
    return ws;
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  _documentOf(invoice) {
    if (typeof ETAApiCapture !== 'undefined' && ETAApiCapture.documentFor) {
      return ETAApiCapture.documentFor(invoice);
    }
    return null;
  },

  /** The taxable base of a line: netTotal, else sales − discounts. */
  _lineBase(line) {
    const net = ETAVAT._num(line.netTotal);
    if (net !== null) return net;

    const sales = ETAVAT._num(line.salesTotal) ?? ETAVAT._num(line.sales) ?? 0;
    const discount = (Number(line.lineDiscount) || 0) + (Number(line.itemsDiscount) || 0);
    return ETAVAT._round(sales - discount, 2);
  },

  _subTypeOf(line, taxType) {
    if (!line || !Array.isArray(line.taxItems)) return '';
    const hit = line.taxItems.find((tx) => String(tx.taxType).toUpperCase() === taxType);
    return hit ? hit.subType : '';
  },

  /** Purchases only: does the document carry a withholding tax above 1%? */
  _hasWithholdingOver1(doc, lines) {
    const scan = (items) => items.some((tx) =>
      String(tx.taxType || '').toUpperCase() === 'T4' && Number(tx.rate) > 1);

    for (const line of lines || []) {
      if (Array.isArray(line.taxItems) && scan(line.taxItems)) return true;
    }
    for (const tax of (doc && Array.isArray(doc.taxTotals) ? doc.taxTotals : [])) {
      if (String(tax.taxType || '').toUpperCase() === 'T4' && Number(tax.rate) > 1) return true;
    }
    return false;
  },

  /** National ID / passport of the receiving party, when it really is one. */
  _nationalId(doc, isSales) {
    const receiver = (doc && doc.receiver) || {};
    const id = String(receiver.id || '').trim();
    if (!id) return '';
    if (receiver.type === 1 && /^\d{14}$/.test(id)) return id;   // natural person
    if (receiver.type === 2 && /^[A-Za-z0-9]{6,20}$/.test(id)) return id; // foreign passport
    return '';
  },

  _totals(rows) {
    const sum = (key) => ETAVAT._round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0), 2);
    return {
      count: rows.length,
      netAmount: sum('netAmount'),
      taxAmount: sum('taxAmount'),
      total: sum('total'),
      discount: sum('discount'),
    };
  },

  _quote(value) {
    const s = String(value == null ? '' : value);
    if (s.indexOf(',') < 0 && s.indexOf('"') < 0 && s.indexOf('\n') < 0 && s.indexOf('\r') < 0) return s;
    return '"' + s.replace(/"/g, '""') + '"';
  },

  /** Portal date: dd/mm/yyyy (old) or dd.mm.yyyy (new). */
  _formatDate(iso, isNew) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return '';
    const [, y, mo, d] = m;
    const sep = isNew ? '.' : '/';
    return `${d}${sep}${mo}${sep}${y}`;
  },

  _cleanText(value) {
    return String(value == null ? '' : value)
      .replace(/[\u200B-\u200D\uFEFF\u200E\u200F]/g, '')
      .replace(/[\t\n\r]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  _digits(value) {
    return String(value == null ? '' : value)
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[^\d]/g, '');
  },

  _num(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  },

  _round(value, digits) {
    const p = Math.pow(10, digits || 0);
    return Math.round((Number(value) || 0) * p) / p;
  },

  _todayISO() {
    if (typeof ETAFilename !== 'undefined' && ETAFilename._todayISO) return ETAFilename._todayISO();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  _toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  },

  lastFilename: '',
};

window.ETAVAT = ETAVAT;
