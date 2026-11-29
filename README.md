<p align="center">
  <img src="assets/icons/icon128.png" width="96" alt="Egypt ETA Expert" />
</p>

<h1 align="center">Egypt ETA Expert</h1>

<p align="center">
  <b>تصدير فواتير بوابة الضرائب المصرية إلى Excel و PDF و CSV — وبناء تقرير ض.ق.م جاهز للرفع.</b><br/>
  <sub>Egyptian e-invoice exporter &amp; VAT-return builder for Chrome · Manifest V3 · 100% local</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.4.0-1E3A5F?style=flat-square" alt="version" />
  <img src="https://img.shields.io/badge/manifest-v3-4F46E5?style=flat-square" alt="manifest v3" />
  <img src="https://img.shields.io/badge/Chrome-111%2B-4285F4?style=flat-square" alt="chrome 111+" />
  <img src="https://img.shields.io/badge/data-100%25%20local-16A34A?style=flat-square" alt="100% local" />
  <img src="https://img.shields.io/badge/subscription-none-0D9488?style=flat-square" alt="no subscription" />
</p>

<p align="center">
  <a href="#-بالعربية">العربية</a> &nbsp;·&nbsp; <a href="#-english">English</a>
</p>

---

## 🇪🇬 بالعربية

### ما هي؟

إضافة لكروم تقرأ **بوابة الفاتورة الإلكترونية المصرية** (`invoicing.eta.gov.eg`) وتحوّل ما تراه إلى
ملفات جاهزة للعمل المحاسبي: تقرير Excel مصمّم كتقرير شركة حقيقي، وملف PDF عربي سليم، وملف CSV،
و**تقرير ضريبة القيمة المضافة** بصيغة منظومة الضرائب — مبيعات أو مشتريات، للقديمة أو الجديدة.

> **للقراءة فقط.** الإضافة لا تُرسل فاتورة، ولا تكتب في البوابة، ولا تتصل بأي خادم خارجي.
> كل شيء يحدث داخل متصفحك.

### الميزات

| الميزة | التفصيل |
|---|---|
| **قراءة دقيقة للجدول** | يقرأ جدول Fluent UI الحقيقي وجدول HTML القديم بنفس النتيجة، ويعتمد على مفاتيح الأعمدة الأصلية (`data-automation-key`) فلا تختلط الأعمدة عند إعادة ترتيبها أو إخفائها |
| **٣٤ عموداً** | المسلسل، رابط عرض، الرقم الإلكتروني والداخلي، التواريخ والأوقات، النوع، العملة وسعرها، المبيعات، الخصم ونسبته، الصافي، الإجمالي، ض.ق.م ونسبتها، الخصم تحت حساب الضريبة، خصم إضافي، المراجع، أطراف التعامل وعناوينهم وأرقامهم الضريبية، الحالة، الحافظة |
| **أعمدة ضرائب ديناميكية** | عمود لكل نوع ضريبة موجود فعلاً (T1…T20) بعنوانه الرسمي — والفاتورة التي لا تحمل الضريبة تبقى **فارغة** لا صفراً |
| **شيت «بيانات الفواتير»** | سطر لكل بند: كود الصنف، الكود الداخلي، الوصف، الوحدة، الكمية، السعر، المبيعات، الصافي، الضريبة، الخصومات، الإجمالي، الأطراف، مرجع الطلب — حتى **١٠٠٠ بند** للفاتورة (حد البوابة) |
| **Excel محاسبي** | كتلة عنوان بثلاثة أسطر، شريط مؤشرات (عدد · مبيعات · خصم · ض.ق.م · إجمالي)، رأس داكن مجمّد مع AutoFilter، تنسيق أرقام محاسبي `#,##0.00;(#,##0.00);"-"`، خط واحد فوق الإجمالي ومزدوج تحته، هوامش طباعة، RTL |
| **تفقيط** | سطر تحت الإجمالي يكتب المبلغ بالحروف: «الإجمالي كتابةً: فقط وقدره … جنيهاً مصرياً … لا غير» — بقواعد العدد والمعدود العربية (جنيه · جنيهان · جنيهات · جنيهاً) |
| **PDF عربي سليم** | A4 أفقي، تشكيل الحروف واتجاه النص (bidi) بخط Amiri، حالات ملوّنة، إجماليات، تفقيط، وأرقام صفحات |
| **تقرير ض.ق.م** | ملف رفع جاهز بالمنظومتين — تفاصيل كاملة أدناه |
| **PDF الرسمي** | زر في كل صف ينزّل مستند البوابة نفسه (بالختم وQR)، وبطاقة في اللوحة تضغط كل الفواتير في ZIP واحد |
| **حالات مشتقة** | «صحيحة ملغية» و«صحيحة مطلوب ردها» من `cancelRequestDate` / `rejectRequestDate`، مع احترام حالة البوابة وعدم إعادة تسمية الملغي أو المرفوض |
| **كل الصفحات** | تنقّل تلقائي حتى ٥٠٠ صفحة مع شريط تقدّم وزر إلغاء حقيقي، وعودة للصفحة الأولى قبل كل تصدير |
| **سرعة** | كاش للقراءة (التصدير الثاني فوري) وكاش لتفاصيل الفواتير، وزر «تحديث» لمسحه |
| **فلترة** | مدى تاريخي + نطاقات جاهزة (هذا الشهر، الشهر الماضي، الربع، السنة، آخر ٣٠ يوماً)، ومدى مبلغ، وحالة — وكلها تُحفظ |
| **عربي/إنجليزي + وضع ليلي** | واجهة كاملة باللغتين وثيم داكن |

### تقرير ض.ق.م — الفرق بين المنظومتين

| | المنظومة القديمة | المنظومة الجديدة |
|---|---|---|
| الأعمدة | 22 عموداً | **24 عموداً** |
| العناوين | صف عربي واحد | **صفّان**: عربي + إنجليزي (`DOC_TYP_S`, `TAX_TYP`, `TAMMOUNT`, `DISC` …) |
| الخصم | — | **عمود «قيمة الخصم»** |
| التاريخ | `dd/mm/yyyy` | `dd.mm.yyyy` |
| الأرقام | منزلتان عشريتان | أعداد صحيحة |
| رقم الفاتورة | الرقم الداخلي المختصر | الرقم الداخلي |
| الرقم القومي | اختياري | **إلزامي** — يُعبَّأ تلقائياً بـ ١٤ صفراً عند الغياب ويُبلَّغ العدد |

ما يفعله التقرير تلقائياً: سطر لكل بند/ضريبة (أو سطر مجمّع لكل نوع ضريبة)، استنتاج نوع المستند
(فاتورة/مدين/دائن/مستهلك نهائي/أجنبي) ونوع الضريبة ونوع سلع الجدول ونوع السلعة ونوع البيان،
استبعاد الملغي وغير الصالح والمطلوب إلغاؤه مع ذكر العدد، ثم إخراج CSV بقواعد البوابة
(أرقام فقط، بلا سالب، `%`→`٪` للجديدة، UTF-8 + BOM، CRLF) أو Excel للتعديل مع ورقة **«دليل الأكواد»**.

### التثبيت

**من ملف الإصدار**

1. نزّل `egypt-eta-expert-v1.4.0.zip` من صفحة **Releases** وفكّ ضغطه.
2. افتح `chrome://extensions`.
3. شغّل **وضع المطوّر** (Developer mode).
4. اضغط **Load unpacked** واختر المجلد المفكوك.

**من المصدر**

```bash
git clone https://github.com/MohammedDev69/egypt-eta-expert.git
# chrome://extensions → Developer mode → Load unpacked → اختر مجلد المشروع
```

### طريقة الاستخدام

1. سجّل الدخول إلى بوابة الضرائب وافتح **الوثائق** أو **الإيصالات**.
2. ستظهر لوحة **ETA Expert** على يمين الشاشة.
3. اختر الأعمدة (أو استخدم قالباً محفوظاً) واضبط الفلاتر والنطاق.
4. اضغط **Excel** أو **PDF** أو **CSV** — أو **PDF رسمي** لتنزيل مستندات البوابة.
5. لتقرير ض.ق.م: بطاقة **تقرير ض.ق.م** → اختر (مبيعات/مشتريات) و(جديدة/قديمة) و(CSV/Excel) → **إنشاء التقرير**.

> أول تقرير ض.ق.م يجلب تفاصيل الفواتير مرة واحدة (شريط تقدّم)، وبعدها تصبح كل التصديرات فورية.
> جرّب أول ملف على **فاتورتين** قبل رفع الشهر كامل.

### الخصوصية والصلاحيات

| الصلاحية | لماذا |
|---|---|
| `storage` | حفظ تفضيلاتك (الأعمدة، الفلاتر، اللغة، الثيم) محلياً |
| `downloads` | تنزيل الملفات التي تنشئها |
| صلاحيات النطاق | `invoicing.eta.gov.eg` فقط — ولا شيء غيرها |

لا تتبّع، لا تحليلات، لا سحابة، لا اشتراك، ولا إرسال بيانات لأي جهة.

### البنية

```
manifest.json                 إعداد الإضافة (MV3)
src/
  content/
    api-capture-page.js       (MAIN world) التقاط استجابات البوابة + جسر التفاصيل و PDF
    api-capture.js            دمج بيانات API في الصفوف + الضرائب + الحالات المشتقة
    scraper.js                قراءة الجدول (Fluent + table) وتنظيف القيم
    pagination.js             التنقّل بين الصفحات والإلغاء
    selectors.js              كل محددات البوابة في ملف واحد للصيانة
    grid-actions.js           زر PDF الرسمي في كل صف
    ui-injector.js            اللوحة والنوافذ والثيم
    content.js                المنسّق: تصدير، كاش، رسائل
  export/
    excel.js                  بناء ملف Excel المحاسبي
    pdf.js                    تقرير PDF العربي
    vat.js                    تقرير ض.ق.م (المنظومتان + CSV/Excel)
    tafqeet.js                التفقيط
    taxes.js                  أكواد الضرائب T1…T20
    arabic.js                 تشكيل عربي + bidi لـ jsPDF
    exporter.js               نقطة التصدير والتنزيل
    filename.js               أسماء الملفات
  utils/                      i18n + storage
  popup/                      نافذة المتصفح (الحالة والإعدادات)
assets/
  fonts/                      Amiri (OFL) — خط عربي كامل
  icons/                      أيقونات الإضافة
  libs/                       xlsx-js-style · jsPDF · JSZip
demo/documents.html           نسخة ثابتة من صفحة الوثائق للتطوير والاختبار
```

### الاختبارات

المشروع مغطّى باختبارات تشغيل حقيقية (Node + jsdom) لا بفحص نصي:

| الحزمة | التغطية |
|---|---|
| `vat-test` | الأكواد، الأساس، الضرائب، الدائن، T2، T4، الإعفاء، CSV القديم/الجديد، BOM، `٪`، الإكسل |
| `integration` / `linesheet` | Excel + PDF + CSV + شيت البنود + التفقيط + الأعمدة الديناميكية |
| `tafqeet-test` | قواعد العدد والمعدود العربية حتى المليارات |
| `pdf-tafqeet-test` | يفكّ ترميز ملف PDF ويتأكد أن جملة التفقيط داخله فعلاً |
| `panel-test` | اللوحة والنوافذ وأزرار الصف في jsdom |
| `apitest` / `notify` / `popup` | دمج API والتنبيهات والنافذة |

### القيود المعروفة

- القراءة تعتمد على DOM البوابة؛ أي إعادة تصميم تحتاج تحديث `selectors.js` وحده.
- الأعمدة المأخوذة من API تحتاج التقاط استجابة البوابة؛ إن فشل الالتقاط تظهر فارغة مع تحذير.
- ترتيب أعمدة تقرير ض.ق.م مبني على الملفات التي تقبلها المنظومة فعلاً، وليس على مطبوعة رسمية — تحقّق بأول ملف.
- مبالغ CSV تُقرَّب لأعداد صحيحة (شرط البوابة)، فيمكن أن يختلف السطر عن فاتورته بأقل من جنيه.
- عمود «رقم الملف الضريبي» يبقى فارغاً: مستند ETA لا يحمله.

---

## 🇬🇧 English

### What it is

A Chrome extension that reads the **Egyptian Tax Authority e-invoicing portal**
(`invoicing.eta.gov.eg`) and turns what is on screen into files an accountant can
actually use: a corporate-looking Excel report, a correct Arabic PDF, a CSV, and a
**VAT return file** in the exact layout each filing platform expects — sales or
purchases, old or new.

> **Read-only.** It never submits an invoice, never writes to the portal, and never
> contacts a server. Everything happens inside your browser.

### Features

| Feature | Detail |
|---|---|
| **Accurate scraping** | Reads the real Fluent UI DetailsList *and* a legacy `<table>` with identical output, matching the portal's own column keys (`data-automation-key`) so hidden or reordered columns cannot shift data |
| **34 columns** | Serial, detail link, electronic & internal IDs, dates/times, type, currency & rate, sales, discount (+ %), net, total incl. tax, VAT amount & rate, withholding discount (+ %), extra discount, order references, both parties with addresses and tax IDs, status, portfolio |
| **Dynamic tax columns** | One column per tax type that actually occurs (T1…T20) with its official label — a document without that tax keeps an **empty** cell, never a zero |
| **Item-lines sheet** | One row per invoice line: item code, internal code, description, unit, quantity, price, sales, net, VAT, discounts, total, parties, order reference — up to **1,000 lines** per document (the portal's maximum) |
| **Accounting-grade Excel** | Three-line title block, KPI strip (count · sales · discount · VAT · total), dark frozen header with AutoFilter, accounting number format `#,##0.00;(#,##0.00);"-"`, single rule above the totals and a double rule below, print margins, RTL |
| **Tafqeet (amount in words)** | A line under the totals spells the grand total out: «فقط وقدره … جنيهاً مصرياً … لا غير» — with correct Arabic number/noun agreement (جنيه · جنيهان · جنيهات · جنيهاً) |
| **Correct Arabic PDF** | A4 landscape, letter shaping + bidi with the Amiri font, colour-coded statuses, totals row, tafqeet line, page numbers |
| **VAT return** | Upload-ready file for both platforms — details below |
| **Official PDF** | A per-row button that downloads the portal's own document (stamp and QR), and a panel card that packs everything in scope into one ZIP |
| **Derived statuses** | «صحيحة ملغية» (cancel requested) and «صحيحة مطلوب ردها» (reject requested) from `cancelRequestDate` / `rejectRequestDate`, while never relabelling a cancelled or rejected document |
| **All pages** | Automatic paging up to 500 pages with a progress bar and a real Cancel button, and a rewind to page 1 before every export |
| **Speed** | In-memory scrape cache (a second export is instant) plus a detail cache; **Refresh** clears them |
| **Filters** | Date range with presets (this/last month, quarter, year, last 30 days), amount range, status — all remembered |
| **Arabic/English + dark mode** | Fully bilingual UI and a dark theme |

### VAT return — the two platforms

| | Old platform | New platform |
|---|---|---|
| Columns | 22 | **24** |
| Header rows | One (Arabic) | **Two**: Arabic + English codes (`DOC_TYP_S`, `TAX_TYP`, `TAMMOUNT`, `DISC` …) |
| Discount | — | **A `DISC` column** |
| Date | `dd/mm/yyyy` | `dd.mm.yyyy` |
| Amounts | 2 decimals | Whole numbers |
| Invoice number | Short internal number | Internal number |
| National ID | Optional | **Mandatory** — auto-filled with 14 zeros when absent, and the count is reported |

What the report derives automatically: one row per line/tax (or one aggregated row per
tax type in *summary* mode), the document type (invoice/debit/credit/final consumer/foreign),
the tax type, the schedule-goods type, the product type and the declaration type; it
excludes cancelled, invalid and cancel-requested documents (reporting how many), then
emits a portal-compliant CSV (digits-only invoice number, no negatives, `%` → `٪` for the
new platform, UTF-8 BOM, CRLF) or an editable Excel copy with a **code-legend sheet**.

### Install

**From the release**

1. Download `egypt-eta-expert-v1.4.0.zip` from **Releases** and unzip it.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the unzipped folder.

**From source**

```bash
git clone https://github.com/MohammedDev69/egypt-eta-expert.git
# chrome://extensions → Developer mode → Load unpacked → pick the project folder
```

### Usage

1. Sign in to the ETA portal and open **Documents** or **Receipts**.
2. The **ETA Expert** panel appears on the right.
3. Pick columns (or load a saved template), set filters and scope.
4. Press **Excel**, **PDF**, **CSV** — or **Official PDF** to download the portal's own files.
5. For the VAT return: the **تقرير ض.ق.م** card → choose (sales/purchases), (new/old), (CSV/Excel) → **Generate**.

> The first VAT report fetches every invoice's details once (progress bar); after that
> every export is instant. Try the first file on **two invoices** before filing a whole month.

### Privacy & permissions

| Permission | Why |
|---|---|
| `storage` | Keep your preferences (columns, filters, language, theme) locally |
| `downloads` | Save the files you generate |
| Host access | `invoicing.eta.gov.eg` only — nothing else |

No tracking, no analytics, no cloud, no subscription, no data leaves the browser.

### Project layout

```
manifest.json                 Extension manifest (MV3)
src/
  content/
    api-capture-page.js       (MAIN world) hooks the portal's API + bridges details/PDF
    api-capture.js            Merges API data into rows, taxes, derived statuses
    scraper.js                Reads the grid (Fluent + table) and cleans values
    pagination.js             Page navigation and cancellation
    selectors.js              Every portal selector in one maintenance file
    grid-actions.js           The per-row official-PDF button
    ui-injector.js            Panel, dialogs, theme
    content.js                Orchestrator: export, cache, messaging
  export/
    excel.js                  Accounting workbook builder
    pdf.js                    Arabic PDF report
    vat.js                    VAT return (both platforms, CSV + XLSX)
    tafqeet.js                Amount in words
    taxes.js                  ETA tax codes T1…T20
    arabic.js                 Arabic shaping + bidi for jsPDF
    exporter.js               Export entry point and downloads
    filename.js               Filename generation
  utils/                      i18n + storage
  popup/                      Toolbar popup (status and settings)
assets/
  fonts/                      Amiri (OFL) — full Arabic coverage
  icons/                      Extension icons
  libs/                       xlsx-js-style · jsPDF · JSZip
demo/documents.html           Static mock of the documents page for development
```

### Tests

Behaviour is verified by real runs (Node + jsdom), not by grepping strings:

| Suite | Covers |
|---|---|
| `vat-test` | Code mapping, base, taxes, credit notes, T2, T4, exemptions, old/new CSV, BOM, `٪`, Excel |
| `integration` / `linesheet` | Excel + PDF + CSV + item-lines sheet + tafqeet + dynamic tax columns |
| `tafqeet-test` | Arabic number grammar up to billions |
| `pdf-tafqeet-test` | Decodes the generated PDF and proves the tafqeet sentence is really inside it |
| `panel-test` | Panel, dialogs and row buttons in jsdom |
| `apitest` / `notify` / `popup` | API merging, notifications, popup |

### Known limits

- Scraping depends on the portal's DOM; a redesign only needs `selectors.js` updated.
- API-derived columns require the portal's own response to be captured; if it is not,
  those cells stay empty and the export warns you.
- The VAT column order is reverse-engineered from files the platforms accept, not from a
  published template — verify with your first file.
- CSV amounts are rounded to whole numbers (the portals require it), so a line may differ
  from its invoice by less than one pound.
- The old platform's *tax file number* column stays empty: the ETA document does not carry it.

---

## Credits

Bundled third-party libraries keep their own licences (see the files in `assets/`):

- **Amiri** — SIL Open Font License 1.1 (`assets/fonts/OFL.txt`)
- **xlsx-js-style** — Apache-2.0 (`assets/libs/xlsx-LICENSE.txt`)
- **jsPDF** — MIT
- **JSZip** — MIT / GPLv3

## License

© 2026 Mohamed Nasr. All rights reserved.

---

<p align="center"><sub>Built for Egyptian accountants · صُنع للمحاسبين المصريين</sub></p>
