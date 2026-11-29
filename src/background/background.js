/**
 * background.js — Egypt ETA Expert Service Worker
 *
 * MV3 service workers are ephemeral — they spin up on demand and are
 * terminated after ~30s of inactivity. Never store state here; use
 * chrome.storage instead.
 *
 * Responsibilities:
 *  - Listen for messages from popup and content scripts.
 *  - Trigger file downloads (chrome.downloads API).
 *  - Keep the extension icon badge updated.
 */

'use strict';

// ── Message Router ─────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  switch (message.action) {

    // ── Trigger a file download ─────────────────────────────────────────────
    // Content scripts cannot call chrome.downloads directly in MV3,
    // so they relay through the background worker.
    case 'DOWNLOAD_FILE': {
      const { dataUrl, filename, mimeType } = message;
      chrome.downloads.download({
        url:      dataUrl,
        filename: filename,
        saveAs:   false,      // Download immediately without Save dialog
      }, (downloadId) => {
        if (chrome.runtime.lastError) {
          console.error('[ETA Background] Download failed:', chrome.runtime.lastError);
          sendResponse({ success: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ success: true, downloadId });
        }
      });
      return true; // Keep the message channel open for async sendResponse
    }

    // ── Update the toolbar badge ────────────────────────────────────────────
    case 'SET_BADGE': {
      const tabId = sender.tab?.id;
      if (!tabId) break;

      if (message.text) {
        chrome.action.setBadgeText({ text: String(message.text), tabId });
        chrome.action.setBadgeBackgroundColor({ color: message.color || '#C9A84C', tabId });
      } else {
        chrome.action.setBadgeText({ text: '', tabId });
      }
      sendResponse({ success: true });
      break;
    }

    // ── Clear the badge ─────────────────────────────────────────────────────
    case 'CLEAR_BADGE': {
      const tabId = sender.tab?.id;
      if (tabId) chrome.action.setBadgeText({ text: '', tabId });
      sendResponse({ success: true });
      break;
    }

    default:
      sendResponse({ success: false, error: `Unknown action: ${message.action}` });
  }

  // Return true if we sent sendResponse asynchronously above
  return false;
});

// ── Extension installed / updated lifecycle ────────────────────────────────────
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    console.log('[ETA Background] Extension installed. Welcome!');
    // Set default settings on first install
    chrome.storage.sync.set({
      darkMode:   false,
      autoPages:  true,
      language:   'ar',
      scrapeDelay: 1200,
    });
  }

  if (reason === 'update') {
    console.log('[ETA Background] Extension updated.');
  }
});