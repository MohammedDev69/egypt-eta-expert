/**
 * taxes.js — Egypt ETA Expert
 *
 * The official ETA tax-type codes (T1 … T20) and their Arabic/English names.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * A document's taxes are not a fixed pair. The portal's detail response carries
 * `taxTotals[] — [{ taxType: 'T1', amount }, { taxType: 'T4', amount }, …]`, and
 * which codes appear depends on the goods, the activity and the document type.
 * A fixed "VAT column" loses every other tax, so the export adds one column per
 * tax type that actually occurs in the exported rows and labels it from this
 * table.
 *
 * Column keys are the form `tax_T1`, `tax_T4`, … and the label is resolved by
 * `ETAi18n.t('col_tax_T1')` (see the `col_tax_` hook in i18n.js).
 *
 * The list mirrors the ETA SDK's TaxType enumeration.
 */

'use strict';

const ETA_TAX_TYPES = {

  // Display order — the same order the portal uses when listing taxes.
  ORDER: [
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10',
    'T11', 'T12', 'T13', 'T14', 'T15', 'T16', 'T17', 'T18', 'T19', 'T20',
  ],

  LABELS: {
    T1:  { ar: 'ضريبة القيمة المضافة',                    en: 'Value Added Tax' },
    T2:  { ar: 'ضريبة الجدول النسبية',                    en: 'Schedule Tax (Relative)' },
    T3:  { ar: 'ضريبة الجدول النوعية',                    en: 'Schedule Tax (Specific)' },
    T4:  { ar: 'الخصم تحت حساب الضريبة',                  en: 'Withholding Tax' },
    T5:  { ar: 'ضريبة الدمغة النسبية',                    en: 'Stamping Tax (Relative)' },
    T6:  { ar: 'ضريبة الدمغة',                            en: 'Stamping Tax' },
    T7:  { ar: 'ضريبة الملاهي',                           en: 'Entertainment Tax' },
    T8:  { ar: 'رسم تنمية الموارد',                       en: 'Resources Development Fee' },
    T9:  { ar: 'رسم خدمة',                                en: 'Service Fee' },
    T10: { ar: 'رسم المحليات',                            en: 'Municipal Fee' },
    T11: { ar: 'رسم التأمين الصحي',                       en: 'Health Insurance Fee' },
    T12: { ar: 'رسوم أخرى',                               en: 'Other Fee' },
    T13: { ar: 'ضريبة الدمغة نسبية',                      en: 'Stamping Tax (Relative, v2)' },
    T14: { ar: 'ضريبة الدمغة قطعية بمقدار ثابت',          en: 'Stamping Tax (Fixed Amount)' },
    T15: { ar: 'ضريبة الملاهي',                           en: 'Entertainment Tax (v2)' },
    T16: { ar: 'رسم تنمية الموارد',                       en: 'Resources Development Fee (v2)' },
    T17: { ar: 'رسم خدمة',                                en: 'Service Fee (v2)' },
    T18: { ar: 'رسم المحليات',                            en: 'Municipal Fee (v2)' },
    T19: { ar: 'رسم التأمين الصحي',                       en: 'Health Insurance Fee (v2)' },
    T20: { ar: 'رسوم أخرى',                               en: 'Other Fee (v2)' },
  },

  /** Is this a dynamic tax column key ("tax_T1")? */
  isColumnKey(key) {
    return /^tax_T\d+$/.test(String(key || ''));
  },

  /** Map a tax code ("T1") to its column key ("tax_T1"). */
  columnKey(code) {
    const c = String(code || '').toUpperCase();
    return /^T\d+$/.test(c) ? `tax_${c}` : '';
  },

  /** Map a column key ("tax_T1") back to its code ("T1"). */
  codeFromColumn(key) {
    const m = /^tax_(T\d+)$/.exec(String(key || ''));
    return m ? m[1] : '';
  },

  /** Localised label for a code, with a code fallback for unknown taxes. */
  label(code, language) {
    const def = ETA_TAX_TYPES.LABELS[String(code || '').toUpperCase()];
    if (!def) return String(code || '');
    return language === 'en' ? def.en : def.ar;
  },

  /** Sort comparator for tax codes: T1, T2, … T10 (numeric, not lexical). */
  compare(a, b) {
    const na = parseInt(String(a).replace(/^T/, ''), 10) || 0;
    const nb = parseInt(String(b).replace(/^T/, ''), 10) || 0;
    return na - nb;
  },
};

window.ETA_TAX_TYPES = ETA_TAX_TYPES;
