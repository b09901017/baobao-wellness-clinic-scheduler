# 02 改了時間、原本那一格又排了別的（P5；P3 同一個判斷）

Status: done
Blocked by: 01（同一塊後處理，免得互蓋）
動工前先讀：`.claude/rules/abovee.md`、ADR-0108、0129、0144、0149、0153、`tests/abovee-moved*.test.js`、`tests/abovee-absent*.test.js`

## 使用者要的
「先修這五個…」；10/15「我都在abovee改好了，不用再叫我去取消和重排啊」

## 為什麼會這樣
三個地方都只看「同一位、同一個時間」，不看是不是同一門課：
1. `flagMoved()` 的 `seen`（2192）：15:30 照片上有一列（別的課）→ 以為 15:30 那一段有人對到了 → 認不出改期
2. `crossCheck()` 773：app 那一格有別的課 → 對不上（`course`），這種列 `flagMoved()` 不看（只看 `new`），之後那一格空出來也不重判
3. `absentFromPhoto()` 的 `onPhoto()` 2918：同一個時間有列就當成在照片上；同一個時間有一列認不得的，所有人那一格都不比

## 怎麼改
- `seen` 改成「時間＋課程（器材）」；課程認不出來的那一列照舊擋整個時間（保守）
- `flagMoved()` 也收對不上（`course`）而且沒取消的列；拿得準才轉成 `move`，拿不準**照舊對不上**（不變成新的）
- 配完改期之後再看還是對不上（`course`）的列：app 那一格每一段都**已經有別的列認走**（同一時間的已經記了、或勾著要搬走的改期）→ 這一列重判成新的（P3 就是這一條）；勾照 `photoWantsChecked()`。**只有那一格真的會空出來或另有其主才算** —— 改期那一列沒先勾的，這一列也不先勾
- `onPhoto()`：同一時間要同一門課；課程認不出來的列、以及對不上（`course`）而且還沒解的列，照舊算在照片上（那一列已經在要你看，不重複喊）
- 認不得人的那一列：課程認得出來而且跟這一段不一樣 → 不擋；一樣或讀不出來 → 照舊不列
- 取消的列照舊算「照片上有」（同一門課）

## 連動
後處理順序（`claimHalves`→`mergeRows`→`claimTimeless`→`flagMoved`→`flagRepeats`）；重判成新的要走 `resolveItem()` 那一套預選，還要趕在 `flagRepeats()`／`linkBatchExams()` 之前；`checkMoves()` 撞期驗的是套完之後（兩段對調時彼此不可以算撞）；`claims`（一對一）；`photoDayPlan()` 同一天兩個改期一起套；「換一位」時 `resolveItem()` 只有單列（別列認走的看 `items`）；`reconcile.mjs` 438 的 `course` 那一格、`absentFromPhoto({ everyone: true })`；`alreadyInApp()` 存檔前那一道

## 判準
- 對調（14:15 SIS ↔ 15:30 三樣）：套完 `counts()` 每一筆都不多扣、app 上沒有多的段
- 10:00 點滴 → 10:00 三返＋10:30 點滴：點滴搬、三返記成新的
- 同一天上午、下午各一段 SIS：不會互相搶（既有測試不能紅）
- 照片只拍到同一天的第二段（真的是另一段）：照舊新的
- Abovee 上同一格換了課（app SIS、照片 IN）：照舊對不上一件，不會又多喊一件「照片上沒有」
- 改期那一段 app 上已完成：不搬、講

## 過目之後改的（12/1，跟上面不一樣的照這裡；★ 主控自己重現過）


分兩步，**寧可少勾一個，不要多扣一次**：

- **第一步（P3，`claimHalves()` 之前）**：對不上（`course`）的列，app 那一格每一段（照 `sameAttendee()` 濾過的）都已經被同一張照片**同一格的別列**認走（已經記了、或對不上但有 `slotIndex`：`bothOpen`、`futureNoShow`、`appDoneStays`…★）→ 重判成新的、照 `photoWantsChecked()` 勾。排在合併扣課之前，才不會跳過 `mergeRows()`／`claimTimeless()`
  - 這一列自己在那一天**另有一段同一門課還沒被照片認走**（可能是改期：app 10:00 ILIB＋11:00 SIS、照片只拍到 10:00 兩列）→ 重判成新的可以，但**不先勾**、帶 `movedFrom` 那一句
- **第二步（`flagMoved()` 之後）**：那一格是因為別列**改期搬走**才空的 → 重判成新的、**一律不先勾**、講「10:00 那一段改到 10:30，這一格空出來了 —— 確定再勾」。不先勾就不怕 `checkMoves()` 或她按掉改期之後那一列還勾著（`flip()`）。要她多點一下
- 重判要有繞過 773 的路（`resolveItem()` 會再打回 `course`）；轉成 `move` 時 `asRecorded()` 要清 `reason`／`appStatus`
- `seen` 的合併扣課後半，器材取 `merged.parts` 自己那一列的
- 對調：`rebookSlot()` 原位取消、接尾巴，`slotIndex` 不會跑；`checkMoves()` 現在一列一列驗、兩段必互撞 → 改成同一位同一天勾著的改期**一起套完再驗**
- P3 的列換走再換回來，單列判不出別列認走 —— `resolveItem(…, items)` 有 `items` 時要看
- 對調的測試，照片前後要有別列（頭尾那一個時間不算在範圍裡）

## 做完時留下的

- `tests/abovee-slot-taken.test.js`；「第二步」不是接在 `flagMoved()` 後面補一列，而是把那幾列換成新的**整串後處理重跑一次**（合併扣課、沒時間的舊段不會被跳過）
- 真的重放那一天（三樣檢查一起改時間）本來就互相重疊 → `checkMoves()` 認「搬之前就疊著」的那一對，不然整組不先勾
- 中途發現（沒修，記在 HANDOFF）：`sameCourseHere()` 不比返數 —— app 二返、Abovee 同一格改成三返，會說「已經記了」
