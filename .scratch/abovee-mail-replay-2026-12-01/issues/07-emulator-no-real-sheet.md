# 07 模擬器不准推真的試算表

Status: done

## 看到什麼

2026-12-01 把正式站的快照載進本機模擬器演練匯入，確認框寫「十秒後自動同步到試算表」——
快照（`config/app` 的 `sheetSync`）帶著**真的試算表網址與密鑰**，app 打開 10 秒、每次存檔後 10 秒都會推（`data/sheetSync.js`）。
`.local/references/排課系統備份-*.json` 的 `settings` 也帶著，`restore-backup.mjs` 照寫進模擬器與 staging。

## 後果

- 很可能把演練的內容畫到她正式的那一份試算表（報表，資料庫沒動到）
- 模擬器的稽核時間比正式站新 → `.gs` 把正式站之後的推送當成比較舊的不畫（ADR-0174），要等正式站有新的寫入
- 還原到 **staging** 同一個形狀：staging 的網址被蓋成正式的

## 改法

1. `domain/sheetPushTiming.js` 的 `pushableUrl({ env, url })`：模擬器只推得到本機與保留給測試的網域（`.test`、`.invalid`、`.example`、`.localhost`）；只看 hostname。staging 與正式站一個字都沒變
2. 「開著沒有」只剩 `sheetSync.isConfigured()` 一支（它問 `pushableUrl()`）；設定頁那張卡改問它，填了但不推的講 `SHEET_BLOCKED_SAY`
3. `scripts/restore-backup.mjs` 的 `settingsFor()`：目標不是正式站就不帶 `sheetSync`（寫入是 merge，那個專案自己原本的照舊；災難還原到正式站整份帶）

## 牽連

| 用 `isConfigured()` 的 | 影響 |
|---|---|
| `home.js`、`schedule.js`、`visitEditor.js`、`bulkCancel.js`（確認框那一句「十秒後自動同步」） | 模擬器填真網址時不講（真的不會推），其餘不變 |
| `sheetSync.run()` | 同一個地方擋，自動、重試、「立刻推一次」「整份重畫」都經過它 |
| `report.js`（以前自己算 `url && token`） | 改問同一支 |
| E2E 45、70、78 | 用的是 `.test`／`.invalid`，照推 |

測試：`tests/sheet-push-target.test.js`、E2E 45 P5。
