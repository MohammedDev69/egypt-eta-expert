/**
 * storage.js — Egypt ETA Expert
 *
 * A thin, promise-based wrapper around chrome.storage.
 * Centralises all storage keys so we never have magic strings scattered
 * across the codebase.
 */

'use strict';

const ETAStorage = {

  // ── Storage Keys (single source of truth) ──────────────────────────────────
  KEYS: {
    DARK_MODE:      'darkMode',
    AUTO_PAGES:     'autoPages',
    LANGUAGE:       'language',
    COLUMN_PREFS:   'columnPrefs',
    LAST_EXPORT:    'lastExport',
    COMPANY_NAME:   'companyName',   // Auto-detected from the portal header
    SCRAPE_DELAY:   'scrapeDelay',   // ms between page turns (default: 1200)
    EXPORT_HISTORY: 'exportHistory',
  },

  // Keys that live in chrome.storage.LOCAL (bigger / non-essential data).
  // Kept out of KEYS so getAllSettings() never pulls them into the
  // content-script settings cache.
  LOCAL_KEYS: {
    COLUMN_PREFS:         'columnPrefs',
    COLUMN_TEMPLATE:      'columnTemplate',
    EXPORT_HISTORY:       'exportHistory',
    LAST_EXPORT_ROW_COUNT:'lastExportRowCount',
  },

  // ── Defaults ───────────────────────────────────────────────────────────────
  DEFAULTS: {
    darkMode:    false,
    autoPages:   true,
    language:    'ar',
    columnPrefs: {},
    lastExport:  null,
    companyName: '',
    scrapeDelay: 1200,
  },

  // ── Read (chrome.storage.sync) ─────────────────────────────────────────────
  /**
   * get — retrieves one or more keys from sync storage.
   * @param {string|string[]} keys
   * @returns {Promise<object>}
   */
  async get(keys) {
    return new Promise((resolve) => {
      const keysToFetch = typeof keys === 'string' ? [keys] : keys;
      // Build defaults object for requested keys only
      const defaults = keysToFetch.reduce((acc, k) => {
        if (k in ETAStorage.DEFAULTS) acc[k] = ETAStorage.DEFAULTS[k];
        return acc;
      }, {});

      chrome.storage.sync.get(defaults, (result) => {
        resolve(result);
      });
    });
  },

  /**
   * set — writes key-value pairs to sync storage.
   * @param {object} data
   * @returns {Promise<void>}
   */
  async set(data) {
    return new Promise((resolve) => {
      chrome.storage.sync.set(data, resolve);
    });
  },

  /**
   * getLocal — reads from local storage (for large data, column prefs, etc.)
   */
  async getLocal(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, resolve);
    });
  },

  /**
   * setLocal — writes to local storage.
   */
  async setLocal(data) {
    return new Promise((resolve) => {
      chrome.storage.local.set(data, resolve);
    });
  },

  /**
   * recordExport — stamps the current timestamp as the last export time,
   * and optionally records how many rows were exported.
   */
  async recordExport({ rowCount = 0, format = 'excel', scope = 'current', filters = {} } = {}) {
    await ETAStorage.set({
      [ETAStorage.KEYS.LAST_EXPORT]: new Date().toISOString(),
    });
    const now = new Date().toISOString();
    const { [ETAStorage.LOCAL_KEYS.EXPORT_HISTORY]: exportHistory = [] } =
      await ETAStorage.getLocal(ETAStorage.LOCAL_KEYS.EXPORT_HISTORY);
    const nextHistory = [
      {
        timestamp: now,
        rowCount,
        format,
        scope,
        filtersApplied: Object.values(filters || {}).some((v) => String(v || '').trim() !== ''),
      },
      ...exportHistory,
    ].slice(0, 10);

    await ETAStorage.setLocal({
      [ETAStorage.LOCAL_KEYS.LAST_EXPORT_ROW_COUNT]: rowCount,
      [ETAStorage.LOCAL_KEYS.EXPORT_HISTORY]: nextHistory,
    });
  },

  /**
   * getAllSettings — convenience method: loads all settings at once.
   * @returns {Promise<object>}
   */
  async getAllSettings() {
    return ETAStorage.get(Object.values(ETAStorage.KEYS));
  },

  /**
   * onChange — registers a listener for storage changes.
   * Calls callback(changes) whenever any key changes.
   */
  onChange(callback) {
    chrome.storage.onChanged.addListener((changes, area) => {
      // Normalise: extract just the new values
      const newValues = Object.fromEntries(
        Object.entries(changes).map(([k, v]) => [k, v.newValue])
      );
      callback(newValues, area);
    });
  },
};

window.ETAStorage = ETAStorage;