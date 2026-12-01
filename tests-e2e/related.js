// 「這次改動要跑哪幾支 E2E」——唯一的一份對照表。
//
// 全跑一次 25 分鐘（headed）／12 分鐘（無頭），一天改五次就是一整個下午。
// 所以日常只跑相關的那幾支，全量交給 CI。
//
// **這份表是第二個要記得同步的地方，所以它爛掉的方式必須是大聲的。**
// 兩道守衛在 `tests/e2e-related.test.js`：
//   1. `specs/` 底下每一支都要在這裡出現（新增一支忘了登記 → 紅）
//   2. 每一條路徑都要真的存在（檔案搬走或改名 → 紅）
// 第三道在 `pick()` 自己身上：**認不出來的原始碼一律退回全跑**，
// 並且把「因為哪個檔案」印出來。少列一條的代價是多跑幾支，
// 不是「那一支沒跑到而且看不出來」。
//
// 對照表刻意寬鬆：寧可多跑兩支。一條 path 是前綴比對，
// 所以 `public/js/ui/views/` 這種目錄也寫得下。

/** 地基。永遠跑 —— 它紅了底下全部都不用看。 */
export const CORE = ['00-smoke'];

/**
 * 改到這些就沒得挑了：fixture、殼、路由、資料層的共用底座。
 * 它們沒有「相關的那幾支」，每一支都相關。
 */
export const GLOBAL = [
  'tests-e2e/fixtures/',
  'playwright.config.js',
  // 幾個 worker、每個 worker 連哪一組模擬器（fixture 與 playwright.config.js 都讀它）
  'tests-e2e/emulator-groups.mjs',
  'public/index.html',
  'public/js/app.js',
  'public/js/ui/shell.js',
  'public/js/ui/router.js',
  'public/js/ui/views.js',
  'public/js/ui/session.js',
  // 導覽列的圖示就是它畫的 —— 它壞了每一頁的殼都壞
  'public/js/ui/icons.js',
  'public/js/data/repo.js',
  'public/js/data/firebase.js',
  'public/js/data/auth.js',
  'public/js/firebase-config.js',
  // 只改一行 script 也會害你全跑一次，但反過來更糟：升一版 firebase SDK
  // 而只跑三支，那三支綠的什麼都不代表。
  'package.json',
  'package-lock.json',
];

/**
 * GLOBAL 裡面的例外：拍照辨識的假抄字（`fixtures/ai/`）。它們住在 fixtures 底下
 * （Function 的假模型照那個路徑讀），但只有拍照那幾支讀得到 —— 改一份假抄字
 * 就全跑二十幾分鐘，會讓人不想加新的假抄字。
 */
export const NOT_GLOBAL = ['tests-e2e/fixtures/ai/'];

/**
 * 不影響 E2E 的：文件、ADR、issue、單元測試自己。
 * （`firestore.rules` 例外處理，見 `pick()` —— 它要跑的是 `test:rules`。）
 */
export const IGNORED = [
  'docs/', '.scratch/', 'README.md', 'SPEC.md', 'CLAUDE.md', 'CONTEXT.md',
  'tests/', '.github/', '.claude/', 'graphify-out/', 'scripts/',
  // 模擬器的每一條指令都自己帶 `demo-` 專案（`tests/deploy-config.test.js` 盯著），
  // 所以預設專案與「哪些檔案不進版控」都摸不到 E2E
  '.firebaserc', '.gitignore',
  // 換行符（checkout 出來的樣子）與 skill 的版本鎖，app 一個字都不讀
  '.gitattributes', 'skills-lock.json',
  // 查牽連的工具（CodeGraph、graphify）要掃哪些檔，app 一個字都不讀
  'codegraph.json', '.graphifyignore', '.codegraph/',
  // Android 的隨手記小工具（ADR-0180）：另一支 app，網頁一個字都不讀；它照抄的規則由 tests/notes-parity.test.js
  // 與 .github/workflows/android.yml 盯著，不靠 E2E
  'android/',
];

/**
 * 一支 spec 摸得到哪些原始碼。
 * 判準：**這個檔案壞了，這一支會不會紅？** 會就列進去。
 *
 * **`domain/seed.js` 是例外，而且是刻意的**（2026-10-05）。每一支 spec 的主檔
 * 都是 `fixtures/data.js` 的 `masterDocs()` 從種子抄的，照判準它該列在每一支底下 ——
 * 那就等於每改一次種子全跑二十幾分鐘。所以只列**種子的內容本身就是主角**的那幾支：
 * 設定頁（16、17、47）、資料健檢拿種子比對（03）、名稱怎麼寫（23）、警示與擇一池的
 * 指派（14、21）、拍文宣與拍 Abovee 拿主檔認字（38、41）。改種子通常跟著改讀它的
 * domain 檔（`visits.js`、`taskRules.js`…），那幾支會被那一側挑到；只改種子而壞掉
 * 沒列到的那一支，由 CI 的全量接住。
 */
export const COVERAGE = {
  '01-products': [
    'public/js/domain/products.js', 'public/js/domain/purchases.js',
    'public/js/domain/notes.js', 'public/js/data/notes.js',
    'public/js/ui/components/buy.js', 'public/js/ui/components/buySheet.js',
    'public/js/ui/components/note.js', 'public/js/ui/components/planTweak.js',
    'public/js/ui/views/bought.js', 'public/js/ui/views/customerDetail.js',
  ],
  '02-examine-chain': [
    'public/js/domain/followups.js', 'public/js/domain/taskRules.js',
    'public/js/domain/todoFlow.js', 'public/js/data/tasks.js',
    'public/js/ui/components/tasklist.js', 'public/js/ui/components/taskMirror.js',
    'public/js/ui/views/home.js', 'public/js/ui/views/health.js',
    'public/js/ui/views/customerDetail.js',
  ],
  '03-health-and-counts': [
    'public/js/domain/health.js', 'public/js/domain/entitlements.js',
    'public/js/data/health.js', 'public/js/ui/views/health.js',
    'public/js/ui/views/customers.js', 'public/js/ui/views/customerDetail.js',
    'public/js/domain/seed.js',
  ],
  '04-journey-a-happy': [
    'public/js/domain/scheduling.js', 'public/js/domain/visits.js',
    'public/js/domain/taskRules.js', 'public/js/domain/availability.js',
    'public/js/domain/confirmations.js', 'public/js/domain/progress.js',
    'public/js/data/visits.js', 'public/js/ui/nav.js',
    'public/js/ui/components/form.js', 'public/js/ui/components/dialog.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/progress.js',
    'public/js/ui/views/home.js',
  ],
  '05-journey-b-changes': [
    'public/js/domain/visits.js', 'public/js/domain/consequences.js',
    'public/js/domain/taskRules.js', 'public/js/domain/undo.js',
    'public/js/data/visits.js', 'public/js/ui/nav.js',
    'public/js/ui/components/actions.js', 'public/js/ui/components/dialog.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/views/home.js',
  ],
  '06-time-travel': [
    'public/js/domain/dates.js', 'public/js/domain/availability.js',
    'public/js/domain/visitTime.js', 'public/js/domain/followups.js',
    'public/js/domain/calendar.js', 'public/js/ui/views/home.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js',
    'public/js/ui/views/availability.js',
  ],
  '07-chaos': [
    'public/js/domain/customers.js', 'public/js/domain/bulkCustomers.js',
    'public/js/domain/notes.js', 'public/js/ui/components/form.js',
    'public/js/ui/components/note.js', 'public/js/ui/toast.js',
    'public/js/ui/views/customers.js', 'public/js/ui/views/customersBulk.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/calendar.js',
    'public/js/ui/views/home.js',
  ],
  '08-ux-audit': [
    'public/css/', 'public/js/ui/theme.js',
    'public/js/ui/components/', 'public/js/ui/views/',
  ],
  '09-sheet-and-import': [
    'public/js/domain/sheetReport.js', 'public/js/domain/mergeImport.js',
    'public/js/domain/legacyImport.js', 'public/js/data/sheetSync.js',
    'public/js/data/legacyImport.js', 'public/js/ui/views/report.js',
    'public/js/ui/views/mergeImport.js', 'public/js/ui/views/backfill.js',
    'sheets/',
  ],
  '10-offline': [
    'public/js/ui/toast.js', 'public/js/ui/saveFailure.js', 'public/js/ui/net.js', 'public/sw.js',
    'public/js/ui/components/note.js',
  ],
  '11-todo-drawer': [
    'public/js/domain/todoFlow.js', 'public/js/domain/taskRules.js',
    'public/js/domain/followups.js', 'public/js/data/tasks.js',
    'public/js/ui/components/tasklist.js', 'public/js/ui/components/taskMirror.js',
    'public/js/ui/views/home.js',
    // 「今天做了什麼」的分段（home 那一頁畫它；00-smoke 的 S4 也盯著，CORE 永遠跑）
    'public/js/domain/dayReview.js',
  ],
  '12-ask-by-month': [
    'public/js/domain/availability.js', 'public/js/domain/availabilityForm.js',
    'public/js/data/formInvites.js', 'public/js/data/formResponses.js',
    'public/js/data/publicForm.js', 'public/js/ui/components/monthnav.js',
    'public/js/ui/components/ban.js', 'public/js/ui/nav.js',
    'public/js/ui/views/availability.js', 'public/js/ui/views/formInbox.js',
    'public/js/ui/views/home.js', 'public/form.html', 'public/js/form/',
  ],
  '13-nth-followup': [
    'public/js/domain/nthFollowup.js', 'public/js/domain/naming.js',
    'public/js/domain/visits.js', 'public/js/domain/followups.js',
    'public/js/data/visits.js', 'public/js/ui/nav.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/customerDetail.js',
  ],
  '14-clinical-alert': [
    'public/js/domain/clinicalFlags.js', 'public/js/domain/contraindications.js',
    'public/js/domain/customerMarks.js', 'public/js/ui/components/flags.js',
    'public/js/ui/components/marks.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/customerDetail.js',
    'public/js/domain/seed.js',
  ],
  '15-playbook': [
    'public/js/domain/playbook.js', 'public/js/data/playbooks.js',
    'public/js/ui/components/playbookHint.js', 'public/js/ui/views/playbook.js', 'public/js/ui/components/deck.js',
    'public/js/ui/views/trash.js', 'public/js/ui/views/home.js',
  ],
  '16-record-task': [
    'public/js/domain/taskRules.js', 'public/js/domain/todoFlow.js',
    'public/js/domain/masterData.js', 'public/js/data/tasks.js',
    'public/js/ui/views/masterList.js', 'public/js/ui/views/home.js',
    'public/js/domain/seed.js',
  ],
  '17-settings-fields': [
    'public/js/domain/messageTemplates.js', 'public/js/domain/messages.js',
    'public/js/domain/masterData.js', 'public/js/data/config.js',
    'public/js/ui/components/form.js', 'public/js/ui/components/message.js',
    'public/js/ui/views/preferences.js', 'public/js/ui/views/templates.js',
    'public/js/ui/views/masterList.js', 'public/js/ui/views/settings.js',
    'public/js/domain/seed.js',
  ],
  '18-memo-paste-and-emoji': [
    'public/js/domain/playbook.js', 'public/js/domain/events.js',
    'public/js/ui/views/playbook.js', 'public/js/ui/views/eventEditor.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/components/note.js',
  ],
  '19-untick-and-drawer-todos': [
    'public/js/domain/followups.js', 'public/js/domain/taskRules.js',
    'public/js/domain/todoFlow.js', 'public/js/domain/visits.js',
    'public/js/data/tasks.js', 'public/js/data/visits.js',
    'public/js/ui/components/taskMirror.js', 'public/js/ui/components/tasklist.js',
    'public/js/ui/views/home.js', 'public/js/ui/views/calendar.js',
  ],
  '20-drawer-one-slot': [
    'public/js/domain/visits.js', 'public/js/domain/naming.js',
    'public/js/data/visits.js', 'public/js/ui/nav.js',
    'public/js/ui/components/slotNote.js', 'public/js/ui/components/actions.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/visitEditor.js',
  ],
  '21-pool-assignment': [
    'public/js/domain/visits.js', 'public/js/domain/masterData.js',
    'public/js/domain/contraindications.js', 'public/js/ui/nav.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/home.js',
    'public/js/domain/seed.js',
  ],
  '22-bulk-cancel': [
    'public/js/domain/visits.js', 'public/js/domain/consequences.js',
    'public/js/data/visits.js', 'public/js/ui/nav.js',
    'public/js/ui/views/bulkCancel.js', 'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js',
    'public/js/ui/saveEach.js',
    // 那一條貼在導覽列上是量出來的位置
    'public/css/',
  ],
  '23-naming-read-first': [
    'public/js/domain/naming.js', 'public/js/domain/entitlements.js',
    'public/js/domain/masterData.js', 'public/js/ui/views/naming.js',
    'public/js/domain/seed.js',
  ],
  // 說明泡泡（issue 08／09）。元件本身與掛了 `?` 的那兩頁。
  '26-tip': [
    'public/js/ui/components/tip.js', 'public/js/ui/views/naming.js',
    'public/js/ui/views/health.js',
  ],
  '24-layout-reach': [
    'public/css/', 'public/js/ui/views/calendar.js',
    'public/js/ui/views/playbook.js',
    // toast 不蓋導覽列、懸浮鈕與新增客戶那一條（F1–F3）
    'public/js/ui/toast.js', 'public/js/ui/components/customerForm.js', 'public/js/ui/views/customers.js',
    // 那一疊卡片開著時 toast 站到抬頭上（F5、F6）：壓表的卡片組與拍訂購單的確認卡都是 `.deck`
    'public/js/ui/views/schedule.js', 'public/js/ui/components/orderConfirm.js',
  ],
  // 來訪編輯器那三支 ADR（0083 一天一筆、0084 記一句在段上、0085 改一段）。
  // **`domain/visits.js` 與 `visitEditor.js` 是它的主場** —— 那兩支底下改一行
  // 就該跑這一支，因為單元那一側大半是原始碼掃描（見這支 spec 的檔頭）。
  '25-visit-editor-one-slot': [
    'public/js/domain/visits.js', 'public/js/domain/consequences.js',
    'public/js/domain/entitlements.js', 'public/js/data/visits.js',
    'public/js/ui/components/slotNote.js', 'public/js/ui/components/form.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/calendar.js',
    'public/js/domain/taskRules.js',
  ],
  // 讀取卡片單段化（issue 10）。`visitReadHtml()` 是**四個畫面共用**的
  // （ADR-0018、0056），所以那四支 view 底下改一行都該跑這一支 ——
  // 單元那一側全部是原始碼掃描（calendar.js 進不了 node）。
  '27-read-card-one-slot': [
    'public/js/domain/visits.js', 'public/js/domain/progress.js',
    'public/js/ui/components/card.js', 'public/js/ui/components/taskMirror.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/progress.js',
    'public/js/ui/views/home.js', 'public/js/ui/views/customerDetail.js',
    'public/js/ui/views/visitEditor.js',
  ],
  // 「記一句」那一塊本身（四個入口共用）。`home.js` 在裡面是因為
  // 2026-09-12 那個 bug 的另一半在確認那一頁的接線上。
  '28-note-box': [
    'public/js/ui/components/slotNote.js',
    'public/js/ui/views/home.js',
    'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js',
    'public/js/data/visits.js',
  ],
  // 「一天只是一個抬頭」（ADR-0089）。讀取卡片是四個畫面共用的，
  // 所以那四支 view 底下改一行都該跑這一支。
  '29-slot-first': [
    'public/js/domain/visits.js', 'public/js/domain/todoFlow.js',
    'public/js/domain/playbook.js', 'public/js/domain/progress.js',
    'public/js/ui/components/taskMirror.js', 'public/js/ui/components/playbookHint.js',
    'public/js/ui/components/dialog.js', 'public/js/ui/components/tasklist.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/progress.js',
    'public/js/ui/views/home.js', 'public/js/ui/views/customerDetail.js',
    'public/js/ui/views/visitEditor.js',
  ],
  '30-purchase-headline': [
    'public/js/domain/purchases.js', 'public/js/domain/entitlements.js',
    'public/js/domain/naming.js', 'public/js/ui/views/customers.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/views/bought.js',
  ],
  '31-calendar-title': [
    'public/js/domain/calendar.js', 'public/js/ui/views/calendar.js',
    'public/js/ui/components/sheet.js', 'public/css/',
  ],
  // 清掉已完成的待辦之後再存一次，那幾張不可以重長（2026-09-16，報告 §2.2）
  '33-cleared-tasks-do-not-regrow': [
    'public/js/domain/taskRules.js', 'public/js/data/tasks.js',
    'public/js/data/visits.js', 'public/js/ui/views/visitEditor.js',
  ],
  // 壓表與資料健檢不可以通到整天的編輯器（2026-09-16，報告 §2.1）
  '32-no-door-to-the-whole-day-editor': [
    'public/js/ui/views/schedule.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/views/health.js',
    'public/js/domain/health.js', 'public/js/ui/views.js',
    'public/js/ui/views/visitEditor.js',
  ],
  // 拍照辨識那一支 Function 的五道防護（ADR-0100）。`functions/` 底下每一支都算：
  // 模擬器跑的就是那個資料夾。`firebase.json` 在這裡是因為 functions 模擬器的設定在裡面
  // （hosting 那一段改了照樣有 00-smoke 盯著）。
  '35-ai-guard': [
    'functions/', 'public/js/data/ai.js', 'tests-e2e/fixtures/ai/', 'firebase.json',
    // 抄字格式 domain 那一份（跟 `functions/transcripts/` 一模一樣，`tests/ai-transcripts.test.js` 盯著）
    'public/js/domain/transcripts.js',
  ],
  // 設定 → AI 用量（issue 05）
  '36-ai-usage': [
    'public/js/domain/aiUsage.js', 'public/js/data/aiUsage.js', 'public/js/ui/views/aiUsage.js',
    'public/js/ui/views/settings.js', 'public/js/data/ai.js', 'functions/',
  ],
  // 拍照元件（issue 06）
  '37-camera': [
    'public/js/ui/components/camera.js', 'public/js/ui/components/photo.js',
    'public/js/ui/components/seen.js', 'public/js/data/ai.js', 'public/js/domain/aiUsage.js',
    // 看照片轉 90°（C7）量的是 CSS 畫出來的位置
    'public/css/',
  ],
  // 拍方案文宣 → 方案範本（issue 07）
  '38-photo-plan': [
    'public/js/domain/photoPlan.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/components/camera.js', 'public/js/ui/components/seen.js', 'public/js/domain/legacyImport.js',
    'public/js/domain/seed.js',
  ],
  // 新增客戶畫面重畫（issue 08，ADR-0102）
  '39-new-customer-form': [
    'public/js/ui/components/customerForm.js', 'public/js/ui/components/flags.js',
    'public/js/ui/views/customers.js', 'public/js/domain/customers.js', 'public/js/ui/components/tip.js',
    // 取消／建立客戶那一條貼在導覽列上（N9）是量出來的位置
    'public/css/',
  ],
  // 拍訂購單 → 新增客戶／加購（issue 09）
  '40-order-form': [
    'public/js/domain/orderForm.js', 'public/js/ui/components/orderConfirm.js',
    'public/js/ui/components/customerForm.js', 'public/js/ui/views/customers.js',
    'public/js/ui/components/camera.js', 'public/js/ui/components/seen.js', 'public/js/ui/components/actions.js',
    'public/js/domain/photoPlan.js', 'public/js/domain/legacyImport.js', 'public/js/domain/purchases.js',
    'public/js/data/customers.js', 'tests-e2e/fixtures/ai/',
  ],
  // 拍 Abovee → 一次新增很多來訪（issue 11～13）
  '41-abovee': [
    'public/js/domain/aboveeImport.js', 'public/js/domain/abovee.js', 'public/js/domain/identify.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/ui/views/schedule.js',
    'public/js/ui/components/camera.js', 'public/js/ui/components/seen.js', 'public/js/domain/masterData.js',
    'public/js/domain/audit.js', 'public/js/ui/views/masterList.js', 'public/js/ui/views/calendar.js',
    'tests-e2e/fixtures/ai/',
    'public/js/domain/seed.js',
  ],
  // 療程單的存放與搜尋（issue 14，ADR-0105）。Storage 模擬器的設定在 firebase.json
  '42-treatment-sheets': [
    'public/js/domain/treatmentSheets.js', 'public/js/data/treatmentSheets.js', 'public/js/ui/components/sheetConfirm.js',
    'public/js/ui/views/treatmentSheets.js', 'public/js/ui/components/camera.js', 'public/js/ui/components/photo.js',
    'public/js/ui/components/seen.js', 'public/js/domain/identify.js', 'public/js/ui/views/trash.js',
    'public/js/ui/views/settings.js', 'public/js/data/backup.js', 'firebase.json', 'tests-e2e/fixtures/ai/',
  ],
  // 療程單比對（issue 15）。比對讀來訪的狀態與器材，連到日曆那一天
  '43-treatment-compare': [
    'public/js/domain/treatmentSheets.js', 'public/js/ui/views/treatmentSheets.js', 'public/js/domain/visits.js',
    'public/js/data/visits.js', 'public/js/ui/views/calendar.js', 'public/js/domain/dates.js',
  ],
  // 確認也是逐段的（2026-09-16，ADR-0097）
  '34-confirm-one-slot': [
    'public/js/domain/visits.js', 'public/js/domain/todoFlow.js',
    'public/js/domain/taskRules.js', 'public/js/ui/views/calendar.js',
    'public/js/ui/views/home.js', 'public/js/data/visits.js',
    'public/js/domain/consequences.js', 'public/js/domain/visitTime.js', 'public/js/ui/views/schedule.js',
  ],
  // 拿了舊的那一份去寫、去畫（prelaunch-audit-2026-09-23 的 03、04、10、18、19、20）
  '44-stale-copies': [
    'public/js/data/visits.js', 'public/js/ui/toast.js', 'public/js/ui/views/calendar.js',
    'public/js/ui/views/home.js', 'public/js/domain/visits.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/saveEach.js',
  ],
  // 試算表推送在路上時又寫了一筆（prelaunch-audit-2026-09-23/issues/05）
  '45-sheet-push-race': ['public/js/data/sheetSync.js', 'public/js/ui/views/calendar.js'],
  // 設定 → 課程：先分類再項目（2026-10-05）。別稱那一條會走到名稱怎麼寫那一頁；
  // 「壓哪幾個系統」那兩條（G8、G9，ADR-0119）一路走到確認之後長哪幾張待辦
  '47-course-groups': [
    'public/js/ui/views/masterList.js', 'public/js/domain/masterData.js', 'public/js/domain/seed.js',
    'public/js/ui/views/naming.js', 'public/js/ui/components/form.js', 'public/js/data/config.js',
    'public/js/domain/taskRules.js', 'public/js/ui/views/calendar.js',
    'public/css/',
  ],
  // 醫師分科、課程指定哪一科（2026-10-05，ADR-0120）：設定頁兩排、壓表與來訪編輯器的醫師那一排
  '48-doctor-specialties': [
    'public/js/domain/masterData.js', 'public/js/domain/seed.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js',
    'public/js/ui/components/form.js',
  ],
  // 不算次數的課（2026-10-05，ADR-0121）：從設定勾起來、日曆與壓表排進去、做完、取消
  '49-uncounted-course': [
    'public/js/domain/slotOptions.js', 'public/js/domain/slotDraft.js', 'public/js/domain/masterData.js',
    'public/js/domain/visits.js', 'public/js/domain/consequences.js', 'public/js/domain/taskRules.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/views/home.js', 'public/js/ui/views/calendar.js', 'public/js/ui/components/buy.js',
    'public/js/ui/components/giftFold.js',
  ],
  // 約的時候選時長（2026-10-05，ADR-0122）：設定那一格、壓表與來訪編輯器的「排多久」、月曆上的 二返(60)
  '50-booking-minutes': [
    'public/js/domain/visits.js', 'public/js/domain/slotDraft.js', 'public/js/domain/naming.js',
    'public/js/domain/masterData.js', 'public/js/domain/seed.js', 'public/js/ui/views/schedule.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/masterList.js', 'public/js/ui/views/calendar.js',
  ],
  // 拍 Abovee 代替壓表（2026-10-05，abovee-and-master 的 07–11）：設定頁的 Abovee 寫法、確認層每一列換人與要做什麼
  '51-abovee-picks': [
    'public/js/domain/abovee.js', 'public/js/domain/aboveeImport.js', 'public/js/domain/identify.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js', 'public/js/domain/masterData.js',
    'public/js/domain/seed.js', 'public/js/domain/customers.js', 'public/js/domain/consequences.js',
    'public/js/ui/components/aboveeConfirm.js', 'public/js/ui/views/masterList.js', 'public/js/ui/views/schedule.js',
    'public/js/ui/components/giftFold.js',
  ],
  // 一門課可以哪個系統都不用壓（2026-10-06，ADR-0126）：設定頁三個都不勾、排一段不問壓好了嗎、取消不長取消 Abovee
  '52-book-nowhere': [
    'public/js/domain/taskRules.js', 'public/js/domain/consequences.js', 'public/js/domain/masterData.js',
    'public/js/domain/scheduling.js', 'public/js/domain/todoFlow.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/components/giftFold.js',
  ],
  // 床位那四間是各自的診間（2026-10-06，ADR-0127）：資料健檢建六間＋停用兩間＋床位搬家、壓表選 8A／8B、停用的那一間編輯時不被清掉
  '53-bed-rooms': [
    'public/js/domain/seed.js', 'public/js/domain/masterData.js', 'public/js/domain/abovee.js', 'public/js/domain/health.js',
    'public/js/data/health.js', 'public/js/data/config.js', 'public/js/ui/views/health.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/schedule.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/visits.js',
  ],
  // 設定 → 課程 → 編輯 重排（2026-10-06，issue 06，ADR-0130）：指派四選一、分類的「＋」、兩個別稱、收起來的「其他設定」、設定暫定
  '54-course-form': [
    'public/js/ui/views/masterList.js', 'public/js/domain/masterData.js', 'public/js/domain/seed.js',
    'public/js/ui/components/form.js', 'public/js/ui/views/naming.js', 'public/js/data/config.js',
    'public/css/',
  ],
  // 加購那一排先分類再項目（2026-10-06，issue 07）：客戶詳情的加購、新增客戶的「＋ 加一項」
  '55-buy-by-group': [
    'public/js/ui/components/buy.js', 'public/js/ui/components/buySheet.js', 'public/js/domain/masterData.js',
    'public/js/domain/seed.js', 'public/js/ui/views/customerDetail.js', 'public/js/ui/components/customerForm.js',
    'public/js/ui/components/form.js', 'public/js/domain/entitlements.js',
    // B5（issue 20）：資料健檢第 33 項、日曆「改這一段」存一次結束時間重算
    'public/js/domain/health.js', 'public/js/ui/views/health.js', 'public/js/ui/views/visitEditor.js', 'public/js/domain/visits.js',
  ],
  // 來訪「做什麼」那一排照分類排、二返另起一行（2026-10-06，issue 08；小標 issue 16 拿掉了）：壓表與來訪編輯器量位置
  '56-what-to-do-by-group': [
    'public/js/domain/slotOptions.js', 'public/js/domain/masterData.js', 'public/js/domain/scheduling.js',
    'public/js/domain/seed.js', 'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/components/form.js', 'public/js/ui/components/giftFold.js', 'public/css/',
  ],
  // 拍 Abovee：「app 有、這次照片上沒有」（2026-10-06，course-form-and-sheet/09，ADR-0129）：那一塊、抬頭的數字、那一顆按鈕
  '57-abovee-absent': [
    'public/js/domain/aboveeImport.js', 'public/js/domain/taskRules.js', 'public/js/domain/naming.js',
    'public/js/ui/components/aboveeConfirm.js', 'public/js/ui/views/schedule.js', 'public/js/ui/nav.js',
    'functions/transcripts/', 'tests-e2e/fixtures/ai/', 'public/css/',
  ],
  // 2026-10-07 驗證過的問題清單，第一支（verified-bugs-2026-10-07/01–07）：二返那一句、換額度器材重設、
  // 營養品先驗證再建、同一位客戶撞時間、進度追蹤不算取消的段、簽療程單的 toast、「第 N 個時段」
  '58-verified-rules': [
    'public/js/domain/visits.js', 'public/js/domain/followups.js', 'public/js/domain/progress.js',
    'public/js/domain/consequences.js', 'public/js/domain/products.js', 'public/js/domain/entitlements.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/schedule.js', 'public/js/ui/views/home.js',
    'public/js/ui/views/progress.js', 'public/js/ui/views/customerDetail.js', 'public/js/ui/views/customersBulk.js',
    'public/js/ui/components/buy.js', 'public/js/ui/components/buySheet.js', 'public/js/ui/components/dialog.js',
  ],
  // 2026-10-07 驗證過的問題清單，第二支（verified-bugs-2026-10-07/08–17）：讀取卡片「沒扣」、數字數段、
  // 取消那幾道確認框、不用壓的段、待辦抽屜的返回鍵、長按去簽療程單、稽核用語、內部用語、太長的字、三條小的
  '59-verified-words': [
    'public/js/domain/entitlements.js', 'public/js/domain/consequences.js', 'public/js/domain/calendar.js',
    'public/js/domain/audit.js', 'public/js/domain/dayReview.js', 'public/js/domain/messageTemplates.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/views/home.js', 'public/js/ui/views/schedule.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/bulkCancel.js', 'public/js/ui/views/customerDetail.js',
    'public/js/ui/views/customers.js', 'public/js/ui/views/masterList.js', 'public/js/ui/views/settings.js',
    'public/js/ui/components/dialog.js', 'public/js/ui/components/flags.js', 'public/js/ui/nav.js', 'public/css/',
  ],
  // 資料健檢重新設計（verified-bugs-2026-10-07/18，ADR-0136）
  '60-health-redesign': [
    'public/js/domain/health.js', 'public/js/data/health.js', 'public/js/ui/views/health.js', 'public/css/',
  ],
  // 客戶改名、刪掉客戶（prelaunch-audit-2026-09-23 的 09、08、16、17）
  '46-customer-rename-and-delete': [
    'public/js/ui/views/customerDetail.js', 'public/js/data/customers.js', 'public/js/domain/customers.js',
    'public/js/ui/components/dialog.js', 'public/js/ui/nav.js', 'public/js/ui/views/bulkCancel.js',
    // D1b：改名之後在簽療程單結案，任務的名字對齊來訪那一份
    'public/js/ui/views/home.js', 'public/js/domain/taskRules.js',
  ],
  // 上線前修正第一段（prelaunch-fixes-2026-10-08 的 01–08）：匯入頁只跑一趟
  '61-prelaunch-import-and-wall': [
    'public/js/ui/views/mergeImport.js', 'public/js/data/legacyImport.js', 'public/js/domain/mergeImport.js',
    // H1：模擬器回的快取標頭（Windows 上跳過，CI 才真的量）
    'firebase.json',
    // A1、A2：讀取卡片最上面那一排警示（四個畫面共用 `visitReadHtml()`，三頁靠 `fillMirror()` 補讀）
    'public/js/ui/views/calendar.js', 'public/js/ui/components/taskMirror.js', 'public/js/ui/components/flags.js',
    // W1、W2：刪掉的客戶不留在壓表牆上
    'public/js/ui/views/schedule.js', 'public/js/domain/scheduling.js',
  ],
  // 2026-10-08 上線前修正，第二段（prelaunch-fixes-2026-10-08/09–14）：拍 Abovee 拿全部來訪算次數、
  // 提醒在收著的列與確認框上看得到；同一張訂購單拍兩次
  '62-prelaunch-photos': [
    'public/js/domain/aboveeImport.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/consequences.js',
    'public/js/domain/visits.js', 'public/js/ui/views/schedule.js',
    'public/js/domain/orderForm.js', 'public/js/ui/components/orderConfirm.js', 'public/js/ui/views/customers.js',
    'tests-e2e/fixtures/ai/',
  ],
  // 2026-10-08 上線前修正，第三段（prelaunch-fixes-2026-10-08/15–18）：健檢和二返同一次排好時報告那兩張照樣長、
  // 簽療程單抽屜那一句問真的會長什麼；改了課程「壓哪幾個系統／寫紀錄」回頭重算談定的那幾天
  '63-prelaunch-rules': [
    'public/js/domain/followups.js', 'public/js/domain/consequences.js', 'public/js/data/visits.js',
    'public/js/ui/views/home.js', 'public/js/domain/taskRules.js', 'public/js/data/tasks.js',
    'public/js/ui/views/masterList.js',
    // K3：取消那一道講「約二返」走的是批次取消那一頁（2026-10-09 審查：以前沒登記，改那一頁不會跑到 K3）
    'public/js/ui/views/bulkCancel.js',
  ],
  // 2026-10-09 上線前修正，第四段（prelaunch-fixes-2026-10-08/19–21）：人員的全名與簡寫（ADR-0141）、
  // 合併檔 v6 帶人員名單
  '64-prelaunch-staff-and-merge': [
    'public/js/ui/views/masterList.js', 'public/js/domain/calendar.js', 'public/js/ui/views/calendar.js',
    'public/js/domain/mergeImport.js', 'public/js/ui/views/mergeImport.js', 'public/js/data/legacyImport.js',
  ],
  // 二返先接上還沒做完的健檢（.scratch/followup-link-before-exam，ADR-0145）：「這是哪一次健檢的」那一排、
  // 還欠幾次、取消／未到那幾句、簽療程單擋、資料健檢、拍 Abovee 同一批先存健檢
  '65-followup-link-before-exam': [
    'public/js/domain/followups.js', 'public/js/domain/nthFollowup.js', 'public/js/domain/visits.js',
    'public/js/domain/consequences.js', 'public/js/domain/health.js', 'public/js/domain/aboveeImport.js',
    'public/js/ui/views/visitEditor.js', 'public/js/ui/views/schedule.js', 'public/js/ui/views/home.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/components/aboveeConfirm.js',
    // 13：另約健檢時多一顆「順便把那一場二返接到這一次」（ADR-0146）—— 三顆的確認框、兩個入口共用的那一支
    'public/js/ui/components/dialog.js', 'public/js/ui/relinkFollowup.js',
  ],
  // 全螢幕（ADR-0147）：最上面那一條（前鏡頭的洞）裡不可以有東西 —— 殼、橫幅、蓋住整頁的那幾層
  '66-immersive-top-inset': [
    'public/css/', 'public/manifest.webmanifest', 'public/manifest-staging.webmanifest', 'public/js/ui/components/camera.js',
  ],
  // 送的／體驗（gift-and-trial）：來訪編輯器存回去那一格不會被留錯或蓋掉、器材與時長那兩排、名字帶標記；
  // 04：收在「送的／體驗…」後面（壓表、來訪編輯器）、「體驗｜送的」那一排、不整頁重畫、手機寬度；
  // 06：拍 Abovee 讀「預約來源」寫體驗的那一列（確認層、翻譯、抄字格式、假抄字）；08：合併檔 v7（電話、giftKind）
  '67-gift-and-trial': [
    'public/js/domain/mergeImport.js', 'public/js/ui/views/mergeImport.js', 'public/js/data/legacyImport.js',
    'public/js/domain/aboveeImport.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/transcripts.js',
    'functions/transcripts/', 'tests-e2e/fixtures/ai/aboveeList-trial.json',
    'public/js/domain/visits.js', 'public/js/domain/slotDraft.js', 'public/js/domain/slotOptions.js',
    'public/js/domain/masterData.js', 'public/js/domain/naming.js', 'public/js/domain/consequences.js',
    'public/js/data/visits.js', 'public/js/ui/views/visitEditor.js', 'public/js/ui/views/calendar.js',
    'public/js/domain/calendar.js', 'public/js/ui/views/schedule.js', 'public/js/ui/components/giftFold.js',
    'public/css/',
  ],
  // 拍 Abovee 照片上的預約狀態為準（.scratch/abovee-status-follows-photo-2026-10-15）：六種狀態、「要改的」那一塊、
  // 一位一天一份計畫寫進去的狀態與次數、「取消 Abovee」一出生就勾好
  '68-abovee-status-follows-photo': [
    'public/js/domain/aboveeImport.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/consequences.js',
    'public/js/domain/visits.js', 'public/js/domain/slotDraft.js', 'public/js/domain/taskRules.js',
    'public/js/data/visits.js', 'public/js/domain/entitlements.js', 'tests-e2e/fixtures/ai/aboveeList-status.json',
    'public/css/',
  ],
  // 10/18 staging 上點出來的六個小畫面（.scratch/staging-polish-2026-10-18 的 01～06）：「＋ 加一項」的距離、
  // 「照片上寫的」收合、「送的／體驗…」收得回去、日曆那一天按＋先拉高、復原那一條滑得掉、資料健檢的提醒
  '69-staging-polish-small': [
    'public/js/ui/components/planTweak.js', 'public/js/ui/components/customerForm.js', 'public/js/ui/views/customersBulk.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/ui/components/giftFold.js',
    'public/js/domain/slotOptions.js', 'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js',
    'public/js/ui/views/calendar.js', 'public/js/ui/components/sheet.js', 'public/js/ui/toast.js',
    'public/js/domain/health.js', 'public/js/ui/views/health.js',
    'public/css/',
  ],
  // 待辦首頁：每一列三種顯示（07）、今天／明天／逾期的組成（08）
  '70-todo-home': [
    'public/js/domain/todoFlow.js', 'public/js/ui/views/home.js', 'public/js/ui/views/todoRows.js',
    'public/js/ui/views/settings.js', 'public/js/data/config.js', 'public/js/domain/notes.js',
    'public/js/ui/components/note.js', 'public/js/domain/visits.js',
  ],
  // EECP 只有一門（staging-polish 09，ADR-0154）：壓表與來訪編輯器按 20 → 體驗、編輯器原地改扣法的確認框、設定頁那一格
  '72-eecp-one-course': [
    'public/js/domain/slotOptions.js', 'public/js/domain/masterData.js', 'public/js/domain/visits.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/consequences.js', 'public/js/domain/seed.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/views/visitEditor.js', 'public/js/ui/views/masterList.js',
    'public/js/ui/components/giftFold.js',
  ],
  // 長備註與備註那一段的順序（staging-polish 14、15，ADR-0156）
  '74-long-notes': [
    'public/js/domain/customerNotes.js', 'public/js/domain/customerMarks.js',
    'public/js/ui/components/marks.js', 'public/js/ui/components/noteCard.js',
    'public/js/ui/components/noteReorder.js', 'public/js/ui/components/notesEditor.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/components/customerForm.js',
    'public/js/data/customers.js', 'public/css/',
    'public/js/ui/views/longNotes.js', 'public/js/ui/components/deck.js', 'public/js/ui/views/customers.js',
  ],
  // 打開 LINE 對話交給手機上的 MacroDroid（line-macrodroid 02～04，ADR-0157）
  '75-line-macro': [
    'public/js/integrations/', 'public/js/ui/views/settings.js', 'public/js/ui/components/message.js',
    'public/js/ui/components/marks.js', 'public/js/ui/views/customerDetail.js', 'public/js/ui/views/home.js',
    'public/js/domain/customerNotes.js',
  ],
  // 讀不完整時，會動到次數或健檢鏈的存檔先不存（before-golive-2026-10-19/01，ADR-0158）；
  // 健檢超用也追報告、改了二返額度那一串重算（同一輪 02，ADR-0159）
  '76-incomplete-read-and-extra-exam': [
    'public/js/domain/incompleteRead.js', 'public/js/ui/saveFailure.js', 'public/js/ui/toast.js',
    'public/js/data/visits.js', 'public/js/data/tasks.js', 'public/js/ui/views/schedule.js',
    'public/js/ui/views/home.js', 'public/js/domain/followups.js',
    'public/js/data/customers.js', 'public/js/data/health.js', 'public/js/ui/views/customerDetail.js',
  ],
  // 病歷號是一格、在備註那一段是一顆丸子（before-golive-2026-10-19/04–08，ADR-0160）
  '77-chart-number': [
    'public/js/domain/customerNotes.js', 'public/js/domain/identify.js', 'public/js/domain/customers.js',
    'public/js/ui/components/marks.js', 'public/js/ui/components/noteReorder.js',
    'public/js/ui/components/notesEditor.js', 'public/js/ui/components/customerForm.js',
    'public/js/ui/components/form.js', 'public/js/ui/icons.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/views/customers.js', 'public/css/',
    'public/js/domain/aboveeImport.js', 'public/js/ui/components/aboveeConfirm.js',
    'public/js/ui/components/sheetConfirm.js',
  ],
  // 上線前補的那一輪段三（before-golive-2026-10-19/09–11）：拍 Abovee 沒勾的列點開看得到「勾起來的話」（09）、
  // 試算表只重畫有變的、整份重畫、讀到快取這一趟不推（10，ADR-0161）、待辦首頁「明天」算明天來的（11，ADR-0162）
  '78-before-golive-seg3': [
    'public/js/domain/todoFlow.js', 'public/js/ui/views/home.js', 'public/js/domain/visits.js',
    'public/js/data/visits.js', 'public/js/domain/aboveeImport.js', 'public/js/ui/components/aboveeConfirm.js',
    'public/js/data/sheetSync.js', 'public/js/domain/sheetReport.js', 'public/js/ui/views/report.js',
  ],
  // 量打開 app 每一步花多久（after-golive 05）：記在這一台、設定頁那一張讀它。
  // 記的那幾個點在 app.js、auth.js（GLOBAL，改了本來就全跑）與首頁第一次畫出數字那一下
  '79-boot-timing': [
    'public/js/ui/bootTiming.js', 'public/js/ui/views/settings.js', 'public/js/ui/views/home.js',
  ],
  // 逾期／今天／明天那三頁的「已完成」照日子算、三塊、只給看與拿回來（after-golive 03、04，ADR-0166）。
  // 三個入口勾的都要算：日曆的待辦卡片、簽療程單那一頁
  '80-bucket-done': [
    'public/js/domain/todoFlow.js', 'public/js/ui/views/home.js', 'public/js/domain/visits.js',
    'public/js/data/visits.js', 'public/js/data/tasks.js', 'public/js/data/notes.js', 'public/js/domain/dates.js',
    'public/js/domain/notes.js', 'public/js/ui/components/note.js', 'public/js/ui/views/calendar.js',
  ],
  // 打開 app 先用手機裡的（after-golive 06、07、08，ADR-0167）：程式檔先用手機裡的＋「有新版本」那一條、
  // 先畫殼、首頁先用快取畫。先畫殼那一半在 app.js／auth.js／repo.js（GLOBAL，改了本來就全跑）
  '81-boot-from-device': [
    'public/sw.js', 'public/js/ui/swUpdate.js', 'public/js/ui/views/home.js', 'public/js/ui/views/settings.js',
    'public/js/data/tasks.js', 'public/js/data/notes.js', 'public/js/data/visits.js', 'public/js/data/config.js',
  ],
  // 健檢不是我排的（exam-not-mine，ADR-0169）：帶標記的段存進去、讀回來、日曆上的名字、長按確認之後形狀不變、待辦照二返那門課
  '82-exam-not-mine': [
    'public/js/domain/masterData.js', 'public/js/domain/visits.js', 'public/js/domain/slotDraft.js',
    'public/js/domain/naming.js', 'public/js/domain/taskRules.js', 'public/js/domain/consequences.js',
    'public/js/data/visits.js', 'public/js/ui/views/calendar.js',
  ],
  // 健檢不是我排的：日曆新增與來訪編輯器（exam-not-mine 06）—— 收在「其他 ▸」、第幾返不預選、換回別的一顆清掉標記、既有一段改成帶標記的確認框
  '83-exam-not-mine-editor': [
    'public/js/ui/views/visitEditor.js', 'public/js/domain/slotOptions.js', 'public/js/ui/components/giftFold.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/consequences.js', 'public/js/domain/masterData.js',
  ],
  // 健檢不是我排的：壓表（exam-not-mine 07）—— 收在「其他 ▸」、第幾返不預選、不整頁重畫、按回額度之後組出來的段乾淨、紅字
  '84-exam-not-mine-booking': [
    'public/js/ui/views/schedule.js', 'public/js/domain/slotOptions.js', 'public/js/ui/components/giftFold.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/consequences.js', 'public/js/domain/masterData.js',
  ],
  // 健檢不是我排的：拍 Abovee（exam-not-mine 08、09）—— 讀照片不替她按、不勾、講一句；按了之後第幾返照照片、沒有接健檢；存進去不扣；再拍一次已經記了
  '85-exam-not-mine-abovee': [
    'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/aboveeImport.js', 'public/js/domain/slotOptions.js',
    'public/js/ui/components/giftFold.js', 'public/js/domain/slotDraft.js', 'public/js/domain/consequences.js',
    'public/js/domain/masterData.js', 'tests-e2e/fixtures/ai/',
  ],
  // 拍 Abovee 每一列收著就看得到治療師／醫師／診間（abovee-confirm-glance 02）
  '86-abovee-row-glance': [
    'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/aboveeImport.js', 'public/js/domain/naming.js',
    'public/css/app.css', 'tests-e2e/fixtures/ai/aboveeList-glance.json',
  ],
  // 拍 Abovee 照片底下切換「辨識結果／發現問題 N」、紅字短標記（abovee-confirm-glance 04，ADR-0170）
  '87-abovee-result-and-problems': [
    'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/aboveeImport.js', 'public/css/app.css',
    'tests-e2e/fixtures/ai/aboveeList-days.json', 'tests-e2e/fixtures/ai/aboveeList-glance.json',
  ],
  // 拍 Abovee 跟 app 那一格比的是同一門課、同一種點滴、同一個人（abovee-mail-replay-2026-12-01，ADR-0186）
  '102-abovee-claims': [
    'public/js/domain/aboveeImport.js', 'public/js/domain/abovee.js', 'public/js/domain/consequences.js',
    'public/js/ui/components/aboveeConfirm.js',
    'tests-e2e/fixtures/ai/aboveeList-claims.json', 'tests-e2e/fixtures/ai/aboveeList-empty.json',
  ],
  // 一段多一格「誰來的」：家人用被扣那一位的額度（family-merge-round 01，ADR-0183）
  '100-slot-attendee': [
    'public/js/ui/views/visitEditor.js', 'public/js/domain/naming.js', 'public/js/domain/slotDraft.js',
    'public/js/domain/visits.js', 'public/js/ui/views/calendar.js',
  ],
  // 來訪編輯器按儲存那一刻重讀這位客戶的全部來訪（small-fixes-2026-11-05 01，11/4 健檢 #1）
  '88-editor-rereads-on-save': [
    'public/js/ui/views/visitEditor.js', 'public/js/data/visits.js',
  ],
  // 重算次數：算完之後那一筆額度被別處改過就不寫（small-fixes-2026-11-05 03，11/4 健檢 #3）
  '90-recount-stale': [
    'public/js/data/health.js', 'public/js/ui/views/health.js', 'public/js/ui/views/customerDetail.js',
    'public/js/data/customers.js',
  ],
  // 營養品「記交付」寫之前重讀那一筆額度（small-fixes-2026-11-05 04，11/4 健檢 #4）
  '89-delivery-once': [
    'public/js/data/notes.js', 'public/js/ui/views/customerDetail.js', 'public/js/domain/products.js',
  ],
  // 隨手記「挑日期」那一顆本身就是日期框、點得到、選了就記上（small-fixes-2026-11-05 05）：四個入口都走一次
  '91-note-date-one-tap': [
    'public/js/ui/components/note.js', 'public/css/app.css', 'public/js/ui/views/home.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/views/calendar.js',
  ],
  // 行事備註的顏色：第一顆是實心的預設色、重複的那一色不列、休假每顆斜線（small-fixes-2026-11-05 07，ADR-0171）
  '92-event-colour-swatches': [
    'public/js/ui/views/eventEditor.js', 'public/js/domain/events.js', 'public/css/app.css',
  ],
  // 一次性客人：客戶清單最底下那一排、名字卡那一頁、轉成我的客戶、刪除、新增客戶同名那一句（one-time-guests 05，ADR-0172）
  '94-one-time-guest-card': [
    'public/js/ui/views/customers.js', 'public/js/ui/views/customerDetail.js', 'public/js/ui/components/guestForm.js',
    'public/js/domain/customers.js', 'public/js/domain/consequences.js', 'public/js/data/customers.js',
    'public/js/ui/components/customerForm.js', 'public/css/app.css',
  ],
  // 一次性客人：日曆新增「＋ 新增一次性客人」、來訪編輯器的「做什麼」、讀取卡片的「一次性」、「約二返」去日曆排、轉成客戶之後的「二返（一次性那一次）」（one-time-guests 06）
  '95-one-time-guest-booking': [
    'public/js/ui/views/calendar.js', 'public/js/ui/views/visitEditor.js', 'public/js/ui/views/home.js',
    'public/js/ui/components/guestForm.js', 'public/js/ui/components/giftFold.js', 'public/js/domain/slotOptions.js',
    'public/js/domain/slotDraft.js', 'public/js/domain/oneTimeChain.js', 'public/js/domain/followups.js',
    'public/js/domain/customers.js', 'public/js/ui/views/customerDetail.js', 'public/css/app.css',
  ],
  // 一次性客人：拍 Abovee「記成一次性客人」、一次性客人那一列、換一位標「一次性」（one-time-guests 07）
  '96-one-time-abovee': [
    'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/aboveeImport.js', 'public/js/domain/slotOptions.js',
    'public/js/ui/components/guestForm.js', 'public/js/ui/components/giftFold.js', 'public/js/domain/slotDraft.js',
    'public/js/domain/followups.js', 'public/js/domain/oneTimeChain.js', 'public/js/domain/customers.js',
    'tests-e2e/fixtures/ai/aboveeList-one-time.json',
  ],
  // 複製到別天、連在一起的隨手記（notes-widget 04、05，ADR-0179）：長按 → 小月曆 → 一組三天；清單一列「共 N 天」、
  // 日曆每一天一筆；在日曆勾一天整組一起勾（連不在這個月的）；拆開這一天；日曆編輯器只改日期不寫另外那幾天
  '97-notes-linked-copy': [
    'public/js/domain/notes.js', 'public/js/data/notes.js', 'public/js/ui/components/note.js',
    'public/js/ui/components/actions.js', 'public/js/ui/views/home.js', 'public/js/ui/views/calendar.js',
    'public/js/ui/views/customerDetail.js', 'public/js/domain/calendar.js', 'firestore.rules',
  ],
  // 記一筆那一排（notes-widget 02、03）：四顆排一排、首頁那張卡給營養品、長按提示；打名字跳出客戶、掛給誰搜尋
  '98-note-capture-row': [
    'public/js/ui/components/note.js', 'public/js/ui/views/home.js', 'public/js/ui/views/calendar.js',
    'public/js/domain/customers.js', 'public/css/app.css',
  ],
  // 給 Android 小工具的兩條網址（notes-widget 10）：開某一筆（營養品的提醒先問給了哪幾款）、開記一筆並展開給營養品；冷開機與 app 開著時
  '99-notes-widget-links': [
    'public/js/ui/views.js', 'public/js/ui/views/home.js', 'public/js/ui/components/note.js', 'public/js/ui/router.js',
  ],
  // 鍵盤開著的時候（notes-widget 01，ADR-0181）：版面跟著鍵盤縮、打字時收起底部導覽列
  '100-keyboard-layout': [
    'public/js/ui/keyboard.js', 'public/index.html', 'public/js/app.js', 'public/css/app.css',
  ],
  // 上 main 前第二堆（final-check-2026-11-07）：批次建立打到一次性客人的名字、日曆新增二返時講「約二返」會收起來、
  // 拍 Abovee 每一列都是 app 裡沒有的人時的抬頭、桌機用滑鼠把面板拖到灰底上放開不關
  '101-pre-main-five': [
    'public/js/domain/bulkCustomers.js', 'public/js/ui/views/customersBulk.js', 'public/js/ui/views/visitEditor.js',
    'public/js/domain/consequences.js', 'public/js/ui/components/aboveeConfirm.js', 'public/js/domain/aboveeImport.js',
    'tests-e2e/fixtures/ai/aboveeList-strangers.json', 'public/js/ui/components/sheet.js',
  ],
  // 資料健檢「補上二返額度」真的只建一筆：兩趟一起送、寫完再送、刪掉之後再送（small-fixes-2026-11-05 段三，審查 02）
  '93-health-fix-once': [
    'public/js/data/health.js', 'public/js/ui/views/health.js', 'public/js/domain/health.js',
    'public/js/data/customers.js',
  ],
};

/**
 * **自己沒有畫面、只被別的檔案 import 的那幾支：跟著 import 它的人走。**
 *
 * 判準跟 `COVERAGE` 一樣（「它壞了，哪一支會紅？」），而答案就是「用到它的那幾頁會紅」——
 * 把它一支一支抄進二三十份名單裡，下一次有人新增一個 import 它的畫面就會漏一份。
 * 所以只寫「它跟著誰」，挑到的是**任何一份名單上有那幾個檔案**的 spec。
 *
 * 2026-10-16 以前這幾支沒登記，改到就退回全跑（`data/events.js` 一改就是 69 支）。
 * 右邊每一條都要至少挑得到一支（`tests/e2e-related.test.js` 盯著）。
 */
export const FOLLOWS = {
  // 試算表推送什麼時候再推（失敗重試、回到 app、打開 app）：只有 sheetSync.js import 它
  'public/js/domain/sheetPushTiming.js': ['public/js/data/sheetSync.js'],
  // 底下那一條滑掉的門檻與 12 秒（staging-polish 05）：只有 toast.js import 它
  'public/js/ui/toastSwipe.js': ['public/js/ui/toast.js'],
  'public/js/data/audit.js': [
    'public/js/domain/dayReview.js', 'public/js/ui/views/audit.js',
    'public/js/ui/views/customerDetail.js', 'public/js/ui/views/home.js',
  ],
  'public/js/data/batches.js': ['public/js/ui/views/schedule.js', 'public/js/ui/components/aboveeConfirm.js'],
  'public/js/data/events.js': [
    'public/js/ui/views/calendar.js', 'public/js/ui/views/eventEditor.js',
    'public/js/ui/views/schedule.js', 'public/js/ui/views/trash.js',
  ],
  'public/js/domain/lineText.js': ['public/js/ui/views/playbook.js'],
  // 一次性客人的那一對額度（ADR-0172）：健檢那一串（followups.js）、n返（nthFollowup.js）進來先套它
  'public/js/domain/oneTimeChain.js': ['public/js/domain/followups.js', 'public/js/domain/nthFollowup.js'],
  // 圖示只在兩個地方被讀：`manifest.webmanifest`（裝到主畫面）與 `index.html` 的 `<link rel="icon">`。
  // 後者是共用底座，但它載不到圖示的症狀是一句 console error —— `00-smoke`（CORE）本來就在抓那個
  'public/icons/': ['public/manifest.webmanifest'],
};

/**
 * **`app.css` 裡只屬於一個元件的那幾組 class**（2026-11-03）。
 *
 * `app.css` 一萬多行、二十幾支 spec 看它，改一個字就是那二十幾支。但一輪裡常常只改某一層的樣子
 * （拍 Abovee 那一輪只動 `.abl-*`、`.giftfold*`，verify 照樣挑到整份 CSS 那 21 支）。
 * `scripts/e2e-changes.mjs` 的 `narrowCss()` 比新舊兩份，**每一條動到的規則**都只指著這裡的某一組
 * class 時，把 `app.css` 換成 `public/css/app.css#那一組` 交給 `pick()`；挑到的是**整份 app.css
 * 那一份名單裡、而且摸得到 owners 的那幾支**（交集）—— 本來就不看 CSS 的 spec 照舊不看，
 * 看 CSS 而畫不出那個元件的不跑。
 *
 * - `classes`：那一組 class 的開頭。`abl` 認 `.abl`、`.abl-row`、`.abl__seg`，不認 `.ablation`。
 * - `owners`：畫得出那一組 class 的檔案。**用到那幾個字的檔案都要在這裡**，
 *   `tests/e2e-css-scopes.test.js` 掃 `public/` 盯著 —— 漏一個就是那個畫面的 spec 被安靜地少跑。
 *
 * 新增一組前先 `grep -rn` 看那個開頭是不是只有一個元件在用。
 */
export const CSS_SCOPES = {
  // 拍 Abovee 與療程單的確認層（療程單那一層借 `.abl` 的殼，`root.className = 'abl tsl'`）；
  // `has-abl` 是那一層開著時掛在 body 上的
  abl: {
    classes: ['abl', 'has-abl'],
    owners: ['public/js/ui/components/aboveeConfirm.js', 'public/js/ui/components/sheetConfirm.js'],
  },
  tsl: { classes: ['tsl'], owners: ['public/js/ui/components/sheetConfirm.js'] },
  // 「送的／體驗…」收起來的那一段（壓表、來訪編輯器、拍 Abovee 共用）
  giftfold: { classes: ['giftfold'], owners: ['public/js/ui/components/giftFold.js'] },
  // 隨手記那個選填的日期欄（首頁、泡泡、客戶詳情、日曆的待辦編輯器共用 `note.js` 的 `field()`）
  notedate: { classes: ['notedate'], owners: ['public/js/ui/components/note.js'] },
  // 記一筆那一排（notes-widget 02）：今天／挑日期／掛給誰／給營養品排一排的那一層與兩塊選填的丸子
  notemeta: {
    classes: ['notemeta', 'notewho', 'notegive', 'notesuggest'],
    owners: [
      'public/js/ui/components/note.js', 'public/js/ui/views/home.js',
      'public/js/ui/views/calendar.js', 'public/js/ui/views/customerDetail.js',
    ],
  },
  // 連在一起的隨手記（ADR-0179）：清單上那一顆「共 N 天」、「改日期」那張卡、「複製到別天」那張小月曆
  notecount: { classes: ['notecount'], owners: ['public/js/ui/components/note.js'] },
  datechoice: { classes: ['datechoice'], owners: ['public/js/ui/components/note.js'] },
  copydays: { classes: ['copydays'], owners: ['public/js/ui/components/note.js'] },
  // 長按選單抬頭底下那一排小丸（連在一起的隨手記是哪幾天）
  actionstags: { classes: ['actions__tag', 'actions__tags'], owners: ['public/js/ui/components/actions.js'] },
  // 挑顏色那一排圓點：客戶備註、長備註那幾則的編輯、設定頁警示、行事備註（ADR-0171 的 `.swatches--event`）
  swatch: {
    classes: ['swatch', 'swatches'],
    owners: [
      'public/js/ui/components/marks.js', 'public/js/ui/components/notesEditor.js',
      'public/js/ui/views/masterList.js', 'public/js/ui/views/eventEditor.js',
    ],
  },
};

const hits = (file, paths) => paths.some((p) => file === p || file.startsWith(p));

/** 名單上有這個檔案的那幾支。 */
const coveredBy = (file) => Object.entries(COVERAGE)
  .filter(([, paths]) => hits(file, paths))
  .map(([spec]) => spec);

/**
 * 改了這些檔案，要跑哪幾支。
 *
 * @param {string[]} files git 給的路徑（POSIX 斜線、從 repo 根算起）
 * @returns {{specs: string[], all: boolean, rules: boolean, why: string[]}}
 *   `all` 為真時 `specs` 是空的 —— 呼叫端不要下 filter，直接全跑。
 */
export function pick(files = []) {
  const why = [];
  const specs = new Set(CORE);
  let all = false;
  let rules = false;

  for (const raw of files) {
    const file = String(raw).replace(/\\/g, '/').trim();
    if (!file) continue;

    // Rules 有自己的一套測試（`npm run test:rules`），不是 E2E 的事。
    if (file === 'firestore.rules' || file === 'firestore.indexes.json' || file === 'storage.rules') {
      rules = true;
      continue;
    }

    if (hits(file, IGNORED)) continue;

    if (hits(file, GLOBAL) && !hits(file, NOT_GLOBAL)) {
      all = true;
      why.push(`${file} 是共用底座 → 全跑`);
      continue;
    }

    // 改到 spec 自己就跑它自己。編號是三位數的（`100-keyboard-layout`）也要認得 —— 以前只認兩位數，那一支被當成沒登記、退回全跑
    const own = file.match(/^tests-e2e\/specs\/(\d+-[^.]+)\./);
    if (own) { specs.add(own[1]); continue; }

    // Rules 的測試、start-emulators 之類的，不影響 app 行為。
    // （`project-id.mjs` 只有 start-emulators.sh 讀；它算錯的話每一支都紅在 `sameNamespace()`，很大聲）
    if (file.startsWith('tests-e2e/rules/') || file.startsWith('tests-e2e/start-emulators')
      || file === 'tests-e2e/project-id.mjs' || file === 'tests-e2e/related.js') continue;

    // `app.css#abl`：只動到那一組 class（見 `CSS_SCOPES`）→ 整份的名單 ∩ 摸得到 owners 的
    const [cssFile, scope] = file.split('#');
    if (scope !== undefined) {
      const owners = CSS_SCOPES[scope]?.owners;
      if (!owners) {
        all = true;
        why.push(`${file} 那一組沒有登記在 related.js 的 CSS_SCOPES → 全跑`);
        continue;
      }
      const touching = new Set(owners.flatMap(coveredBy));
      for (const s of coveredBy(cssFile)) if (touching.has(s)) specs.add(s);
      continue;
    }

    const follows = Object.entries(FOLLOWS).find(([src]) => hits(file, [src]))?.[1] ?? [];
    const matched = [...new Set([file, ...follows].flatMap(coveredBy))];

    if (matched.length) { for (const s of matched) specs.add(s); continue; }

    // **認不出來 → 全跑。** 對照表可以少一條，不可以安靜地少跑一支。
    all = true;
    why.push(`${file} 沒有登記在 related.js → 全跑`);
  }

  return { specs: all ? [] : [...specs].sort(), all, rules, why };
}
