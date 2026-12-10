# ممیزی نهایی آمادگی انتشار سیستم Debug Agent فیتیشن (Production Readiness Audit)

**تاریخ ممیزی (UTC):** `2026-11-26T07:18Z` (۲۶ نوامبر ۲۰۲۶ / ۵ آذر ۱۴۰۵)  
**دامنهٔ ممیزی:** مخزن `mohammad4242/fitician`، workflowهای GitHub Actions، و بررسی **فقط‌خواندنی** سرور مدیریت/ایجنت آلمان (`fastcreate-560543` / `100.108.24.126`)  
**قید ممیزی:** هیچ تغییری در سرور ایران، سرور آلمان، تنظیمات، کانتینرها، دیتابیس، Secretها یا شاخه‌های GitHub (`merge` / `commit` / `push` / `deploy`) انجام نشد.

---

## ۱. خلاصهٔ اجرایی (Executive Summary)

با وجود اینکه **PR #41** و **PR #45** هر دو با موفقیت در `origin/main` (`afb0c155`) ادغام شده‌اند، تمام تست‌های **CI روی `main`** (از جمله `Required CI` و `Controlled debug validation`) سبز هستند، و با اقدامات بهینه‌سازی دیسک در سرور آلمان فضای آزاد دیسک به **`4.78 GiB`** (`5,134,663,680 B`) و حافظهٔ قابل‌استفاده به **`1.43 GiB` RAM + `1.00 GiB` Swap** رسیده است، **استقرار کامل سیستم Debug Agent در وضعیت فعلی آمادهٔ اجرا نیست**.

**تصمیم نهایی ممیزی: `NO-GO`**

چهار مانع عینی و اثبات‌شده (به‌تفصیل در بخش ۱۰) مانع صدور `GO` در لحظهٔ فعلی هستند:
1. **بهینه‌سازی‌های حیاتی دیسک و Broker سبک (`perf/infrastructure-disk-optimization` / `614b1483`) هنوز در `main` ادغام و در CI منتشر نشده‌اند**: انتشار مستقیم `origin/main` (`afb0c155`) همچنان ایمیج حجیم `2.78 GiB` ایجنت (`1,175.6 MB` دانلود فشرده با لایهٔ اضافهٔ `chown`) و ایمیج تک‌تارگت `~617 MiB` را می‌کشد که روی دیسک `20 GiB` آلمان، پس از `agent` حدود **`~0.97 GiB`** آزاد باقی می‌گذارد و فوراً به guard سه‌گیگابایتی مرحلهٔ Broker/Runtime برخورد می‌کند.
2. **سرویس Broker هنوز روی آلمان مستقر و Enroll نشده است و فایل احراز `worker.json` وجود ندارد**: کانتینر `automation` در سرور آلمان وجود ندارد؛ در مسیر `/opt/fitician-debug-runtime/automation-private/` فقط `github.json` هست و `worker.json` مفقود است، بنابراین `verify_automation_configuration()` قبل از rollout خطای `runtime_automation_configuration_required` می‌دهد. کانتینر `connector` هم روی نسخهٔ قدیمی `4a70812f` (`awaiting_enrollment`) است و `agent-service` روی نسخهٔ `0d5e6fbd` با `agy 1.1.22` (به جای `1.5.14`) کار می‌کند.
3. **وابستگی ذاتی Debug Agent کامل به سمت ایران در حالی که ایران نباید دستکاری شود**: کُدهای Admin Panel Debugging، جدول‌ها و مهاجرت‌های دیتابیس (`176..187`)، هماهنگ‌کنندهٔ Agent/Broker، همگام‌سازی Sentry و مسیر ثبت/ارتباط `worker.json` روی **بک‌اند و فرانت‌اند ایران** قرار دارند. CD خودکار غیرفعال است (`REGIONAL_AUTO_CD_ENABLED=false`) و از **۲۰ اکتبر ۲۰۲۶ (`7c03e50d`)** هیچ انتشاری روی ایران یا آلمان انجام نشده است (ایران هنوز روی schema `175` و کد قبل از PR #41 است).
4. **بازگشت‌پذیری پس از تغییر اسکیما (`Rollback after schema 176..187`) هنوز تست زنده نشده است (`NOT VERIFIED`)**: در مهاجرت‌های `177` و `182..187` عملیات `downgrade()` در صورت وجود دادهٔ جدید عمداً خطا می‌دهد و `deploy-regional.sh` در صورت شکست پس از تغییر schema، سرویس‌ها را متوقف و ریکاوری دستی از بکاپ رمزگذاری‌شده را الزامی می‌کند.

> نکتهٔ معماری: به‌روزرسانی **فقط `Agent Service`** به تنهایی (پس از merge کردن شاخهٔ بهینه‌سازی دیسک) بدون دستکاری ایران شدنی است و نسخهٔ `agy` را از `1.1.22` به `1.5.14` ارتقا می‌دهد؛ اما **فعال‌سازی کامل سیستم Debug Agent + Broker** تا زمان ادغام بهینه‌سازی‌ها، تأمین `worker.json` و استقرار هماهنگ API/اسکیما (`176..187`) در ایران **عملاً مسدود (`BLOCKED`)** است.

---

## ۲. وضعیت واقعی GitHub، شاخهٔ `main` و PRهای مرتبط

| مورد بررسی | نتیجه مشاهده‌شده | وضعیت |
|---|---|---|
| HEAD واقعی `origin/main` | `afb0c155c26e2668f39462a1fea335e13d719f73` | `PASS` |
| هم‌خوانی `main` محلی | شاخهٔ محلی `main` روی `db3493c9` عقب‌تر از `origin/main` است (شاخهٔ کاری فعلی: `perf/infrastructure-disk-optimization`) | `PASS` |
| PR #41 (`feat(diagnostics): add Sentry evidence and authorized agent repair`) | وضعیت `MERGED` در `2026-11-23T20:22:11Z`؛ سرشاخه `3148be76`، merge commit `bdbb29f5`؛ تمام کامیت‌های `origin/feat/regional-cicd` در `origin/main` حضور دارند (`4 0`) | `PASS` |
| PR #45 (`fix(web): block public pagination until hydration completes`) | وضعیت `MERGED` در `2026-11-23T21:34:06Z`؛ سرشاخه `cf2e5f06`، merge commit `afb0c155` | `PASS` |
| تمام چک‌های CI روی `origin/main` (`afb0c155`) | اجرای Push CI شماره `45270993381`: `Required CI`، `Backend tests`، `Agent complete suite`، `Controlled debug validation (backend/migrations/frontend/agent)`، `Production Compose and deployment checks`، `Build and publish immutable production images` همگی `success` (اجراهای زمان‌بندی‌شده `45372124607` و `45580457221` نیز `success`) | `PASS` |
| انطباق کدهای Debug Agent در `main` با آرتیفکت‌های منتشرشده `afb0c155` | مانیفست اجرای `45270993381` دقیقاً SHA `afb0c155` را به ایمیج‌های `agent`, `backend`, `frontend` و `debug_runtime` متصل کرده است | `PASS` |
| تغییر ادغام‌نشده و ضروری در شاخهٔ دیگر | شاخهٔ `perf/infrastructure-disk-optimization` (`614b1483`) دارای ۳ کامیت بهینه‌سازی (`02f69838`, `fe1fa9ab`, `614b1483`) جلوتر از `origin/main` است، **هنوز در `main` ادغام نشده** و هنوز روی GitHub Actions CI اجرا نشده (`[]`) | `FAIL` |
| وضعیت کاری محلی | تغییرات ذخیره‌نشده قبلی در `docs/agent-tailscale-operations.md` و `docs/iran-germany-architecture.md` دست‌نخورده حفظ شده‌اند | `PASS` |
| وضعیت Production در مقایسه با `origin/main` | آخرین اجرای غیر-`skipped` در `deploy-regional.yml` مربوط به `2026-10-20` (`7c03e50d` / اجرای `39402470708`) است؛ هیچ استقراری از کدهای PR #41/#45 به آلمان یا ایران ارسال نشده است | `FAIL` |

---

## ۳. اندازه‌گیری‌های زندهٔ زیرساخت تولید (سرور آلمان `fastcreate-560543`)

زمان اندازه‌گیری مستقیم از سرور: `2026-11-26T07:18:20Z` | سیستم‌عامل و کرنل: `Ubuntu 6.8.0-146-generic` | Uptime: `1d 20h 34m` (از boot `2026-11-24 10:44 UTC`) | Load Average: `0.01, 0.09, 0.09`.

| شاخص زیرساخت | مقدار گزارش‌شده در سوال | مقدار زندهٔ اندازه‌گیری‌شده | وضعیت |
|---|---|---|---|
| دیسک کل `/dev/vda1` (`ext4`) | `19.58 GiB` | `21,022,527,488 B` (`19.58 GiB`) | `PASS` |
| دیسک مصرف‌شده | ~`75%` | `14,797,496,320 B` (`13.78 GiB`, **`75%`**) | `PASS` |
| فضای آزاد قابل‌استفاده (`Avail`) | `4.78 GiB` | **`5,134,663,680 B`** (`4.78 GiB` / `4,896.80 MiB`) | `PASS` |
| حاشیه بالای guard استقرار `3 GiB` (`3,221,225,472 B`) | ~`1.78 GiB` | **`+1,913,438,208 B` (`+1.78 GiB`)** | `PASS` |
| Swap فعال (`/swapfile`) | `1 GiB` فعال | `1,073,737,728 B` (`1.00 GiB`) فعال، `93,380,608 B` (`89.05 MiB`) در حال استفاده | `PASS` |
| `vm.swappiness` و سیاست overcommit | `10` | `vm.swappiness = 10`، `vm.overcommit_memory = 0`، `vm.overcommit_ratio = 50` | `PASS` |
| `/etc/fstab` و سرویس `swapfile.swap` | اصلاح‌شده | تک‌سطر `/swapfile none swap sw 0 0`؛ `findmnt --verify` بدون خطا؛ `swapfile.swap` `active` | `PASS` |
| حجم Journal سیستم | `256 MiB` | `217.1M` با سقف فعال `SystemMaxUse=256M` و حفظ سابقه از `2026-11-11` | `PASS` |
| کانتینرهای فعال | ۴ کانتینر سالم | ۴ کانتینر در حال اجرا با `oom_killed=false` (بدون Broker و به‌همراه ۱ کانتینر QA متوقف از ۶ هفته پیش) | `PASS` (زیرساخت) / `FAIL` (فقدان Broker) |
| وضعیت `/healthz` سرویس Agent | HTTP 200 | `HTTP 200` (`{"status":"ok"}`) روی `127.0.0.1:9001` | `PASS` |
| زیرساخت ایران | دست‌نخورده | هیچ اتصال یا تغییری به ایران ارسال نشد (`Read-only Iran SSH diagnostics` در `45762968086`: `skipped`) | `PASS` |

---

## ۴. ظرفیت RAM، CPU، دیسک و Docker برای استقرار و هم‌زیستی سرویس‌ها

### الف) ظرفیت RAM، CPU و رفتار cgroup

- **حافظهٔ زندهٔ میزبان (`free -b`)**: `MemTotal = 2,063,572,992 B` (`1,967.98 MiB`)، `Used = 532,615,168 B` (`507.94 MiB`)، **`Available = 1,530,957,824 B` (`1,459.98 MiB`)**، `Buffers/Cache = 697,257,984 B`.
- **Swap و OOM تاریخی**: پس از کاهش Swap به `1 GiB`، نرخ paging در `sar -S` بین `05:40` تا `07:20 UTC` پایدار و حداکثر **`8.82%`** (`89–90 MiB`) بوده است؛ **هیچ رخداد OOM کرنل یا کانتینر (`oom_kill = 0`)** در سابقهٔ journal یا `memory.events` مشاهده نشد.

| کانتینر روی آلمان | مصرف فعلی cgroup | Peak ثبت‌شده | سقف RAM (`memory.max`) | Swap فعلی / Peak | سقف CPU | `memory.events max` |
|---|---|---|---|---|---|---|
| `fitician-agent-agent-service-1` | `407.28 MiB` (`427,065,344 B`) | **`448.00 MiB`** (`469,762,048 B`) | `448 MiB` | `34.67 MiB` / `34.67 MiB` | `0.40` | **`76`** (`oom=0`) |
| `fitician-debug-runtime-connector-1` | `26.84 MiB` (`28,147,712 B`) | `67.02 MiB` (`70,279,168 B`) | `512 MiB` | `17.64 MiB` / `17.74 MiB` | `0.25` | `0` |
| `fitician-sentry-egress-proxy-1` | `22.16 MiB` (`23,236,608 B`) | `39.84 MiB` (`41,771,008 B`) | `96 MiB` | `6.40 MiB` / `6.40 MiB` | `0.25` | `0` |
| `fitician-install-install-site-1` | `17.04 MiB` (`17,870,848 B`) | `57.22 MiB` (`60,002,304 B`) | `96 MiB` | `1.82 MiB` / `1.82 MiB` | `0.20` | `0` |
| *پیشنهادی `automation` (Broker)* | *مستقر نشده* | *—* | `192 MiB` | *پیش‌فرض cgroup 192 MiB* | `0.10` | *—* |

- **تحلیل هم‌زمانی Agent و Broker (`RAM` و `CPU`)**:
  - مجموع سقف رزروشدهٔ فعلی ۴ کانتینر برابر **`1,152 MiB`** و سقف CPU **`1.10`** است؛ با افزودن `automation` (Broker) مجموع سقف RAM کانتینرها به **`1,344 MiB`** و سقف CPU به **`1.20`** می‌رسد که درون بودجهٔ `deploy-debug-runtime.py` (`1344 + 384 = 1,728 MiB <= 1,968 MiB` و `1.20 <= 1.50 * 1 vCPU`) جا می‌گیرد (`PASS` از نظر بودجهٔ استاتیک).
  - **نکتهٔ مهم**: کانتینر `agent-service` همین الان هم به سقف `448 MiB` برخورد می‌کند (`max=76`، عمدتاً file cache) و اجرای هم‌زمان **Agent واقعی (`agy`/`codex`) + Broker + Connector** زیر بار واقعی در تولید آلمان هنوز اندازه‌گیری نشده است (`NOT VERIFIED`).

### ب) ظرفیت دیسک، فضای استخراج و نگهداری Rollback

- مصرف فعلی ذخیره‌سازی Docker/fitician در آلمان:
  - `/var/lib/containerd`: `7,052,165,120 B` (`6.57 GiB`)، `/var/lib/docker`: `3,633,569,792 B` (`3.38 GiB`)، `/opt/fitician-agent`: `1,002,016,768 B` (`955.60 MiB`)، `/opt/fitician-debug-runtime`: `415,637,504 B` (`396.38 MiB`).
  - `docker system df`: `7` ایمیج (`7.05 GB` گزارش‌شده؛ شاخه‌های `fitician-agent` شامل `0d5e6fbd` جاری، `72336db9` rollback و `bf182dd4` کانتینر متوقف QA با لایه‌های پایهٔ مشترک)، `4` volume (`1.001 GB`: `fitician_agent_auth_restore_20261013` برابر `666.81 MiB` و `fitician_agent_auth_qa_rehearsal_20261013` برابر `297.91 MiB`).
- **مقایسهٔ دقیق فضای استقرار برای دو حالت (با حفظ کامل ایمیج‌های Rollback):**
  1. **سناریوی فعلی `origin/main` (`afb0c155` بدون merge کردن `perf/infrastructure-disk-optimization`) — `FAIL`:**
     - ایمیج `mohammad4242/fitician-agent@sha256:64c730f5...` روی Docker Hub دارای **`18` لایه** و اندازهٔ فشردهٔ دانلود **`1,175,648,398 B` (`1,121.19 MiB`)** است (۱۷ لایه با ایمیج `0d5e6fbd` غیرمشترک‌اند) و نسخهٔ بازشدهٔ آن **`~2,784.21 MiB`** است. در نتیجه pull هم‌زمان آن روی دیسک (content + snapshot) حدود **`~3.81 GiB`** فضای جدید می‌گیرد و بکاپ بدون فیلتر HOME در `origin/main` نیز حدود **`~664 MiB`** فایل tar موقت می‌سازد. با **`4.78 GiB`** فضای آزاد فعلی، بعد از استقرار `agent` کمتر از `1 GiB` باقی می‌ماند و استقرار بعدی `debug_runtime` / `broker` به guard سه‌گیگابایتی برخورد می‌کند.
  2. **سناریوی پس از ادغام `perf/infrastructure-disk-optimization` (`614b1483`) — `PASS` (پیش‌بینی‌شده بر اساس build محلی واقعی):**
     - ایمیج بهینهٔ `fitician-agent`: **`527.93 MiB`** فشرده + **`1,344.00 MiB`** (`1,409,287,356 B`) بازشده (کل اثر جدید ~`1.83 GiB`).
     - آرشیو بکاپ HOME با فیلتر cache: **`48.54 MiB`** (به جای `664.14 MiB`).
     - هدف سبک **`broker`**: **`53.19 MiB`** فشرده (`image.tar.gz`) و **`132.89 MiB`** (`139,341,581 B`) بازشده؛ به‌همراه `--cleanup-archive` که بلافاصله بعد از `docker load` و تأیید digest، فایل `image.tar.gz` را پاک می‌کند.
     - توالی پیشنهادی با **`4.78 GiB`** فضای آزاد فعلی (`4.78 GiB > 3.00 GiB + 53.19 MiB` برای Broker، سپس `agent` حدود `1.83 GiB`) هر دو استقرار را **بدون حذف ایمیج‌های rollback** روی دیسک فعلی جا می‌دهد (~`2.8 GiB` فضای آزاد نهایی).

---

## ۵. نسخه‌های دقیق Agent و Debug Runtime (زنده در مقایسه با هدف)

| مؤلفه / باینری | وضعیت زندهٔ فعلی در سرور آلمان | وضعیت کد در `origin/main` (`afb0c155`) | وضعیت بهینه‌شده در `perf/` (`614b1483`) | وضعیت |
|---|---|---|---|---|
| کانتینر `fitician-agent-agent-service-1` | تگ `0d5e6fbd9baef8e538c84e9bedfe4b406a866ebe` (`sha256:8814051f...`, ۲۰ اکتبر) | تگ `afb0c155...` (`sha256:1f032300...` / `@sha256:64c730f5...`) | Dockerfile چندمرحله‌ای، اندازه `1,344 MiB` (`sha256:fa54e41d...`) | `FAIL` (در تولید قدیمی است) |
| **Antigravity CLI (`agy`)** | در PATH: **`1.1.22`** (فقط داخل `fitician-cache/.fitician-1.5.14-staging/bin/agy` نسخهٔ `1.5.14` هست، اما باینری فعال کانتینر `1.1.22` است) | پین‌شده در تصویر روی **`1.5.14`** + الزامی در `debug_policy.py` (`_VERSIONS[ANTIGRAVITY] = {"1.5.14"}`) | پین‌شده روی **`1.5.14`** + بدون کش Build | `FAIL` (تولید هنوز `1.1.22` است) |
| Codex CLI داخل `agent-service` | `codex-cli 0.151.0` (`Logged in using ChatGPT`) | `0.151.0` | `0.151.0` | `PASS` |
| Claude CLI داخل `agent-service` | `2.1.220 (Claude Code)`، **`loggedIn: false`** | `2.1.220`؛ در `debug_turn.py` به‌صراحت فقط **`mock_turn`** مجاز است | بدون تغییر (Mock فقط) | `PASS` |
| کانتینر `fitician-debug-runtime-connector-1` | کامیت قدیمی **`4a70812f`** (`sha256:bfaa3e95...`, ۱۳ نوامبر)، `codex-cli 0.167.2`، وضعیت **`awaiting_enrollment`** | کامیت `afb0c155` (`sha256:6275d6e2...`)، همچنان با باینری‌های کامل `codex` و بدون تارگت مجزا برای Broker | هدف `connector` (`617.08 MiB`، Codex `0.167.2`) | `BLOCKED` (enroll نشده و قدیمی) |
| کانتینر **`automation` (Debug Broker)** | **مستقر نشده** (`docker ps -a` فاقد سرویس است؛ `worker.json` وجود ندارد) | اجرا از همان ایمیج `617 MiB` با `--automation-only` | هدف سبک **`broker`** (`132.89 MiB`، `sha256:7c5ec285...`، `53.19 MiB` tar.gz) | `BLOCKED` |

---

## ۶. راستی‌آزمایی کارکردی سیستم Debug Agent (موارد ۱ تا ۱۳)

| # | قابلیت مورد بررسی | مبنای شواهد مشاهده‌شده | وضعیت |
|---|---|---|---|
| 1 | نمایش بخش Debugging در Admin Panel | وجود `DiagnosticsPage.tsx` (`overview/traces/issues/events/...`)، `DebugConversation.tsx`، `DebugConnectors.tsx`، `DebugAutomation.tsx`، `DebugDeployment.tsx` در `origin/main` و پاس شدن تست‌های frontend در CI `45270993381` (در تولید ایران هنوز منتشر نشده) | `PASS` (کد/CI) / `BLOCKED` (در تولید ایران منتشر نشده) |
| 2 | انتخاب Antigravity یا Codex توسط ادمین | وجود پروفایل‌های `antigravity`/`codex` در `AdminAiSettingsPage.tsx` و `backend/app/body_analysis/admin_config/service.py`؛ روی آلمان فعلاً `agy 1.1.22` با `debug_policy.py` (`1.5.14`) ناسازگار است و در `.env` آلمان `AGENT_*_MODELS=[]` است | `PASS` (کد) / `FAIL` (نسخهٔ زنده `1.1.22`) |
| 3 | باقی ماندن Claude در حالت **MOCK** | تأیید در `agent-service/app/debug_mock.py` (`claude-mock-debug`, `mock-claude`, `execution_mode="mock"`), `debug_turn.py:87`, `agent_runtime.py:83-105` (ابزارها خالی می‌شوند), `AdminAiSettingsPage.tsx:604`, و **احراز هویت زنده در آلمان: `claude auth status -> loggedIn: false`** | `PASS` |
| 4 | انتخاب مدل (Model selection) | تأیید `AgentModelProfile` / `resolve_profile` و فیلدهای انتخاب مدل و `profile_fingerprint` در کد `origin/main` و تست‌های CI `45270993381` | `PASS` (کد/CI) |
| 5 | ثبت و heartbeat سرویس Laptop Worker | وجود `connector_router.py`، `connectors.py` و `DebugConnectors.tsx` در `origin/main`؛ در سرور آلمان کانتینر `connector` (`4a70812f`) هنوز `awaiting_enrollment` / `connected: false` و فاقد اتصال live به پنل است | `PASS` (کد/CI) / `BLOCKED` (زنده) |
| 6 | ارسال job توسط Broker به هدف اجرایی درست | وجود `automation_client.py`, `deployment_broker.py`, `host_broker.py`, `automation_router.py` در `origin/main`؛ **در تولید Broker مستقر نیست و `worker.json` ندارد** | `PASS` (کد/CI) / `BLOCKED` (در تولید) |
| 7 | ذخیره‌سازی وضعیت job، لاگ‌ها و نتایج | مدل‌های DB در مهاجرت‌های `176, 178, 180, 184, 185, 186, 187` و `DebugRunEvent` در `origin/main` (نیازمند اجرای migration در ایران) | `PASS` (کد/CI) / `BLOCKED` (ایران روی ۱۷۵) |
| 8 | پشتیبانی از توضیحات و شواهد فارسی | پیام‌های فارسی در `debug_turn.py` (`"Reply in Persian"`), `worker.py` (`"Answer in simple Persian"`), `mock_turn()`, `DebugConversation.tsx` و تست‌های `DebugConversation.test.tsx` | `PASS` (کد/CI) |
| 9 | بررسی خطاها و پیشنهاد اصلاح کد | ابزارهای `read_file` / `read_release_file` / `search_code` / `diff` / `record_finding` / `run_tests` / `validate` در `catalog.py` و `agent_runtime.py` | `PASS` (کد/CI) |
| 10 | ایجاد PR در workflow تعمیر بدون تغییر مستقیم تولید | پیاده‌سازی در `automation_client.py` (`publish_validated_pr`) نیازمند تأیید انسانی (`approve_publication`) و بدون دسترسی به production; در فایل `automation-private/github.json` توکن وجود دارد ولی **Broker و جریان کامل روی تولید اجرا نشده‌اند** | `PASS` (کد/CI) / `NOT VERIFIED` (زنده) |
| 11 | یکپارچه‌سازی Sentry | مسیرهای `sentry_sync.py`, `sentry_discovery.py`, `SentryHealth.tsx`, وجود proxy زنده `fitician-sentry-egress-proxy-1` (`healthy`) روی `100.108.24.126:3188`، و تنظیم متغیرهای/secretهای Sentry در هر دو محیط `production-iran` و `production-germany` | `PASS` |
| 12 | مدیریت ایمن خطاهای احراز هویت، timeout و قطع اتصال | بررسی `auth/manager.py`، `while_connected`, `interrupted_call_requires_new_run`, `PreflightCache`, `DebugConversation.test.tsx`, `rollback()` و تست‌های timeout/cancellation | `PASS` (کد/CI) |
| 13 | ممانعت از اجرای ناخواسته یا استقرار بدون مجوز | گیت `production-owner-approval`, `REGIONAL_AUTO_CD_ENABLED=false`, `--owner-approved`, `panel-deployment-guard.py`, محدودیت مجوز `publish`، و حذف `create_pr` از ابزارهای مدل (`agent_runtime.py:99-103`) | `PASS` |

---

## ۷. راستی‌آزمایی امنیتی

| کنترل امنیتی | نتیجه مشاهده‌شده | وضعیت |
|---|---|---|
| اتصال SSH به آلمان و Host Key | پورت `9011` روی Tailscale `100.108.24.126`؛ Host Key ED25519 `SHA256:o8rs8SSJq5fqvr+IsL6/hzziwtRBU5ibXS0sk2aoU2M`؛ اجرای `45762968086` (`Read-only Germany SSH diagnostics`) روی GitHub Actions بعد از آپدیت `VPS_HOST` / `VPS_KNOWN_HOSTS` **موفق** بود | `PASS` |
| وجود Secretها و Variableهای GitHub (بدون چاپ مقدار) | محیط `production-germany`: secretهای `SENTRY_API_TOKEN`, `SENTRY_AUTH_TOKEN`, `VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_PRIVATE_KEY` و variableهای `COMPOSE_PROJECT_NAME=fitician-agent`, `VPS_APP_DIR=/opt/fitician-agent`, `VPS_SSH_PORT=9011`, `VPS_USER=root`, `SENTRY_*` موجودند. سطح مخزن: `DOCKERHUB_*`, `REGIONAL_CD_ENABLED=true`, `REGIONAL_AUTO_CD_ENABLED=false`. محیط `production-owner-approval` دارای `branch_policy` فعال است. (آیا Reviewer اجباری روی `production-owner-approval` ست شده یا خیر از خروجی خام کامل نیاز به تأیید دستی دارد؛ مقادیر Secret چاپ نشد) | `PASS` |
| پورت‌ها و فایروال (UFW + Tailscale) | UFW فعال است و فقط پورت‌های `9011/tcp`، `443/tcp` و `58004/tcp` عمومی باز هستند. Agent روی `127.0.0.1:9001` گوش می‌دهد و فقط از طریق `tailscale serve` (`tailnet only` در `https://fastcreate-560543.tail869ad5.ts.net`) قابل دسترس است؛ `fitician-iran` (`100.107.212.79`) `online=True`. پروکسی Sentry فقط روی IP تیل‌اسکیل `100.108.24.126:3188` بایند است | `PASS` |
| جداسازی کانتینرها و دسترسی فایل‌ها | `agent-service`: `read_only: true`, `cap_drop: ALL`, `no-new-privileges`, UID `1000`. `connector`: `read_only: true`, UID `10001`, `cap_drop: ALL`. دایرکتوری‌های `private`, `automation-private`, `backups` با دسترسی `0700`/`0600`. | `PASS` |
| اعتبارسنجی احراز هویت و تداوم نشست | در `fitician_agent_auth_restore_20261013` (`666.81 MiB`) فایل `antigravity-oauth-token` (`501 B`, `auth_method=consumer`) و `codex/auth.json` (`Logged in using ChatGPT`) حفظ شده‌اند و `claude` لاگین نیست. با این حال، کارکرد واقعی توکن مصرفی `agy` با باینری جدید `1.5.14` تا استقرار ایمیج جدید **آزمایش زنده نشده است (`NOT VERIFIED`)**؛ در `connector` فایل `auth.json` (`4,452 B`, `login-result.json: succeeded: true`) هست ولی به دلیل نبود `worker.json` وضعیت آن `authenticated: false` / `awaiting_enrollment` است | `NOT VERIFIED` / `BLOCKED` |

---

## ۸. آمادگی استقرار (Deployment Readiness)

| شرط استقرار | نتیجه بررسی | وضعیت |
|---|---|---|
| تفکیک منطقه (`target=germany` vs `iran`) | `deploy-regional.sh` به‌صراحت `germany:agent` و `deploy-regional.yml` با `deploy_kind=debug_runtime` + `target=germany` را جدا می‌کند و به ایران دست نمی‌زند | `PASS` |
| ایمیج‌های تغییرناپذیر و مانیفست امضاشده برای `main` (`afb0c155`) | اجرای `45270993381` مانیفست `afb0c155` را تولید کرده، **اما** ایمیج‌های سبک و اصلاح‌شدهٔ شاخهٔ `perf/infrastructure-disk-optimization` (`614b1483`) هنوز CI نخورده‌اند | `BLOCKED` |
| جلوگیری از migration ناخواسته روی ایران در استقرار آلمان | `deploy_kind=agent` (`germany`) و `deploy_kind=debug_runtime` هیچ مهاجرت DB یا تغییری روی ایران اجرا نمی‌کنند (`allow_schema_migrations` فقط در `iran`) | `PASS` |
| حفظ داده‌های ماندگار و Volume احراز هویت | `deploy-regional.sh` قبل از توقف/جایگزینی Agent، digest کامل `/home/agent` را می‌گیرد و از تغییر volume جلوگیری می‌کند؛ در `perf/` بکاپ بدون کش‌های غیرضروری نیز تست شده است | `PASS` |
| تأمین تنظیمات الزامی Broker در آلمان | فایل `/opt/fitician-debug-runtime/automation-private/worker.json` **مفقود است** (`deploy-debug-runtime.py` خط ۱۸۰ هر دو فایل `github.json` و `worker.json` را چک می‌کند) | `BLOCKED` |
| پیش‌نیاز سمت ایران برای عملکرد واقعی Debug Agent | برقراری ارتباط واقعی پنل، Worker/Broker و مهاجرت‌های `176..187` نیازمند استقرار هم‌سو در ایران و نشانگر پذیرش `.scalability-foundation-accepted` است | `BLOCKED` (با شرط دست‌نزدن به ایران) |
| وجود Healthcheck و Smoke Test خودکار | `verify-regional.sh`، `release-image-guard.py`، `smoke-debug-runtime.py` و `smoke-debug-runtime-release.py` در workflow پیاده‌سازی شده‌اند | `PASS` |

---

## ۹. آمادگی بازگشت به عقب (Rollback Readiness)

| مورد Rollback | نتیجه بررسی | وضعیت |
|---|---|---|
| نگهداری ایمیج‌های قبلی تولید آلمان | ایمیج فعال فعلی Agent (`0d5e6fbd`)، ایمیج قبلی (`72336db9`)، قرارداد `/opt/fitician-agent/releases/0d5e6fbd...`، و بکاپ‌های `backups/agent-auth/` همگی دست‌نخورده روی سرور موجودند | `PASS` |
| نگهداری ایمیج و قرارداد فعلی Connector | `fitician-debug-runtime:4a70812f` (`sha256:bfaa3e95...`) و لینک `current -> releases/4a70812f...` موجود و بدون دستکاری هستند | `PASS` |
| ظرفیت دیسک برای نگه‌داشت هم‌زمان ایمیج جدید + Rollback | با ادغام `perf/infrastructure-disk-optimization` (`broker` `133 MiB` + `agent` `1.34 GiB` + `--cleanup-archive`) فضای `4.78 GiB` **کافی است**؛ بدون آن (`origin/main` فعلی) فضا **ناکافی است** | `FAIL` (در `origin/main`) / `PASS` (در شاخهٔ `perf/`) |
| Rollback خودکار سرویس‌های بدون تغییر اسکیما (`agent` و `debug_runtime`) | در `deploy-regional.sh` (بررسی digest و بازگردانی کانتینر قبلی Agent) و `deploy-debug-runtime.py` (آزمایش زندهٔ rollout/idempotency/rollback روی Broker+Connector در شاخهٔ `perf/`) پیاده‌سازی و تست شده است | `PASS` |
| **Rollback پس از تغییرات اسکیما (`176..187` در ایران)** | متدهای `downgrade()` در ۶ مهاجرت کلیدی (`177, 182..187`) در صورت وجود دادهٔ جدید خطا می‌دهند؛ `deploy-regional.sh` پس از `schema_changed=true` رول‌بک خودکار نمی‌کند و سرور را متوقف می‌سازد؛ **ریکاوری از بکاپ رمزگذاری‌شده پس از مهاجرت ۱۷۵→۱۸۷ هنوز تست زنده نشده است** | `NOT VERIFIED` |

---

## ۱۰. لیست موانع باقی‌مانده (بررسی وضعیت موانع قبلی و فعلی)

| مانع بررسی‌شده | وضعیت فعلی | توضیح دقیق مبتنی بر شواهد |
|---|---|---|
| ۱. استقرار نیافتن `Agent Service` جدید | **هنوز حل نشده (`FAIL`)** | کانتینر زنده همچنان `0d5e6fbd` مربوط به ۲۰ اکتبر است (`origin/main` و `perf/` هنوز مستقر نشده‌اند) |
| ۲. نسخهٔ Antigravity (`1.1.22` در برابر `1.5.14`) | **در کد حل شده / در تولید حل نشده (`FAIL`)** | کد `main` و `perf/` روی `1.5.14` پین است؛ اما کانتینر زنده در آلمان هنوز **`agy 1.1.22`** اجرا می‌کند (و `1.5.14` فقط در کش موقت `fitician-cache` است) |
| ۳. ادغام و Enroll شدن Broker و مسیر یکپارچه | **ناقص / مسدود (`BLOCKED`)** | کد Broker در `main` هست (و نسخهٔ سبک `132.89 MiB` در شاخهٔ `perf/`)، اما روی آلمان کانتینر Broker مستقر نیست، **`worker.json` وجود ندارد**، و کانتینر `connector` در وضعیت `awaiting_enrollment` است |
| ۴. Rollback پس از تغییر اسکیمای دیتابیس (`175..187`) | **حل نشده (`NOT VERIFIED`)** | فقط migration رو به جلو در CI تست شده؛ بازیابی بکاپ رمزگذاری‌شده و رول‌بک روی اسکیمای `187` هنوز تمرین و تأیید نشده است |
| ۵. ادغام‌نشدن بهینه‌سازی‌های دیسک `perf/infrastructure-disk-optimization` | **مانع جدید (`FAIL`)** | ۳ کامیت کلیدی (`02f69838`, `fe1fa9ab`, `614b1483`) که مصرف Agent و Broker را بیش از `2 GiB` کاهش می‌دهند هنوز روی شاخهٔ `perf/` هستند و باید به `main` merge و با `Fitician CI` پابلیش شوند |
| ۶. محدودیت «عدم تغییر سرور ایران» در برابر فعال‌سازی کامل | **مانع معماری (`BLOCKED`)** | ارتقای مستقل `Agent Service` در آلمان بدون دستکاری ایران ممکن است، اما عملکرد کامل پنل Debug Agent + Broker بدون استقرار سمت ایران (APIها + UI + schema `176..187`) فعال نمی‌شود |

---

## ۱۱. تصمیم نهایی (Final Decision) و برنامهٔ اقدام دقیق

# **تصمیم نهایی: `NO-GO`**

### حداقل اقدامات الزامی پیش از صدور مجدد `GO`:

1. **ادغام شاخهٔ بهینه‌سازی دیسک در `main` و اجرای کامل `Fitician CI`**:
   - PR از `perf/infrastructure-disk-optimization` (`614b1483`) به `main` با عبور کامل `Required CI` (شامل ساخت ایمیج سبک `fitician-debug-broker` و `fitician-agent` جدید و مانیفست جدید `main`).
2. **تصمیم و برنامه‌ریزی صریح برای ترتیب آلمان ↔ ایران**:
   - **گام الف (آلمان — بدون اثر بر ایران):** استقرار `agent` بهینه‌شده (`agy 1.5.14`) روی آلمان و بررسی عملی اعتبار احراز هویت `agy 1.5.14` و `codex 0.151.0` در حافظه `448 MiB` (`memory.events` پایش شود).
   - **گام ب (ایران — نیازمند مجوز جداگانه و پیش‌نیاز اسکیما):** گرفتن snapshot رمزگذاری‌شده و تست‌شدهٔ دیتابیس ایران، آزمایش ریکاوری rollback اسکیمای `175 -> 187` روی PostgreSQL ایزوله (`tmpfs`)، تأیید شرط `.scalability-foundation-accepted`، و استقرار هماهنگ API/Web/Schema ایران.
3. **ثبت و تأمین `worker.json` برای Broker و Connector آلمان**:
   - ایجاد Worker در Admin Panel ایران (پس از گام ب)، قرار دادن امن `worker.json` (`0600`, UID `10001`) در `/opt/fitician-debug-runtime/automation-private/worker.json`، و سپس اجرای `deploy_kind=debug_runtime` با `automation_only=true` (ایمیج سبک `broker` `132.89 MiB`).

---

### برنامهٔ دقیق استقرار پیشنهادی (فقط برای اجرا پس از رفع موانع فوق و دریافت مجوز صریح مالک)

> **هشدار:** این بخش صرفاً نقشهٔ مرجع است و **نباید قبل از رفع ۴ مانع بالا و تأیید مالک اجرا شود.**

- **مرجع کامیت:** کامیت جدید `main` پس از merge شدن `perf/infrastructure-disk-optimization` (`614b1483`؛ در وضعیت فعلی غیرقابل‌استقرار `afb0c155` صرفاً برای رفرنس کد موجود ثبت شد).
- **محدودهٔ گام آلمان-محور (`target=germany`):**
  1. ابتدا استقرار **Broker سبک (`deploy_kind=debug_runtime`, `automation_only=true`, `image_source=preloaded`)** (پس از قرار گرفتن `worker.json`):
     - نیازمندی دیسک: guard `3.00 GiB + 53.19 MiB` (`3,276 MiB` موقت؛ با `4.78 GiB` فعلی بیش از `1.5 GiB` حاشیه دارد)؛ با `--cleanup-archive` رشد دائمی لایه روی میزبان دارای `connector` کمتر از `~140 MiB` خواهد بود.
     - سقف RAM جدید: `192 MiB` (کل سقف‌های Docker آلمان: `1,344 MiB` از `1,968 MiB`).
  2. سپس استقرار **`Agent Service` بهینه‌شده (`deploy_kind=agent`, `target=germany`, `image_source=registry`)**:
     - اندازهٔ ایمیج بهینه: `~527.93 MiB` دانلود فشرده + `~1,344.00 MiB` بازشده + `~48.54 MiB` آرشیو بکاپ auth (پس از اتمام استقرار بیش از `~2.5 GiB` فضای آزاد روی `/dev/vda1` باقی می‌ماند و هر دو ایمیج rollback `0d5e6fbd` و `72336db9` حفظ می‌شوند).
     - سقف RAM: `448 MiB` (`AGENT_CLAUDE_MODELS=[]`، Claude همچنان `MOCK`).
- **Smoke Tests پس از استقرار (فقط با مجوز):**
  - تأیید `HTTP 200 {"status":"ok"}` روی `http://127.0.0.1:9001/healthz` و از مسیر Tailscale Serve.
  - تأیید `docker exec fitician-agent-agent-service-1 agy --version` == `1.5.14` و `codex --version` == `0.151.0` و `claude auth status` == `loggedIn: false`.
  - تأیید `automation` (`fitician-debug-broker`) در حالت `healthy`, `ReadonlyRootfs=true`, UID `10001`.
  - اجرای یک تست تحلیل **Claude MOCK** در پنل (بدون هیچ فراخوانی مدل واقعی) و یک probe غیرتخریبی اتصال (`automation-probe`).
- **دورهٔ پایش (Monitoring Period):**
  - حداقل **۲۴ تا ۴۸ ساعت** پایش دقیق `sar -r -S -u`، `docker stats`، نرخ `memory.events max/oom` برای `agent-service` (`448 MiB`) و `automation` (`192 MiB`)، مصرف swap (<`250 MiB`)، و `df -B1 /` (> `2.5 GiB`).
- **شرایط و دستورهای Rollback (آلمان):**
  - **شرط توقف / بازگشت:** هرگونه خطای `/healthz`، ناسازگاری `manifest`، افزایش OOM/throttling شدید `agent-service`، یا افت فضای دیسک زیر `2 GiB`.
  - **فرمان Rollback غیرتخریبی `Agent Service` (با حفظ دقیق digest حجم احراز هویت `fitician_agent_auth_restore_20261013`):**
    - از طریق اجرای مجدد `deploy-regional.sh` با `IMAGE_TAG=0d5e6fbd9baef8e538c84e9bedfe4b406a866ebe` و قرارداد `/opt/fitician-agent/releases/0d5e6fbd9baef8e538c84e9bedfe4b406a866ebe/compose.prod.germany.yaml` و `OWNER_APPROVED=true` (یا توقف خودکار اسکریپت هنگام شکست قبل از تغییر marker).
  - **فرمان Rollback مستقل `Broker` (`automation`):**
    - در `deploy-debug-runtime.py` هنگام شکست rollout به‌صورت خودکار انجام می‌شود؛ در صورت نیاز دستی، متوقف‌کردن فقط سرویس `automation` در `/opt/fitician-debug-runtime` بدون دستکاری `connector` (`4a70812f`), `agent-service` یا `volume`ها.

---

## ۱۲. لینک شواهد، شناسه‌های CI و مقادیر اندازه‌گیری‌شده

- **مخزن و Pull Requestها:**
  - `origin/main`: `afb0c155c26e2668f39462a1fea335e13d719f73`
  - PR #41 (MERGED `2026-11-23T20:22:11Z`): https://github.com/mohammad4242/fitician/pull/41 (merge `bdbb29f5be2fe4e8164ca5c7f567e03ecc1c23f5`, head `3148be763dd34155b07fdf85734af3c0ad3715ba`)
  - PR #45 (MERGED `2026-11-23T21:34:06Z`): https://github.com/mohammad4242/fitician/pull/45 (merge `afb0c155c26e2668f39462a1fea335e13d719f73`, head `cf2e5f06e2f404a818e62f89da55995c13d12bd5`)
  - شاخهٔ بهینه‌سازی دیسک (ادغام‌نشده): `perf/infrastructure-disk-optimization` (`614b1483d8485b4db8943dfd011bb894741087e7`، پس از `fe1fa9ab` و `02f69838`)
- **اجراهای GitHub Actions:**
  - Push CI روی `afb0c155`: Run `45270993381` (https://github.com/mohammad4242/fitician/actions/runs/45270993381) — `success`
  - Schedule CI روی `afb0c155`: Runs `45372124607` و `45580457221` — `success`
  - Read-only Germany SSH diagnostics: Run `45762968086` (https://github.com/mohammad4242/fitician/actions/runs/45762968086) — `success` (پس از خطای موقت `45759921769` و به‌روزرسانی `VPS_HOST` / `VPS_KNOWN_HOSTS`)
  - آخرین Regional Deploy موفق: Run `39402470708` در `2026-10-20` روی `7c03e50d0355d3f28b87559af4c6f5d46d5ff7e2` (اجراهای اخیر CD: `skipped` به دلیل `REGIONAL_AUTO_CD_ENABLED=false`)
- **فایل‌های مرتبط در مخزن:**
  - `.github/workflows/ci.yml` و `.github/workflows/deploy-regional.yml`
  - `ops/deploy-regional.sh` و `ops/deploy-debug-runtime.py`
  - `agent-service/Dockerfile`، `agent-service/app/debug_mock.py`، `agent-service/app/debug_turn.py`، `agent-service/app/runners/debug_policy.py`
  - `docker/debug-runtime/Dockerfile` و `compose.debug-runtime.yaml` و `compose.prod.germany.yaml`
  - `backend/app/debugging/` و `backend/alembic/versions/20261112_176_*.py` .. `20261121_187_*.py`
  - `frontend/src/features/diagnostics/` و `frontend/src/features/admin/AdminAiSettingsPage.tsx`
  - ممیزی پیشین و شواهد محلی: `docs/debug-agent-release-audit-2026-11-23.md`، `.codex-tmp/germany-safe-cleanup-20261126/report.md`، `.codex-tmp/germany-journal-fstab-20261126/report.md`
