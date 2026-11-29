/**
 * api-capture-page.js — Egypt ETA Expert  (MAIN world)
 *
 * Runs INSIDE the page's own JavaScript context (manifest `world: "MAIN"`),
 * where it can wrap `window.fetch` / `XMLHttpRequest` before the portal's SPA
 * makes its documents requests.
 *
 * Two jobs:
 *
 *  1. FORWARD documents/invoice search responses (JSON) to the isolated content
 *     script via `window.postMessage`, tagged `source: 'ETA_EXPERT_API'`.
 *
 *  2. BRIDGE document-detail requests. The search response does not contain the
 *     currency, VAT breakdown, party addresses or order references — those live
 *     behind `/api/v1/documents/{uuid}/details`. When the isolated side asks for
 *     one, this script fetches it here (same origin as the app, cookies included,
 *     with the captured Authorization header) and posts the JSON back.
 *
 * ── Why buffer + handshake ───────────────────────────────────────────────────
 * The isolated content script runs at document_idle, but the SPA can fire its
 * first documents request before that. Search payloads are buffered here and
 * replayed as soon as the isolated side announces it is listening
 * ('ETA_EXPERT_CAPTURE_READY'), so nothing is lost to the race.
 *
 * ★ The URL matcher and the detail endpoint below are duplicated from
 *   selectors.js / api-capture.js. Keep them in sync.
 */

(function () {
  'use strict';

  var FLAG = '__etaExpertApiCaptureInstalled__';
  if (window[FLAG]) return;      // already installed (SPA soft-navigation re-inject)
  window[FLAG] = true;

  var MSG_SOURCE       = 'ETA_EXPERT_API';
  var READY_SOURCE     = 'ETA_EXPERT_CAPTURE_READY';
  var DETAIL_REQUEST   = 'ETA_EXPERT_DETAIL_REQUEST';
  var DETAIL_RESULT    = 'ETA_EXPERT_DETAIL_RESULT';
  var PDF_REQUEST      = 'ETA_EXPERT_PDF_REQUEST';
  var PDF_RESULT       = 'ETA_EXPERT_PDF_RESULT';
  var DETAIL_ENDPOINT  = 'https://api-portal.invoicing.eta.gov.eg/api/v1/documents/';
  // The portal renders up to 1000 lines per document; asking for fewer silently
  // truncated long invoices (the item-lines sheet lost lines past the cap).
  var LINES_LIMIT      = 1000;
  var BUFFER_LIMIT     = 60;

  // Keep the original fetch so the detail bridge never recurses through our hook.
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;

  var buffer = [];
  var authHeader = '';

  /** Is this URL a candidate documents/invoice search call? */
  function isTargetUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    if (!/\/api\//i.test(url)) return false;
    if (/\/details/i.test(url)) return false;          // handled by the bridge
    return /document|invoice|search/i.test(url);
  }

  function rememberAuth(value) {
    if (typeof value === 'string' && /^Bearer\s+/i.test(value)) authHeader = value;
  }

  function headersToAuth(headers) {
    if (!headers) return;
    if (typeof headers.get === 'function') { rememberAuth(headers.get('authorization')); return; }
    if (Array.isArray(headers)) {
      for (var i = 0; i < headers.length; i++) {
        if (String(headers[i][0]).toLowerCase() === 'authorization') rememberAuth(headers[i][1]);
      }
      return;
    }
    if (typeof headers === 'object') {
      for (var k in headers) {
        if (k.toLowerCase() === 'authorization') rememberAuth(headers[k]);
      }
    }
  }

  function broadcast(payload, url) {
    if (payload === null || payload === undefined) return;

    buffer.push({ url: url, payload: payload });
    if (buffer.length > BUFFER_LIMIT) buffer.shift();

    try {
      window.postMessage({ source: MSG_SOURCE, url: url, payload: payload }, '*');
    } catch (_e) { /* structured-clone failure → ignore this payload */ }
  }

  // ── fetch hook ─────────────────────────────────────────────────────────────
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function () {
      var args = arguments;
      var req = args[0];
      var url = typeof req === 'string' ? req : (req && req.url) || '';

      // Learn the bearer token so the detail bridge can reuse it.
      try {
        if (req && typeof req === 'object' && req.headers && typeof req.headers.get === 'function') {
          headersToAuth(req.headers);
        }
        if (args[1] && args[1].headers) headersToAuth(args[1].headers);
      } catch (_e) { /* ignore */ }

      var promise = origFetch.apply(this, args);

      if (isTargetUrl(url)) {
        promise.then(function (res) {
          try {
            res.clone().json()
              .then(function (data) { broadcast(data, url); })
              .catch(function () { /* not JSON → ignore */ });
          } catch (_e) { /* ignore */ }
        }).catch(function () { /* request failed → ignore */ });
      }
      return promise;
    };
  }

  // ── XHR hook ───────────────────────────────────────────────────────────────
  var XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    var origOpen = XHR.prototype.open;
    var origSend = XHR.prototype.send;
    var origSetHeader = XHR.prototype.setRequestHeader;

    XHR.prototype.open = function (method, url) {
      this.__etaExpertUrl = url;
      return origOpen.apply(this, arguments);
    };

    if (typeof origSetHeader === 'function') {
      XHR.prototype.setRequestHeader = function (name, value) {
        try { if (String(name).toLowerCase() === 'authorization') rememberAuth(value); } catch (_e) {}
        return origSetHeader.apply(this, arguments);
      };
    }

    XHR.prototype.send = function () {
      var xhr = this;
      var url = xhr.__etaExpertUrl || '';

      if (isTargetUrl(url)) {
        xhr.addEventListener('load', function () {
          try {
            var ct = (xhr.getResponseHeader && xhr.getResponseHeader('content-type')) || '';
            if (ct && !/json/i.test(ct)) return;
            broadcast(JSON.parse(xhr.responseText), url);
          } catch (_e) { /* ignore non-JSON */ }
        });
      }
      return origSend.apply(this, arguments);
    };
  }

  // ── Detail bridge ──────────────────────────────────────────────────────────
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var d = event.data;
    if (!d) return;

    // Replay buffered search payloads to a late-joining listener.
    if (d.source === READY_SOURCE) {
      for (var i = 0; i < buffer.length; i++) {
        try {
          window.postMessage({ source: MSG_SOURCE, url: buffer[i].url, payload: buffer[i].payload }, '*');
        } catch (_e) { /* ignore */ }
      }
      return;
    }

    // Fetch one document's details and post the JSON back.
    if (d.source === DETAIL_REQUEST && d.uuid) {
      fetchDetail(d.id, String(d.uuid));
      return;
    }

    // Fetch one document's official PDF and post the bytes back.
    if (d.source === PDF_REQUEST && d.uuid) {
      fetchPdf(d.id, String(d.uuid), d.lang);
    }
  });

  function fetchDetail(id, uuid) {
    if (!nativeFetch) {
      postDetail(id, false, 'no fetch');
      return;
    }

    var url = DETAIL_ENDPOINT + encodeURIComponent(uuid) + '/details?documentLinesLimit=' + LINES_LIMIT;
    var headers = { Accept: 'application/json' };
    var auth = currentAuth();
    if (auth) headers.Authorization = auth;

    nativeFetch(url, { method: 'GET', headers: headers, credentials: 'include' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) { postDetail(id, true, null, data); })
      .catch(function (err) { postDetail(id, false, String(err && err.message || err)); });
  }

  /**
   * fetchPdf — GET /documents/{uuid}/pdf?lang=ar and post the bytes back.
   *
   * The endpoint answers with the portal's own PDF (stamp, QR and all), which
   * is the only printout the tax authority actually recognises. Its contract,
   * verified against the live portal, is:
   *   • `?lang=ar` selects the Arabic document,
   *   • `Accept-Language` (not `Accept`) is what the portal honours,
   *   • the body is a real PDF — a JSON error is rejected here rather than
   *     handed to JSZip as a "PDF".
   * 429/5xx are retried twice with a short backoff before giving up.
   */
  function fetchPdf(id, uuid, lang) {
    if (!nativeFetch) {
      postPdf(id, false, 'no fetch');
      return;
    }

    var language = lang === 'en' ? 'en' : 'ar';
    var url = DETAIL_ENDPOINT + encodeURIComponent(uuid) + '/pdf?lang=' + language;
    var headers = { 'Accept-Language': language };
    var auth = currentAuth();
    if (auth) headers.Authorization = auth;

    (async function () {
      var lastError = 'unknown error';

      for (var attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await sleep(700 * attempt);
        try {
          var res = await nativeFetch(url, { method: 'GET', headers: headers, credentials: 'include' });

          if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
            lastError = 'HTTP ' + res.status;
            continue;
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);

          var contentType = '';
          try { contentType = res.headers.get('content-type') || ''; } catch (_e) { /* ignore */ }
          if (contentType && !/pdf/i.test(contentType)) {
            throw new Error('not a PDF (' + contentType + ')');
          }

          var buffer = await res.arrayBuffer();
          postPdf(id, true, null, buffer);
          return;
        } catch (err) {
          lastError = String((err && err.message) || err);
        }
      }

      postPdf(id, false, lastError);
    })();
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function postPdf(id, ok, error, buffer) {
    var msg = { source: PDF_RESULT, id: id, ok: ok, error: error || null, data: buffer || null };
    try {
      if (buffer) window.postMessage(msg, '*', [buffer]);
      else window.postMessage(msg, '*');
    } catch (_e) {
      try { window.postMessage(msg, '*'); } catch (_e2) { /* ignore */ }
    }
  }

  /**
   * currentAuth — the Authorization header to use for a detail request.
   *
   * Prefer the header the app itself sent (captured from a live request).
   * If we have not seen one yet, fall back to the OIDC access token the portal
   * keeps in sessionStorage — it is the same bearer the app uses.
   */
  function currentAuth() {
    if (authHeader) return authHeader;

    try {
      for (var i = 0; i < sessionStorage.length; i++) {
        var key = sessionStorage.key(i);
        if (!/^oidc\.user/.test(key)) continue;
        var user = JSON.parse(sessionStorage.getItem(key) || '{}');
        var token = user && (user.access_token || user.id_token);
        if (token) return 'Bearer ' + token;
      }
    } catch (_e) { /* sessionStorage unavailable → ignore */ }

    return '';
  }

  function postDetail(id, ok, error, data) {
    try {
      window.postMessage(
        { source: DETAIL_RESULT, id: id, ok: ok, error: error || null, data: data || null },
        '*'
      );
    } catch (_e) { /* ignore */ }
  }
})();