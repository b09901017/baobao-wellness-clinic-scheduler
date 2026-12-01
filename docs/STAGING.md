# 兩個環境：staging 與正式

這一份講的是**怎麼操作**。為什麼這樣設計寫在
`.scratch/PRODUCTION_AUDIT.md` 的 §3.1。

| | 正式 | staging |
|---|---|---|
| Firebase 專案 | `wellness-clinic-scheduler` | `wellness-clinic-staging` |
| 網址 | `wellness-clinic-scheduler.web.app` | `wellness-clinic-staging.web.app` |
| 上線方式 | push 到 `main` | push 到 `develop` |
| 資料 | 真的客戶 | **真資料的預演**（2026-10-05 起，ADR-0118）：切換那天不搬 |
| 畫面上 | 沒有橫幅 | 頂端一條橘色的「測試環境」 |

**一份原始碼跑兩個環境。** 沒有 build 步驟、沒有環境變數 ——
`public/js/firebase-config.js` 的 `envOf()` 照網址挑，所以兩邊部署的是
位元組相同的同一份程式。

---

## 一、第一次設定（只做一次）

Firebase Console 上建好 `wellness-clinic-staging`、開了 Firestore／
Authentication／Hosting 之後，還有五件事。

### 1. 開 Google 登入

Console → Authentication → Sign-in method → **Google** → 啟用。

同一頁的 **Authorized domains** 要有 `wellness-clinic-staging.web.app`
（建專案時通常自動就有）。少了它，登入彈窗會直接被擋掉。

**還要在 Google Cloud 登記登入轉回來的那一頁**（ADR-0168：登入走 app 自己的網址，
iPad 加到主畫面的那一顆才登得進去）：

1. [Google Cloud Console](https://console.cloud.google.com/) 左上角先切到**這個專案**
2. API 和服務 → 憑證 → 「OAuth 2.0 用戶端 ID」底下的
   **Web client (auto created by Google Service)** → 點進去
3. 「已授權的重新導向 URI」→ 新增 URI →
   `https://wellness-clinic-staging.web.app/__/auth/handler`（正式那一邊是
   `https://wellness-clinic-scheduler.web.app/__/auth/handler`）→ 儲存
4. 生效要等幾分鐘

**先登記、再部署。** 反過來的話，部署完那幾分鐘連瀏覽器分頁都登不進去（Google 回 `redirect_uri_mismatch`）。

ADR-0173（開機不先載登入那一塊、iPad／手機／Safari 的分頁也改走轉頁登入）**不用多設定任何一格**：轉回來的還是同一頁 `/__/auth/handler`。

### 1.5 補一個 IAM 角色（新專案幾乎一定要做這一步）

Console 下載下來的服務帳號金鑰（`firebase-adminsdk-…`），預設只有讀寫
Firestore 資料的權限，**沒有部署時要用到的權限**。

2024 年之後建立的新 Firebase 專案，Google 不再自動把 Editor 角色給那個
預設服務帳號了（舊專案因為是很久以前建的，還留著那個角色，這就是為什麼
正式環境的部署一直是好的，staging 卻不是）。少了它，`firebase deploy`
會在兩個地方 403：

- 測試 `firestore.rules` 編譯得過不過（`firebaserules.googleapis.com`）
- 問 Firestore API 開了沒（`serviceusage.googleapis.com`，firebase-tools
  14 開始才會問）

**症狀**：Hosting 部署成功，Firestore 那一步失敗，錯誤訊息是
`The caller does not have permission` 或
`Permission denied to get service […]`。**重新產生金鑰沒有用** ——
新金鑰還是同一個服務帳號、同一組角色，問題從來不在金鑰本身。

**補法**：Google Cloud Console → IAM 與管理 → IAM →
勾選「Include Google-provided role grants」才看得到那個帳號 →
找到 `firebase-adminsdk-…@<專案>.iam.gserviceaccount.com` → 編輯 →
新增角色 **Editor**（`roles/editor`）。

```bash
gcloud projects add-iam-policy-binding wellness-clinic-staging \
  --member="serviceAccount:firebase-adminsdk-fbsvc@wellness-clinic-staging.iam.gserviceaccount.com" \
  --role="roles/editor"
```

給 `Editor` 而不是逐條加最小權限，是刻意的：這條路以後還會用到哪些 Google
API 沒辦法先猜完，逐條補會變成每次升級 firebase-tools 都要再補一次。
`Editor` 正是舊專案的預設服務帳號本來就有的權限 —— 補到跟舊專案一樣，
不是給多的。

**改完不要用本機測**（見「三之二」那個框：本機只要 `firebase login`
過就測不準，會給出跟 CI 不一樣的假結果）。驗證方式：推一個空 commit 到
`develop`，到 GitHub Actions 看 `deploy` job 是不是綠的
（`git commit --allow-empty -m "驗證 IAM" && git push origin develop`）。

### 2. 推 Rules 與索引上去

**這一步不能跳過。** 新專案的預設規則是「30 天後全部拒絕」，而且一個索引都沒有 ——
沒推的話 app 打得開但每一頁都是「讀取失敗」。

```bash
npx firebase-tools@15 deploy \
  --only firestore:rules,firestore:indexes \
  --project staging
```

`--project staging` 認得出來是因為 `.firebaserc` 有這個別名：

```json
{ "projects": { "default": "…staging", "prod": "…scheduler", "staging": "…staging" } }
```

**預設是 staging**（2026-10-08 起）：漏打 `--project` 的指令落在 staging，不是正式站。
這份文件裡每一條指令照舊把 `--project` 寫出來 —— 要上正式就寫 `--project prod`，不要靠預設值。

第一次會叫你登入（`npx firebase-tools@15 login`）。

索引要幾分鐘才建好，期間用到它的查詢會失敗。
到 Console → Firestore → 索引 看狀態，全部變成「已啟用」再繼續。

### 3. 部署 app 本身

```bash
npx firebase-tools@15 deploy --only hosting --project staging
```

之後這一步交給 CI（push 到 `develop`），這裡只是為了現在就打得開。

### 4. 把自己加進白名單

白名單是 `allowedUsers/{uid}`，而 `firestore.rules` 寫死了
`allow write: if false` —— **只能從 Console 手動加**。這是刻意的：
程式改不了誰有權限。

1. 打開 `https://wellness-clinic-staging.web.app`
2. 用 Google 登入
3. 畫面會說「這個帳號還沒有權限」並印出你的 uid，旁邊有一顆「複製 uid」
4. Console → Firestore Database → 開始集合
   - 集合 ID：`allowedUsers`
   - 文件 ID：**貼上剛剛那串 uid**
   - 欄位：不用填，空的就好
5. 回到 app 重新整理

> 兩個環境的 uid 是**不一樣的**（uid 綁專案，不是綁 Google 帳號）。
> 正式那邊已經加過了不代表 staging 這邊也有。

---

## 二、清空重來（每一次預演之前）

**2026-10-05 起 staging 放的是真資料的預演**（ADR-0118）：她把合併檔貼進去看長什麼樣，
切換那天正式站重新匯一次，staging 上記的東西不搬。所以 staging 上的資料是**可以整份丟掉重來的** ——
每拿到一份新的合併檔，就是「清空 → 貼進去 → 看」。

```bash
# 1. 先看每一類有幾筆（一筆都不刪）
GOOGLE_APPLICATION_CREDENTIALS=~/keys/staging-sa.json \
  npm run staging:reset -- --project staging

# 2. 真的清
GOOGLE_APPLICATION_CREDENTIALS=~/keys/staging-sa.json \
  npm run staging:reset -- --project staging --yes

# 2'. 種子改過的話（拿掉一門課、一間診間……）：主檔也照現在的種子重來
GOOGLE_APPLICATION_CREDENTIALS=~/keys/staging-sa.json \
  npm run staging:reset -- --project staging --yes --master

# 3. 打開 staging 的 app（重新整理一次）→ 設定 → 舊資料匯入 → 貼合併檔
```

**`--master` 什麼時候加**：這一輪改過種子（`public/js/domain/seed.js`）就加 —— 不加的話 reset 之後主檔還是上一代的，
一份「一開始就是好的」合併檔貼上去會對不到主檔，要先到資料健檢一項一項把主檔對上。加了就跟正式站切換那天同一個做法
（[ADR-0143](./adr/0143-cutover-day-deletes-production-with-firebase-tools.md)：連主檔一起刪、重新載入種子）。
**代價**：你在 staging 上自己加或改的主檔（方案範本、警示、課程設定、拍 Abovee 記住的人員寫法）一起沒了 ——
先跑一次不加 `--yes` 的，它會數「其中 N 筆不是種子上的」給你看。設定那一份（排序權重、試算表網址與密鑰、LINE 模板、待辦首頁）與 AI 上限不動。

- 清的範圍跟備份一樣（客戶與額度、可用性、療程單、來訪、任務、壓表清單、隨手記、行事備註、表單、備忘錄），
  外加 Storage 上療程單的照片
- **不清**主檔與設定、白名單、稽核、AI 用量 —— 預演用的是 staging 上那一份主檔（加 `--master` 的話主檔照現在的種子重來，其餘照舊不清）
- 正式專案一律拒絕，沒有放行的旗標
- **清完之後 HTC 上的「隨手記（測試）」登出再登入一次**：清空是真刪，小工具只問「之後改過的」（ADR-0180），真刪的那幾筆它問不到、會一直留在桌面上；登出再登入就整份重讀（還原之後同一件事，見「五、還原演練」）

**staging 的畫面上有真名。** 在上面測試時，截圖、驗收清單、PR 內文一個真名都不帶；
會寫入資料的驗收步驟改在本機模擬器走（第六節）。

### 假資料只種在本機模擬器

`npm run seed:staging` 會把種子主檔**整份寫回去**（不只是加二十位假客戶），所以它**只准跑在
本機模擬器上** —— 對著 staging 一律拒絕（清空之後也一樣：那正是貼合併檔的前一步）：

```bash
npm run emulators          # 另一個終端機
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  npm run seed:staging -- --project demo-scheduler --yes
```

- 二十位假客戶（客戶A、客戶B…），六個月份的來訪、額度、任務、可用性，**一個真名都沒有**
- 可重現（同樣的參數跑出同樣的資料），而且會先清掉上一輪種出來的東西
- 種完到 `#/settings/health` 跑資料健檢，**應該一條都不報** ——
  這樣之後任何一條 finding 都一定是你改出來的

不加 `--yes` 就只印出打算做什麼。`--customers 200` 可以拿來壓測。

---

## 三、服務帳號金鑰

寫進真的專案（不是模擬器）需要一把。

Console → 專案設定 → **服務帳戶** → 產生新的私密金鑰 → 下載那個 `.json`。

**那把金鑰繞過所有 Security Rules，等於整個資料庫的萬能鑰匙。**

- 放在 repo **外面**（例如 `~/keys/`）
- 絕對不要 commit —— `.gitignore` 有三條規則擋著，但別去試它
- 用完就用完，不要傳給任何人

CI 需要兩把，放在 GitHub repository secrets
（Settings → Secrets and variables → Actions）：

| Secret 名稱 | 內容 |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | 正式專案那把 `.json` 的**全文** |
| `FIREBASE_SERVICE_ACCOUNT_STAGING` | staging 那把 `.json` 的全文 |

貼的是整個檔案的內容，不是路徑。

---

## 三之二、`firebase-tools` 為什麼釘在 13（別隨手升上去）

`.github/workflows/deploy.yml` 的 `FIREBASE_TOOLS` 是 `firebase-tools@13`。
**升上去，正式與 staging 兩邊的部署都會 403。**

原因：firebase-tools **14 開始**，`deploy --only firestore:…` 會先打
`serviceusage.googleapis.com` 問「Firestore API 有沒有開」。那個呼叫要
`serviceusage.services.get` 權限，而 Firebase Console →「服務帳戶」→
「產生新的私密金鑰」給的那個 `firebase-adminsdk` 帳號，**兩個專案上都沒有它**
（新專案的預設服務帳號也不例外）。

症狀特別容易誤判：**Hosting 那一步會成功，只有 Firestore 那一步失敗** ——
看起來像 secret 設錯了，其實不是。而且**重新產生金鑰沒有用**：
新金鑰還是同一個服務帳號、同一組角色。

> ⚠️ **這裡曾經寫錯過一次，記下來提醒自己別再犯。**
> 早先這裡寫著「staging 的服務帳號有這個權限，所以升上去不會壞」——
> 那是在一台**已經用 `firebase login` 登入過專案擁有者帳號**的機器上,
> 用 `GOOGLE_APPLICATION_CREDENTIALS` 指到服務帳號金鑰測出來的「成功」。
> firebase-tools 在有本機登入狀態時,不保證每一條程式路徑都真的只用
> 環境變數指定的那把金鑰 —— 於是那次「測試」量到的其實是**登入帳號**
> 的權限,不是服務帳號的權限,兩者混在一起看起來完全正常,直到 CI
> （沒有登入狀態,只有那把金鑰）跑出跟正式環境一樣的 403。
>
> **教訓：驗證「一把 service account 金鑰單獨夠不夠權限」，只有 CI
> 那種乾淨環境算數。本機只要曾經 `firebase login` 過，測出來的結果就不可信。**

### 想升上去的話，先補權限

Google Cloud Console → IAM 與管理 → IAM → 找到
`firebase-adminsdk-…@<專案>.iam.gserviceaccount.com` → 編輯 → 新增角色
**Service Usage Consumer**（`roles/serviceusage.serviceUsageConsumer`）。

指令版：

```bash
gcloud projects add-iam-policy-binding wellness-clinic-scheduler \
  --member="serviceAccount:firebase-adminsdk-XXXXX@wellness-clinic-scheduler.iam.gserviceaccount.com" \
  --role="roles/serviceusage.serviceUsageConsumer"
```

**兩個專案都要做**，然後才把 `FIREBASE_TOOLS` 改成 `firebase-tools@15`。
改完先推一次 `develop`（上 staging）確認綠了，再進 `main`。

**只信任 CI 的結果，不要信任本機的「測試」**（見上面那個框）——
除非你在一台從沒 `firebase login` 過的機器上、只用
`GOOGLE_APPLICATION_CREDENTIALS` 測，那才算數。

---

## 三之三、拍照辨識（那一支 Cloud Function）

為什麼長這樣：[ADR-0100](./adr/0100-the-first-server-code-and-its-five-locks.md)（防護與上限）、
[ADR-0101](./adr/0101-photos-and-privacy.md)（照片與隱私）。這一節只講怎麼做。

staging 2026-09-17 做過一次，**正式環境 2026-10-12 做了**（除了第 5 步的預算警示，那一步只有帳單的主人設得了）。
正式那一次不是照下面的指令打的：這台電腦的 `gcloud` 被防毒擋著，改用同一份登入打 REST ——
做的事一樣，下面的指令留著當作「每一步在做什麼」。換一個新專案時 `PROJECT` 換成那一個。

### 一次性設定（每個專案一次）

```bash
PROJECT=wellness-clinic-staging

# 1. 登入（第 8 步要用 application-default 那一份）
gcloud auth login
gcloud auth application-default login
gcloud auth application-default set-quota-project $PROJECT

# 2. 開 API —— CI 那把服務帳號沒有權限開 API，一定要本人開
gcloud services enable aiplatform.googleapis.com cloudfunctions.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com run.googleapis.com \
  firebaseappcheck.googleapis.com recaptchaenterprise.googleapis.com --project $PROJECT

# 3. Function 用的服務帳號：只有兩個角色，不用預設那個權限很大的 compute 帳號
gcloud iam service-accounts create ai-extract --display-name="拍照辨識" --project $PROJECT
for ROLE in roles/aiplatform.user roles/datastore.user; do
  gcloud projects add-iam-policy-binding $PROJECT \
    --member="serviceAccount:ai-extract@$PROJECT.iam.gserviceaccount.com" --role=$ROLE
done
```

4. **App Check**：Google Cloud Console → reCAPTCHA → 建一把網站金鑰（類型「分數」），網域填
   `$PROJECT.web.app` 與 `$PROJECT.firebaseapp.com`。然後 Firebase Console → App Check →
   把網頁應用程式註冊成 reCAPTCHA Enterprise，填那把金鑰。
   **API 那一頁一個都不要按「強制執行」** —— Firestore、Storage 按下去，app 會整個讀不到資料
   （拍照那一支 Function 自己在程式裡強制，不靠這一頁）。
   金鑰（`6L` 開頭，不是密鑰）填進 `public/js/firebase-config.js` 的 `APP_CHECK_SITE_KEYS`
5. **預算警示**：帳單 → 預算與快訊 → 兩個專案、全部服務、US$10（帳單帳戶是台幣就填 320）、
   50／90／100% 寄信。**只寄信，不會停** —— 真正的上限是設定 → AI 用量那一格
6. **Storage**（療程單照片）：Firebase Console → Storage → 以正式版模式建預設 bucket，位置
   **US-EAST1**（staging 建在那裡，兩邊一樣；之後改不了）
6b. **第一次推 Storage Rules**（bucket 建好之後馬上做）。正式版模式建出來的 bucket 是「全部拒絕」，
   沒推的話療程單那一頁存照片會一直說沒有權限：

   ```bash
   npx --yes firebase-tools@13 deploy --only storage --project $PROJECT
   ```

   看到 `released rules storage.rules to firebase.storage` 就好了（staging 2026-09-17 推過）。
   之後 `storage.rules` 改了由 CI 推（`deploy.yml` 的「部署 Storage Rules」那一步）。

   **CI 那一步要多一個角色**：firebase-tools 13 推 Storage Rules 之前會先問 serviceusage
   「Storage 的 API 開了沒」（跟「三之二」講的 14 版推 Firestore 那個檢查是同一種）。
   CI 那把服務帳號（`firebase-adminsdk-…`）沒有那個權限的話，那一步 403、整個 deploy job 紅
   （Hosting 與 Firestore Rules 已經推上去了，只有照片的 Rules 沒更新）。
   2026-09-17 查的：**staging 那把有**（`roles/editor`），**正式那把沒有**。
   所以正式環境要補**兩個**角色（2026-10-12 補了）—— Google Cloud Console → IAM → 找 `firebase-adminsdk` 那一個 →
   編輯 → 新增角色：
   - 「Service Usage Consumer」（`roles/serviceusage.serviceUsageConsumer`）：過得了上面那個「API 開了沒」
   - 「Firebase Storage Viewer」（`roles/firebasestorage.viewer`）：下一步它要問「預設 bucket 是哪一個」
     （`firebasestorage.defaultBucket.get`）。只補第一個的話，那一步換一個地方 403
6c. **讓 Storage 的 Rules 讀得到 Firestore 的白名單**。`storage.rules` 用 `firestore.exists()` 問
   `allowedUsers`，那要 Google 自己的 Storage 服務代理（`service-<專案編號>@gcp-sa-firebasestorage…`）
   有「Firebase Rules Firestore Service Agent」（`roles/firebaserules.firestoreServiceAgent`）。
   **沒有的話每一次存照片、看照片都是沒有權限，而 Rules 本身推得上去、看起來是好的。**
   firebase-tools 第一次推這種規則時會問「Grant the new role?」，但**非互動模式（CI、沒有終端機的工具）
   它直接跳過不問** —— 6b 那一步不是自己在終端機裡打的話，這個角色就沒有人給。
   查：IAM 那一頁勾「包含 Google 提供的角色授權」→ 找 `gcp-sa-firebasestorage` 那一列有沒有這個角色。
   兩邊都補了：正式 2026-10-12、staging 2026-10-16（9/18 staging 療程單存照片 403 很可能就是少了它）
7. **關掉 Gemini 的記憶體快取**（ADR-0101「Google 那一側」）。預設會把照片與抄出來的字在
   記憶體裡留 24 小時，關掉之後不留：

   ```bash
   curl -X PATCH \
     -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" \
     -H "Content-Type: application/json" \
     "https://us-central1-aiplatform.googleapis.com/v1/projects/$PROJECT/cacheConfig" \
     -d "{\"name\":\"projects/$PROJECT/cacheConfig\",\"disableCache\":true}"
   ```

   查現在的設定：同一個網址改成 `GET`，回來有 `"disableCache": true` 就是關了
8. 驗一次模型叫得到（一句話，不帶任何客戶資料）：

   ```bash
   curl -X POST \
     -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" \
     -H "Content-Type: application/json" \
     "https://aiplatform.googleapis.com/v1/projects/$PROJECT/locations/global/publishers/google/models/gemini-3.8-flash:generateContent" \
     -d '{"contents":[{"role":"user","parts":[{"text":"回一個字：好"}]}]}'
   ```

`config/ai` **不用手動建**：沒有那一份就是每月上限 US$10、沒暫停。

**不做**：調低 Gemini 的每分鐘配額 —— 新版 Gemini 在 Standard PayGo 是共用額度，
不能設單一專案的上限（2026-09-17 查的）。

### 部署那一支 Function

**CI 還不會部署它**（`deploy.yml` 只推 Hosting、Rules、索引）。CI 那把服務帳號部署
2nd gen Functions 要的角色牽涉好幾個 Google 的系統帳號，看到實際錯誤訊息再一條一條補進這裡。
所以現在是從本機、用擁有者帳號部署：

```bash
npm --prefix functions ci
npx firebase deploy --only functions --project staging
```

Function 的程式改了才要重新部署；只改 `public/` 的話推 `develop`／`main` 就好。

第一次部署時 firebase-tools 會**自己再開兩個 API**（`firebaseextensions`、`eventarc`），最後還會說
「沒有清理規則」—— 舊的容器映像會一直累積、每個月多一點點錢。補一次（只保留一天內的）：

```bash
npx firebase functions:artifacts:setpolicy --project staging --location asia-east1 --force
```

部署完驗一次「沒登入的人叫不動」：

```bash
curl -s -X POST -H "Content-Type: application/json" -d '{"data":{}}' \
  https://asia-east1-$PROJECT.cloudfunctions.net/extract
# → {"error":{"message":"Unauthenticated","status":"UNAUTHENTICATED"}}
```

---

## 三之四、桌面小工具（Android「隨手記」）

兩支 app、各接一個環境，可以裝在同一台手機上：

| | 套件名 | 接哪裡 | 裝在 |
|---|---|---|---|
| 隨手記（測試） | `tw.baofu.notes.staging` | staging | HTC |
| 隨手記 | `tw.baofu.notes` | 正式站 | 三星（測試版在 HTC 點過、說可以才裝） |

程式在 `android/`，為什麼這樣做見 ADR-0180。不上 Play 商店：走 Firebase App Distribution，**測試者只有她一位**（不公開下載）。

### 第一次設定（每個 Firebase 專案一次，主控台非點不可）

App Distribution 第一次要在主控台按一次「開始使用」，指令列開不了（沒按之前 CLI 回 404）：

1. 開 https://console.firebase.google.com → 選 **wellness-clinic-staging**
2. 左邊「執行」（Run）底下 **App Distribution** → 按「**開始使用**」（Get started）→ 同意條款
3. 換 **wellness-clinic-scheduler**（正式站）再做一次
4. 加測試者（只有她），指令列做得到：

```bash
npx firebase appdistribution:group:create "只有我" owner --project wellness-clinic-staging
npx firebase appdistribution:testers:add <她的 Gmail> --group-alias owner --project wellness-clinic-staging
```

正式站把 `--project` 換成 `wellness-clinic-scheduler` 再做一次。之後派送一律寫 `--groups owner`，指令與文件裡都不寫 email。

### 簽章鑰匙在哪

release 版用同一把鑰匙簽（兩個 Firebase 專案都登記了它的 SHA-1；換一把＝手機上裝好的要移除重裝、Firebase 重新登記）。**值一律不寫進 repo、不印進 log。**

- 筆電：鑰匙檔 `~/.android/baofu-notes-release.jks`，密碼在 `~/.gradle/gradle.properties` 的 `baofuNotesStoreFile`／`baofuNotesStorePassword`／`baofuNotesKeyAlias`／`baofuNotesKeyPassword`
- GitHub Secrets：`BAOFU_NOTES_STORE_BASE64`（鑰匙檔的 base64）、`BAOFU_NOTES_STORE_PASSWORD`、`BAOFU_NOTES_KEY_ALIAS`、`BAOFU_NOTES_KEY_PASSWORD` —— `android.yml` 推到 develop／main 時拿它們建一次 release，確認鑰匙還能用（**APK 不上傳成 artifact**：repo 是 public）
- 備份：私人 repo 的 `android-signing/`（鑰匙檔＋一份寫著那四行的 README）。換一台電腦：鑰匙檔放回 `~/.android/`、四行貼進 `~/.gradle/gradle.properties`

### 建一版、派送

**從合進 develop（正式版：main）的那一個 commit、`git status` 乾淨的 checkout 建**：筆電上還沒 commit 的改動會跟著建進去、派到手機上
（另開一個 `git worktree add <資料夾> origin/develop` 建最乾淨；`android/local.properties` 要複製過去）。

```bash
cd android
# 1. app/build.gradle.kts 的 versionCode 加一（同一個號碼手機裝不上去、App Distribution 也不會講有新版）
# 2. 建（JAVA_HOME 指到 JDK 21）
./gradlew :core:test :app:assembleStagingRelease :app:assembleProdRelease
./gradlew --stop
```

```bash
npx firebase appdistribution:distribute android/app/build/outputs/apk/staging/release/app-staging-release.apk --app 1:306220040308:android:dc49687824b0a172501121 --groups owner --release-notes "這一版改了什麼" --project wellness-clinic-staging
```

正式站：`apk/prod/release/app-prod-release.apk`、`--app 1:4875686059:android:80eb09363f4d1a8007a7ee`、`--project wellness-clinic-scheduler`。

### 第一次裝到手機

1. 手機上會收到 Firebase 寄來的邀請信 → 點「**開始使用**」（用手機的 Chrome 開，登入收信的那個 Google 帳號）
2. 照畫面「**下載 App Tester**」（Firebase 的派送 app）→ 手機問「允許安裝不明來源的應用程式嗎？」→ 點「設定」→ 打開「**允許這個來源**」→ 返回 → 安裝
3. 打開 App Tester → 看到「隨手記（測試）」（或「隨手記」）→ **下載** → 安裝（第一次一樣要對 App Tester 打開「允許這個來源」）
4. **手機上已經有一支同名的、是筆電直接裝的開發版**（例如 HTC）→ 先長按圖示 → 解除安裝，再從 App Tester 裝；鑰匙不一樣，蓋不過去。
   解除安裝會把桌面上的小工具一起拿掉，裝好要重放
5. 打開 → 用 Google 登入 →「把小工具放到桌面」（之後怎麼用見 `docs/操作手冊.md`「桌面小工具」）

### 更新

派送了新的一版 → 手機收到通知（或打開 App Tester）→ 點「更新」。設定、登入、桌面上的小工具都留著（小工具更新完自己重畫一次）。

### 換手機

新手機照「第一次裝到手機」走一次（邀請信還在信箱裡；或在主控台 App Distribution → 測試者 → 重新寄邀請）。舊手機解除安裝就好，資料都在 Firestore 上。

### 開發時接本機模擬器

`./gradlew :app:assembleStagingDebug -Pemulator` 建出寫本機模擬器（`demo-scheduler`）的那一支，HTC 用 `adb reverse` 接過來；步驟在 `.scratch/notes-widget/issues/06-android-toolchain-and-data.md`「做完時留下的」。debug 版用筆電的 debug 鑰匙，跟 App Distribution 的 release 版不能互蓋。

## 四、日常怎麼跑

```
從 main 開一個分支
      ↓
寫修法 + 一支會紅的回歸測試
      ↓
PR → CI 跑 npm test 與 npm run test:rules
      ↓
合進 develop → 自動上 staging
      ↓
會寫入的路在本機模擬器點過；staging（真資料的預演）給她點
      ↓
PR develop → main → 自動上正式
```

急件要跳過 staging 的話，直接 PR 進 `main` —— 測試照樣會跑。
但**只在真的急的時候**：staging 存在的理由就是不要在真資料上第一次執行一段新程式。

---

## 五、還原演練（每個月一次）

備份如果沒有被還原過，它只是一個 JSON 檔。

```bash
# 1. app 的設定頁 → 匯出備份（不用勾稽核），下載下來的檔案搬到 .local/references/
# 2. 開模擬器（另一個終端機）
npm run emulators

# 3. 先看它打算做什麼，再真的還原到模擬器
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  node scripts/restore-backup.mjs .local/references/排課系統備份-2026-09-02.json --project demo-scheduler --dry-run
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  node scripts/restore-backup.mjs .local/references/排課系統備份-2026-09-02.json --project demo-scheduler --wipe --yes
```

**還原到模擬器與 staging 時，試算表的網址與密鑰不帶**（`settingsFor()`）：備份裡那一份是正式站的，帶過去會推到正式的試算表。
那個專案自己原本填的照舊；本機模擬器就算填了真的網址也不推。

**備份檔放 `.local/references/`，不要放在程式資料夾的最外層。** 它裡面是全部客戶、健康資訊與試算表的密鑰，
而這個 repo 是公開的。`.gitignore` 現在任何一層的 `排課系統備份-*.json` 都擋（改了檔名就擋不到），
`.local/` 是整個資料夾都擋 —— 放那裡不用記得檔名長怎樣。

腳本最後會逐個集合數一次，數字對不上會以非 0 離開碼結束。

**還原到真的專案之後，手機上的「隨手記」登出再登入一次**（整份重讀）：還原回來的那幾筆 `updatedAt` 是備份那一刻的，
小工具的背景同步只問比上次新的，問不到它們（ADR-0180）。

**療程單的照片不在備份裡**（ADR-0101）：還原的是抄出來的列，照片檔要是原本那個專案的
Storage 裡還在就看得到，不在的那一張卡會寫「照片不在備份裡」—— 那是預期的，有紙本正本。

**2026-10-05 起演練只對著模擬器**（ADR-0118）：staging 上放的是她的預演資料，
`--wipe` 會把備份裡沒有的那幾筆標成已刪除 —— 演練一次就把預演弄亂了。

三條寫死的安全規則：

- 沒有 `--yes` 就不寫任何東西
- 沒有 `--allow-prod` 就**拒絕**跑在正式專案上
- `--wipe` 是軟刪除（寫 `deletedAt`），不是真的刪 —— 跟 app 自己的刪除同一條路

---

## 六、本機

```bash
npm run emulators   # Auth + Firestore + Functions + Hosting + Storage，開在 127.0.0.1:5000
npm test            # 純函式測試與靜態守衛，不用模擬器
npm run test:rules  # Firestore 與 Storage 的 Rules，會自己起一組模擬器（要先關掉別的）
npm run test:e2e    # Playwright，要模擬器在跑
```

模擬器裡的拍照辨識**不叫 Gemini**：它照 `tests-e2e/fixtures/ai/` 回假抄字，
防護照樣跑（ADR-0101：CI 與 E2E 永遠不送真照片）。第一次起模擬器時
`start-emulators.sh` 會自己裝 `functions/` 的套件。

本機的 `localhost` 與 `127.0.0.1` 一律連模擬器，
專案 id 是 `demo-scheduler` —— `demo-` 開頭讓 Firebase 進入完全離線模式，
任何沒被模擬到的服務會直接報錯，而不是安靜地打到真的專案上。

那個 id 要跟三個地方一致（`firebase-config.js`、`start-emulators.sh`、
E2E 的 fixture），`tests/env.test.js` 盯著。

---

## 七、上線前檢查表

每一次合進 `main` 都要看的（2026-09-01 的舊版在 `.scratch/PRODUCTION_AUDIT.md` §3.4，那一份不再更新）：

- [ ] **開進 `main` 的那一支 PR 上，「全量 E2E」六份都綠了嗎** —— PR 一開就自己跑（`e2e-full.yml` 的 `pull_request: branches: [main]`），
      不用另外按；它不是必要檢查，紅著也合得下去，所以合之前自己看一眼。要重跑：`gh workflow run e2e-full.yml --ref develop`
- [ ] 改了 `public/` 底下任何檔案 → **`sw.js` 的 `VERSION` 加一、`npm run shell:snapshot` 跑了嗎**
      （`tests/shell-version.test.js` 擋著：程式檔先用手機裡的，忘了加一她的手機會永遠停在舊版，ADR-0167）
- [ ] 改了 `SYNC_FORMAT` → 回 Google 試算表重新貼一次 `.gs` 並**重新部署**。**沒升版、只改了 `sheets/readonly-report.gs` 也要重貼**；
      **2026-11-05 起那一份 Apps Script 還要加「Google Sheets API」服務**（在部署新版本之前；步驟在 `sheets/README.md`「升版之後」）—— 沒加照樣推得上去，只是慢
      （2026-11-05 批次讀寫與「比較舊的那一包不畫」，ADR-0174）—— 沒重貼照樣推得上去，只是跑的是舊的那一份
- [ ] 改了 `firestore.indexes.json` → 部署後到 Console 確認索引真的「已啟用」
- [ ] **切換那天**（ADR-0118）照下面「切換那天」那一節做；staging 上記的東西**不搬**。切換之後 staging 照樣可以 `staging:reset` 重來
- [ ] 部署後確認新版真的在跑：**手機上打開 app → 最上面跳「有新版本・點一下更新」→ 點**（2026-10-21 起程式檔先用手機裡的，
      不點就是舊的那一份；剛部署完的第一次打開可能還沒裝好，關掉再開一次）。跳不出來：`curl -sI https://<那個站>.web.app/sw.js | grep -i cache-control` 是 `no-cache`，
      `sw.js` 的 `VERSION` 真的變了；還是不行就 設定 →「程式」→ 重新下載程式。連推兩次時 Actions 上第二次是「等待中」
- [ ] 部署後在那個環境跑一次 `#/settings/health`，**跟部署前比**：多出來的是不是這一輪的「種子有、你沒有」那幾列（主檔在跟上新版，由上往下按完）？
      其他的多出一堆＝新版寫壞了東西。**切換那天例外**：主檔是剛載的種子，主檔那幾列應該都是 0
- [ ] 改了主檔的形狀（多一個欄位要她自己填）→ **她自己要做一次的那幾步**
      有沒有寫進 [操作手冊](./操作手冊.md) 的最後一節
- [ ] 改了 `functions/` → **從本機部署一次 Function**（「部署那一支 Function」，`--project` 換成正式）——
      CI 不會替你做。沒部署的話正式站跑的是上一版的提示詞與防護，而畫面上看不出來
- [ ] 正式環境的「三之三」2026-10-12 做完了（API、服務帳號、bucket、Storage Rules、CI 那把的兩個角色、
      Storage 服務代理的角色、App Check 金鑰、關快取、Function）。**只剩第 5 步的預算警示**

### 切換那天（2026-10-09 決定：正式站連主檔一起刪掉、重新載入種子）

> **2026-10-20 做完了，之後不再切換**（[ADR-0165](./adr/0165-after-cutover-production-is-the-only-copy.md)）。正式與 staging 寫進同一份：
> 現在的種子＋合併檔 v10（34 位客戶、174 筆額度、227 天來訪；10/20 以前的雜事只留兩筆休假）。
> 實際做法跟下面的步驟不一樣（她放行之後由 Claude 做）：本機模擬器上讓 app 自己的匯入跑一次 →
> 整份傾印 → 兩個專案清空（登入白名單、AI 用量帳本留著；稽核與試算表推送設定一起清掉）→ 寫進去 →
> 整份讀回來逐欄比對（兩邊各 578 份，一模一樣）。腳本在 `.local/references/cutover-2026-10-14/`
> （`emu-import.mjs`、`fresh-dump.mjs`、`fresh-write.mjs`），憑證是她本機的 ADC，不用服務帳號金鑰。
> 匯完資料健檢只剩「狀態異常」：10/17、10/19 還是已確認的那幾天（簽療程單勾掉就好）。
> 下面那幾步留著當紀錄。

這一天連主檔一起刪掉、重新載入現在的種子。為什麼這樣刪、為什麼留那三類見 [ADR-0143](./adr/0143-cutover-day-deletes-production-with-firebase-tools.md)。
**挑一天收工之後做**：合併檔裡今天以前與今天的來訪匯進來直接是**已完成**（ADR-0029），
今天還沒來的客人會被記成來過。當天沒來的那幾段匯完自己去日曆改成未到。

0. **先確定正式站已經是這一版**（這一輪合進 `main`、Actions 上「測試與部署」三個部署步驟全綠）：
   `curl -sI https://wellness-clinic-scheduler.web.app/js/app.js | grep -i cache-control` 是 `no-cache`；
   設定 → 舊資料匯入 那個框裡的灰字寫著 `baobao-merge/v10`。**還是舊版就先不要往下做** —— 舊版的「載入種子資料」載的是舊種子（還有 EECP體驗、點滴8），也收不下 v9 的合併檔（段的記一句、已取消的段、長備註）。
1. **備份**：正式站 設定 → 匯出備份（**勾「含稽核紀錄」**，因為等一下稽核會刪掉），檔案搬到 `.local/references/`，
   `git check-ignore -v .local/references/<檔名>` 確認擋住。順手打開檔案看一眼客戶數與來訪數，之後對帳用。
2. **刪之前抄下來**（刪掉就只剩備份裡有，合併檔不會帶回來）：設定 → LINE 回覆模板裡你改過的那幾則、排序權重那一頁的**每一個數字**（四個權重＋四個天數／分鐘，共八格）、
   試算表報表的網址與密鑰、AI 用量的每月上限與「暫停」有沒有開，以及**你自己在正式站加的主檔**（方案範本、營養品、合作機構、警示 —— 種子上沒有的那幾筆）。
3. **刪**：用本機的 firebase-tools（她本人的登入，`npx firebase login`），**一類一類點名**，不用 `--all-collections`。
   刪之前先到主控台的 Firestore 看一眼每一類各有幾筆，跟第 1 步的備份對一下。
   **下面每一行都是真的刪**，一行一類、十行，一行一行貼（每一行會問一次「確定嗎」）：
   ```bash
   npx firebase firestore:delete customers --recursive --project prod
   npx firebase firestore:delete visits --recursive --project prod
   npx firebase firestore:delete tasks --recursive --project prod
   npx firebase firestore:delete batches --recursive --project prod
   npx firebase firestore:delete notes --recursive --project prod
   npx firebase firestore:delete events --recursive --project prod
   npx firebase firestore:delete formInvites --recursive --project prod
   npx firebase firestore:delete formResponses --recursive --project prod
   npx firebase firestore:delete audit --recursive --project prod
   npx firebase firestore:delete config --recursive --project prod
   ```
   - 每一行問「確定嗎」的時候，**看清楚專案是 `wellness-clinic-scheduler` 再按 y**（不加 `--force`）
   - `--recursive` 會連子集合一起刪：客戶底下的額度、可用性、療程單；`config` 底下的主檔（`config/app/<種類>`）、設定（`config/app`）與 AI 上限（`config/ai`）
   - **不刪的三類**：`allowedUsers`（白名單）、`aiUsage`（AI 的帳本）、`playbooks`（備忘錄）—— 上面那十行裡沒有它們，不要自己加
   - 療程單的照片在 Storage：正式站還沒存過照片（「三之三」6、6b 做完之前存不了），有的話到主控台 Storage 刪 `treatmentSheets/`
4. **載入種子**：打開正式站 → 設定 → 頁面上「還沒有任何主檔」那一張 →「載入種子資料」。載完跑一次 `#/settings/health`：
   主檔那幾列（器材、診間、課程、品項、人員「少了／跟建議的不一樣」）**應該都是 0**。不是 0 就停下來，先不要匯入。
5. **重填設定**（第 2 步抄下來的，沒填的那一格是預設值，而且畫面上看不出來）：
   - 設定 → 排序權重：w1～w4、來訪內時段間隔、幾天沒回覆就跳紅色、健檢做完幾天內要問到報告、拿到報告幾天內要寄給醫師並約好二返
   - 設定 → LINE 回覆模板：你改過的那幾則
   - 設定 → 試算表報表：網址與密鑰（「讓它自己推」那一張）
   - 設定 → AI 用量：每月上限、「暫停」有沒有開（正式站拍照開通之後才用得到）
   - 你自己加的主檔：照第 2 步的清單在設定頁一筆一筆建回來
6. **匯入**：產一份帶人員名單與電話名單的合併檔（`merge.mjs … --chart-numbers .local/references/chart-numbers.json
   --staff-names .local/references/staff-names.json --phones .local/references/phones.json --today <那一天>`；電話名單先用
   `phones.mjs` 從最新的 Abovee 擷取結果建，見 `.claude/skills/calendar-sheet-merge/SKILL.md`）→ 設定 → 舊資料匯入 → 貼上 →「讀進來」：
   「會寫進去什麼」第二行是「人員：N 位會改成全名」—— **人員的名字跟著這一份一起改好**，不用先去設定頁改
   （ADR-0141）；下面一行「N 位帶電話」。確認數字跟第 1 步的備份對得上再按「開始匯入」。
7. **試算表**：正式站接的那一份 Google 試算表重貼 `.gs` 並重新部署（`sheets/README.md`「升版之後」）—— 這一輪多了「做的比買的多，剩餘標紅」，
   不重貼的話照舊只有剛好 0 的那一格紅。

> **2026-10-19 那一輪（上線前補的）**：`SYNC_FORMAT` 從 7 跳到 8（沒變的那幾頁不重畫、抬頭那一行印病歷號、設定頁多「整份重畫」，ADR-0161），
> staging 與正式各自接的那一份試算表都要**重貼 `.gs` 並重新部署**，同下面那一輪的步驟。重貼之後第一次推送每一頁都會重畫一次
>（還沒記過指紋），之後沒變的那幾頁只改產生時間那一列。**貼的是這一輪合進 develop 之後的那一版**：`.gs` 在同一輪又改了一次
>（`onEdit` 有人手改就拿掉那一頁的指紋，下一次推送畫回來）—— 10/19 那天先貼過的，要再貼一次。
>
> **2026-10-05 那一輪**：`SYNC_FORMAT` 從 6 跳到 7（沒有額度的段 —— n返、功醫門診 —— 的記一句印在來訪紀錄那一行），
> staging 與正式各自接的那一份試算表都要**重貼 `.gs` 並重新部署**，同下面那一輪的步驟。
>
> **2026-09-24 那一輪**：`SYNC_FORMAT` 從 5 跳到 6（來訪紀錄一段一行帶狀態、多一段「買過什麼」），
> staging 與正式各自接的那一份試算表都要**重貼 `.gs` 並重新部署**（步驟在 `sheets/README.md`「升版之後」）。
> 沒重貼的那一份會整包拒收，設定 → 試算表報表那一張卡會講出來。
>
> **2026-09-06 那一輪**：`SYNC_FORMAT` 從 3 跳到 4（試算表多了「這一天用了哪一台」
> 的註記），所以 `.gs` **一定要重貼並重新部署**。另外還有三步要她自己做一次
> （課程改名、器材選課程、資料健檢按兩列），列在
> [操作手冊 §九](./操作手冊.md#九升上去之後要做一次的三件事)。
