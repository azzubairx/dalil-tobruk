# دليل طبرق

دليل محلي لمدينة طبرق، باسم رئيسي هو **دليل طبرق**. القسم النشط حاليًا هو **دليل صيدليات طبرق**، وبقية الأقسام (العيادات، المحلات، المقاهي والمطاعم، الخدمات) تظهر بعبارة «ستتوفر قريبًا...».

الموقع ثابت بالكامل (HTML وCSS وJavaScript خام) وينشر على GitHub Pages، بينما تُحفظ تقييمات الزوار والاقتراحات وبلاغات البيانات وتعديلات المشرفين في Supabase.

- الصفحة الرئيسية: https://azzubair.ly/dalil-tobruk/
- دليل الصيدليات: https://azzubair.ly/dalil-tobruk/pharmacies/
- لوحة الإدارة: https://azzubair.ly/dalil-tobruk/admin/ (لحسابات المشرفين المصرّح لها فقط)

## التشغيل المحلي

```bash
npm run serve
```

ثم افتح `http://localhost:4173/` للصفحة الرئيسية، و`http://localhost:4173/pharmacies/` لدليل الصيدليات، و`http://localhost:4173/admin/` للوحة الإدارة. لا يحتاج العرض المحلي إلى بناء أو تثبيت حزم.

## البيانات

`scripts/build_dataset.py` يبني البيانات الحتمية من المصادر المحفوظة في `scripts/sources/`:

- `data/pharmacies.json`: القائمة النشطة (157 صيدلية).
- `data/archived-pharmacies.json`: الأرشيف (صيدليتان) مع سبب الأرشفة وتاريخه والأدلة.
- `data/pharmacies.csv` و`data/pharmacies.xlsx`: نسختان للتنزيل.
- `public/downloads/`: نسخ التنزيل المنشورة.
- `public/data/pharmacies.json`: النسخة التي يقرأها الموقع.
- `SOURCES.md`: المصادر والاستبعادات والأرشيف.
- `scripts/build_dataset.py`: يحمل كل سجل تاريخ تحقق خاصًا به (`verified_on`) من أحدث مصدر مسجل له، ورابط اتجاهات (`directions_url`) مبنيًا على إحداثياته أو على اسمه وعنوانه.
- `scripts/build_dataset.py`: يحدّث أيضًا القيم الثابتة داخل `public/index.html` و`public/pharmacies/index.html` عند البناء، وهي عدّادات البيانات وتواريخ آخر تحقق، حتى لا تبقى الأرقام القديمة في HTML.

لإعادة البناء:

```bash
npm run build:data
```

### التغطية الحالية

| البند | العدد |
|---|---:|
| صيدليات نشطة في الدليل | 157 |
| لها رقم تواصل منشور | 83 |
| أرقام جوال قابلة تقنيًا لواتساب | 83 |
| صفحات فيسبوك موثّقة | 79 |
| لها تقييم على جوجل | 94 |
| من أدلة فيسبوك دون Google Maps | 7 |
| من صفحات فيسبوك دون Google Maps | 7 |
| سجلات مؤرشفة | 2 |

### سياسة الأرشيف

تُنقل الصيدلية إلى `data/archived-pharmacies.json` إذا مضى على آخر نشاط موثق لها على وسائل التواصل أكثر من سنتين أو لم تعد صفحتها متاحة. السجلات المؤرشفة حاليًا: `Durban Pharmacy`، `صيدلية جواهر`. ولا تظهر هذه السجلات في القائمة النشطة ولا في ملفات التنزيل. أُعيدت صيدلية دنيا الصحة إلى القائمة النشطة بعد ظهور صفحة فيسبوك حالية لها.

### الإثراء من المصادر العامة

أُضيفت أرقام وعناوين من منشورات وصفحات فيسبوك عامة إلى عدة صيدليات، واستُبدلت أرقام قديمة ظهرت في Google Maps بأرقام أحدث من الصفحات الرسمية، وأُضيفت صيدلية الوتين من منشور فيسبوك. وفي 25 ديسمبر 2026 روجعت صفحات فيسبوك العامة التي ظهرت في بحث فيسبوك، فأُضيفت بياناتها إلى 43 سجلًا وأُضيفت سجلات جديدة من صفحات فيسبوك. التفاصيل في `SOURCES.md`.

## تقييمات الزوار والاقتراحات والبلاغات

- التقييم رقمي فقط: أربعة معايير من 1 إلى 5 (السعر المناسب، حسن التعامل، توفر الأدوية، سهولة الوصول إلى الموقع)، بلا تعليقات ولا نصوص.
- لكل زائر تقييم واحد لكل صيدلية يمكن تعديله لاحقًا، ويُحفظ في جدول `pharmacy_ratings`.
- يظهر المتوسط الذي يقل عدد تقييماته عن 3 بوصفه «متوسط مبدئي» مع تنبيه أن العدد قليل، حتى لا تُقرأ التقييمات الأولى كحكم نهائي.
- يمكن للزائر اقتراح صيدلية غير موجودة في الدليل من نافذة «اقترح صيدلية»، وتُحفظ في جدول `pharmacy_suggestions` للمراجعة.
- يمكن للزائر الإبلاغ عن بيانات خاطئة من بطاقة أي صيدلية (هاتف، عنوان، اسم، إغلاق، أو سبب آخر) مع قيمة مقترحة وتفاصيل، وتُحفظ في جدول `pharmacy_reports`. الحد 10 بلاغات للزائر خلال 24 ساعة، والبلاغ المعلق المكرر لنفس الصيدلية والسبب خلال 24 ساعة لا يُنشئ صفًا جديدًا.
- تعرض بطاقة كل صيدلية تاريخ آخر تحقق (`verified_on`) ورابط «الاتجاهات»، ويُستبدل التاريخ بـ«آخر تحديث إداري» إذا وُجد تعديل من مشرف.
- تُجلب الإحصاءات المجمعة فقط عبر دوال RPC، ولا تُقرأ الجداول مباشرة من المتصفح.
- الواجهة لا تعرض أي شروحات عن وسائل الحماية أو الحدود الداخلية أو تفاصيل الخصوصية التقنية.

### Supabase

- المشروع: `ynqdaprdkrrmkcmjodck` (منظمة `azzubairx's Org`).
- تسجيل الدخول المجهول (Anonymous sign-ins) مفعّل.
- الترحيلان:
  - `supabase/migrations/20261223000000_ratings_and_suggestions.sql` (مطبّق).
  - `supabase/migrations/20261225000000_reports_admin_overrides.sql` (مطبّق، بلاغات البيانات وصلاحيات المشرفين والتعديلات على الصيدليات).
- الجداول: `pharmacy_ratings` و`pharmacy_suggestions` و`pharmacy_reports` و`pharmacy_admins` و`pharmacy_overrides`، مع تفعيل RLS وسحب الصلاحيات المباشرة عن المتصفح.
- الدوال المتاحة للمستخدمين المصادقين (بما فيهم جلسات الزوار المجهولة):
  - `get_pharmacy_rating_stats()`
  - `get_my_pharmacy_ratings()`
  - `submit_pharmacy_rating(p_pharmacy_id, p_price, p_treatment, p_availability, p_location)`
  - `submit_pharmacy_suggestion(p_name, p_area, p_address, p_phone, p_notes)`
  - `submit_pharmacy_report(p_pharmacy_id, p_reason, p_details, p_suggested_value)`
  - `get_pharmacy_overrides()`
- دوال الإدارة (تتحقق أولًا من وجود المستخدم في `pharmacy_admins` وترفض غير المشرفين برمز `admin_required`):
  - `admin_list_reports(p_status)` و`admin_update_report(p_report_id, p_status, p_admin_note)`
  - `admin_list_suggestions(p_status)` و`admin_update_suggestion(p_suggestion_id, p_status, p_admin_note)`
  - `admin_list_overrides()`
  - `admin_upsert_pharmacy_override(p_pharmacy_id, p_patch, p_hidden)`
  - `admin_revert_pharmacy_override(p_pharmacy_id)`
- لوحة الإدارة في `public/admin/`:
  - تسجيل الدخول بالبريد وكلمة المرور عبر Supabase Auth، ولا يوجد نموذج تسجيل حساب في الموقع.
  - أقسام: البلاغات، الاقتراحات، تعديل الصيدليات، مع عدّادات للمعلّق والتعديلات النشطة.
  - تُحفظ التعديلات في `pharmacy_overrides` كفرق (patch) عن البيانات الأساسية، ثم يدمجها `public/app.js` مع `data/pharmacies.json` عند التشغيل. الحقول المسموحة: `name`, `aliases`, `area`, `address`, `lat`, `lng`, `phones`, `facebook`, `website`, `maps_url`, `google_rating`, `google_reviews`, `notes`، إضافة إلى `hidden` لإخفاء الصيدلية من القائمة والخريطة والإحصاءات.
  - الحقول التي لا تختلف عن البيانات الأساسية لا تُرسل في التعديل، وإزالة التعديل تعيد القيم الأساسية. تعديل سجل قائم فقط متاح حاليًا؛ إضافة صيدلية جديدة تمر عبر الاقتراحات وملف البيانات.
- تهيئة أول مشرف (تُنفذ من محرر SQL في لوحة Supabase بعد إنشاء مستخدم بالبريد وكلمة المرور من قسم Authentication، ولا تُحفظ كلمة المرور في المستودع):

```sql
insert into public.pharmacy_admins (user_id)
select id from auth.users where email = 'admin@example.com'
on conflict (user_id) do nothing;
```

- المتصفح يستخدم المفتاح العام `sb_publishable_...` فقط. لا تُحفظ كلمة مرور قاعدة البيانات أو مفتاح `service_role` في المستودع.

## بنية المشروع

```text
public/
  index.html              الصفحة الرئيسية: دليل طبرق والأقسام
  hub.js                  تحديث أرقام الصفحة الرئيسية من ملف البيانات
  pharmacies/index.html   دليل صيدليات طبرق والتقييم والاقتراح والبلاغ
  app.js                  البحث والخريطة والتقييمات والاقتراحات والبلاغات ودمج تعديلات المشرفين عبر Supabase
  styles.css              التصميم RTL
  admin/index.html        لوحة إدارة البيانات
  admin/admin.js          تسجيل دخول المشرفين والمراجعة والمحرر عبر Supabase RPC
  admin/admin.css         تنسيقات لوحة الإدارة
  vendor/supabase.js      مكتبة Supabase JS (UMD) مع الترخيص
  data/pharmacies.json    نسخة البيانات المنشورة
  downloads/              Excel وCSV
  icons/ وfavicon.svg     الهوية البصرية
  og.png                  صورة المشاركة 1200×630
  404.html                صفحة الخطأ
data/                     البيانات المصدرية والنسخ للتنزيل
scripts/build_dataset.py  بناء البيانات والتحقق من النسخ
scripts/sources/          المصادر المحفوظة
supabase/migrations/      ترحيل قاعدة البيانات
art/                      مصادر الشعار وصورة المشاركة
tests/                    اختبارات البيانات والواجهة الثابتة
legacy/                   خادم Node وSQLite السابق (غير منشور)
.github/workflows/        نشر GitHub Pages
```

## الاختبارات

```bash
npm test
```

تتحقق الاختبارات من سلامة البيانات النشطة والأرشيف، وتطابق النسخ المنشورة، ووجود صفحة دليل طبرق وأقسام «ستتوفر قريبًا...»، وخلو الواجهة من نصوص المنهجية والخصوصية التقنية، واستخدام دوال Supabase، وسلامة الأصول الجديدة.

## النشر

- المستودع: `azzubairx/dalil-tobruk`.
- العنوان المنشور: `https://azzubair.ly/dalil-tobruk/` (نطاق `azzubair.ly` المربوط بحساب GitHub Pages؛ وروابط `azzubairx.github.io/dalil-tobruk/` تحوّل إليه تلقائيًا).
- النشر تلقائي عبر `.github/workflows/pages.yml` من مجلد `public/` عند كل دفع إلى `main`.
- جميع مسارات الأصول داخل الصفحات نسبية لتعمل تحت مسار GitHub Pages الفرعي `/dalil-tobruk/`.
- صفحة `404.html` تستخدم `<base href="/dalil-tobruk/">`؛ إذا رُبط نطاق مستقل بجذر الموقع لاحقًا فيجب تحديث هذا السطر.

## الهوية

الشعار الجديد علامة موقع (دبوس خريطة) بداخلها كبسولة دواء مائلة بلونين، بلا أي شكل صليب أو علامة زائد. الخطوط المعتمدة هي Thmanyah Sans وThmanyah Serif Display.

مشروع مستقل من [azzubair.ly](https://azzubair.ly).
