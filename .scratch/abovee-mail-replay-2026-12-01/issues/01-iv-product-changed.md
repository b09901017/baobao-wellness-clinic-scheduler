# 01 點滴品項換了，照 Abovee 改（P2）

Status: done
Blocked by: 無
動工前先讀：`.claude/rules/abovee.md`、ADR-0149、ADR-0154、`tests/abovee-move-and-charge.test.js`、`tests/eecp-one-course.test.js`

## 使用者要的
「先修這五個，並且要注意牽連ripple check」；10/15「次數不能弄錯這很重要 ! !」

## 為什麼會這樣
`sameCourseHere()`（`aboveeImport.js` 546）只比課程與器材。兩種點滴是同一門課，品項不比 → 「已經記了」一句都沒有，簽單扣原本那一包。
改期那一對（`movedSlots()` 2245）也不比品項：改時間又換品項 → 搬過去、照扣舊的那一包（12/1 重現）。

## 怎麼改
- 新的 `ivChangeOf(item, visit, hit, ctx)`，跟 `chargeChangeOf()` 同一個形狀、走同一條路（`ivChange`／`adoptIv`／`ivLocked`）：
  照片讀得出品項、app 那一段有品項、兩個不一樣才算（有一邊空著不比 —— 空著補上不在這一支）
- 扣哪一筆：現在扣的那一筆沒寫品項 → 只換品項、額度照舊；寫了 → `entitlementChoices()`＋`obviousEntitlement()` 裡品項一樣、還有剩、剛好一筆的；挑不出來 → `entitlementId: null`、不先勾、講去日曆選
- 那一段沒扣額度（送的／體驗）→ 只換品項
- 預設勾照 `adoptCharge` 那幾個條件（認得人、讀到全部來訪）；已完成鎖著只提醒（`needsAttention()`）
- `applyPhotoIv()`：只動 `ivProductId`、`entitlementId`、`endsAt`（品項自帶時長）；寫之前比她看到的品項與額度；排在扣法之後、狀態之前
- **同一個時間 app 上有兩種點滴**：`same` 先挑品項一樣的那一段（不然兩列都認第一段，狀態會改錯段）
- `rebookedHere()`（`sameCourse()` 1654）**不要**加比品項：取消腸道、同格重約護肝，要走「取消的那一列不比、護肝那一列換品項」；加了會一列取消、一列改同一段
- `looksRepeated()` 本來就比品項，不動；`sameRow()` 不動

## 連動（同扣法那條路，一站都不能少）
`resolveItem()` 的 `next`、`asRecorded()` 清旗標；`resolveItem()` 與 `flagMoved()` 兩處算；`checkMoves()`；`recordedSay()`；`offersChange()`；`changeLines()` 的 `FIELD_OF`；`needsAttention()`；`wantsWrite()`；`photoDayPlan()`（missed、done、rows）；`aboveeConfirm.js` 1415 的清勾；`reconcile.mjs` 419 與 `aboveeBucket()` 693；`recordedSlotOf()`／`rowGlance()` 顯示的品項；`problemsPage()`／`rowTag()`；`consequences.js` 的確認框

## 判準
- 這一列會不會讓「護肝」那一包少扣、「腸道」多扣？套完 `counts()` 兩筆各差 1，括號加起來＝前後的差
- 只有一包沒寫品項的額度時會不會被清成沒扣？（不可以）
- 已完成那一段會不會被動到？（不可以）
- 兩種點滴同一個時間，照片順序相反時各認各的嗎？
- 她拿掉勾，別的勾著的（狀態、診間）還改得成嗎？

## 過目之後改的（12/1，跟上面不一樣的照這裡；★ 主控自己重現過）


- ★ **一對一**：app 只有腸道、照片腸道＋護肝 → 護肝那一列不可以去改腸道那一段（那一段已經是別列的），它是**新的一段**。單列判不出來，`readAbovee()` 整張後處理（`claimHalves()` 之前）：品項一樣的先認，剩下的 app 段與剩下的照片列**剛好一對**才算換品項；多出來的列 → 新的、不先勾、講一句；拿不準就不換
- 「先挑品項一樣」要是**過濾**，不是排序（`crossCheck()` 776 先找狀態一樣的，會認到別的品項那一段）
- ★ **取消腸道、護肝本來就另有一段活著**：`rebookedHere()`（1667）把取消那一列跳過 → 腸道照扣、沒人講（現在就是這樣）。改成：app 上有**同品項**的活段 → 照樣比、照樣取消；沒有才跳過。（`sameCourse()` 本身照舊不加品項）
- 現在扣的那一筆品項**已經跟照片一樣**（只有段上的品項記錯）→ 只換段上的品項、額度不動，不問還有沒有剩
- 同一列扣法也變（改成體驗）→ 扣法先套，品項那一步只換品項、不比也不碰額度
- 次數的句子：換一包時 `charge` 加起來是 0，會印「次數不變」（`consequences.js` 371）—— 要寫「改扣『護肝排毒』（還 1 次『腸道修復』）」，`rows` 分額度記；判準拿 `countDeltas()` 一筆一筆對，不看總和
- 漏的站：`afterPhoto()` 2115、`claimTimeless()` 1580（沒時間的舊段也要比品項）

## 做完時留下的

- 沒有另開 `ivChange`，收進 `chargeChange`（`to: 'iv'`）：勾、鎖、`wantsWrite()`、`missedField`、改期那一條、確認層清勾全部現成，少十個要同步的地方
- `tests/abovee-iv-changed.test.js` 27 條；對帳 `reconcile.mjs` 多一句與 `aboveeBucket()` 一格
- 照片上取消的是別的品項 → `ivCancelled`（只提醒）；沒時間的舊段 → `timelessIv`
- `aboveeDiffs()` 以前自己挑第一段比、跟 `crossCheck()` 認的那一段可能不是同一段 → 改成拿認到的那一段
