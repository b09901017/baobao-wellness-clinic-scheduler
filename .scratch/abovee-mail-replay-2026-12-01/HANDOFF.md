# HANDOFF：信件截圖重放之後（2026-12-01，compact 之前寫的，15:00）

> **2026-12-02：這一輪做完了**，#243～#249 都在 main（v338）。現況看最後一節；上面的「分段」表停在 12/1 下午。還沒決定的 P4、P9～P12 在 `REPORT.md`。

**主控＝桌面 app 那個 session（`f40c01b4…`）。她會在同一個 session compact，compact 後照這份接著做。**
接手順序：這份 → `REPORT.md`（13 個問題、重現、原因，沒真名）→ 要名字與哪一張時 `.local/references/abovee拍照測試/2026-11-信件/紀錄.md`（編號一樣）。

## 她的原話（不要改她的意思）

- 12/1 上午：「就是我想要測試拍照便是這邊是否都可以了」「照時間順序一張一張的餵入app，當成當時我就是這樣一天一天拍的餵入」「要記得記錄下來遇到的問題以及如何重現」「可以自行選擇agent的模型以及effort」「有問題盡量問我」
- 「**先修這五個，並且要注意牽連ripple check**」＝ P1、P2、P5、P6、P7
- 「並且 10月 11月的月底對帳也幫我做」
- 「我這次一次每頁 25筆，放大縮小的幅度這 14張應該都是一樣的，你可以先驗證一張，以後如果是每頁 25比的就可以拿這次的經驗」
- 「我每次截圖的縮放比例可能都會有些微不同，但是同一批截的都會是差不多的，你可以記住每種比例的經驗，遇到不合的就在紀錄一次有以前做過的就試試看，並且可以先用你一般的視覺辨識完後再進行像素比對…而且我有付給你圖片辨識的參考資料，以及我有各種資料，都可以讓你圖片辨識的更準更有根據」
- 「因為我的五小時額度要用完了所以我才想用我額外的那 100美」「扣的是不是那 $100沒錯」
- 「我決定選這個資料夾整個對話都允許」＝ 終端機那個對話改 `.claude/skills/month-end-reconciliation/`
- 「**等額度重置再修**」
- 「額度恢復的時候想請你繼續修那五個修正，但是這個對話太長了我想要先compact」「compact完額度重置後**再確認一次問題以及kickoff的方向**」

## 答過、定了的

- 五個修正留在 Claude Code 主控做（不用 Cline）；抄字＋像素校正她用 $100 跑；**可以平行，最後的比對等修完**。
- 先修五個。其餘（P3、P4、P8～P13）她還沒說要不要做。
- 額度重置後由她開口（「開始修」之類）。**她開口之後先做「再確認一次」那一段，給她看方向，再動手。**

## 分段

| 段 | 做什麼 | 在哪做 | 狀態 |
|---|---|---|---|
| A | 10、11 月「抄字＋像素校正」 | **她的終端機**（`claude -p`，$100 API 額度，session `da8e4205-8105-4d53-8eeb-f1889ef0c030`），開場在 `A-開場.md` | **15:30 做完**（還沒完整驗收、沒 commit） |
| B | 修 P1、P2、P5、P6、P7 | 主控，分支 `claude/abovee-mail-replay-fixes`（從 develop `fc47c009`，12/1 16:00 還是最新） | 五個都用假名重現過、issue 01～05 寫好＋過目完；**她 12/1 說「照建議開始」，動手了** |
| C | 兩個月最後的比對與結果頁 | 主控 | **12/1 17:10 做完** |
| D | PR 進 develop、staging Function 部署 | 主控 | 等 B（與 C 看過） |

### A 的現況（15:30 做完，15:50 主控看過）

- 她的終端機已經停了（回到提示字元），不再有人在寫主資料夾。三次貼的指令 CLI 記帳合計約 US$6.28。
- 結果：11 月 175 列、1,473 格；10 月（11/30 寄的 7 頁）173 列、1,463 格，`逐像素.json` 裡沒有一格不吻合、沒有讀不準。11 月有 131 格（名字 100、服務資源 31）是舊抄本寫 `??`、由像素從候選裡認出來的。
- 抄本：`2026-11/過程/abovee.json`、`2026-10/過程-1130/abovee.json`；比例庫新一格在 `校正/`（微軟正黑體 UI、8.00、列高 27）。
- 改了 skill 六個檔（`tidy.mjs`、`pixel_verify.py`、`run.mjs`、`vocab.mjs`、`assemble.mjs`、`SKILL.md`），都沒 commit。它說 10 月舊 24 張整理逐像素一樣、11/9 那批重驗 1,463/1,463。
- 主控抓到一件：它最後補 SKILL.md 之後沒重跑測試，`no-secrets.test.js` 紅（「列高」接數字被當成人名＋病歷號，不是真名）→ 已改成 `列高<N>`。
- **還沒驗收的**：逐行看 diff、自己跑一次舊月份回歸、挑幾列用眼睛對圖（10 月的抄字是拿 11/9 驗過的 173 列切頁，不是重抄）。
- 段 C 的兩行（等 B 修完；會重新唯讀拍一份正式站快照）：
  - `node .claude/skills/month-end-reconciliation/scripts/run.mjs --month 2026-11 --library yes --more-vocab yes`
  - `node .claude/skills/month-end-reconciliation/scripts/run.mjs --month 2026-10 --shots ".local/references/月底對帳/2026-10/截圖-1130寄的（7頁）" --work ".local/references/月底對帳/2026-10/過程-1130" --library yes --more-vocab yes`

### $100 額度查到的（官方文件，subagent 整理、我沒逐條核對）

互動的 Claude Code（桌面、VS Code、終端機互動）扣不到；`claude -p` ＋連結組織的 API key 可以（她確認扣到了）。每個計費週期到期。
這台 `~/.claude.json` 另存一把舊 API key：新終端機沒設 `$env:ANTHROPIC_API_KEY` 就跑 `claude`，可能用到那一把（我試跑回 Credit balance is too low）。**沒動它**；我在 Bash 裡不要再跑 `claude -p`。

## B：五個修正（`public/js/domain/aboveeImport.js`，行號是 `fc47c009` 的）

| # | 症狀（重現那幾張） | 原因 | 方向 |
|---|---|---|---|
| P1 | 沒表頭的截圖一半讀 0 列，訊息叫人拍「含姓名那一半」（001～011） | `functions/transcripts/aboveeList.js`：columns 寫「看得到**欄位名稱**」 | 提示詞改成照內容認欄（試改版 `測試台腳本/aboveeList-試改版.js`：有表頭 41/41、沒表頭 22/43 → **43/43**）；畫面句子分「沒表頭／沒姓名」（`aboveeConfirm.js` 空白句與 `noNames`） |
| P7 | 「中心紀錄」黏進課程（065、067、074）：認不出課程 → 要自己選；**已取消那一列不取消、也不講**；現行提示詞還會把健康備註抄進來 | 提示詞沒講備註欄；`courseFrom()`（`domain/abovee.js`）不認開頭 | 提示詞講清楚（黏進去 13 格 → 1 格）＋`courseFrom()` 容忍後面黏字（要小心 IN/INDIBA 這種開頭相同的）＋認不出課程的已取消列，app 同一格有活著的要講 |
| P2 | 點滴品項換了當「已經記了」，扣錯那一包（032、036、082） | `sameCourseHere()` 546、`sameCourse()` 1654 不比 `ivProductId`；`chargeChangeOf()` 只管體驗／正式 | 品項（連額度）不一樣 → 「要改的」一行、預設勾、已完成鎖著只提醒；寫之前比對她看到的值。參考扣法那一條（ADR-0154）的整條路 |
| P5 | 改時間、原時段又排別的（052 對調、073）：新的勾著再記一次、舊的留著 | `absentFromPhoto()` 的 `onPhoto()` 2918 只看同一位同一時間、不看課；同一時間有認不得的人整格不比；`flagMoved()` 2192 跟著認不出；時間上有別的課 → 對不上（`reason: 'course'` 773） | 同一格要比課；剛好一對就走改期那條路（`move`）；拿不準的至少不先勾、講一句，並列進「app 有、照片沒有」 |
| P6 | 家人扣課後來才補上（071、096）：配到被扣那位自己那一段、還改診間 | `existingAt()` 519 的 `spare` 只問這一張別列認領沒有 | 先看「來的那一位」自己名下同一格有沒有同一門課 → 那是改扣法（扣到被扣那位身上），不是認領被扣那位的段；診間／床不一樣也不認領 |

- `codegraph impact`：`sameCourseHere`／`existingAt`／`crossCheck` 各 26 個符號（`alreadyInApp`、`photoDayPlan`、`resolveItem`、`readAbovee`、`mergedItem`、`recordGuestOnPhoto`、`withOldFamilySlots`、`claimTimeless`），`absentFromPhoto` 12 個（`aboveeConfirm.js` 的 `absentNow`／`paintBody`／`repaintRow`），`flagMoved` 64 個；測試主要是 `tests/abovee-*.test.js`。**`chargeChangeOf`、`aboveeDiffs` 那兩支還沒查。** 月底對帳的 `reconcile.mjs` 也叫 `readAbovee()`、`absentFromPhoto()`。
- 一定要照 `.claude/rules/abovee.md`：整張一起看的旗標 `resolveItem()` 的 `next` 與 `asRecorded()` 兩處都清；後處理順序 `claimHalves` → `mergeRows` → `claimTimeless` → `flagMoved` → `flagRepeats`；確認層提醒、確認框、寫入只讀 `photoDayPlan()` 那一份；`problemsPage()`／`changeLines()`／`rowTag()` 都要有位置（lessons 第五節）；同一件事的三個入口（壓表、來訪編輯器、拍 Abovee）。
- 可能推翻／補充的決定：ADR-0116、0129、0149、0153、0154、0170、0184、0185（動規則就補一支新的 ADR，舊的不改；先看 `docs/adr/README.md` 索引）。

### 她開口之後的順序

1. **再確認一次**：`git fetch`、看 A 的狀態（還在跑就不切分支）、重讀這份與 REPORT、用重放的快照把 P2／P5／P6／P7 各重現一次（假名的單元測試先紅）。
2. 照 `/kickoff`：五支 issue 寫在這個資料夾的 `issues/`，`graphify query` 找相關決定、`codegraph impact` 補完；派一個唯讀 subagent 過目（同時最多兩個）；把方向用圖或表給她看一次，要她決定的**一次一題、附建議**。
3. 一支一支：紅燈 → 綠 → 找同類（ast-grep／callers）→ `npm run verify` → commit。動 `public/` 升 `sw.js` VERSION＋`npm run shell:snapshot`。
4. 重放驗證：`.artifacts/photo-rig`（複製品，修完要把新的 `public`、`functions/transcripts`、`functions/lib` 再複製進去，`functions/index.js` 保留 rigModel 那一行）＋ `測試台腳本/`（`launch`→`signin`→`run.mjs`→`truth.py`→`after.py`；腳本裡的路徑指著已經不在的 scratchpad 就改）。備份還原用 `.local/references/排課系統備份-2026-10-22.json`。每張約 35 秒、整輪約 US$1；只重放出事那幾張也可以（先還原對應的快照）。提示詞重考：`exam.mjs`（約 US$0.75 一輪，走 staging 的 Gemini，不動資料）。
5. 審查（`/matt-code-review`）→ PR 進 `develop`、開 Auto-fix、CI 綠就合（她說過不用再問）→ **staging** 的拍照 Function 部署（`--project staging`）。`main` 與正式 Function 要她另外說。
6. C 最後比對。**提醒過她：正式站 11 月在 12/1 只有 7 筆來訪**，11 月比對大部分會列「app 沒有」，那是還沒記進去。10 月以前（11/9）對完過一次，這次是用 11/30 重截的那 7 頁再對。

## 規矩（別忘）

- 有真名的只放 `.local/`；這裡、commit、PR 一個真名都不寫。`node --test tests/no-secrets.test.js` 12/1 全過。
- staging、正式站的資料這一輪一個字都沒寫；會寫入的在本機模擬器。
- 不開 worktree。subagent 同時最多兩個。電腦會過熱，不長時間滿載。
- 測試台與模擬器已經關掉。`.artifacts/photo-rig` 留著（沒進版控）。

## 12/1 做完的

- Outlook 10/23～11/30 寄給自己的信全抓（掃兩遍沒漏），圖照時間命名；11/30 兩封放進 `月底對帳/2026-11/截圖/` 與 `2026-10/截圖-1130寄的（7頁）/`；`.local/references/README.md` 補一列。
- 第一輪現行提示詞、第二輪試改提示詞照日期重放到 11/30；13 個問題寫進 `REPORT.md`。
- 這個資料夾（`.scratch/abovee-mail-replay-2026-12-01/`）**還沒 commit**，跟 B 的第一個 commit 一起進。

## 還沒決定（B 做完再問她）

P3（同一時間第二門課記不進去）、P4（按了「健檢不是我排的」不會自己勾）、P8（認不得人的已取消列不提醒）、P9（兩筆同名額度每列都要選）、P10（一列還差一步整張存不了）、P11（25 筆縮小圖 app 讀不準：換 100% 或一頁 10 筆）、P12（三樣檢查同時段每次喊重疊）、P13（「三反 30」不認得）。P3、P8 跟 P5、P7 同一塊程式，動工時看要不要順手，先列給她。

## 12/1 16:00 再確認那一輪

- spec 與 issues/01～05 寫好，唯讀 subagent 過目一次，抓到的併進每支「過目之後改的」；★ 是主控自己重現過的。
- 她 12/1「照建議開始」，答案在 `spec.md`「她決定的」。
- 真名掃描只看被追蹤的檔：這個資料夾還沒 add，commit 前 `git add` 之後要再跑一次（12/1 已先把誤判的字改好，3 過 0 失敗）。

## 12/1 17:30 五個修完＋審查

- 01～05 各一個 commit；審查（獨立 subagent，唯讀）抓到 13 條＋4 條小的，**全部先寫紅燈再修**（`tests/abovee-claims-review.test.js`），隨機 2 萬多組沒有「算錯又沒講」的。
- 段 A 驗收：diff 逐行看過、故意改錯六格都抓到、舊月份回歸 1,463 格；另外一個 commit。
- 重考定版提示詞：84/84 讀到、575 列（跟試改版逐張列數一樣）、黏進課程 0 格（現行 63/84、黏 13 格）。US$0.755。
- 整個月重放（不開瀏覽器，`考試/定版 1201`（資料夾名沒有空白） 的字＋快照，腳本在 `測試台腳本/replay.mjs`）：同一份字，舊程式多扣的 11/12 那三段沒了；11/25 家人那一段改成提醒。
- 還沒做：PR、staging Function 部署（要做）、C 最後比對。

## 中途發現

1. 同一格二返改成三返 —— 審查說 02 之後會變成「二返搬走、三返沒記」，一起修了（ADR-0186 第 7 點）。

## 12/1 17:10 段 C、D

- **10 月**：要處理 0 件（2 件合併扣課她答過）、Abovee 99／app 98／試算表 98，**跟 11/9 那次一模一樣**（差的 1 次是 10/30 合併扣課，她答過）。結果頁 `2026-10/過程-1130/結果/`。
- **11 月**：175 列逐像素全過；正式站 11 月只有 7 筆（全在 11/11、都還是已確認）→ 要處理 95 件：app 沒有 81、家人用這一位的額度 app 沒有 5、還沒簽 7、合併扣課 2。**不是對不上，是 11/3 起沒有記進正式站**。結果頁 `2026-11/結果/`。
- `run.mjs --work` 漏建結果資料夾，修了（052dd882）。
- PR #243（base develop），Auto-fix 開著；整套 E2E 跑著。還沒做：CI 綠 → 合 → staging Function。`main` 與正式 Function 要她說。

## 12/1 晚 審查四條（issue 06）

- 分支 `claude/abovee-review-four`（從 develop `5982ef08`），四條各一個 commit（第 2 條是其餘三條的底，先做），ADR-0187。`public/` 是 v335。
- 先想的情境表在 `issues/06-review-four.md`；測試四支：`abovee-family-other-comer`、`abovee-family-own-first`、`abovee-family-two-rows`、`abovee-cancel-and-move-in`。
- 看過、刻意不做的：被扣那一位身上已經有他那一段、他自己名下也忘了取消 —— 靠「app 有、照片上沒有」列出來。

## 12/1 深夜 段 D：11 月匯進正式站、上 main

- **PR #245 合進 develop（`fafb9403`）、PR #246 合進 main（`33da27f7`、v336）**，正式站部署好；正式的拍照 Function 也部署了（#243 的提示詞）。
- **11 月匯入**：正式站唯讀快照 → 模擬器走 app 自己的確認層（抄本照天分批，不叫 Gemini）→ staging 先寫、對帳 → 她說「可以，寫進正式站」→ 308 份（備份 → 試跑 → 寫 → 整份讀回，只動那 308 份）。腳本與快照在 `.local/references/月底對帳/匯入-2026-12-01/`。
- **對帳**：正式站 11 月要處理 0（答過 2）Abovee 89／app 88／試算表 88；10 月 0（答過 2）99／98／98。
- **重查**：另寫一套算法把 175 列逐列對正式站，全對上；她給的新 `.ics`（12/1）也對得上；`.ics` 裡 12/2 以後 app 沒有的 6 筆備註她說可以，寫了。
- **模擬器推真的試算表**：演練時很可能推過她正式的那一份（issue 07，已修）。她要打開正式 app 讓它推一次蓋回來。
- 等她的（都在記憶的 backlog）：三位要不要建、11/11 健檢時間、12/16 二返的醫師、新的 `.xlsx`。
- staging 代點（#245、#243 與還沒點的清單）：另一個 session，報告在 `.scratch/staging-browser-test-2026-12-01/`。
- **12/2 凌晨**：issue 07（PR #247，模擬器不推真的試算表）、staging 代點找到的兩處字句（PR #248）、#249 把兩支帶進 main。
