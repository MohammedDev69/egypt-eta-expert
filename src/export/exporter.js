/**
 * exporter.js — Egypt ETA Expert
 *
 * The single entry point for all export operations.
 * Decides which builder to call (Excel or PDF), generates the smart
 * filename, then triggers the download via the background service worker.
 *
 * Why we route downloads through background.js:
 *  In Manifest V3, content scripts cannot call chrome.downloads.download()
 *  directly. They must send a message to the background service worker,
 *  which holds the 'downloads' permission.
 */

'use strict';

const ETAExporter = {

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * export — the single public method. Builds the file and downloads it.
   *
   * @param {object}   options
   * @param {object[]} options.invoices
   * @param {string[]} options.selectedColumns
   * @param {string}   options.companyName
   * @param {string}   options.language
   * @param {'excel'|'pdf'|'csv'} options.format
   * @param {object} [options.filters]
   * @returns {Promise<void>}
   */
  async export({ invoices, selectedColumns, companyName, language, format, filters }) {
    if (!invoices || invoices.length === 0) {
      throw new Error(ETAi18n.t('noDataFound'));
    }

    // Never build a sheet/table with zero columns — the XLSX range and the
    // PDF column layout both break when the column list is empty.
    const cols = Array.isArray(selectedColumns) && selectedColumns.length > 0
      ? selectedColumns
      : null;
    if (!cols) {
      throw new Error(ETAi18n.t('noColumnsSelected'));
    }

    const filteredByRules = ETAExporter._applyFilters(invoices, filters);
    if (filteredByRules.length === 0) {
      throw new Error(ETAi18n.t('noDataFound'));
    }

    // 1. Filter invoices to only include selected columns
    //    (The scraper returns all fields; we trim to user selection here.)
    const filtered = ETAExporter._filterColumns(filteredByRules, cols);

    // 2. Generate smart filename
    const filename = ETAFilename.generate({ companyName, format });

    // 3. Build the file (returns a data URL string)
    let dataUrl;

    if (format === 'excel') {
      dataUrl = await ETAExcel.build({
        invoices:        filtered,
        // The second worksheet (item lines) needs fields the user may not have
        // selected as header columns (parties, refs), so it reads the full rows.
        allInvoices:     filteredByRules,
        selectedColumns: cols,
        companyName,
        language,
      });
    } else if (format === 'pdf') {
      dataUrl = await ETAPDF.build({
        invoices:        filtered,
        selectedColumns: cols,
        companyName,
        language,
      });
    } else if (format === 'csv') {
      dataUrl = ETAExporter._buildCsvDataUrl({ invoices: filtered, selectedColumns: cols });
    } else {
      throw new Error(`Unknown export format: ${format}`);
    }

    // 4. Trigger download via background service worker
    await ETAExporter._download(dataUrl, filename);

    console.log(`[ETA Exporter] ${format.toUpperCase()} exported: ${filename}`);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC — OFFICIAL PORTAL PDF
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * exportOfficialPdf — downloads the portal's OWN PDF for every invoice in
   * scope and ships them as one ZIP (a single file when only one row matched).
   *
   * This is a different product from `export({format:'pdf'})`: that one renders
   * a report from the scraped fields, while these are the signed documents the
   * tax authority issues — stamp, QR code and all.
   *
   * @param {object}   options
   * @param {object[]} options.invoices
   * @param {string}   options.companyName
   * @param {function} [options.onProgress]  (done, total)
   * @returns {Promise<{downloaded:number, failures:number}>}
   */
  async exportOfficialPdf({ invoices, companyName, language, onProgress }) {
    const targets = (invoices || []).filter((inv) => inv && inv.electronicId);
    if (targets.length === 0) throw new Error(ETAi18n.t('officialPdfNone'));
    if (typeof ETAApiCapture === 'undefined') throw new Error(ETAi18n.t('portalPdfMissing'));

    const lang = ETAExporter._portalLang(language);
    const files = [];
    const usedNames = new Set();
    let failures = 0;
    let done = 0;

    await ETAExporter._mapLimit(targets, 3, async (invoice) => {
      const buffer = await ETAApiCapture.fetchOfficialPdf(invoice.electronicId, lang);
      done++;
      if (typeof onProgress === 'function') {
        try { onProgress(done, targets.length); } catch (_e) { /* ignore */ }
      }
      if (!buffer) { failures++; return; }

      files.push({
        name: ETAExporter._uniqueName(ETAExporter._pdfName(invoice), usedNames),
        buffer,
      });
    });

    if (files.length === 0) throw new Error(ETAi18n.t('portalPdfMissing'));

    if (files.length === 1) {
      await ETAExporter._downloadBlob(
        new Blob([files[0].buffer], { type: 'application/pdf' }),
        files[0].name
      );
      return { downloaded: 1, failures };
    }

    const zip = new JSZip();
    for (const file of files) zip.file(file.name, file.buffer);

    const arrayBuffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
    const blob = new Blob([arrayBuffer], { type: 'application/zip' });

    const stem = ETAFilename.generate({ companyName, format: 'pdf' }).replace(/\.pdf$/i, '');
    await ETAExporter._downloadBlob(blob, `${stem}.zip`);

    return { downloaded: files.length, failures };
  },

  /**
   * downloadOfficialPdf — one document, straight to the downloads folder.
   * Used by the per-row button injected into the documents grid.
   */
  async downloadOfficialPdf(invoice, language) {
    if (!invoice || !invoice.electronicId) throw new Error(ETAi18n.t('officialPdfNone'));
    if (typeof ETAApiCapture === 'undefined') throw new Error(ETAi18n.t('portalPdfMissing'));

    const buffer = await ETAApiCapture.fetchOfficialPdf(
      invoice.electronicId, ETAExporter._portalLang(language)
    );
    if (!buffer) throw new Error(ETAi18n.t('portalPdfMissing'));

    await ETAExporter._downloadBlob(
      new Blob([buffer], { type: 'application/pdf' }),
      ETAExporter._pdfName(invoice)
    );
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC — FILTER PREVIEW
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * applyFilters — public read-only view of the filter rules, so the caller can
   * tell "nothing matched your filters" apart from "this page has no invoices"
   * before starting a build.
   *
   * @param {object[]} invoices
   * @param {object}   [filters]
   * @returns {object[]}
   */
  applyFilters(invoices, filters = {}) {
    return ETAExporter._applyFilters(Array.isArray(invoices) ? invoices : [], filters || {});
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _filterColumns — returns a new array of invoice objects containing
   * only the selected column keys. This keeps the Excel/PDF builders
   * from having to know about all possible columns.
   */
  _filterColumns(invoices, selectedColumns) {
    return invoices.map((invoice, index) => {
      const filtered = {};
      selectedColumns.forEach(key => {
        // `serial` is a synthetic running number (1-based, in export order),
        // and `detailsLink` reuses the captured document URL so the Excel cell
        // becomes a one-click jump to the invoice.
        if (key === 'serial') {
          filtered.serial = index + 1;
          return;
        }
        if (key === 'detailsLink') {
          filtered.detailsLink = invoice.documentUrl ?? null;
          return;
        }
        // Default to null if the field doesn't exist (e.g. optional columns)
        filtered[key] = invoice[key] ?? null;
      });
      // Carried through for the item-lines worksheet; not a visible column.
      if (invoice.__etaLines) filtered.__etaLines = invoice.__etaLines;
      return filtered;
    });
  },

  _applyFilters(invoices, filters = {}) {
    const status = String(filters.status || '').trim().toLowerCase();
    const fromDate = String(filters.fromDate || '').trim();
    const toDate = String(filters.toDate || '').trim();
    const minTotal = filters.minTotal === '' || filters.minTotal == null
      ? null
      : Number(filters.minTotal);
    const maxTotal = filters.maxTotal === '' || filters.maxTotal == null
      ? null
      : Number(filters.maxTotal);
    const hasAmountFilter = minTotal != null || maxTotal != null;

    return invoices.filter((invoice) => {
      if (status && String(invoice.status || '').toLowerCase() !== status) return false;
      if (fromDate && String(invoice.submissionDate || '') < fromDate) return false;
      if (toDate && String(invoice.submissionDate || '') > toDate) return false;

      if (hasAmountFilter) {
        const amount = Number(invoice.totalAmount);
        // Rows whose amount could not be parsed must not sneak through an
        // amount filter (NaN comparisons are always false).
        if (!Number.isFinite(amount)) return false;
        if (minTotal != null && amount < minTotal) return false;
        if (maxTotal != null && amount > maxTotal) return false;
      }

      return true;
    });
  },

  _buildCsvDataUrl({ invoices, selectedColumns }) {
    const header = selectedColumns.map((key) => ETAi18n.t(`col_${key}`));
    const rows = invoices.map((invoice) =>
      selectedColumns.map((key) => ETAExporter._escapeCsvValue(invoice[key]))
    );

    // CRLF line endings + UTF-8 BOM: the combination Excel expects so Arabic
    // text is not mojibake and rows land in separate cells.
    const csv = [header, ...rows].map((line) => line.join(',')).join('\r\n');
    const bom = '\uFEFF';
    return `data:text/csv;charset=utf-8,${encodeURIComponent(bom + csv)}`;
  },

  _escapeCsvValue(value) {
    if (value == null) return '""';
    const stringValue = String(value).replace(/"/g, '""');
    return `"${stringValue}"`;
  },

  /**
   * downloadDataUrl — public wrapper around the download relay, used by the
   * VAT report (which builds its own CSV/XLSX outside `export`).
   */
  async downloadDataUrl(dataUrl, filename) {
    await ETAExporter._download(dataUrl, filename);
  },

  /**
   * _mapLimit — run an async function over items with bounded concurrency.
   * Three parallel PDF requests keep the portal happy without serialising the
   * download of a hundred documents.
   */
  async _mapLimit(items, limit, fn) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return;
    const size = Math.max(1, Math.min(limit || 1, list.length));
    let index = 0;

    const workers = Array.from({ length: size }, async () => {
      while (index < list.length) {
        const current = index++;
        await fn(list[current], current);
      }
    });

    await Promise.all(workers);
  },

  /** The portal's `?lang=` value: the export language, else the UI language. */
  _portalLang(language) {
    if (language === 'en') return 'en';
    if (language === 'ar') return 'ar';
    return (typeof ETAi18n !== 'undefined' && ETAi18n._lang === 'en') ? 'en' : 'ar';
  },

  /** A filesystem-safe PDF name for an invoice: internal id, else uuid. */
  _pdfName(invoice) {
    const raw = (invoice && (invoice.internalId || invoice.electronicId)) || 'invoice';
    const safe = String(raw)
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'invoice';
    return `${safe}.pdf`;
  },

  /** Guarantee unique entries inside the ZIP: "123.pdf", "123 (2).pdf", … */
  _uniqueName(name, used) {
    if (!used || !used.has(name)) {
      if (used) used.add(name);
      return name;
    }
    const stem = name.replace(/\.pdf$/i, '');
    let n = 2;
    let candidate = `${stem} (${n}).pdf`;
    while (used.has(candidate)) {
      n++;
      candidate = `${stem} (${n}).pdf`;
    }
    used.add(candidate);
    return candidate;
  },

  /**
   * _downloadBlob — save a Blob in the page context.
   *
   * The data-URL relay used by the file exports is wrong for a multi-megabyte
   * ZIP: base64 inflates it by a third and chrome.downloads rejects very large
   * data URLs. An object URL + synthetic click is a plain browser download and
   * has no size ceiling.
   */
  async _downloadBlob(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href     = blobUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      // Keep the URL alive long enough for the browser to start the download.
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    }
  },

  /**
   * _download — sends the data URL to the background service worker,
   * which calls chrome.downloads.download() with the given filename.
   *
   * Very large data URLs (500 pages of invoices) can be rejected by the
   * downloads API, so a blob + <a download> fallback runs from the page
   * context when the relay fails.
   *
   * @param {string} dataUrl
   * @param {string} filename
   * @returns {Promise<void>}
   */
  _download(dataUrl, filename) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          action:   'DOWNLOAD_FILE',
          dataUrl,
          filename,
        },
        (response) => {
          const relayError = chrome.runtime.lastError;

          if (!relayError && response?.success) {
            resolve();
            return;
          }

          ETAExporter._downloadViaAnchor(dataUrl, filename)
            .then(resolve)
            .catch(() => reject(new Error(
              relayError?.message || response?.error || 'Download failed'
            )));
        }
      );
    });
  },

  /**
   * _downloadViaAnchor — fallback downloader that runs in the page context.
   * Works without the `downloads` permission because a synthetic click on an
   * <a download> is a normal browser download.
   */
  async _downloadViaAnchor(dataUrl, filename) {
    const response = await fetch(dataUrl);
    const blob     = await response.blob();
    const blobUrl  = URL.createObjectURL(blob);

    try {
      const link = document.createElement('a');
      link.href     = blobUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      // Keep the URL alive long enough for the download to start.
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    }
  },
};

window.ETAExporter = ETAExporter;