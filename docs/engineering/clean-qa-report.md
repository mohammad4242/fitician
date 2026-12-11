# گزارش مهندسی شاخهٔ clean

## نقطهٔ شروع و اعتبارسنجی Carbon

کار از `bc66f573` روی Worktree اختصاصی `fitician-clean-worktree` آغاز شد. کامیت `1ef56a6f` و
کامیت Timezone و Queue Metrics مستقل بررسی شدند. Worktree اصلی روی `main` در
`5dcb69f7` بود. گزارش محلی Carbon با نام `fitician_hanover.md` در همان مسیر حفظ شد.

Core پس از Build و Typecheck هیچ خروجی تستی در `dist` نداشت و همهٔ مسیرهای Export معتبر بودند.
هر ۴۴۷ تست Ops دوباره اجرا شد. فایل‌های Compose واقعی دست‌نخورده ماندند و تست‌ها اکنون در
دایرکتوری موقت خودشان فایل تنظیمات می‌سازند. تست‌های ساعت ایران و UTC، مسیرهای مشاهدهٔ
پیشرفت و سه کوئری تجمیعی صف دوباره اجرا شدند. با یک تست بازیابی، تغییر وضعیت
`fitician_queue_metrics_available` از ۰ به ۱ پس از رفع خطای دیتابیس تأیید شد.

ممیزی اولیهٔ این ادامه‌کار ۶۰ خطای MyPy، ۱۳۰ خطای Ruff و سه هشدار React Hooks را ثبت کرد.
فایل رجیستری SEO در خروجی قبلی ۹۶۱٬۹۴۸ بایت بود.

## معماری و قراردادها

- Nutrition با هشت ماژول مسئولیت‌محور در `backend/app/nutrition/routers/` کار می‌کند.
  اسمبلی مرکزی، ترتیب و نام ۱۱۰ مسیر را حفظ می‌کند. نقاط سازگاری برای
  Cache، Rate Limit و پژوهش قیمت حفظ شده‌اند.
- Program Conversations لایه‌های HTTP، Schema و Service جدا دارد. هر چهار مسیر به همان
  ترتیب ثبت می‌شوند. نام کامپوننت OpenAPI درخواست پیام در لایهٔ HTTP حفظ شد.
- پاسخ‌های خام ناسازگار Nutrition در مرز HTTP با مدل‌های موجود Pydantic اعتبارسنجی
  می‌شوند. فیلدهای قدیمی Profile همچنان در OpenAPI به‌عنوان deprecated علامت دارند.
  خواندن داخلی این فیلدها هنگام پردازش درخواست دیگر هشدار تکراری تولید نمی‌کند.
- برای Cycle Body Progress، خروجی قراردادی ۱٫۰ حتی با ورودی تحلیل ۴٫۰ آزمایش شد.
  زمان نگه‌داری فایل‌ها بر مبنای UTC و تاریخ آغاز پیش‌فرض مکمل بر مبنای تقویم عضو است.

## دیتابیس، کارایی و امنیت

- Migration محلی `20261210_190` هجده ایندکس دارای ستون پیشرو اضافه کرد. ارتقا،
  Downgrade و تطابق متادیتا آزمایش شدند. چهار تست تاریخی ۱۶۶ تا ۱۶۹ موفق شدند.
  ۵۶ کلید خارجی خارج از فهرست اولویت‌دار فعلی ایندکس پیشرو ندارند.
- چرخهٔ جدول‌های Nutrition در ترتیب DDL مدل با علامت `use_alter` روی FK موجود
  `selected_plan_id` رفع شد. قید PostgreSQL و رفتار `ON DELETE SET NULL` حفظ شدند.
- Query Budget برای شش چرخهٔ یادآوری پنج دستور SQL، برای تاریخچهٔ دارای شش مربی چهار
  دستور، برای منشأ برنامه یک دستور و برای خواندن چهار غذای کاتالوگ یک دستور ثبت کرد.
  بازبینی پزشک و گفت‌وگو، زنجیرهٔ مرتبط را در حافظه پیمایش می‌کنند.
- انتخاب بستهٔ تغذیه، Origin مرورگر را برای نشست مبتنی بر Cookie بررسی می‌کند و
  Bearer معتبر را می‌پذیرد. تست قرارداد، مسیرهای Admin و محافظ Origin عملیات
  احرازشده را از OpenAPI و گراف وابستگی کنترل می‌کند. تست Runtime پاسخ‌های ۴۰۱، ۴۰۳
  و محدودهٔ مالکیت را هم بررسی می‌کند. اسکن AST الگوهای Python مورد درخواست را بررسی می‌کند.
- وابستگی‌ها تغییر نکردند. بستهٔ `requests` و بایگانی‌های Patchشدهٔ `vendor/` حفظ شدند.

## Web و Mobile

- Shell اعضا فقط متادیتای مورد نیازش را بارگذاری می‌کند و مسیرهای اعضا
  `noindex, follow` دارند. سه صفحهٔ NotFound، Conversation و Notifications به‌صورت
  Lazy بارگذاری می‌شوند. رجیستری عمومی از وابستگی استاتیک Shell و از Precache خارج است.
- بخش‌های مستقل مقایسهٔ تغذیه، نظارت پزشک، جلسات تمرین و Timeline از صفحات اصلی
  جدا شدند. صفحهٔ تغذیه از ۲۳۱۲ خط به ۱۳۰۵ خط و صفحهٔ تمرین از ۱۹۷۹ خط به ۱۵۲۰ خط رسیدند. سه هشدار Hooks برطرف شد. به‌روزرسانی پروفایل در خطا وضعیت قبلی را حفظ
  می‌کند و نتایج قدیمی عملیات ورود و خروج در State اعمال نمی‌شوند.
- Mobile وضعیت حذف برنامه را از Mutation می‌گیرد و به‌روزرسانی محلی آن پس از
  Unmount را متوقف می‌کند. کش محیط Jest تایمر پنج‌دقیقه‌ای ندارد. هر ۴۷۶ تست Jest
  در حدود ۴۵ ثانیه اجرا شد و خروج بدون پیام تایمر باز تأیید شد.

## نتایج اجراهای تأییدشده

| بخش | نتیجه |
| --- | --- |
| Backend static | MyPy در ۵۴۳ فایل بدون خطا. Ruff Check و Format Check موفق در ۱۰۷۱ فایل. |
| Backend focused | ۵۲ تست قرارداد و دیتابیس، ۵۱ تست امنیت و Timezone، ۱۹ تست Trace و Observability و بنچمارک، و ۷ تست Cycle Progress موفق. |
| Core | ۱۶۹ تست موفق. Build و Typecheck بخش اصلی و تست‌ها موفق. |
| API Contract | OpenAPI و TypeScript تولیدشده بایت‌به‌بایت برابر با فایل‌های ثبت‌شده. تست بازتولید قرارداد موفق. |
| Agent Service | ۳۱۴ تست موفق. Ruff، Format، MyPy و Docker Build محلی موفق. |
| Frontend | ۱۴۷۵ تست Vitest و ۶۳ تست Playwright موفق. Lint، TypeScript، Vite، SSR و Prerender موفق. |
| PWA | ۳۵۱ صفحهٔ عمومی Prerender شدند و Precache نهایی ۱۸۴ ورودی دارد. رجیستری عمومی ۹۵۹٬۴۶۹ بایتی در Manifest وابستگی‌های اولیهٔ اپ اعضا یا در `sw.js` دیده نمی‌شود. |
| Mobile | ۷۲۳ تست Vitest، ۴۷۶ تست Jest، ۹۳ تست Foundation و هر ۹ Validator موفق. Typecheck موفق. |
| Android | Expo Prebuild و `assembleDebug` موفق. APK امضاشدهٔ `arm64-v8a` در مسیر `mobile/android/app/build/outputs/apk/debug/app-debug.apk`، با حجم ۱۴۵٬۱۰۳٬۵۰۴ بایت. `apksigner verify` امضای v2 را تأیید کرد. |
| Dependency audit | ۳۰ مورد Moderate، هیچ مورد High یا Critical در خروجی Audit موبایل. |
| Ops | ۴۴۷ تست و ۲۶۲ Subtest موفق. Secret Scan مسیرهای ثبت‌شده موفق. |

## چهار شارد کامل Backend

| شارد | تست موفق | Skip | خطا یا شکست |
| --- | ---: | ---: | ---: |
| ۱ | ۱۲۵۵ | ۱ | ۰ |
| ۲ | ۱۲۵۴ | ۲ | ۰ |
| ۳ | ۱۲۵۳ | ۲ | ۰ |
| ۴ | ۱۲۵۵ | ۰ | ۰ |
| **کل** | **۵۰۱۷** | **۵** | **۰** |

پنج Skip از شرط‌های از قبل موجود می‌آیند. دو مورد تصویر Docker تستِ پین‌شده،
یک مورد خروجی تولیدشدهٔ بنچمارک ۱۰۰۰ پروفایل، یک مورد اجرای اختیاری Zen Live و
یک مورد Codex CLI پین‌شده را می‌خواهند.

در اولین اجراهای کامل، مسیر ناقص ثبت‌شده در Trace تغذیه و نبود Timezone در Fixture
بنچمارک قدیمی با تست‌های مربوطه برطرف شدند. اجرای شارد دوم با نام جایگزین دیتابیس به
آزمون Migration برخورد که به‌صراحت `fitician_test` می‌خواهد. شارد با نام صحیح در
کانتینر ایزوله دوباره اجرا شد. Timeout اتصال PostgreSQL در Setup یکی از تست‌های
بالینی حین ساخت Native هم جداگانه و سپس در اجرای کامل شارد اول بدون شکست بازآزمایی شد.

## APK

برای Build از JDK 21 و SDK نصب‌شده و الگوی SOCKS گزارش Carbon استفاده شد. Gradle
در حالت آنلاین، با معماری `arm64-v8a` و پس از دریافت وابستگی‌ها بستهٔ Debug را تولید کرد.
`assembleDebug` پس از ۱ ساعت و ۱۷ دقیقه و ۵ ثانیه موفق شد.

```text
SHA-256  3c39177981708e318faa5cba53f579eb53718664c1abafeddc7e88ab20cf8cac
```

## ملاحظات اجرا

بعضی پیام‌های شخص ثالث همچنان در خروجی دیده می‌شوند. از جمله هشدار Starlette
برای `httpx` در TestClient، پیام‌های `act()` در تست‌های بومی، هشدارهای Gradle و وابستگی‌های Expo، و هشدار اندازهٔ رجیستری عمومی در Build. این رجیستری برای مسیرهای عمومی تولید می‌شود و در مسیر
لود اولیهٔ اعضا و Precache استفاده نمی‌شود.

در اجرای اولیهٔ اعتبارسنجی، متغیر نامعتبر `REDIS_URL` جای `REDIS_PORT` قرار گرفت و
Probe خواندنی Redis به تنظیم پیش‌فرض برگشت. چک‌های مربوطه دوباره با پورت ۱۶۳۷۹
و رمز کانتینر اختصاصی اجرا شدند. اتصال PostgreSQL برای Migration و تست به پورت
۱۵۴۳۲ محدود بود.

کد فرمت‌شده و تفکیک روترها، Migration و تست‌ها، اصلاحات Web و Mobile و راهنمای
مهندسی در کامیت‌های محلی `clean` ثبت شدند. Worktree اصلی برای تطبیق شاخه و وضعیت
فقط خوانده شد.


## کامیت‌های پیاده‌سازی

- `11cf18f5` fix(qa): isolate compose fixtures and report recovered queue metrics
- `dade0859` style(agent): apply Ruff formatting
- `66b5e91c` refactor(backend): separate nutrition and conversation routes and resolve static checks
- `d4c009aa` perf(database): index workflow foreign keys and batch plan and reminder reads
- `63b9039d` refactor(web): isolate public SEO and simplify member plan state
- `c9bf36f2` fix(mobile): clear test query timers and guard deletion callbacks
- `0dbfcb4c` docs(engineering): document architecture and verification workflow
- `677645f4` fix(security): require trusted cookie origin for nutrition plan selection
- `b23ae6c3` fix(nutrition): use member calendar for supplement start dates
- `a9947eb5` refactor(web): extract nutrition comparison and workout timeline views
- `380675a0` test(progress): preserve the cycle comparison schema for v4 analyses
- `0dc54323` fix(backend): preserve nutrition trace labels and benchmark time context


تغییرهای پیاده‌سازی و گزارش در کامیت‌های محلی شاخهٔ `clean` هستند.
