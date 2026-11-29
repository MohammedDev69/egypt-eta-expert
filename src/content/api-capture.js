/**
 * api-capture.js — Egypt ETA Expert
 *
 * Turns the portal's own API data into the extra export columns.
 *
 * ── Two sources, merged per document ─────────────────────────────────────────
 *
 *  1. The documents SEARCH response (`/api/v1/documents/search` and `/recent`)
 *     captured from the page. Its `result[].source` object carries the totals
 *     and the parties' names / tax ids:
 *        totalInvoiceAmount · totalSales · totalDiscount · netAmount ·
 *        extraDiscountAmount · submitterName (seller) · recipientName (buyer) ·
 *        issuerTaxPayerId · recipientTaxPayerId · documentTypeNameAr …
 *     It does NOT carry the currency, the VAT breakdown, the addresses or the
 *     order references (those come back null).
 *
 *  2. The document DETAIL endpoint (`/api/v1/documents/{uuid}/details`), fetched
 *     on demand (see api-capture-page.js) only when a detail-only column is
 *     selected. It carries the full ETA document model:
 *        invoiceLines[].unitValue (currencySold / currencyExchangeRate /
 *        amountSold) · taxTotals · issuer / receiver objects (with address) ·
 *        salesOrderReference / purchaseOrderReference …
 *
 * ── Safety ───────────────────────────────────────────────────────────────────
 * This module NEVER overwrites a value the DOM already produced. It only fills
 * missing fields, so a document that could not be captured simply keeps empty
 * cells — nothing is ever fabricated.
 */

'use strict';

const ETAApiCapture = {

  // Columns that exist ONLY in the detail response.
  DETAIL_ONLY_FIELDS: [
    'currency', 'currencyRate', 'currencyAmount',
    'vatAmount', 'vatDiscountAmount', 'vatDiscountRate', 'vatRate',
    'salesOrderReference', 'purchaseOrderReference',
    'sellerAddress', 'buyerAddress',
  ],

  // Document-level fields the DERIVED status needs. Not export columns — they
  // are read from the payload and folded into `status` instead.
  STATUS_FIELDS: [
    'cancelRequestDate', 'declineCancelRequestDate',
    'rejectRequestDate', 'declineRejectRequestDate',
  ],

  _byUuid: new Map(),      // electronic uuid (upper-case) → raw document
  _byInternal: new Map(),  // internal id → raw document
  _seen: new Set(),        // unique document keys, for size()
  _detailPending: new Map(),
  _detailSeq: 0,
  _pdfPending: new Map(),
  _pdfSeq: 0,
  // uuids whose FULL detail document we have already downloaded this session.
  // A second export (Excel → PDF → VAT report) must not re-fetch them.
  _detailsFetched: new Set(),
  _installed: false,

  lastDetailFailures: 0,

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /** install — start listening for page-world payloads. Idempotent. */
  install() {
    if (ETAApiCapture._installed) return;
    ETAApiCapture._installed = true;

    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data) return;

      if (data.source === 'ETA_EXPERT_API') {
        try {
          ETAApiCapture._ingest(data.payload);
        } catch (err) {
          console.warn('[ETA API Capture] Failed to ingest payload:', err && err.message);
        }
        return;
      }

      if (data.source === 'ETA_EXPERT_DETAIL_RESULT') {
        const resolve = ETAApiCapture._detailPending.get(data.id);
        if (resolve) {
          ETAApiCapture._detailPending.delete(data.id);
          resolve(data.ok ? data.data : null);
        }
        return;
      }

      if (data.source === 'ETA_EXPERT_PDF_RESULT') {
        const resolve = ETAApiCapture._pdfPending.get(data.id);
        if (resolve) {
          ETAApiCapture._pdfPending.delete(data.id);
          resolve(data.ok ? data.data : null);
        }
      }
    });

    // Ask the page world to replay anything captured before we were ready.
    try {
      window.postMessage({ source: 'ETA_EXPERT_CAPTURE_READY' }, '*');
    } catch (_e) { /* ignore */ }
  },

  /** size — how many unique documents have been captured. */
  size() {
    return ETAApiCapture._seen.size;
  },

  /** hasAny — true when at least one documents search payload was seen. */
  hasAny() {
    return ETAApiCapture._seen.size > 0;
  },

  /** needsDetail — does this column selection include a detail-only column? */
  needsDetail(selectedColumns) {
    if (!Array.isArray(selectedColumns)) return false;
    return selectedColumns.some((key) => ETAApiCapture.DETAIL_ONLY_FIELDS.includes(key));
  },

  /**
   * collectTaxColumns — the dynamic `tax_T*` columns that actually occur in
   * this dataset, in ETA order (T1, T2, … T10 — numeric, not lexical).
   *
   * Only taxes present in at least one document are returned, so a workbook of
   * plain 14% invoices keeps exactly one tax column instead of twenty empty
   * ones.
   *
   * @param {object[]} invoices
   * @returns {string[]} e.g. ['tax_T1', 'tax_T4']
   */
  collectTaxColumns(invoices) {
    if (!Array.isArray(invoices)) return [];

    const found = new Set();
    for (const invoice of invoices) {
      const taxes = invoice && invoice.__etaTaxes;
      if (!taxes) continue;
      for (const code of Object.keys(taxes)) {
        if (taxes[code] != null) found.add(code);
      }
    }

    const codes = [...found];
    if (typeof ETA_TAX_TYPES !== 'undefined') codes.sort(ETA_TAX_TYPES.compare);
    else codes.sort();

    return codes
      .map((code) => (typeof ETA_TAX_TYPES !== 'undefined'
        ? ETA_TAX_TYPES.columnKey(code)
        : `tax_${code}`))
      .filter(Boolean);
  },

  /**
   * enrich — fills the extra columns on each scraped invoice, matched by
   * electronic uuid first, then internal id.
   *
   * @param {object[]} invoices
   * @param {object} [options]
   * @param {boolean} [options.needDetail]   fetch the detail endpoint
   * @param {number}  [options.concurrency] detail request parallelism (default 4)
   * @param {number}  [options.maxDetails]  hard cap on detail requests (default 500)
   * @param {function} [options.onProgress] (done, total)
   * @returns {Promise<object[]>} the same array (enriched in place)
   */
  async enrich(invoices, options = {}) {
    if (!Array.isArray(invoices)) return invoices;

    // 1. Merge everything the search response can give us (cheap).
    for (const invoice of invoices) {
      const doc = ETAApiCapture._lookup(invoice);
      if (!doc) continue;
      invoice.__etaDoc = doc;
      ETAApiCapture._mergeFields(invoice, ETAApiCapture._fieldsFor(doc));
      const lines = ETAApiCapture._linesFor(doc);
      if (lines.length) invoice.__etaLines = lines;
      ETAApiCapture._mergeTaxes(invoice, doc);
      ETAApiCapture._deriveStatus(invoice, doc);
    }

    if (!options.needDetail) return invoices;

    // 2. Fetch details only for rows we have not already downloaded.
    const targets = invoices.filter((inv) => {
      if (!inv.electronicId || inv.__etaDetailFetched) return false;
      const uuid = String(inv.electronicId).toUpperCase();
      return !ETAApiCapture._detailsFetched.has(uuid);
    });
    const cap = Number.isFinite(options.maxDetails) ? options.maxDetails : 500;
    const work = targets.slice(0, cap);

    ETAApiCapture.lastDetailFailures = 0;
    let done = 0;

    await ETAApiCapture._mapLimit(work, options.concurrency || 4, async (invoice) => {
      const data = await ETAApiCapture._requestDetail(invoice.electronicId);
      done++;
      if (typeof options.onProgress === 'function') {
        try { options.onProgress(done, work.length); } catch (_e) { /* ignore */ }
      }
      if (!data) { ETAApiCapture.lastDetailFailures++; return; }

      const doc = data.document || data.result || data;
      invoice.__etaDoc = doc;
      ETAApiCapture._mergeFields(invoice, ETAApiCapture._fieldsFor(doc));
      const lines = ETAApiCapture._linesFor(doc);
      if (lines.length) invoice.__etaLines = lines;
      ETAApiCapture._mergeTaxes(invoice, doc);
      ETAApiCapture._deriveStatus(invoice, doc);
      invoice.__etaDetailFetched = true;
      ETAApiCapture._detailsFetched.add(String(invoice.electronicId).toUpperCase());
    });

    return invoices;
  },

  /**
   * documentFor — the raw ETA document behind an invoice, when we have it.
   * The VAT report reads document-level facts (receiver type, tax totals,
   * discounts) that are not export columns.
   */
  documentFor(invoice) {
    if (!invoice) return null;
    if (invoice.__etaDoc) return invoice.__etaDoc;
    return ETAApiCapture._lookup(invoice) || null;
  },

  /**
   * fetchOfficialPdf — downloads ONE document's official PDF from the portal.
   *
   * @param {string} uuid
   * @param {'ar'|'en'} [language]  which rendering of the document to fetch
   * @returns {Promise<ArrayBuffer|null>}
   */
  fetchOfficialPdf(uuid, language) {
    return ETAApiCapture._requestPdf(uuid, language);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DETAIL BRIDGE
  // ═══════════════════════════════════════════════════════════════════════════

  _requestDetail(uuid) {
    return new Promise((resolve) => {
      const id = 'eta-detail-' + (++ETAApiCapture._detailSeq);
      const timer = setTimeout(() => {
        if (ETAApiCapture._detailPending.delete(id)) resolve(null);
      }, 20000);

      ETAApiCapture._detailPending.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });

      try {
        window.postMessage({ source: 'ETA_EXPERT_DETAIL_REQUEST', id, uuid }, '*');
      } catch (_e) {
        clearTimeout(timer);
        ETAApiCapture._detailPending.delete(id);
        resolve(null);
      }
    });
  },

  /**
   * _requestPdf — asks the page world for one document's official PDF.
   *
   * The portal's PDF endpoint needs the app's bearer token, which only the MAIN
   * world holds, so the request is bridged exactly like the details one. The
   * bytes come back as an ArrayBuffer; a PDF of a large invoice can take a few
   * seconds, hence the longer timeout.
   *
   * @param {string} uuid
   * @param {'ar'|'en'} [language]
   * @returns {Promise<ArrayBuffer|null>}
   */
  _requestPdf(uuid, language) {
    return new Promise((resolve) => {
      const id = 'eta-pdf-' + (++ETAApiCapture._pdfSeq);
      const timer = setTimeout(() => {
        if (ETAApiCapture._pdfPending.delete(id)) resolve(null);
      }, 45000);

      ETAApiCapture._pdfPending.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });

      try {
        window.postMessage({
          source: 'ETA_EXPERT_PDF_REQUEST',
          id,
          uuid,
          lang: language === 'en' ? 'en' : 'ar',
        }, '*');
      } catch (_e) {
        clearTimeout(timer);
        ETAApiCapture._pdfPending.delete(id);
        resolve(null);
      }
    });
  },

  /** Run async fn over items with a bounded concurrency. */
  async _mapLimit(items, limit, fn) {
    const size = Math.max(1, Math.min(limit || 1, items.length));
    let index = 0;
    const workers = Array.from({ length: size }, async () => {
      while (index < items.length) {
        const i = index++;
        await fn(items[i], i);
      }
    });
    await Promise.all(workers);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — INGEST
  // ═══════════════════════════════════════════════════════════════════════════

  _ingest(payload) {
    const docs = ETAApiCapture._extractDocuments(payload);
    for (const doc of docs) ETAApiCapture._add(ETAApiCapture._unwrap(doc));
  },

  /** Search results wrap each document as { id, source: {…} }. Unwrap it. */
  _unwrap(doc) {
    if (doc && doc.source && typeof doc.source === 'object') {
      return Object.assign({}, doc.source, {
        uuid: doc.source.uuid || doc.id || doc.uuid,
      });
    }
    return doc;
  },

  /**
   * _extractDocuments — finds the array of document objects inside whatever
   * shape the portal returns. Tries well-known paths first, then a bounded
   * recursive scan for the largest array of document-like objects.
   */
  _extractDocuments(payload) {
    if (!payload || typeof payload !== 'object') return [];

    const known = [
      payload.result?.result,
      payload.result?.data,
      payload.result?.documents,
      payload.result?.items,
      payload.data?.result,
      payload.data?.documents,
      payload.data?.items,
      payload.documents,
      payload.items,
      payload.data,
      payload.result,
      payload,
    ];
    for (const candidate of known) {
      if (ETAApiCapture._isDocArray(candidate)) return candidate;
    }

    const found = ETAApiCapture._deepFindDocArray(payload, 0);
    return found || [];
  },

  _isDocArray(value) {
    return Array.isArray(value) && value.length > 0 &&
      ETAApiCapture._looksLikeDocument(value[0]);
  },

  _deepFindDocArray(node, depth) {
    if (depth > 6 || node === null || typeof node !== 'object') return null;

    if (Array.isArray(node)) {
      if (node.length > 0 && ETAApiCapture._looksLikeDocument(node[0])) return node;
      let best = null;
      let bestLen = 0;
      for (const element of node) {
        const sub = ETAApiCapture._deepFindDocArray(element, depth + 1);
        if (sub && sub.length > bestLen) { best = sub; bestLen = sub.length; }
      }
      return best;
    }

    let best = null;
    let bestLen = 0;
    for (const key of Object.keys(node)) {
      const sub = ETAApiCapture._deepFindDocArray(node[key], depth + 1);
      if (sub && sub.length > bestLen) { best = sub; bestLen = sub.length; }
    }
    return best;
  },

  /** Heuristic: does this object look like an ETA document (or its wrapper)? */
  _looksLikeDocument(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (obj.source && typeof obj.source === 'object' &&
        (obj.source.uuid || obj.source.internalId)) return true;
    if (obj.uuid || obj.internalId || obj.internalID) return true;
    if (obj.documentType && (obj.totalAmount != null || obj.totalInvoiceAmount != null)) return true;
    if (obj.issuer && obj.receiver) return true;
    return false;
  },

  _add(doc) {
    const uuid = ETAApiCapture._s(doc.uuid || doc.documentUuid || doc.documentUUID).toUpperCase();
    const internal = ETAApiCapture._s(
      doc.internalId ?? doc.internalID ?? doc.internal_id ?? doc.internalNumber
    );

    if (uuid) ETAApiCapture._byUuid.set(uuid, doc);
    if (internal) ETAApiCapture._byInternal.set(internal, doc);

    // Count each DOCUMENT once: prefer the uuid, else the internal id.
    const canonical = uuid ? 'uuid:' + uuid : (internal ? 'id:' + internal : null);
    if (canonical) ETAApiCapture._seen.add(canonical);
  },

  _lookup(invoice) {
    const uuid = ETAApiCapture._s(invoice.electronicId).toUpperCase();
    if (uuid && ETAApiCapture._byUuid.has(uuid)) return ETAApiCapture._byUuid.get(uuid);

    const internal = ETAApiCapture._s(invoice.internalId);
    if (internal && ETAApiCapture._byInternal.has(internal)) {
      return ETAApiCapture._byInternal.get(internal);
    }
    return null;
  },

  _mergeFields(invoice, fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (value === null || value === undefined || value === '') continue;
      const current = invoice[key];
      if (current === null || current === undefined || current === '') {
        invoice[key] = value;
      }
    }
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DERIVED STATUS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _deriveStatus — refines a "valid" document into the two compound states the
   * portal shows as badges but the list grid often still renders as plain
   * "صحيح":
   *
   *   cancelRequestDate  → «صحيحة ملغية»        (a cancel request is pending)
   *   rejectRequestDate  → «صحيحة مطلوب ردها»   (a reject request is pending)
   *
   * A request that was DECLINED leaves the document plain-valid, and a document
   * that is already cancelled / rejected / pending is never overwritten — the
   * portal's own state wins.
   */
  _deriveStatus(invoice, doc) {
    if (!invoice || !doc) return;

    const base = String(invoice.status || '').toLowerCase();
    if (base && base !== 'valid' && base !== 'unknown') return;

    const has = (v) => !!ETAApiCapture._s(v);
    const cancelReq = has(doc.cancelRequestDate);
    const rejectReq = has(doc.rejectRequestDate);
    if (!cancelReq && !rejectReq) return;

    if (cancelReq && !has(doc.declineCancelRequestDate)) {
      invoice.status = 'validCancelled';
      invoice.__etaStatusDerived = true;
      return;
    }
    if (rejectReq && !has(doc.declineRejectRequestDate)) {
      invoice.status = 'validReject';
      invoice.__etaStatusDerived = true;
    }
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DYNAMIC TAX COLUMNS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _mergeTaxes — flattens the document's `taxTotals[]` into
   * `invoice.tax_T1`, `invoice.tax_T4`, … plus a `__etaTaxes` map used to
   * discover which columns the export needs.
   *
   * Withholding tax (T4) is money DEDUCTED from the payable amount, so it is
   * stored negative — the convention the portal's own VAT report follows.
   */
  _mergeTaxes(invoice, doc) {
    const totals = ETAApiCapture._taxTotals(doc);
    if (totals.length === 0) return;
    if (!invoice.__etaTaxes) invoice.__etaTaxes = {};

    for (const tx of totals) {
      const code = String(tx.taxType || tx.type || tx.taxTypeName || '').toUpperCase();
      if (!/^T\d+$/.test(code)) continue;

      const amount = ETAApiCapture._num(tx.amount);
      if (amount == null) continue;
      if (invoice.__etaTaxes[code] != null) continue;      // never overwrite

      const signed = code === 'T4' ? -Math.abs(amount) : amount;
      invoice.__etaTaxes[code] = signed;
      invoice[`tax_${code}`] = signed;
    }
  },

  /** Document-level tax totals, or a per-code sum of the line taxes. */
  _taxTotals(doc) {
    if (!doc) return [];
    if (Array.isArray(doc.taxTotals) && doc.taxTotals.length > 0) return doc.taxTotals;

    const sums = new Map();
    const lines = Array.isArray(doc.invoiceLines) ? doc.invoiceLines : [];
    for (const line of lines) {
      const items = Array.isArray(line.taxableItems) ? line.taxableItems : [];
      for (const item of items) {
        const code = String(item.taxType || item.type || '').toUpperCase();
        if (!/^T\d+$/.test(code)) continue;
        const amount = ETAApiCapture._num(item.amount);
        if (amount == null) continue;
        sums.set(code, (sums.get(code) || 0) + amount);
      }
    }
    return [...sums.entries()].map(([taxType, amount]) => ({ taxType, amount }));
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — DOCUMENT → FIELDS
  // ═══════════════════════════════════════════════════════════════════════════

  _fieldsFor(doc) {
    if (!doc.__etaFields) doc.__etaFields = ETAApiCapture._toFields(doc);
    return doc.__etaFields;
  },

  /**
   * _linesFor — normalises the detail response's `invoiceLines[]` into the flat
   * per-item rows the second worksheet needs. Search payloads carry no lines,
   * so this simply returns [] for them.
   *
   * Every value is read defensively across the ETA model's spelling variants;
   * anything absent stays null → an empty cell, never a fabricated number.
   */
  _linesFor(doc) {
    if (!doc || typeof doc !== 'object') return [];
    const rawLines = Array.isArray(doc.invoiceLines) ? doc.invoiceLines
      : (Array.isArray(doc.lines) ? doc.lines : []);
    if (rawLines.length === 0) return [];

    return rawLines.map((line) => {
      const unitValue = line.unitValue || {};
      const taxes = Array.isArray(line.taxableItems) ? line.taxableItems : [];
      const vat = taxes.find((tx) =>
        /^T1$|vat|value added|ضريبة القيمة المضافة/i.test(
          String(tx.taxType || tx.type || tx.taxTypeName || '')
        )
      ) || taxes[0] || {};

      // Taxes kept in full: the VAT return needs ONE ROW PER TAX (T1/T2/T3),
      // each with its own type code, rate and sub-type.
      const taxItems = taxes.map((tx) => ({
        taxType:  String(tx.taxType || tx.type || '').toUpperCase(),
        rate:     ETAApiCapture._num(tx.rate),
        amount:   ETAApiCapture._num(tx.amount),
        subType:  String(tx.subType || tx.subTypeName || '').trim(),
      })).filter((tx) => tx.taxType);

      return {
        itemCode:        ETAApiCapture._s(line.itemCode, line.code),
        internalCode:    ETAApiCapture._s(line.internalCode, line.internalID),
        codeName:        ETAApiCapture._s(line.codeName, line.itemType, line.itemTypeName),
        description:     ETAApiCapture._s(line.description, line.itemDescription),
        unitType:        ETAApiCapture._s(line.unitType, line.unitCode),
        unitName:        ETAApiCapture._s(line.unitTypeName, line.unitName, line.unitType),
        unitPrice:       ETAApiCapture._num(
                           unitValue.amountEGP ?? unitValue.amountSold ??
                           unitValue.amount ?? line.unitPrice
                         ),
        quantity:        ETAApiCapture._num(line.quantity),
        sales:           ETAApiCapture._num(line.salesTotal, line.totalSalesAmount),
        net:             ETAApiCapture._num(line.netTotal, line.netAmount),
        vat:             ETAApiCapture._num(
                           line.taxAmount ?? vat.amount ?? ETAApiCapture._sumTax(taxes)
                         ),
        vatRate:         ETAApiCapture._num(
                           vat.rate ?? line.taxRate ?? line.vatRate
                         ),
        taxDiscount:     ETAApiCapture._num(line.taxDiscount, line.taxDiscountAmount),
        taxDiscountRate: ETAApiCapture._num(line.taxDiscountRate),
        discount:        ETAApiCapture._num(
                           (line.discount && line.discount.amount) ?? line.discountAmount ?? line.discount
                         ),
        extraDiscount:   ETAApiCapture._num(line.itemsDiscount, line.extraDiscount),
        total:           ETAApiCapture._num(line.total, line.totalAmount),
        currency:        ETAApiCapture._s(unitValue.currencySold, line.currencySold, line.currency),
        currencyRate:    ETAApiCapture._num(
                           unitValue.currencyExchangeRate ?? line.currencyExchangeRate
                         ),

        // ★ Raw material for the VAT return (see export/vat.js)
        taxItems,
        salesTotal:    ETAApiCapture._num(line.salesTotal),
        netTotal:      ETAApiCapture._num(line.netTotal),
        itemsDiscount: ETAApiCapture._num(line.itemsDiscount),
        lineDiscount:  ETAApiCapture._num(line.discount && line.discount.amount),
      };
    });
  },

  /**
   * _toFields — maps both API shapes (search summary + detail model) to our
   * column keys. Every field accepts several candidate names, because the two
   * endpoints spell the same value differently and the portal version may vary.
   * Missing candidates resolve to null → an empty cell, never a guess.
   */
  _toFields(doc) {
    const issuer   = doc.issuer || doc.seller || {};
    const receiver = doc.receiver || doc.buyer || {};

    const lines = Array.isArray(doc.invoiceLines) ? doc.invoiceLines : [];
    const line0 = lines[0] || {};
    const unitValue = line0.unitValue || {};
    const lineTax = Array.isArray(line0.taxableItems) && line0.taxableItems[0] || {};

    const taxTotals = Array.isArray(doc.taxTotals) ? doc.taxTotals : [];
    const vat = taxTotals.find((tx) =>
      /^T1$|vat|value added|ضريبة القيمة المضافة/i.test(String(tx.taxType || tx.type || tx.taxTypeName || ''))
    ) || taxTotals[0] || {};

    const sales    = ETAApiCapture._num(doc.totalSalesAmount ?? doc.totalSales);
    const discount = ETAApiCapture._num(doc.totalDiscountAmount ?? doc.totalDiscount);

    // Discount %: use the field if present, else derive it from discount / sales.
    let discountRate = ETAApiCapture._num(
      doc.totalDiscountPercentage ?? doc.discountRate ?? doc.totalDiscountRate
    );
    if (discountRate == null && sales && discount != null && sales !== 0) {
      discountRate = (discount / sales) * 100;
    }

    const currencyList = Array.isArray(doc.currencies) ? doc.currencies : [];
    const currency0 = currencyList[0];
    const currencyFromList = currency0 && typeof currency0 === 'object'
      ? (currency0.currency || currency0.code || currency0.currencySold)
      : currency0;

    return {
      currency:        ETAApiCapture._s(
                         doc.currency, doc.currencySold, unitValue.currencySold,
                         line0.currencySold, currencyFromList
                       ),
      currencyRate:    ETAApiCapture._num(
                         unitValue.currencyExchangeRate ?? doc.currencyExchangeRate ?? doc.exchangeRate
                       ),
      currencyAmount:  ETAApiCapture._num(
                         unitValue.amountSold ?? line0.amountSold ?? doc.totalAmountSold
                       ),

      totalSalesAmount: sales,
      discountAmount:   discount,
      discountRate,
      netAmount:        ETAApiCapture._num(doc.netAmount),
      totalAmount:      ETAApiCapture._num(doc.totalAmount ?? doc.totalInvoiceAmount),
      vatAmount:        ETAApiCapture._num(
                         vat.amount ?? doc.totalTaxAmount ?? doc.taxAmount ??
                         ETAApiCapture._sumTax(taxTotals)
                       ),
      vatDiscountAmount: ETAApiCapture._num(
                         doc.totalTaxDiscountAmount ?? doc.taxDiscountAmount ??
                         doc.vatDiscountAmount ?? doc.discountTaxAmount
                       ),
      vatDiscountRate:  ETAApiCapture._num(
                         doc.totalTaxDiscountRate ?? doc.taxDiscountRate ??
                         vat.taxDiscountRate ?? doc.vatDiscountRate
                       ),
      vatRate:          ETAApiCapture._num(
                         vat.rate ?? doc.vatRate ?? doc.taxRate ?? lineTax.rate ?? line0.taxRate
                       ),
      extraDiscountAmount: ETAApiCapture._num(
                         doc.extraDiscountAmount ?? doc.extraDiscount ??
                         doc.totalItemsDiscountAmount
                       ),

      salesOrderReference:    ETAApiCapture._s(doc.salesOrderReference, doc.salesOrderRef, doc.salesOrderNumber),
      purchaseOrderReference: ETAApiCapture._s(doc.purchaseOrderReference, doc.purchaseOrderRef, doc.purchaseOrderNumber),

      sellerName:    ETAApiCapture._s(issuer.name, doc.issuerName, doc.submitterName, doc.sellerName),
      sellerAddress: ETAApiCapture._formatAddress(issuer.address),
      sellerTaxId:   ETAApiCapture._id(
                       issuer.id ?? doc.issuerTaxPayerId ?? doc.issuerTaxId ?? doc.issuerRin
                     ),

      buyerName:     ETAApiCapture._s(receiver.name, doc.recipientName, doc.receiverName, doc.buyerName),
      buyerAddress:  ETAApiCapture._formatAddress(receiver.address),
      buyerTaxId:    ETAApiCapture._id(
                       receiver.id ?? doc.recipientTaxPayerId ?? doc.receiverTaxId ?? doc.recipientRin
                     ),

      invoiceType:   ETAApiCapture._s(
                       doc.documentTypeNameAr, doc.documentTypeName, doc.typeName
                     ),
      version:       ETAApiCapture._s(doc.documentTypeVersion, doc.version),
    };
  },

  _sumTax(taxTotals) {
    if (!Array.isArray(taxTotals) || taxTotals.length === 0) return null;
    let sum = 0;
    let any = false;
    for (const tx of taxTotals) {
      const n = ETAApiCapture._num(tx.amount);
      if (n != null) { sum += n; any = true; }
    }
    return any ? sum : null;
  },

  /**
   * _formatAddress — flattens an ETA address object into one readable line.
   * Keeps a fixed, human-friendly order and skips empty parts.
   */
  _formatAddress(address) {
    if (!address) return '';
    if (typeof address === 'string') return ETAApiCapture._s(address);

    const parts = [
      address.buildingNumber,
      address.street,
      address.landmark,
      address.floor,
      address.room,
      address.postalCode,
      address.regionCity,
      address.governate,
      address.country,
      address.additionalInformation,
    ]
      .map((p) => ETAApiCapture._s(p))
      .filter(Boolean);

    return parts.join(' - ');
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — VALUE HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  _s(...values) {
    for (const v of values) {
      if (v === null || v === undefined) continue;
      const str = String(v).replace(/[\u200B-\u200D\uFEFF\u200E\u200F]/g, '').trim();
      if (str) return str;
    }
    return '';
  },

  _num(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;

    if (typeof ETAScraper !== 'undefined' && typeof ETAScraper._cleanNumber === 'function') {
      return ETAScraper._cleanNumber(value);
    }

    const cleaned = String(value).replace(/[^\d.,\-+()]/g, '').replace(/,/g, '');
    const num = parseFloat(cleaned);
    return Number.isNaN(num) ? null : num;
  },

  _id(value) {
    if (value === null || value === undefined) return '';
    if (typeof ETAScraper !== 'undefined' && typeof ETAScraper._cleanId === 'function') {
      return ETAScraper._cleanId(value);
    }
    return ETAApiCapture._s(value);
  },
};

window.ETAApiCapture = ETAApiCapture;