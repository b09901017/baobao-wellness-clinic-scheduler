# 05 沒拍到表頭的截圖（P1）

Status: todo
Blocked by: 04（提示詞同一版，重考一次）
動工前先讀：`.claude/rules/photos.md`、ADR-0099、`functions/transcripts/aboveeList.js` 開頭的註解、`docs/STAGING.md`

## 使用者要的
「先修這五個…」

## 為什麼會這樣
`aboveeList.js` 的 columns 寫「看得到**欄位名稱**的那幾欄」，沒表頭時模型照字面回空的。
畫面的句子（`aboveeConfirm.js` 288 與 535 `noNames`）一律叫人拍「含姓名的那一半」—— 圖上明明有姓名。

## 怎麼改
- 提示詞換成試改版（沒表頭照內容與左右順序認欄，「切掉一半的欄不抄」留著）＋ 04 的備註那一條。格式一格都不變
- 句子分三種：`columns` 空的或一列都沒有 →「這張沒讀到列 —— 再送一次，或把上面的欄位名稱一起拍進來」；有欄沒有姓名 → 照舊；`readable: false` → 照舊
- `conf` 開頭註解補 2026-12 這一版的考試結果

## 連動
`transcripts.js` 的 `ABOVEE_COLUMNS`（不變，兩份一樣的測試）；`tests-e2e` 拍 Abovee 那幾支釘著的句子；`scripts/ai-exam.mjs`；`docs/常見問題.md`「為什麼沒有讀到」；Function 沒重新部署之前 domain 行為跟以前一樣；正式 Function 她另外說

## 判準
- 有表頭 41 張、沒表頭 43 張重考：不比試改版（41/41、43/43）差
- 黏進課程的格數 ≤ 1，健康備註 0 格
- 右半張（只有診間那幾欄）照舊認成右半

## 過目之後改的（12/1，跟上面不一樣的照這裡；★ 主控自己重現過）


- 既有測試釘著提示詞的「切掉」「不要抄」「電話」（`abovee-halves-room` 109、`ai-transcripts` 97）：換版要留著這幾個詞
- 重考不是 `node --test` 盯得住的：結果寫進這一支底下
