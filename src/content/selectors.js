/**
 * selectors.js — Egypt ETA Expert
 *
 * ★ MAINTENANCE GUIDE ★
 * If the ETA portal is redesigned and scraping breaks, open this file
 * and update the selectors below. Do NOT touch scraper.js, pagination.js,
 * or any other file.
 *
 * ── WHAT THE REAL PORTAL ACTUALLY IS (verified 2026-11 on /documents) ────────
 * The documents list is NOT an HTML <table>. It is a Microsoft Fluent UI
 * DetailsList:
 *
 *   div[role="grid"].ms-DetailsList
 *     div[role="row"].ms-DetailsHeader
 *       div.ms-DetailsHeader-cell[data-item-key="uuid"|"dateTimeReceived"|…]
 *     div.ms-List
 *       div.ms-List-cell
 *         div[role="row"].ms-DetailsRow
 *           div.ms-DetailsRow-fields
 *             div.ms-DetailsRow-cell            ← one per column, in header order
 *               div.griCellTitleGray            ← main value
 *               div.griCellSubTitle             ← secondary value (time, tax id…)
 *
 * Column order is given by the header cells; each header carries
 * `data-item-key`, which is the portal's own field name (see FLUENT_KEY_MAP).
 *
 * Cell shapes that matter:
 *   uuid column     : a.griCellTitle (electronic UUID) + .griCellSubTitle (internal ID)
 *   total column    : Arabic-Indic digits, e.g. ١٬٦٦١٬٢٥٦٫١٢٦٩
 *   status column   : .doc-status > div.valid|invalid|… + .textStatus (e.g. "صحيح")
 *   date columns    : .griCellTitleGray = ٢٤/٧/٢٠٢٥, .griCellSubTitle = ١:٠٧ م
 *
 * Pagination (bottom of the list):
 *   .eta-pagination
 *     .eta-pagination-totalrecordCount  → "النتائج: 8"
 *     .eta-pagination-pageselector      → page buttons (EMPTY when there is 1 page)
 *     .eta-pagination-itemperpage       → Fluent dropdown, "10"
 *
 * The legacy <table>/mat-table selectors are kept as a fallback so a future
 * redesign back to a table does not silently break the export.
 */

'use strict';

const ETA_SELECTORS = {

  // ══════════════════════════════════════════════════════════════════════════
  // FLUENT UI DETAILS LIST (the real portal)
  // ══════════════════════════════════════════════════════════════════════════

  // The scroll container that holds the rows. Used as the panel's anchor and
  // as the node whose replacement tells us the list re-rendered.
  gridContainer: '[role="grid"].ms-DetailsList, .ms-DetailsList, [role="grid"]',

  // Header row of the list
  gridHeader: '[role="row"].ms-DetailsHeader, .ms-DetailsHeader',

  // One header cell per column; carries data-item-key
  gridHeaderCell: '.ms-DetailsHeader-cell[data-item-key], .ms-DetailsHeader-cell, [role="columnheader"]',

  // Data rows
  gridRows: '.ms-DetailsList .ms-DetailsRow, [role="grid"] .ms-DetailsRow, .ms-DetailsRow',

  // Cells inside a row (always in header order)
  gridRowCell: '.ms-DetailsRow-cell',

  // Parts of a cell
  cellTitle:    '.griCellTitleGray, .griCellTitle',
  cellSubTitle: '.griCellSubTitle',
  cellLink:     'a.griCellTitle',
  cellUuidBox:  '.uuid-internalId_filter',
  cellStatus:   '.doc-status',
  cellStatusText: '.textStatus',

  // Maps the portal's own column key (data-item-key) to what we extract.
  // 'uuidCell' is special: that single column carries BOTH the electronic
  // UUID (the link) and the internal ID (the subtitle).
  FLUENT_KEY_MAP: {
    uuid:             'uuidCell',
    dateTimeReceived: 'submissionDate',
    dateTimeIssued:   'issuedDate',
    typeName:         'invoiceType',
    total:            'totalAmount',
    issuerName:       'sellerName',
    receiverName:     'buyerName',
    submission:       'portfolio',
    status:           'status',
    action:           '_action',
  },

  // Human header text → field, used only when data-item-key is missing.
  // Longest match wins (see scraper._detectColumnOrder).
  FLUENT_TEXT_MAP: {
    uuidCell:       ['الرقم الالكتروني', 'الرقم الإلكتروني', 'electronic id', 'uuid'],
    submissionDate: ['تاريخ وقت الاستلام', 'تاريخ الاستلام', 'received', 'date received', 'تاريخ التقديم'],
    issuedDate:     ['تاريخ الاصدار', 'تاريخ الإصدار', 'صادر', 'issued'],
    invoiceType:    ['نوع الفاتورة', 'النوع', 'invoice type', 'type'],
    totalAmount:    ['الاجمالي', 'الإجمالي', 'total'],
    sellerName:     ['المُصدر', 'المصدر', 'issuer', 'seller', 'البائع'],
    buyerName:      ['المتلقي', 'المشتري', 'المشترى', 'receiver', 'buyer'],
    portfolio:      ['الحافظة', 'portfolio'],
    status:         ['الحالة', 'status'],
  },

  // ── Fluent status badges ──────────────────────────────────────────────────
  // The wrapper class is machine-readable and beats matching Arabic text.
  statusClassMap: {
    valid:     'valid',
    invalid:   'invalid',
    cancelled: 'cancelled',
    canceled:  'cancelled',
    rejected:  'invalid',
    pending:   'pending',
    expired:   'cancelled',
  },

  // ══════════════════════════════════════════════════════════════════════════
  // LEGACY TABLE LAYOUT (fallback)
  // ══════════════════════════════════════════════════════════════════════════

  tableContainer: '.table-responsive, [class*="invoice-table"], mat-table, .ms-DetailsList',
  table: 'table, mat-table',
  headerRow: 'thead tr, mat-header-row',
  headerCell: 'th, mat-header-cell',
  dataRows: 'tbody tr, mat-row, .ms-DetailsRow',
  dataCell: 'td, mat-cell, .ms-DetailsRow-cell',

  // Human header text → field, for the legacy table layout.
  columnMatchers: {
    electronicId:   ['الرقم الالكتروني', 'الرقم الإلكتروني', 'electronic id', 'uuid'],
    internalId:     ['الرقم الداخلي', 'internal id', 'internal no', 'invoice number', 'رقم الفاتورة'],
    submissionDate: ['تاريخ وقت الاستلام', 'تاريخ التقديم', 'تاريخ الاستلام', 'submission date', 'received date', 'date'],
    issuedDate:     ['تاريخ الاصدار', 'صادر', 'issued date', 'issue date'],
    sellerName:     ['اسم البائع', 'المُصدر', 'المصدر', 'seller name', 'issuer name', 'issuer', 'البائع'],
    buyerName:      ['اسم المشتري', 'المتلقي', 'المشتري', 'buyer name', 'receiver name', 'receiver'],
    sellerTaxId:    ['الرقم الضريبي للبائع', 'الرقم الضريبي للمُصدر', 'seller tax id', 'seller tin', 'issuer tax'],
    buyerTaxId:     ['الرقم الضريبي للمشتري', 'الرقم الضريبي للمتلقي', 'buyer tax id', 'buyer tin', 'receiver tax'],
    totalAmount:    ['الإجمالي', 'الاجمالي', 'total amount', 'grand total', 'total'],
    vatAmount:      ['ضريبة القيمة المضافة', 'vat amount', 'tax amount', 'vat'],
    status:         ['الحالة', 'status'],
    invoiceType:    ['نوع الفاتورة', 'النوع', 'invoice type', 'document type', 'type'],
    portfolio:      ['الحافظة', 'portfolio'],
  },

  // ══════════════════════════════════════════════════════════════════════════
  // PAGINATION
  // ══════════════════════════════════════════════════════════════════════════

  // Next-page control, tried in order.
  nextPageBtn: [
    '.eta-pagination-pageselector button[aria-label*="التالية"]',
    '.eta-pagination-pageselector button[title*="التالية"]',
    '.eta-pagination-pageselector a[aria-label*="التالية"]',
    '.eta-pagination button[aria-label*="next" i]',
    '.eta-pagination button[title*="next" i]',
    '.eta-pagination i[data-icon-name="ChevronRight"]',
    '.eta-pagination i[data-icon-name="Next"]',
    'button[aria-label="Next page"]',
    'button[aria-label="الصفحة التالية"]',
    'button[aria-label="الصفحة التاليه"]',
    'mat-paginator button[aria-label*="next"]',
    '.pagination .next:not(.disabled)',
    'li.next a',
    // NOT "[class*=pagination] button:last-child": the last button in a pager
    // is just as often "last page" or a page number. Picking the wrong one
    // silently skips documents, so the page-number heuristic below is safer.
  ],

  prevPageBtn: [
    '.eta-pagination button[aria-label*="السابقة"]',
    '.eta-pagination button[aria-label*="previous" i]',
    'button[aria-label="Previous page"]',
    'mat-paginator button[aria-label*="previous"]',
  ],

  // Total number of records, e.g. "النتائج: 8"
  totalRecords: [
    '.eta-pagination-totalrecordCount-label',
    '.eta-pagination-totalrecordCount',
  ],

  // How many rows per page, e.g. "10" (Fluent dropdown)
  itemsPerPage: [
    '.eta-pagination-itemperpage .ms-Dropdown-title',
    '.eta-pagination-itemperpage .ms-Dropdown',
  ],

  // "1 – 20 of 340" / "صفحة 2 من 15" style labels (legacy + safety net)
  pageInfo: [
    '.eta-pagination-pageselector',
    '.mat-paginator-range-label',
    '[class*="pagination-info"]',
    '[class*="page-info"]',
  ],

  itemsPerPageSelect: [
    '.eta-pagination-itemperpage .ms-Dropdown',
    'mat-select[aria-label*="page"]',
    'select[name*="pageSize"]',
  ],

  // ══════════════════════════════════════════════════════════════════════════
  // VALUES
  // ══════════════════════════════════════════════════════════════════════════

  // Used to detect credit notes (their amounts are stored as negatives).
  creditNoteIndicators: ['إشعار دائن', 'اشعار دائن', 'credit note', 'credit memo', 'مرتجع', 'return'],

  // Matching is LONGEST-PATTERN-WINS (see scraper._normalizeStatus), so it is
  // safe for a shorter alias to be a substring of a longer one — exactly the
  // case with "صحيح" / "غير صحيح".
  //
  // ★ The two compound states must come FIRST in length order and are also
  //   derived from the API in api-capture.js (the grid badge may still read
  //   plain "صحيح" while a cancel/reject request is pending).
  statusNormalization: {
    validCancelled: ['صحيحة ملغية', 'صحيح ملغية', 'مطلوب إلغاؤها', 'valid - cancel requested', 'cancel requested'],
    validReject:    ['صحيحة مطلوب ردها', 'صحيح مطلوب ردها', 'مطلوب ردها', 'valid - reject requested', 'reject requested'],
    valid:     ['صحيح', 'صحيحة', 'valid', 'approved', 'accepted', 'معتمد', 'مقبول', 'مقبولة'],
    invalid:   ['غير صحيح', 'غير صحيحة', 'invalid', 'rejected', 'refused', 'مرفوض', 'مرفوضة', 'غير مقبول'],
    pending:   ['قيد الانتظار', 'قيد المراجعة', 'قيد المعالجة', 'pending', 'in progress', 'under review', 'جاري'],
    cancelled: ['ملغي', 'ملغاة', 'ملغى', 'cancelled', 'canceled', 'voided', 'إلغاء'],
  },

  // ══════════════════════════════════════════════════════════════════════════
  // DOCUMENTS API CAPTURE (api-capture-page.js + api-capture.js)
  // ══════════════════════════════════════════════════════════════════════════
  // The list grid renders only a handful of columns. The portal's own
  // documents API returns the full document model (currency, discounts, the
  // VAT breakdown, the parties' addresses and the order references), so we
  // capture those responses in the page world and merge them per row by
  // uuid / internal id.
  //
  // ★ The matcher lists below are DUPLICATED in api-capture-page.js, because
  //   that file runs in the MAIN world and cannot read this one. Keep them in
  //   sync when the portal's API changes.
  apiCapture: {
    // A response URL is a candidate when it matches urlRequires AND contains
    // at least one urlHint.
    urlRequires: /\/api\//i,
    urlHints: ['document', 'invoice', 'search'],
    // Fields that the SEARCH response does not provide (they come only from the
    // per-document DETAIL endpoint). Used to load details on demand and to warn
    // the user when nothing could be captured.
    onlyInApi: [
      'currency', 'currencyRate', 'currencyAmount',
      'vatAmount', 'vatDiscountAmount', 'vatRate',
      'salesOrderReference', 'purchaseOrderReference',
      'sellerAddress', 'buyerAddress',
    ],
  },
};

// Make available globally (content_scripts share the isolated world's scope).
window.ETA_SELECTORS = ETA_SELECTORS;
