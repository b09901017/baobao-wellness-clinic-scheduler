用 month-end-reconciliation skill 做 10 月、11 月月底對帳的「抄字＋像素校正」，先不要做最後的比對。建議 effort：high。

先完整讀：
1. CLAUDE.md
2. .claude/skills/month-end-reconciliation/SKILL.md，連同它的 references/ 和 scripts/
3. .claude/skills/pixel-exact-screenshot-extraction/SKILL.md
4. .scratch/abovee-mail-replay-2026-12-01/HANDOFF.md

要處理的 14 張（Abovee 整月預約清單，一頁 25 筆、瀏覽器縮小、有表頭與「共 N 筆」，我說縮放應該都一樣）：
- 11 月：.local/references/月底對帳/2026-11/截圖/01.png～07.png（共 175 筆）
- 10 月：.local/references/月底對帳/2026-10/截圖-1130寄的（7頁）/01.png～07.png

上次試過的：圖是從 Outlook 信裡抽出來的，寬約 1012～1194，每張不太一樣，先判斷 Outlook 有沒有又縮過一次。用現有「校正/」日期欄 0/175 吻合；重新校正失敗（Microsoft JhengHei UI，字級粗估 7～8，每個字級都擬不出色調）。11 月抄過一次在 2026-11/過程/抄字/，姓名幾乎全標 ??，只能參考。

做法：
1. 先只做一張（11 月 01.png），像素吻合了再套到其他 13 張。
2. 先用一般視覺讀（zoom.mjs 放大），再拿我有的資料收斂候選：app 的病歷號→名字（2026-11/過程/app-快照.json）、.local/references/圖片辨識參考/ 的課程、診間、服務資源、人員選項、staff-names.json、chart-numbers.json、以前驗證過的抄錄（.local/references/abovee-m5-m10/、月底對帳/2026-10/過程/）。最後才逐像素比對，吻不吻合只看像素；對不上的標「讀不準」，不要填一個最像的。
3. 記住每種縮放比例的經驗：.local/references/月底對帳/校正/ 底下一種比例一格（字型＋字級＋列距命名，放 profile.json、lut.npy、一行 README：哪一批、一頁幾筆、吻合率）。遇到新的一批先把以前每一格試過，挑日期欄吻合最多的；都不合才重新校正，成功就存成新的一格。現有的「校正/」「校正/第二組/」不蓋掉、要繼續能用；同一個月不同張可以用不同格。
4. 把「一頁 25 筆縮小的截圖怎麼做、比例庫在哪、怎麼加」寫進 SKILL.md 一小段。

產出：兩個月各一份合成＋驗證完的抄本。11 月放 2026-11/過程/；10 月放 2026-10/過程-1130/（不動 2026-10 既有的 截圖、過程、結果）。需要的話替 run.mjs 加參數，不改預設行為。列數要等於「共 N 筆」。

規矩：
- 只能改 .claude/skills/month-end-reconciliation/ 和 .local/references/月底對帳/。public/、functions/、tests/、.scratch/ 另一個對話正在改，不要動。
- 不碰 git（不 add、不 commit、不切分支）。
- 有真名的東西只放 .local/；放進 .claude/skills 的檔一個真名、病歷號都不能有（repo 是 public）。
- 正式站不寫，不叫 Gemini。被權限擋下就停，跟我說。
- 我的電腦會過熱：渲染一次最多兩個瀏覽器，不長時間滿載；跑很久的腳本每步印「[進度] 目前/總數 在做什麼」。

做完回報：圖是不是被縮過、用了哪種字型字級、兩個月各幾格吻合幾格、讀不準的是第幾張第幾列哪一欄（不寫姓名）、改了哪些檔、之後跑最後比對的指令。最後比對等 HANDOFF 的段 B 修完再做。
