/**
 * arabic.js — Egypt ETA Expert
 *
 * Arabic text preparation for jsPDF.
 *
 * Why this file exists:
 *  jsPDF draws text left-to-right, one glyph per code point, using the font's
 *  cmap directly. It implements neither OpenType shaping nor the Unicode
 *  Bidirectional Algorithm — so raw Arabic comes out as disconnected, mirrored
 *  garbage (or empty boxes).
 *
 *  This module does the TWO things jsPDF cannot:
 *   1. SHAPING — replaces each Arabic letter with the correct contextual
 *      presentation form (isolated / final / initial / medial) and joins
 *      lam+alef into their ligature.
 *   2. BIDI — reorders the string into VISUAL order so that drawing it
 *      left-to-right (as jsPDF does) reads correctly for an Arabic reader.
 *
 * ★ WHY jsPDF'S OWN ARABIC SUPPORT IS TURNED OFF ★
 *  The bundled build of jsPDF also ships an Arabic shaper (registered on the
 *  `preProcessText` event) and a Unicode Bidi engine (registered on
 *  `postProcessText`). If both our preparation and jsPDF's ran, the text would
 *  be transformed twice: we emit VISUAL order, jsPDF's bidi would accept it as
 *  *logical* and flip it back — and every Arabic line came out mirrored. That
 *  was the reported bug.
 *
 *  Verified against assets/libs/jspdf.umd.min.js:
 *    our toVisual + jsPDF default hooks  → stored LOGICAL  (mirrored)  wrong
 *    our toVisual + hooks removed        → stored VISUAL   (correct)   right
 *
 *  So `pdf.js` removes jsPDF's `preProcessText` and bidi `postProcessText`
 *  hooks (see `_detachJsPdfArabic` there) and hands jsPDF a string this module
 *  has already shaped AND reordered.
 *
 * IMPORTANT — font requirement:
 *  The target font must actually contain the Arabic Presentation Forms-B
 *  block (U+FE70–U+FEFF). Modern fonts that rely on OpenType shaping (Cairo,
 *  Tajawal, Almarai, IBM Plex Arabic, Noto Sans Arabic…) DO NOT and will
 *  render as blank boxes. Amiri (bundled in assets/fonts) does contain them.
 *
 * Usage:
 *   ETAArabic.toVisual('اسم البائع')  →  'عئابلا مسا'  (draw this directly)
 *   ETAArabic.hasArabic(text)         →  true
 */

'use strict';

const ETAArabic = {

  // ═══════════════════════════════════════════════════════════════════════════
  // CONTEXTUAL FORMS TABLE
  // ═══════════════════════════════════════════════════════════════════════════
  // base code point → [isolated, final, initial, medial]
  // null entries mean "this form does not exist for this letter"
  // (e.g. alef is right-joining only: it has isolated + final, no initial/medial).
  _FORMS: {
    0x0621: [0xFE80, null,   null,   null  ], // ء  hamza
    0x0622: [0xFE81, 0xFE82, null,   null  ], // آ  alef madda
    0x0623: [0xFE83, 0xFE84, null,   null  ], // أ  alef hamza above
    0x0624: [0xFE85, 0xFE86, null,   null  ], // ؤ  waw hamza
    0x0625: [0xFE87, 0xFE88, null,   null  ], // إ  alef hamza below
    0x0626: [0xFE89, 0xFE8A, 0xFE8B, 0xFE8C], // ئ  yeh hamza
    0x0627: [0xFE8D, 0xFE8E, null,   null  ], // ا  alef
    0x0628: [0xFE8F, 0xFE90, 0xFE91, 0xFE92], // ب  beh
    0x0629: [0xFE93, 0xFE94, null,   null  ], // ة  teh marbuta
    0x062A: [0xFE95, 0xFE96, 0xFE97, 0xFE98], // ت  teh
    0x062B: [0xFE99, 0xFE9A, 0xFE9B, 0xFE9C], // ث  theh
    0x062C: [0xFE9D, 0xFE9E, 0xFE9F, 0xFEA0], // ج  jeem
    0x062D: [0xFEA1, 0xFEA2, 0xFEA3, 0xFEA4], // ح  hah
    0x062E: [0xFEA5, 0xFEA6, 0xFEA7, 0xFEA8], // خ  khah
    0x062F: [0xFEA9, 0xFEAA, null,   null  ], // د  dal
    0x0630: [0xFEAB, 0xFEAC, null,   null  ], // ذ  thal
    0x0631: [0xFEAD, 0xFEAE, null,   null  ], // ر  reh
    0x0632: [0xFEAF, 0xFEB0, null,   null  ], // ز  zain
    0x0633: [0xFEB1, 0xFEB2, 0xFEB3, 0xFEB4], // س  seen
    0x0634: [0xFEB5, 0xFEB6, 0xFEB7, 0xFEB8], // ش  sheen
    0x0635: [0xFEB9, 0xFEBA, 0xFEBB, 0xFEBC], // ص  sad
    0x0636: [0xFEBD, 0xFEBE, 0xFEBF, 0xFEC0], // ض  dad
    0x0637: [0xFEC1, 0xFEC2, 0xFEC3, 0xFEC4], // ط  tah
    0x0638: [0xFEC5, 0xFEC6, 0xFEC7, 0xFEC8], // ظ  zah
    0x0639: [0xFEC9, 0xFECA, 0xFECB, 0xFECC], // ع  ain
    0x063A: [0xFECD, 0xFECE, 0xFECF, 0xFED0], // غ  ghain
    0x0641: [0xFED1, 0xFED2, 0xFED3, 0xFED4], // ف  feh
    0x0642: [0xFED5, 0xFED6, 0xFED7, 0xFED8], // ق  qaf
    0x0643: [0xFED9, 0xFEDA, 0xFEDB, 0xFEDC], // ك  kaf
    0x0644: [0xFEDD, 0xFEDE, 0xFEDF, 0xFEE0], // ل  lam
    0x0645: [0xFEE1, 0xFEE2, 0xFEE3, 0xFEE4], // م  meem
    0x0646: [0xFEE5, 0xFEE6, 0xFEE7, 0xFEE8], // ن  noon
    0x0647: [0xFEE9, 0xFEEA, 0xFEEB, 0xFEEC], // ه  heh
    0x0648: [0xFEED, 0xFEEE, null,   null  ], // و  waw
    0x0649: [0xFEEF, 0xFEF0, null,   null  ], // ى  alef maksura
    0x064A: [0xFEF1, 0xFEF2, 0xFEF3, 0xFEF4], // ي  yeh
    0x0671: [0xFB50, 0xFB51, null,   null  ], // ٱ
    0x067E: [0xFB56, 0xFB57, 0xFB58, 0xFB59], // پ
    0x0686: [0xFB7A, 0xFB7B, 0xFB7C, 0xFB7D], // چ
    0x0698: [0xFB8A, 0xFB8B, null,   null  ], // ژ
    0x06A9: [0xFB8E, 0xFB8F, 0xFB90, 0xFB91], // ک
    0x06AF: [0xFB92, 0xFB93, 0xFB94, 0xFB95], // گ
    0x06CC: [0xFBFC, 0xFBFD, 0xFBFE, 0xFBFF], // ی
  },

  // Lam + alef ligatures: [alefToLigature, ...] → { iso, fin }
  _LAM_ALEF: {
    0x0622: { iso: 0xFEF5, fin: 0xFEF6 }, // لآ
    0x0623: { iso: 0xFEF7, fin: 0xFEF8 }, // لأ
    0x0625: { iso: 0xFEF9, fin: 0xFEFA }, // لإ
    0x0627: { iso: 0xFEFB, fin: 0xFEFC }, // لا
  },

  // Paired punctuation must be MIRRORED inside RTL runs: a logical "(" that
  // sits in Arabic text is displayed as ")". Without this, a parenthesised
  // amount like "(ج.م)" prints with its brackets the wrong way round.
  _MIRROR: {
    '(' : ')', ')' : '(', '[' : ']', ']' : '[', '{' : '}', '}' : '{',
    '<' : '>', '>' : '<', '«' : '»', '»' : '«', '‹' : '›', '›' : '‹',
    '⟨' : '⟩', '⟩' : '⟨',
  },

  // Characters that are invisible and must be skipped for joining decisions
  _TRANSPARENT_RE: /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/,

  // Directional formatting characters — stripped before processing
  _MARKS_RE: /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/,

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /** Fast check: does this string contain any Arabic-script character? */
  hasArabic(text) {
    if (!text) return false;
    return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(text));
  },

  /**
   * toVisual — the entry point used by pdf.js.
   *
   * Shapes the string (contextual forms + lam-alef ligature), mirrors paired
   * punctuation that sits inside Arabic, then reorders everything into VISUAL
   * order. The result is meant to be drawn left-to-right by an engine that does
   * NOT reorder text itself (which is what we configure jsPDF to be).
   *
   * Pure-Latin / pure-numeric input is returned unchanged (zero-cost fast path).
   *
   * @param {string} text
   * @returns {string}
   */
  toVisual(text) {
    if (text === null || text === undefined) return '';
    const str = String(text);
    if (!this.hasArabic(str)) return str;

    const shaped = this._shape(str);
    return this._reorder(shaped);
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — SHAPING (contextual forms)
  // ═══════════════════════════════════════════════════════════════════════════

  _shape(text) {
    // Work on code points (Arabic is BMP-only here, but Array.from is safer)
    const chars = Array.from(text.replace(this._MARKS_RE, ''));
    const out   = [];

    for (let i = 0; i < chars.length; i++) {
      const cp    = chars[i].codePointAt(0);
      const forms = this._FORMS[cp];

      // Not an Arabic joining letter → copy through untouched
      if (!forms) {
        out.push(chars[i]);
        continue;
      }

      // ── Lam + alef ligature (must consume the alef) ──────────────────────
      if (cp === 0x0644) {
        const next = this._nextMeaningful(chars, i);
        if (next && this._LAM_ALEF[next.cp]) {
          const lig = this._LAM_ALEF[next.cp];
          const connectsToPrev = this._connectsToPrev(chars, i);
          out.push(String.fromCharCode(connectsToPrev ? lig.fin : lig.iso));
          i = next.index; // skip the alef
          continue;
        }
      }

      // ── Regular contextual form selection ────────────────────────────────
      const prevJoins = this._connectsToPrev(chars, i);
      const nextJoins = this._connectsToNext(chars, i);

      let form = forms[0]; // isolated
      if (prevJoins && nextJoins && forms[3])      form = forms[3]; // medial
      else if (prevJoins && forms[1])              form = forms[1]; // final
      else if (nextJoins && forms[2])              form = forms[2]; // initial

      out.push(String.fromCharCode(form));
    }

    return out.join('');
  },

  /** Index + code point of the next non-transparent character (or null) */
  _nextMeaningful(chars, fromIndex) {
    for (let i = fromIndex + 1; i < chars.length; i++) {
      const ch = chars[i];
      const cp = ch.codePointAt(0);
      if (this._TRANSPARENT_RE.test(ch)) continue;
      return { index: i, cp };
    }
    return null;
  },

  /** Index + code point of the previous non-transparent character (or null) */
  _prevMeaningful(chars, fromIndex) {
    for (let i = fromIndex - 1; i >= 0; i--) {
      const ch = chars[i];
      const cp = ch.codePointAt(0);
      if (this._TRANSPARENT_RE.test(ch)) continue;
      return { index: i, cp };
    }
    return null;
  },

  /** True when the previous character can connect forward to this one */
  _connectsToPrev(chars, index) {
    const prev = this._prevMeaningful(chars, index);
    if (!prev) return false;
    const prevForms = this._FORMS[prev.cp];
    if (!prevForms) return false;       // Latin/digits/spaces break the join
    return !!prevForms[2];             // needs an initial form = dual-joining
  },

  /** True when the next character can connect backward to this one */
  _connectsToNext(chars, index) {
    const next = this._nextMeaningful(chars, index);
    if (!next) return false;
    const nextForms = this._FORMS[next.cp];
    if (!nextForms) return false;
    return !!nextForms[1];             // needs a final form = joining letter
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — BIDI REORDERING (logical → visual)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _reorder — builds the visual string.
   *
   * Split the shaped text into runs (RTL / LTR / neutral), let neutral runs
   * inherit the direction of their neighbours, then emit the runs from last to
   * first. RTL runs are reversed internally (jsPDF draws LTR); LTR runs
   * (numbers, dates, Latin names, tax IDs) keep their order so "1234.56" is
   * never printed as "65.4321".
   */
  _reorder(text) {
    const chars = Array.from(text);
    const runs  = [];

    for (const ch of chars) {
      const dir = this._dirOf(ch);
      const last = runs[runs.length - 1];
      if (last && last.dir === dir) last.chars.push(ch);
      else runs.push({ dir, chars: [ch] });
    }

    // Resolve neutral runs: inherit when both neighbours agree, else stay RTL
    // (the document is Arabic-first).
    for (let i = 0; i < runs.length; i++) {
      if (runs[i].dir !== 'neu') continue;
      const before = this._neighbourDir(runs, i, -1);
      const after  = this._neighbourDir(runs, i, +1);
      runs[i].dir = (before && after && before === after) ? before : 'rtl';
    }

    // Merge runs that ended up with the same direction
    const merged = [];
    for (const run of runs) {
      const last = merged[merged.length - 1];
      if (last && last.dir === run.dir) last.chars.push(...run.chars);
      else merged.push({ dir: run.dir, chars: [...run.chars] });
    }

    let out = '';
    for (let i = merged.length - 1; i >= 0; i--) {
      const run = merged[i];
      out += run.dir === 'rtl'
        ? run.chars.slice().reverse().map(ch => this._MIRROR[ch] ?? ch).join('')
        : run.chars.join('');
    }
    return out;
  },

  _neighbourDir(runs, index, step) {
    for (let i = index + step; i >= 0 && i < runs.length; i += step) {
      if (runs[i].dir !== 'neu') return runs[i].dir;
    }
    return null;
  },

  /** Classify a single character for the bidi pass */
  _dirOf(ch) {
    const cp = ch.codePointAt(0);

    // Arabic-Indic / extended Arabic-Indic digits are numbers → LTR
    if ((cp >= 0x0660 && cp <= 0x0669) || (cp >= 0x06F0 && cp <= 0x06F9)) return 'ltr';

    // Arabic script (including presentation forms) → RTL
    if ((cp >= 0x0600 && cp <= 0x06FF) ||
        (cp >= 0x0750 && cp <= 0x077F) ||
        (cp >= 0x08A0 && cp <= 0x08FF) ||
        (cp >= 0xFB50 && cp <= 0xFDFF) ||
        (cp >= 0xFE70 && cp <= 0xFEFF)) return 'rtl';

    // Latin letters, digits, and anything else graphic → LTR
    if (/[0-9A-Za-z\u00C0-\u024F]/.test(ch)) return 'ltr';

    // Whitespace and punctuation → neutral
    return 'neu';
  },
};

window.ETAArabic = ETAArabic;