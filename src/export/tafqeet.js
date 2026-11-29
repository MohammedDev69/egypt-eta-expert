/**
 * tafqeet.js — Egypt ETA Expert
 *
 * تفقيط — writes an amount out in words, the way Egyptian accounting reports
 * and cheques do:
 *
 *   ETATafqeet.toWords(1661256.13, { currency: 'EGP', language: 'ar' })
 *   → "فقط وقدره مليون وستمائة وواحد وستون ألفاً ومائتان وستة وخمسون جنيهاً
 *      وثلاثة عشر قرشاً لا غير"
 *
 * ── Why it is its own module ────────────────────────────────────────────────
 * Arabic number spelling is grammar, not string formatting: the counted noun
 * changes with the number (جنيه · جنيهان · جنيهات · جنيهاً) and a dual scale
 * word takes its construct form when the noun follows it directly
 * ("ألفا جنيه", not "ألفان جنيه"). This module isolates that logic so the
 * Excel and PDF builders only ask for a finished sentence.
 *
 * ── Rules implemented ───────────────────────────────────────────────────────
 *   • Groups of 999, scaled by ألف / مليون / مليار.
 *   • Scale words: 1 → ألف, 2 → ألفان (ألفا before a noun), 3–10 → آلاف,
 *     11–99 → ألفاً, 100+ → ألف.
 *   • Hundred words: مائة، مائتان (مائتا before a noun)، ثلاثمائة…
 *   • Teens (11–19) as single words, tens joined with "و".
 *   • The counted noun follows the number: 3–10 plural (جنيهات), 11–99
 *     accusative singular (جنيهاً), otherwise singular (جنيه).
 *   • Fractions are the currency's sub-unit (قرش for EGP), rounded to 2 dp —
 *     the same rounding the portal itself applies to money.
 *   • Negative amounts (credit notes) are prefixed "سالب".
 *
 * Nothing here throws: an unparsable amount returns an empty string so the
 * caller can simply omit the line.
 */

'use strict';

const ETATafqeet = {

  // ── Currency tables ───────────────────────────────────────────────────────
  // one/two/few/many = the currency noun PHRASE in the four Arabic number
  // states, with its adjective already folded in (جنيه مصري · جنيهان مصريان ·
  // جنيهات مصرية · جنيهاً مصرياً). Keeping the adjective inside the forms is
  // what makes "ثلاثة جنيهات مصرية" agree — a separate adjective appended after
  // the noun produced "ثلاثة جنيهات مصري".
  // sub = the sub-unit (piastres etc.).
  CURRENCIES: {
    EGP: {
      ar:    { one: 'جنيه مصري', two: 'جنيهان مصريان', few: 'جنيهات مصرية', many: 'جنيهاً مصرياً',
               sub: { one: 'قرش', two: 'قرشان', few: 'قروش', many: 'قرشاً' } },
      en:    { one: 'Egyptian Pound', plural: 'Egyptian Pounds', sub: 'Piastre', subPlural: 'Piastres' },
    },
    USD: {
      ar:    { one: 'دولار أمريكي', two: 'دولاران أمريكيان', few: 'دولارات أمريكية', many: 'دولاراً أمريكياً',
               sub: { one: 'سنت', two: 'سنتان', few: 'سنتات', many: 'سنتاً' } },
      en:    { one: 'US Dollar', plural: 'US Dollars', sub: 'Cent', subPlural: 'Cents' },
    },
    EUR: {
      ar:    { one: 'يورو', two: 'يوروان', few: 'يوروات', many: 'يورو',
               sub: { one: 'سنت', two: 'سنتان', few: 'سنتات', many: 'سنتاً' } },
      en:    { one: 'Euro', plural: 'Euros', sub: 'Cent', subPlural: 'Cents' },
    },
    GBP: {
      ar:    { one: 'جنيه إسترليني', two: 'جنيهان إسترلينيان', few: 'جنيهات إسترلينية',
               many: 'جنيهاً إسترلينياً',
               sub: { one: 'بنس', two: 'بنسان', few: 'بنسات', many: 'بنساً' } },
      en:    { one: 'Pound Sterling', plural: 'Pounds Sterling', sub: 'Penny', subPlural: 'Pence' },
    },
    SAR: {
      ar:    { one: 'ريال سعودي', two: 'ريالان سعوديان', few: 'ريالات سعودية', many: 'ريالاً سعودياً',
               sub: { one: 'هللة', two: 'هللتان', few: 'هللات', many: 'هللة' } },
      en:    { one: 'Saudi Riyal', plural: 'Saudi Riyals', sub: 'Halala', subPlural: 'Halalas' },
    },
    AED: {
      ar:    { one: 'درهم إماراتي', two: 'درهمان إماراتيان', few: 'دراهم إماراتية', many: 'درهماً إماراتياً',
               sub: { one: 'فلس', two: 'فلستان', few: 'فلوس', many: 'فلساً' } },
      en:    { one: 'UAE Dirham', plural: 'UAE Dirhams', sub: 'Fils', subPlural: 'Fils' },
    },
    KWD: {
      ar:    { one: 'دينار كويتي', two: 'ديناران كويتيان', few: 'دنانير كويتية', many: 'ديناراً كويتياً',
               sub: { one: 'فلس', two: 'فلستان', few: 'فلوس', many: 'فلساً' } },
      en:    { one: 'Kuwaiti Dinar', plural: 'Kuwaiti Dinars', sub: 'Fils', subPlural: 'Fils' },
    },
  },

  // Unknown/rare currency: spell the number and append the ISO code.
  FALLBACK: {
    ar: { one: '', two: '', few: '', many: '', sub: { one: 'قرش', two: 'قرشان', few: 'قروش', many: 'قرشاً' } },
    en: { one: '', plural: '', sub: 'Cent', subPlural: 'Cents' },
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ARABIC WORD TABLES
  // ═══════════════════════════════════════════════════════════════════════════

  _ONES:      ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'],
  _ONES_CT:   ['', 'واحد', 'اثنا',  'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'],
  _TEENS:     ['', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر',
               'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'],
  _TENS:      ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'],
  _HUNDREDS:  ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'],
  _HUNDREDS_CT: ['', 'مائة', 'مائتا', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'],

  // Scale words, largest first. `ct` is the construct (إضافة) form used when a
  // counted noun follows the dual directly: "ألفا جنيه" — not "ألفان جنيه".
  _SCALES: [
    { exp: 9, one: 'مليار', two: 'ملياران', ct: 'مليارا', few: 'مليارات', many: 'ملياراً' },
    { exp: 6, one: 'مليون', two: 'مليونان', ct: 'مليونا', few: 'ملايين', many: 'مليوناً' },
    { exp: 3, one: 'ألف',   two: 'ألفان',   ct: 'ألفا',   few: 'آلاف',    many: 'ألفاً' },
  ],

  // English tables (for the English workbook/PDF).
  _EN_ONES: ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
             'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
             'eighteen', 'nineteen'],
  _EN_TENS: ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'],
  _EN_SCALES: [
    { exp: 9, one: 'billion', plural: 'billion' },
    { exp: 6, one: 'million', plural: 'million' },
    { exp: 3, one: 'thousand', plural: 'thousand' },
  ],

  // ═══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * toWords — the full accounting sentence for an amount.
   *
   * @param {number|string} amount
   * @param {object} [options]
   * @param {string} [options.currency='EGP']  ISO code (EGP, USD, EUR…)
   * @param {string} [options.language='ar']   'ar' | 'en'
   * @returns {string}  e.g. "فقط وقدره ... لا غير" — '' when unparsable
   */
  toWords(amount, options = {}) {
    const value = ETATafqeet._toNumber(amount);
    if (value === null) return '';

    const language = options.language === 'en' ? 'en' : 'ar';
    const code     = String(options.currency || 'EGP').toUpperCase();
    const currency = ETATafqeet.CURRENCIES[code] || null;

    const negative = value < 0;
    const abs      = Math.abs(value);

    let whole  = Math.floor(abs + 1e-9);
    let frac   = Math.round((abs - Math.floor(abs + 1e-9)) * 100);
    if (frac >= 100) { frac = 0; whole += 1; }

    return language === 'en'
      ? ETATafqeet._english(whole, frac, negative, currency, code)
      : ETATafqeet._arabic(whole, frac, negative, currency, code);
  },

  /** numberToArabicWords — just the integer, e.g. 2500 → "ألفان وخمسمائة". */
  numberToArabicWords(amount) {
    const value = ETATafqeet._toNumber(amount);
    if (value === null) return '';
    const n = Math.abs(Math.floor(value));
    return ETATafqeet._numberToWords(n, false);
  },

  /** isSupported — is this a currency we have nouns for? */
  isSupported(code) {
    return !!ETATafqeet.CURRENCIES[String(code || '').toUpperCase()];
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ARABIC
  // ═══════════════════════════════════════════════════════════════════════════

  _arabic(whole, frac, negative, currency, code) {
    const cur = (currency && currency.ar) || ETATafqeet.FALLBACK.ar;
    const pieces = [];

    if (whole > 0) {
      pieces.push(ETATafqeet._mainAmount(whole, cur));
    }
    if (frac > 0) pieces.push(ETATafqeet._mainAmount(frac, cur.sub));

    let body = pieces.join(' و');
    if (!body) {
      // Exactly zero: still produce a readable sentence.
      body = cur.one ? `صفر ${cur.one}` : 'صفر';
    }
    if (!ETATafqeet.CURRENCIES[code] && code) body += ` ${code}`;

    return `فقط وقدره ${negative ? 'سالب ' : ''}${body} لا غير`;
  },

  /**
   * _mainAmount — "<number words> <noun>" for a whole value against a set of
   * noun forms. 1 and 2 are idiomatic cases (جنيه واحد · جنيهان).
   */
  _mainAmount(n, forms) {
    if (n === 1) return forms.one ? `${forms.one} واحد` : 'واحد';
    if (n === 2) return forms.two || forms.one;
    const noun = ETATafqeet._nounForm(n, forms);
    const words = ETATafqeet._numberToWords(n, true);
    return noun ? `${words} ${noun}` : words;
  },

  /** Pick the noun state for n: 3–10 few · 11–99 many · else singular. */
  _nounForm(n, forms) {
    const m = n % 100;
    if (m >= 3 && m <= 10) return forms.few;
    if (m >= 11 && m <= 99) return forms.many;
    return forms.one;
  },

  /**
   * _numberToWords — integers 0 … 999,999,999,999 in Arabic.
   *
   * @param {number}  n
   * @param {boolean} constructLast — the phrase is directly followed by a
   *   counted noun, so a trailing dual takes its construct form
   *   (ألفان → ألفا, اثنان → اثنا, مائتان → مائتا).
   */
  _numberToWords(n, constructLast) {
    if (n === 0) return 'صفر';

    const parts = [];
    let rem = n;

    for (const scale of ETATafqeet._SCALES) {
      const div = Math.pow(10, scale.exp);
      const val = Math.floor(rem / div);
      rem = rem % div;
      if (val > 0) parts.push({ scale, val });
    }
    if (rem > 0) parts.push({ scale: null, val: rem });

    const texts = parts.map((part, index) => {
      const isLast = index === parts.length - 1;
      if (!part.scale) return ETATafqeet._group(part.val, isLast && constructLast);
      return ETATafqeet._scaleText(part.val, part.scale, isLast && constructLast);
    });

    return texts.join(' و');
  },

  /** "ألف" / "ألفان" / "ألفا" / "آلاف" / "ألفاً" / "أحد عشر ألفاً" … */
  _scaleText(val, scale, construct) {
    if (val === 1) return scale.one;
    if (val === 2) return construct ? scale.ct : scale.two;

    const m = val % 100;
    const form = (m >= 3 && m <= 10) ? scale.few
               : (m >= 11 && m <= 99) ? scale.many
               : scale.one;

    // A scale word follows the group, so a trailing dual takes its construct
    // form: 200,000 → "مائتا ألف" (not "مائتان ألف").
    return `${ETATafqeet._group(val, true)} ${form}`;
  },

  /**
   * _group — 1…999 as words.
   * @param {boolean} constructLast — use the construct form for the LAST chunk
   *   (مائتا / اثنا) because the noun follows it.
   */
  _group(n, constructLast) {
    if (n <= 0) return '';

    const chunks = [];
    const h    = Math.floor(n / 100);
    const rest = n % 100;

    if (h > 0) chunks.push({ text: ETATafqeet._HUNDREDS[h], ct: ETATafqeet._HUNDREDS_CT[h] });

    if (rest > 0) {
      if (rest <= 10) {
        chunks.push({ text: ETATafqeet._ONES[rest], ct: ETATafqeet._ONES_CT[rest] });
      } else if (rest < 20) {
        const t = ETATafqeet._TEENS[rest - 10];
        chunks.push({ text: t, ct: t });
      } else {
        const tens = Math.floor(rest / 10);
        const ones = rest % 10;
        if (ones > 0) chunks.push({ text: ETATafqeet._ONES[ones], ct: ETATafqeet._ONES_CT[ones] });
        chunks.push({ text: ETATafqeet._TENS[tens], ct: ETATafqeet._TENS[tens] });
      }
    }

    return chunks
      .map((chunk, i) => (constructLast && i === chunks.length - 1 ? chunk.ct : chunk.text))
      .join(' و');
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — ENGLISH
  // ═══════════════════════════════════════════════════════════════════════════

  _english(whole, frac, negative, currency, code) {
    const cur = (currency && currency.en) || null;
    const parts = [];

    if (whole > 0) {
      const unit = cur
        ? (whole === 1 ? cur.one : cur.plural)
        : (whole === 1 ? code : code);
      parts.push(`${ETATafqeet._englishNumber(whole)} ${unit}`.trim());
    }
    if (frac > 0) {
      const sub = cur ? (frac === 1 ? cur.sub : cur.subPlural) : 'Cent';
      parts.push(`${ETATafqeet._englishNumber(frac)} ${sub}`);
    }

    let body = parts.join(' and ');
    if (!body) body = cur ? `zero ${cur.plural}` : 'zero';

    return `Only ${negative ? 'minus ' : ''}${body} only`;
  },

  _englishNumber(n) {
    if (n === 0) return 'zero';
    if (n < 20) return ETATafqeet._EN_ONES[n];

    const chunks = [];
    let rem = n;

    for (const scale of ETATafqeet._EN_SCALES) {
      const div = Math.pow(10, scale.exp);
      const val = Math.floor(rem / div);
      rem = rem % div;
      if (val > 0) {
        chunks.push(`${ETATafqeet._englishNumber(val)} ${scale.one}`);
      }
    }

    const hundreds = Math.floor(rem / 100);
    rem = rem % 100;
    if (hundreds > 0) chunks.push(`${ETATafqeet._EN_ONES[hundreds]} hundred`);

    if (rem > 0) {
      if (rem < 20) {
        chunks.push(ETATafqeet._EN_ONES[rem]);
      } else {
        const tens = Math.floor(rem / 10);
        const ones = rem % 10;
        chunks.push(ones > 0
          ? `${ETATafqeet._EN_TENS[tens]}-${ETATafqeet._EN_ONES[ones]}`
          : ETATafqeet._EN_TENS[tens]);
      }
    }

    return chunks.join(' ');
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE — PARSE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * _toNumber — accepts a number or a portal string ("١٢٣٤٫٥٦", "1,234.56",
   * "(500)"). Returns null when there is no usable number.
   */
  _toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;

    if (typeof ETAScraper !== 'undefined' && typeof ETAScraper._cleanNumber === 'function') {
      const parsed = ETAScraper._cleanNumber(value);
      return parsed === null ? null : parsed;
    }

    const n = parseFloat(String(value).replace(/[^\d.-]/g, ''));
    return Number.isNaN(n) ? null : n;
  },
};

window.ETATafqeet = ETATafqeet;
