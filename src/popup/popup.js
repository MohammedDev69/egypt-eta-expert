/**
 * popup.js — Egypt ETA Expert
 *
 * Responsibilities:
 *  1. Detect whether the active tab is an ETA portal page.
 *  2. Pull live stats (invoice count, page count) from the content script.
 *  3. Persist & apply settings — dark mode AND language apply to this popup
 *     window itself, not only to the injected panel.
 *  4. Relay quick-action button clicks to the content script.
 */

'use strict';

// ─── ETA portal URL pattern ───────────────────────────────────────────────────
const ETA_URL_PATTERN = /^https:\/\/(invoicing|[\w-]+)\.eta\.gov\.eg/;

// ─── Translations ─────────────────────────────────────────────────────────────
const STRINGS = {
  ar: {
    brandSub:            'مساعد الفاتورة الإلكترونية',
    checking:            'جارٍ الفحص...',
    readingData:         'جارٍ قراءة البيانات...',
    openPortalFirst:     'يُرجى فتح بوابة الضرائب أولاً',
    portalDetected:      'البوابة الضريبية مكتشفة ✓',
    portalNoTable:       'البوابة مكتشفة · الجدول غير مرئي',
    connectionFailed:    'تعذّر الاتصال بالصفحة',
    statInvoices:        'فواتير مرئية',
    statPages:           'صفحات',
    statLastExport:      'آخر تصدير',
    settingsTitle:       'الإعدادات',
    darkMode:            'الوضع الداكن',
    darkModeDesc:        'تغيير مظهر اللوحة والنافذة',
    darkModeAria:        'تفعيل الوضع الداكن',
    autoPages:           'تحميل كل الصفحات',
    autoPagesDesc:       'جلب بيانات جميع الصفحات عند التصدير',
    autoPagesAria:       'تفعيل التحميل التلقائي',
    language:            'لغة الواجهة',
    languageDesc:        'اللغة في اللوحة والنافذة',
    actionsTitle:        'إجراءات سريعة',
    openPanel:           'فتح لوحة التحكم',
    exportNow:           'تصدير الصفحة الحالية',
    diagnose:            'تشخيص المحددات',
    historyTitle:        'سجل التصدير',
    historyEmpty:        'لا توجد عمليات تصدير بعد',
    historyRows:         'فاتورة',
    scopeAll:            'كل الصفحات',
    scopeOne:            'صفحة واحدة',
    timeNow:             'الآن',
    timeMin:             'د',
    timeHour:            'س',
    timeDay:             'ي',
    diagnoseRunning:     'جارٍ فحص المحددات...',
    diagnoseFailed:      'تعذّر التشخيص — أعد تحميل صفحة البوابة ثم حاول',
    diagnoseOk:          'التشخيص سليم ✓',
    diagIncomplete:      'التشخيص غير مكتمل',
    diagLayout:          'التخطيط',
    diagRows:            'الصفوف',
    diagHeader:          'الرأس',
    diagNext:            'زر التالي',
    footerMadeBy:        'صُنع بواسطة',
    footerFor:           'للمحاسبين المصريين',
  },
  en: {
    brandSub:            'E-Invoice Assistant',
    checking:            'Checking…',
    readingData:         'Reading data…',
    openPortalFirst:     'Open the ETA portal first',
    portalDetected:      'ETA portal detected ✓',
    portalNoTable:       'Portal detected · table not visible',
    connectionFailed:    'Could not reach the page',
    statInvoices:        'Visible invoices',
    statPages:           'Pages',
    statLastExport:      'Last export',
    settingsTitle:       'Settings',
    darkMode:            'Dark mode',
    darkModeDesc:        'Change the panel and popup appearance',
    darkModeAria:        'Enable dark mode',
    autoPages:           'Load all pages',
    autoPagesDesc:       'Fetch every page on export',
    autoPagesAria:       'Enable automatic page loading',
    language:            'Interface language',
    languageDesc:        'Language of the panel and popup',
    actionsTitle:        'Quick actions',
    openPanel:           'Open panel',
    exportNow:           'Export current page',
    diagnose:            'Diagnose selectors',
    historyTitle:        'Export history',
    historyEmpty:        'No exports yet',
    historyRows:         'invoices',
    scopeAll:            'All pages',
    scopeOne:            'Single page',
    timeNow:             'now',
    timeMin:             'm',
    timeHour:            'h',
    timeDay:             'd',
    diagnoseRunning:     'Diagnosing selectors…',
    diagnoseFailed:      'Diagnostics failed — reload the portal page and try again',
    diagnoseOk:          'Diagnostics OK ✓',
    diagIncomplete:      'Diagnostics incomplete',
    diagLayout:          'Layout',
    diagRows:            'Rows',
    diagHeader:          'Header',
    diagNext:            'Next button',
    footerMadeBy:        'Made by',
    footerFor:           'for Egyptian accountants',
  },
};

let currentLang = 'ar';

/** t — translate a key with {{var}} interpolation. */
function t(key, vars = {}) {
  const str = (STRINGS[currentLang]?.[key] ?? STRINGS.ar[key]) || key;
  return str.replace(/\{\{(\w+)\}\}/g, (_, v) => (vars[v] ?? `{{${v}}}`));
}

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const statusDot            = document.getElementById('status-dot');
const statusText           = document.getElementById('status-text');
const statsGrid            = document.getElementById('stats-grid');
const statInvoices         = document.getElementById('stat-invoices');
const statPages            = document.getElementById('stat-pages');
const statLastExport       = document.getElementById('stat-last-export');
const darkModeToggle       = document.getElementById('dark-mode-toggle');
const autoPagesToggle      = document.getElementById('auto-pages-toggle');
const langSwitch           = document.getElementById('lang-switch');
const btnOpenPanel         = document.getElementById('btn-open-panel');
const btnExportNow         = document.getElementById('btn-export-now');
const btnDiagnose          = document.getElementById('btn-diagnose-selectors');
const exportHistoryList    = document.getElementById('export-history-list');

// ═════════════════════════════════════════════════════════════════════════════
// INIT
// ═════════════════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', async () => {
  // Keep the version badge in sync with manifest.json (no hard-coded version).
  const versionPill = document.getElementById('version-pill');
  if (versionPill) versionPill.textContent = 'v' + chrome.runtime.getManifest().version;

  await loadSettings();       // applies theme + language to this window
  await loadExportHistory();
  await checkActiveTab();

  // Keep the popup in sync if settings change elsewhere.
  chrome.storage.onChanged.addListener(handleStorageChange);
});

// ─── Settings ────────────────────────────────────────────────────────────────
async function loadSettings() {
  const defaults = { darkMode: false, autoPages: true, language: 'ar', lastExport: null };
  const stored   = await chrome.storage.sync.get(defaults);

  darkModeToggle.checked  = stored.darkMode === true;
  autoPagesToggle.checked = stored.autoPages !== false;

  applyTheme(stored.darkMode === true);
  applyLanguage(stored.language === 'en' ? 'en' : 'ar');

  if (stored.lastExport) {
    statLastExport.textContent = formatRelativeTime(stored.lastExport);
  }
}

/** applyTheme — switches the popup's own colour tokens on/off. */
function applyTheme(isDark) {
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
}

/** applyLanguage — translates every [data-i18n] node and mirrors direction. */
function applyLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'ar';
  const rtl   = currentLang === 'ar';

  document.documentElement.lang = currentLang;
  document.documentElement.dir  = rtl ? 'rtl' : 'ltr';

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  });
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang);
  });
}

async function loadExportHistory() {
  if (!exportHistoryList) return;

  const { exportHistory = [] } = await chrome.storage.local.get('exportHistory');

  if (!Array.isArray(exportHistory) || exportHistory.length === 0) {
    exportHistoryList.innerHTML = renderEmptyHistory();
    return;
  }

  exportHistoryList.innerHTML = exportHistory
    .slice(0, 5) // Show max 5 recent entries
    .map(item => {
      const when   = formatRelativeTime(item.timestamp);
      const format = (item.format || 'excel').toUpperCase();
      const rows   = item.rowCount || 0;
      const scope  = item.scope === 'all' ? t('scopeAll') : t('scopeOne');

      return `
        <div class="history-item">
          <span class="history-main">${format} · ${rows} ${t('historyRows')}</span>
          <span class="history-sub">${scope} · ${when}</span>
        </div>`;
    })
    .join('');
}

function renderEmptyHistory() {
  return `
    <div class="history-empty">
      <svg viewBox="0 0 20 20" fill="none"><path d="M10 4v8m0 0l-3-3m3 3l3-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="3" y="14" width="14" height="3" rx="1.5" stroke="currentColor" stroke-width="1.3"/></svg>
      <span>${t('historyEmpty')}</span>
    </div>`;
}

// ═════════════════════════════════════════════════════════════════════════════
// TAB DETECTION
// ═════════════════════════════════════════════════════════════════════════════

async function checkActiveTab() {
  setStatus('loading', t('checking'));

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.url || !ETA_URL_PATTERN.test(tab.url)) {
      setStatus('inactive', t('openPortalFirst'));
      return;
    }

    setStatus('loading', t('readingData'));

    const response = await sendMessageToTab(tab.id, { action: 'GET_STATS' });

    if (response?.success) {
      setStatus('active', t('portalDetected'));
      updateStats(response.data);
    } else {
      setStatus('active', t('portalNoTable'));
    }

    enableActions(tab.id);

  } catch (err) {
    setStatus('inactive', t('connectionFailed'));
    console.warn('[ETA Popup] Tab check failed:', err.message);
  }
}

function sendMessageToTab(tabId, message) {
  return new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), 3000);
    chrome.tabs.sendMessage(tabId, message, response => {
      clearTimeout(timeout);
      resolve(chrome.runtime.lastError ? null : response);
    });
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// UI STATE
// ═════════════════════════════════════════════════════════════════════════════

function setStatus(state, text) {
  statusDot.className  = `status-dot ${state}`;
  statusText.textContent = text;
}

function updateStats({ invoiceCount, pageCount, lastExport } = {}) {
  statsGrid.style.display  = 'grid';
  statInvoices.textContent = invoiceCount ?? '—';
  statPages.textContent    = pageCount    ?? '—';
  if (lastExport) statLastExport.textContent = formatRelativeTime(lastExport);
}

function enableActions(tabId) {
  [btnOpenPanel, btnExportNow, btnDiagnose].forEach(btn => {
    if (btn) btn.disabled = false;
  });

  btnOpenPanel.onclick = () => {
    postMessageToTab(tabId, { action: 'TOGGLE_PANEL' });
    window.close();
  };

  btnExportNow.onclick = () => {
    postMessageToTab(tabId, { action: 'EXPORT_CURRENT_PAGE', format: 'excel' });
    window.close();
  };

  if (btnDiagnose) {
    btnDiagnose.onclick = async () => {
      setStatus('loading', t('diagnoseRunning'));
      const res = await sendMessageToTab(tabId, { action: 'RUN_SELECTOR_DIAGNOSTIC' });

      if (!res?.success) {
        setStatus('inactive', t('diagnoseFailed'));
        return;
      }

      const r = res.data || {};
      // Log the full report so a support session can inspect it.
      console.info('[ETA Popup] Selector diagnostic:', r);

      const summary = [
        `${t('diagLayout')}: ${r.layout || '—'}`,
        `${t('diagRows')}: ${r.dataRowsCount ?? 0}`,
        `${t('diagHeader')}: ${r.headerRow ? '✓' : '✗'}`,
        `${t('diagNext')}: ${r.nextPageBtn ? '✓' : '✗'}`,
      ].join(' · ');

      setStatus(
        r.ok ? 'active' : 'loading',
        `${r.ok ? t('diagnoseOk') : t('diagIncomplete')} · ${summary}`
      );
    };
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// SETTINGS LISTENERS
// ═════════════════════════════════════════════════════════════════════════════

darkModeToggle.addEventListener('change', async () => {
  const val = darkModeToggle.checked;

  // Apply to THIS window immediately (the panel is updated via the relay and
  // the storage change, which every ETA tab listens to).
  applyTheme(val);
  await chrome.storage.sync.set({ darkMode: val });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) postMessageToTab(tab.id, { action: 'SET_DARK_MODE', value: val });
});

autoPagesToggle.addEventListener('change', () => {
  chrome.storage.sync.set({ autoPages: autoPagesToggle.checked });
});

langSwitch.addEventListener('click', async e => {
  const btn = e.target.closest('.lang-btn');
  if (!btn) return;

  const lang = btn.dataset.lang === 'en' ? 'en' : 'ar';

  // Apply to this window first (instant feedback, no flash of stale text).
  applyLanguage(lang);
  await chrome.storage.sync.set({ language: lang });

  await loadExportHistory();
  await checkActiveTab();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) postMessageToTab(tab.id, { action: 'SET_LANGUAGE', value: lang });
});

/** React to settings changed from another context (e.g. a second popup). */
function handleStorageChange(changes, area) {
  if (area !== 'sync') return;

  if (changes.darkMode) {
    const val = changes.darkMode.newValue === true;
    darkModeToggle.checked = val;
    applyTheme(val);
  }

  if (changes.language) {
    const lang = changes.language.newValue === 'en' ? 'en' : 'ar';
    if (lang !== currentLang) {
      applyLanguage(lang);
      loadExportHistory();
      checkActiveTab();
    }
  }

  if (changes.autoPages) {
    autoPagesToggle.checked = changes.autoPages.newValue !== false;
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// UTILITIES
// ═════════════════════════════════════════════════════════════════════════════

function formatRelativeTime(isoString) {
  const diff  = Date.now() - new Date(isoString).getTime();
  const mins  = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days  = Math.floor(diff / 86_400_000);

  if (mins  <  1) return t('timeNow');
  if (mins  < 60) return `${mins}${t('timeMin')}`;
  if (hours < 24) return `${hours}${t('timeHour')}`;
  return `${days}${t('timeDay')}`;
}

function postMessageToTab(tabId, message) {
  chrome.tabs.sendMessage(tabId, message, () => {
    void chrome.runtime.lastError; // Swallow expected errors
  });
}