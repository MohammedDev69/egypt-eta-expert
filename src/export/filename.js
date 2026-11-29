/**
 * filename.js — Egypt ETA Expert
 *
 * Generates smart, consistent filenames for all exports.
 *
 * Output format:
 *   YYYY-MM-DD - [Company Name] - ETA_Report.xlsx
 *   YYYY-MM-DD - [Company Name] - ETA_Report.pdf
 *
 * Rules:
 *  - Date is always today in YYYY-MM-DD format (local time, not UTC).
 *  - Company name is sanitised (no slashes, colons, or special chars).
 *  - If company name is empty, the date alone is used.
 *  - Extension is appended by the caller; this function returns the stem.
 */

'use strict';

const ETAFilename = {

  /**
   * generate — builds the full filename including extension.
   *
   * @param {object} options
   * @param {string} options.companyName  — e.g. "شركة النيل للتجارة"
   * @param {'excel'|'pdf'|'csv'} options.format
   * @param {string} [options.suffix]     — optional extra suffix, e.g. "Page_3"
   * @returns {string}                    — e.g. "2024-11-15 - النيل للتجارة - ETA_Report.xlsx"
   */
  generate({ companyName = '', format = 'excel', suffix = '' } = {}) {
    const date      = ETAFilename._todayISO();
    const cleanName = ETAFilename._sanitize(companyName);
    const ext       = ETAFilename.EXTENSIONS[format] ?? 'xlsx';

    // Build parts, filtering out empty segments
    const parts = [date, cleanName, 'ETA_Report', suffix]
      .filter(Boolean);

    return `${parts.join(' - ')}.${ext}`;
  },

  // ── Private ──────────────────────────────────────────────────────────────

  /**
   * Every export format must map to its OWN extension.
   * (Previously csv → .xlsx, so Excel opened a CSV file and warned about a
   * corrupt/renamed document.)
   */
  EXTENSIONS: {
    excel: 'xlsx',
    pdf:   'pdf',
    csv:   'csv',
  },

  /** Returns today's date as YYYY-MM-DD in LOCAL time (not UTC) */
  _todayISO() {
    const d   = new Date();
    const y   = d.getFullYear();
    const m   = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  /**
   * _sanitize — strips characters that are illegal in Windows/macOS filenames,
   * collapses multiple spaces, and trims to 60 chars to stay safe on all OSes.
   *
   * Illegal chars: \ / : * ? " < > |
   */
  _sanitize(name) {
    if (!name) return '';
    return name
      .replace(/[\\/:*?"<>|]/g, '')   // illegal filename chars
      .replace(/\s+/g, ' ')            // collapse whitespace
      .trim()
      .substring(0, 60);               // max 60 chars for the company segment
  },
};

window.ETAFilename = ETAFilename;