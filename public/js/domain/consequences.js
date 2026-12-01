// 「按下去之後會發生什麼」。純函式。
//
// 她的原話：
//
// > 我希望與其寫一些我看不太懂得系統說明，我希望也許可以簡單直白的寫接者會產生甚麼?
//
// 所以每一句後果說明都要回答四件事，有的就寫、沒有的不寫：
//
//   1. **記到哪裡** —— 「會記到日曆上」
//   2. **狀態變成什麼** —— 「標成待確認」
//   3. **產生哪一張待辦** —— 「待辦會多一張『跟客人確認時間』」
//   4. **試算表會不會動** —— 「十秒後自動同步到試算表」
//
// 第 4 項全站從來沒有講過（`data/sheetSync.js` 每次寫入成功後十秒自動推一次
// 整包，但畫面上一個字都沒說）。她問「對了剛剛都沒說到修試算表」。
//
// ## 為什麼是一支 domain 檔而不是各頁自己寫
//
// 同一道確認出現在兩個入口（壓表那一頁與來訪編輯器），而它們**各自寫死了
// 「Abovee」** —— 健檢壓的是 Examine，所以那一句在健檢上是錯的，而且錯了兩次。
// 判斷早就有了（`taskRules.js` 的 `bookingSystemOf()`），只是沒有人用它。
//
// 兩邊各寫一次的下場已經看到了，所以這裡就是那一份。
//
// 見 docs/adr/0056（哪幾句該留）與 `.scratch/followup-and-products/issues/07`。

import {
  bookingSystemOf, isCancelKind, cancelTasksFor, cancelsBooking,
  newRegistrations, syncTasksForVisit, TASK_KINDS, cancelKindFor,
} from './taskRules.js';
import {
  shortStatus, INITIAL_STATUS, formSlotIndexes, isLiveSlot,
  slotStatus, applyConfirmation, closeVisit, slotsToClose, visitsToConfirm, sameDayState, liveSlots, applyStatus,
} from './visits.js';
import {
  pairsOf, REPORT_TASK_KIND, FOLLOWUP_TASK_KIND, SEND_REPORT_TASK_KIND, bookingForExam, syncFollowupTasks, closeBlocks,
  examStatusIn, PICKABLE_EXAM, strandedFollowups, relinkOffer, hasFollowupChain, oneTimeOwed,
} from './followups.js';
// 一次性客人的那一對（ADR-0172 決定三，03）：這一支裡**先問「有沒有真的二返額度」就收手**的那幾處，改在投影裡問
import { withOneTimeChain, originalOf } from './oneTimeChain.js';
import { RECORD_TASK_KIND } from './taskRules.js';
import { chargesEntitlement, counts } from './entitlements.js';
import { nthOf, nthLabel, isNthSlot, examEntitlementIds, followupName } from './nthFollowup.js';
import { giftKindOf, giftLabel, bookingMinutesOf, isExamNotMine, EXAM_NOT_MINE_LABEL, isOneTimeSlot } from './masterData.js';
import { shortDate, isValidDate } from './dates.js';
import { timeLabel, isValidTime, toMinutes } from './visitTime.js';
import { slotName } from './naming.js';

/** 十秒是 `data/sheetSync.js` 的 `QUIET_MS`。兩邊要一起改。 */
const SHEET_LINE = '十秒後自動同步到試算表';

/** 句子裡的那一天。日期壞掉時不印一個看不懂的字。 */
const dayWord = (date) => (isValidDate(date) ? shortDate(date) : '另一天');

/**
 * **這幾段談定了，掛號待辦會多哪幾種。** 把那幾段假設成已確認，去問存檔時真的在跑的
 * 那一支（`newRegistrations()`），只留掛到那幾段的（ADR-0070：後果跟寫入共用同一段身體）。
 *
 * 三道確認框共用：確認抽屜（這一次談定的那幾段）、改期（新接在尾巴那一段）、
 * 壓表與來訪編輯器新增（這次新加的那幾段）。以前後兩道各自照課程類別再推一次
 * （`tasksForCategory()`），逐段掛號（ADR-0107）之後兩頭都會講錯
 * （prelaunch-audit-2026-09-23/issues/15、22）。
 *
 * @param {object} visit
 * @param {number[]} indexes 會談定的是第幾段
 * @param {object[]} [tasks] 這一筆身上現有的任務（連軟刪除的，`listByVisitForSync()`）
 * @param {Record<string, object>} [coursesById]
 * @param {string|null} [today] 給了，那一天過了就一張都不講（ADR-0113，同寫入那一側）
 * @returns {string[]} 任務種類，照 `newRegistrations()` 的順序
 */
function registrationsWhenSettled(visit, indexes, tasks = [], coursesById = {}, today = null) {
  const at = new Set(indexes);
  const settled = {
    ...visit,
    slots: (visit?.slots ?? []).map((s, i) => (at.has(i) ? { ...s, status: 'confirmed' } : s)),
  };
  return newRegistrations(settled, tasks, coursesById, today)
    .filter((t) => t.slotIndexes.some((i) => at.has(i)))
    .map((t) => t.kind);
}

/**
 * 「待辦會多一張 X、一張 Y」。同一種出現好幾次就合起來講（「3 張『Examine』」）——
 * 拍 Abovee 那一道一次講好幾天（`aboveeConsequences()`），其餘入口一種只會出現一次，字跟以前一樣。
 */
function moreTasks(kinds) {
  const counts = new Map();
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([k, n]) => (n === 1 ? `一張「${k}」` : `${n} 張「${k}」`)).join('、');
}

/**
 * **補登過去那一天**：確認那一列只收今天以後（`visitsToConfirm()`），那一天直接在「簽療程單」。
 * 判斷借確認那一列的那一支，它改了這裡跟著改。壓表／日曆新增與拍 Abovee 兩道共用。
 */
const pastDay = (visit, today) => Boolean(today)
  && !visitsToConfirm([{ ...visit, status: INITIAL_STATUS }], today).length;

/**
 * 一段併進**已經談定**的那一天時要講的那一句。**三個地方共用**：壓表「加這一筆」底下、
 * 壓表與日曆新增的確認框（`bookingConsequences()`）、拍 Abovee 的確認框（`aboveeConsequences()`）。
 *
 * 以前講「那一天本來是已確認，會退回待確認」—— 整筆那個 `status` 是推導的（ADR-0081），
 * `withExtraSlot()` 先把原本那幾段的狀態落下來，日曆上它們照樣是已確認、確認抽屜也只問新那一段
 *（ADR-0097）。講「退回」是一件不會發生的事（ADR-0070）。她 2026-09-24 晚選了這個說法
 *（`.scratch/asks-2026-09-24-evening/issues/06`）。
 */
export function settledDayLine() {
  return `那一天原本談定的段不動，新的這一段是「${shortStatus(INITIAL_STATUS)}」—— 還沒問過客人`;
}

/**
 * 那一天**已經結案了**（已完成／未到）還要再記一段時要講的那一句（ADR-0083 決定三：那一天不重開，另開一次新的來訪）。
 * 兩個地方共用：壓表「加這一筆」底下、拍 Abovee 的確認框（`aboveeConsequences()`）。
 *
 * 以前只寫在壓表的畫面裡（`schedule.js` 的 `addNote()`），拍 Abovee 那一道一個字都沒講（prelaunch-fixes/11）。
 * 它跟 `settledDayLine()` 是**兩句**：那一句講的是併進一筆還開著、已經談定的來訪；這一句講的是那一天已經收掉了。
 * 「那一天有沒有結案的」問 `domain/visits.js` 的 `sameDayState()`，這裡只管字。
 *
 * @param {number} [count] 這一次記幾段。壓表一次一段，字跟以前一模一樣
 */
export function closedDayLine(count = 1) {
  return `這天已經結案了，所以${count > 1 ? `這 ${count} 段` : '這一段'}會另開一次新的來訪`;
}

/**
 * 這一筆來訪動到了哪幾個系統的壓表登記，寫成一句人看得懂的話。
 *
 * 一筆來訪可以同時有健檢（Examine）與復能（Abovee）—— 那時候兩個都要講，
 * 因為她真的要去兩個地方壓。
 *
 * **只看指定的那幾段**（`indexes`，ADR-0126）：存檔前那一道問的是「這一次新加的壓好了嗎」，
 * 不是那一天的每一段 —— 她先排了功醫門診、再併一段 HRV 進去時，以前照樣問 Abovee。
 * 沒給就是每一段（新的一天）。**不用壓的課不算**，所以可能回空字串：呼叫端要換一個抬頭，
 * 不可以印成「已經在  壓好表了嗎？」。
 *
 * @param {{slots?: {courseId?: string}[]}} visit
 * @param {Record<string, {category?: string}>} coursesById
 * @param {number[]|null} [indexes] 只看第幾段
 * @returns {string} 例：`Abovee`、`Examine`、`Abovee 與 Examine`；都不用壓是 `''`
 */
export function bookingSystemLabel(visit, coursesById = {}, indexes = null) {
  const at = indexes ? new Set(indexes) : null;
  const names = [...new Set(
    (visit?.slots ?? [])
      .filter((s, i) => (!at || at.has(i)) && isLiveSlot(s))
      .map((s) => bookingSystemOf(coursesById[s.courseId]))
      .filter(Boolean),
  )];
  return names.join(' 與 ');
}

/**
 * 新加的每一段都不用壓時（ADR-0126）那一道的抬頭與確認鈕 —— 沒有東西要她先去壓，
 * 所以不問「壓好了嗎」，按鈕也不寫「已確認」。講法跟拍 Abovee 那一道同一句（`aboveeConsequences()`）。
 */
const nothingToBook = (count) => ({
  title: count === 1 ? '記錄這一段？' : `記錄這 ${count} 段？`,
  confirmLabel: '記錄',
});

/**
 * 存檔前那一道「這幾段先看一下」。
 *
 * 她 2026-09-08：
 *
 * > 我希望當我按下紀錄這「些」來訪…可以先提醒那個時段會導致超過次數、
 * > 那個時段沒有選醫生診間等等，**如果沒有就可以不用提醒**。然後我按下
 * > 了解之類的，才會再跳出壓 abovee 了嗎 的那些提醒。
 *
 * 所以這是**兩道**不是一道，而且第一道只在真的有東西要講的時候出現。
 *
 * **句子不在這裡組。** `validateVisit()` 的 warnings 本來就是完整的句子
 * （「『復能-三選一(60)』排完這次會超過總次數」），照抄就好 —— 在這裡
 * 重寫一遍等於同一件事有兩種說法，而她會以為那是兩件事。
 *
 * 回 `null` 代表**不用問**（一句提醒都沒有）。呼叫端拿它當閘門，
 * 不要自己數 `warnings.length` —— 「幾句話算需要問」是一條規則。
 *
 * @param {string[]} warnings `validateVisit()` 回的那一份
 * @returns {{title: string, lines: string[], confirmLabel: string,
 *            cancelLabel: string}|null}
 */
export function reviewWarnings(warnings = []) {
  const lines = (warnings ?? []).filter((w) => String(w ?? '').trim());
  if (!lines.length) return null;

  return {
    // 講**幾件**，不要只寫「有一些提醒」—— 她要知道等一下要看幾行。
    // 「這一件」不是「這一段」：在來訪表單上「這一段」一定會被讀成時段（ADR-0087）
    title: lines.length === 1 ? '這一件先看一下' : `這 ${lines.length} 件先看一下`,
    lines,
    // 兩顆都講出按下去會怎樣。「確定／取消」在這一道是模糊的：
    // 這一道不是在問「要不要存」，是在問「你看過了嗎」。
    confirmLabel: '知道了，繼續',
    cancelLabel: '回去改',
  };
}

/**
 * 「已經在 X 壓好表了嗎？」那一道確認要講的話。
 *
 * 只回**後果**那幾行，不回「誰、什麼時候、做什麼」那一行 —— 那一行要把課程、
 * 診間、器材、醫師的 id 換成名字，而那份主檔在畫面那一層。呼叫端自己組完
 * 放在前面。
 *
 * @param {object} o
 * @param {object} o.visit 要存下去的那一筆（已經含新加的時段）
 * @param {Record<string, object>} o.coursesById
 * @param {{reopened: boolean}|null} [o.merge] 併進同一天既有的那一筆時給，否則 null
 * @param {boolean} [o.sheetSyncOn] 試算表同步有沒有設定好
 * @param {number[]} [o.added] 這次新加的是第幾段。沒給＝每一段都是（新的一筆）
 * @param {object[]} [o.tasks] 那一筆身上現有的任務（併進既有那一天時才有，`listByVisitForSync()`）
 * @param {string|null} [o.today] 補登過去那一天時，「跟客人確認時間」與掛號那兩句都不講（ADR-0113）
 * @param {object[]} [o.customerVisits] 這位客戶的全部來訪、`entitlements` 額度 —— 這一次存一段新的健檢時，
 *   還接在取消／未到的健檢上的二返要講（`strandedOnNewExamLines()`，ADR-0145）；沒給就不講
 * @returns {{title: string, lines: string[], confirmLabel: string, toBook: number[], free: number[], relink: object|null}}
 *   抬頭與確認鈕的字一起回 —— 新加的每一段都不用壓時兩個都要換（ADR-0126），畫面不自己寫死。
 *   `toBook`／`free`：這一次新加的段裡**哪幾段要壓、哪幾段不用**（那一筆來訪裡的位置）。
 *   抬頭問的是「在 X 壓好了嗎」，所以它底下只能列 `toBook` —— 以前呼叫端把新加的每一段都列上去，
 *   功醫門診＋HRV 一起存時讀起來像在問「HRV 在 Abovee 壓好了嗎」（2026-10-07）。名字由呼叫端組。
 *   `relink`：這一道要不要多一顆「順便把那一場二返接到這一次」（ADR-0146，`followups.js` 的 `relinkOffer()` 加上名字與那一顆的字）；
 *   沒有就是 `null`。**有沒有那一顆只問這一格** —— 壓表與日曆新增共用，畫面不自己判斷
 */
export function bookingConsequences({
  visit, coursesById = {}, merge = null, sheetSyncOn = false, added = null, tasks = [], today = null,
  customerVisits = [], entitlements = [],
}) {
  // **只問這一次新加的那幾段壓在哪**（ADR-0126）：那一天早就壓好的段不再問一次
  const fresh = added ?? (visit?.slots ?? []).map((_, i) => i);
  const where = bookingSystemLabel(visit, coursesById, fresh);
  const lines = [];
  const slots = (visit?.slots ?? []).length;
  // 補登過去那一天講「會多一張跟客人確認時間」是一句不會發生的話（ADR-0070）
  const past = pastDay(visit, today);
  const toClose = '那一天已經過了，待辦上直接出現在「簽療程單」';

  if (!merge) {
    lines.push('會記到日曆上，標成「待確認」');
    lines.push(past ? toClose : '待辦會多一張「跟客人確認時間」');
  } else if (merge.reopened) {
    lines.push(`這一段會併進同一天已經有的來訪裡，那天變成 ${slots} 段`);
    // 這一句是這一輪的重點：不講的話她會以為新加的那一段也是談定的
    // （見 `.scratch/followup-and-products/issues/05`）。**不講「退回」**：原本那幾段沒有被退回（06）
    lines.push(settledDayLine());
    lines.push(past ? toClose : '待辦會重新出現一張「跟客人確認時間」');
  } else {
    lines.push(`這一段會併進同一天已經有的來訪裡，那天變成 ${slots} 段`);
    lines.push(past ? toClose : '那一天本來就在等客戶回覆，待辦上那一列不變');
  }

  // **只講這次新加的那幾段談定之後會長的**（prelaunch-audit-2026-09-23/issues/22）。
  // 逐段掛號（ADR-0107）之後，整筆有什麼就講什麼兩頭都錯：門診那一段早就掛好號的
  // 那一天加一段復能，它會說「會再多一張 Examine」；再加一段門診，它講對是碰巧。
  const later = registrationsWhenSettled(visit, fresh, tasks, coursesById, today);
  if (later.length) lines.push(`等客人說可以之後，待辦會再多${moreTasks(later)}`);

  // n返 是加約的，**不扣任何次數**。這一句是她最會擔心的那件事：
  // 整套系統的核心焦慮就是次數對不對得起來，而一場「不用先加購」的來訪
  // 憑直覺看起來像會偷扣一次。講一次，她就不用回去客戶詳情比對。
  for (const nth of nthLabels(visit, added)) {
    lines.push(`${nth}是加約的 —— 這一場不扣任何次數，客戶身上的數字一個都不會變`);
  }
  // 送的／體驗是同一種擔心（ADR-0121、gift-and-trial 01）：一段「不用先加購」的來訪看起來像會偷扣一次
  for (const name of giftNames(visit, coursesById, added)) {
    lines.push(`${name} —— 客戶身上的數字一個都不會變`);
  }
  // 健檢不是她排的（ADR-0169）：同一種擔心，再多一件「不接健檢」。**只講這一次新加的段**；帶標記的三返只講這一句
  for (const name of notMineNames(visit, coursesById, added)) lines.push(notMineLine(name));
  // 剛好一場接得過來的二返：多一顆「順便接過來」（ADR-0146）。那一句跟著改講那一顆，去日曆改的路照樣講
  const relink = relinkChoice({ visit, added: fresh, entitlements, coursesById, customerVisits });
  lines.push(...strandedOnNewExamLines({ visit, added: fresh, entitlements, coursesById, customerVisits, offer: relink }));
  if (relink?.ahead) {
    lines.push(`接過來之後，${dayWord(relink.date)} 那一場${relink.name}排在這一次健檢（${dayWord(visit?.date)}）之前`
      + ' —— 健檢簽成做了之前它簽不了療程單，記得改期');
  }

  if (sheetSyncOn) lines.push(SHEET_LINE);

  const live = fresh.filter((i) => isLiveSlot(visit?.slots?.[i]));
  const toBook = live.filter((i) => bookingSystemOf(coursesById[visit.slots[i].courseId]));
  const free = live.filter((i) => !toBook.includes(i));

  if (!where) return { ...nothingToBook(fresh.length), lines, toBook, free, relink };
  return { title: `已經在 ${where} 壓好表了嗎？`, lines, confirmLabel: '已確認，記錄', toBook, free, relink };
}

/**
 * 存檔前那一道要不要多一顆「順便把那一場二返接到這一次」（ADR-0146）：`followups.js` 的 `relinkOffer()`
 * 加上那一場叫什麼（`followupName()`）與那一顆的字。壓表與日曆新增經 `bookingConsequences()` 拿；**拍 Abovee 不給**
 * （那一道一次問很多位，而且健檢不壓在 Abovee）。
 *
 * @returns {(ReturnType<typeof relinkOffer> & {name: string, label: string})|null}
 */
function relinkChoice({ visit, added, entitlements, coursesById, customerVisits }) {
  const offer = relinkOffer({ visit, added, entitlements, coursesById, customerVisits });
  if (!offer) return null;
  const held = (customerVisits ?? []).find((v) => v?.id === offer.visitId);
  const name = followupName(held?.slots?.[offer.slotIndex], coursesById);
  return { ...offer, name, label: `記錄，順便把那一場${name}接到這一次` };
}

/** 按了那一顆、接好之後那一句（存完的 toast）。 */
export function relinkedSay(relink, examDate) {
  return `${dayWord(relink?.date)} 那一場${relink?.name ?? '二返'}接到 ${dayWord(examDate)} 這一次健檢了`;
}

/**
 * 按了那一顆、卻沒有接過來時那一句：健檢照樣記好了，所以要講出這一半沒做（ADR-0070）。
 * `errors`：存檔驗證擋下來的理由（那一次已經被別場接走之類）；沒有就是那一場在這之間被改過了。
 */
export function notRelinkedSay(relink, errors = [], { unread = false } = {}) {
  // 開頭先講健檢那一半記好了：她按的那一顆是「記錄，順便…」，只講沒接過來會以為兩件事都沒成
  const which = `健檢記好了；${dayWord(relink?.date)} 那一場${relink?.name ?? '二返'}沒有接過來`;
  // 重讀那一下沒讀成、或讀到的不是全部（離線、快取，ADR-0158）：不是別的地方改過
  if (unread) return `${which} —— 網路不穩，讀不到全部的紀錄；連上之後去日曆點那一場改「這是哪一次健檢的」`;
  return errors?.length
    ? `${which}：${errors[0]} —— 去日曆點那一場改「這是哪一次健檢的」`
    : `${which} —— 它剛剛在別的地方改過，去日曆看那一天`;
}

/**
 * 這一次新加的段裡有一段健檢，而這位客戶有一場二返／n返**還接在取消、未到的那一次健檢上** —— 一場一句（ADR-0145）。
 *
 * 她 10/9 回的第 2 題：「要」—— 另約一次健檢時主動講。**只講不改**：系統不知道這一次是不是那一次改期來的，
 * 接錯比沒接糟（ADR-0002）。壓表、日曆新增（`bookingConsequences()`）與拍 Abovee（`aboveeConsequences()`）共用。
 *
 * @param {object} o
 * @param {object} o.visit 要存下去的那一筆
 * @param {number[]|null} o.added 這次新加的是第幾段（沒給＝每一段）
 * @param {object[]} o.entitlements 這位客戶的額度
 * @param {object[]} o.customerVisits 這位客戶的全部來訪（存之前的）
 * @param {{visitId: string, slotIndex: number}|null} [o.offer] 這一道有「順便接過來」那一顆的那一場（ADR-0146，`relinkChoice()`）：
 *   那一句的後半改講那一顆 —— 照舊叫她「存好之後去日曆改」的話，底下卻有一顆現在就能接，兩邊講的不一樣
 * @returns {string[]}
 */
export function strandedOnNewExamLines({
  visit, added = null, entitlements = [], coursesById = {}, customerVisits = [], offer = null,
}) {
  const fresh = added ?? (visit?.slots ?? []).map((_, i) => i);
  const day = (date) => (isValidDate(date) ? shortDate(date) : '另一天');
  const others = (customerVisits ?? []).filter((v) => v && v.id !== visit?.id);
  // 新加的那一段是不是健檢：在一次性客人的那一對裡認（一次性的健檢沒有額度，ADR-0172）。一般客人就是原本那兩份
  const chain = withOneTimeChain({ entitlements, visits: [...others, visit], coursesById });
  const examIds = examEntitlementIds(chain.entitlements, coursesById);
  const newSlots = chain.visits.at(-1)?.slots ?? [];
  // 新的健檢記成未到、已取消（拍 Abovee 照照片的狀態記，abovee-status-follows-photo 06）接不上 —— 不講「要接到這一次」
  if (!fresh.some((i) => PICKABLE_EXAM.has(slotStatus(visit, visit?.slots?.[i])) && examIds.has(newSlots[i]?.entitlementId))) return [];
  return strandedFollowups(entitlements, coursesById, [...others, visit]).map(({ visit: v, slot, slotIndex, exam, status }) => {
    const name = followupName(slot, coursesById);
    const offered = Boolean(offer) && offer.visitId === v.id && offer.slotIndex === slotIndex;
    return `${day(v.date)} 那一場${name}還接在「${shortStatus(status)}」的 ${day(exam.date)} 健檢上 —— `
      // 有那一顆時把它的字講出來（三顆直排，「下面那一顆」指不到是哪一顆）；去日曆改的那一條路照樣講
      + (offered
        ? `要接到這一次的話，按「順便把那一場${name}接到這一次」；或存好之後去日曆點那一場${name}改「這是哪一次健檢的」`
        : `要接到這一次的話，存好之後去日曆點那一場${name}改「這是哪一次健檢的」`);
  });
}

/** 拍 Abovee 那一道最多列幾句提醒。再多她也不會逐句讀 —— 剩下的指回那幾列。 */
const FLAGGED_MAX = 6;

/** 「（扣 N 次）」「（還 N 次）」—— 拿 `photoDayPlan()` 的 `rows` 加起來（`counts()` 同一個定義）。0 就不講。 */
const timesSay = (n) => (n > 0 ? `（扣 ${n} 次）` : n < 0 ? `（還 ${-n} 次）` : '');
const sumCharge = (rows) => rows.reduce((sum, r) => sum + (r.charge ?? 0), 0);

/**
 * 拍 Abovee 改既有那一段的次數括號（確認框與「要改的」那一塊同一支，10/16 審查：以前一邊寫「次數不變」、一邊寫「本來就不扣次數」）。
 * `free`：那幾段本來就沒扣任何一筆額度（送的／體驗、n返）；`swaps`：換扣另一包的那幾段（`{ from, to }` 額度的名字）。
 */
export function changeChargeSay(charge, { free = false, swaps = [] } = {}) {
  if (swaps.length) return swapSay(swaps);
  return timesSay(charge) || (free ? '（本來就不扣次數）' : '（次數不變）');
}

/** 換一包（點滴品項，abovee-mail-replay/01）：`（扣「護肝排毒」1 次、還「腸道修復」1 次）`。加起來是 0，寫「次數不變」就是沒講。 */
function swapSay(swaps) {
  const count = (pick) => [...swaps.reduce((m, s) => m.set(pick(s), (m.get(pick(s)) ?? 0) + 1), new Map())]
    .map(([label, n]) => `「${label}」${n} 次`).join('、');
  return `（扣${count((s) => s.to)}、還${count((s) => s.from)}）`;
}

/**
 * 拍 Abovee 存檔前那一道確認（ADR-0104 第 2 點：十幾段只問一次，一次講完）。
 *
 * 以前這幾句寫在 `ui/components/aboveeConfirm.js` 裡，於是壓表與日曆新增後來跟上的兩件它都沒跟上：
 * 「等客人說可以之後會再多一張 X」（prelaunch-audit-2026-09-23/issues/22）、補登過去那一天
 * 直接在簽療程單（ADR-0113 那一批）。現在判斷一條都不另寫：過了沒借 `visitsToConfirm()`、
 * 會多哪幾張借 `registrationsWhenSettled()`、併進談定那一天借 `settledDayLine()`、那一天已經結案借 `closedDayLine()`
 *（`.scratch/asks-2026-09-24-evening/issues/07`）。
 *
 * **讀 `aboveeImport.js` 的 `photoDayPlan()`**（abovee-status-follows-photo 06）：驗證、這一道、真的寫入三邊同一份計畫 ——
 * 照片上的狀態（03）、改狀態（04）、改期（05）、「取消 Abovee」一出生就勾好（02）都在裡面。句子**只講真的會發生的**（ADR-0070）：
 * 「每一段都記成待確認」只在真的每一段都是時講；「會出現在確認時間／簽療程單」「之後會多一張 Examine」只數新的、待確認的段；
 * 次數那幾個括號是 `rows` 的 `charge` 加起來（`counts()` 一段一段的差）—— **加總＝存完之後每一筆額度前後的差**。
 * 沒有 `plan` 的呼叫（`groups`／`adopts`，只剩測試在用）先換成同一種形狀（`planOfGroups()`）再往下走 ——
 * **底下只有一條路**（10/16 審查：以前兩條路各數一次次數，畫面走的那一條跟測試走的那一條不一樣，lessons 一）。
 *
 * **合起來講**，不是一組一段 —— 十幾段各講三句她會閉著眼睛按。掛號照種類合計。
 *
 * @param {object} o
 * @param {object|null} [o.plan] 這一次要記的那一份計畫（`photoDayPlan()`）
 * @param {object[]} [o.groups] 沒有 `plan` 時：`planAbovee()` 的那幾組（還沒記的）
 * @param {object[]} [o.adopts] 沒有 `plan` 時：按了「改成 Abovee 的」的那幾列
 * @param {Record<string, object>} o.coursesById
 * @param {string|null} o.today
 * @param {Record<string, object[]>} [o.tasksByVisit] 會改到的既有那幾筆身上現有的任務（`listByVisitForSync()`）——
 *   沒帶 `slotIndexes` 的舊任務蓋住整天，少了它會講一張不會長的「會再多一張 X」（ADR-0070）
 * @param {Record<string, {entitlements: object[], tasks: object[]}|null>} [o.chainBy] 每一位的 `chainInputs()` —— 健檢那條鏈
 *   （約二返長出來／收掉、追蹤健檢報告、還接在被取消或改成未到的健檢後面的二返）**這一位全部套上去之後算一次**（中途長出來的存完收掉，`chainLeftovers()`）
 * @param {{text: string, name: string}[]} [o.aliases] 會記住的寫法（`aliasWrites()`，畫面換好名字）
 * @param {{name: string, chartNo: string}[]} [o.chartNos] 會順便記上的病歷號（`identify.js` 的 `chartNoWrites()`，ADR-0160）
 * @param {{names: string[], month: string}[]} [o.marks] 誰在哪個月的壓表清單上標成壓完
 * @param {{customerName: string, date: string, texts: string[]}[]} [o.flagged] **這一次真的要寫的段**裡，
 *   身上有會改變寫入結果的提醒的那幾段（一段一筆；`photoDayPlan()` 的 `mustSeeBy`）。
 *   每一列預設收著、預設打勾，這一道是她一定會經過的地方（ADR-0138）。句子是 `validateVisit()` 那幾句，這裡不重寫
 * @param {Record<string, object[]>} [o.entitlementsBy] 每一位的額度、`visitsBy` 每一位的全部來訪 —— 存一段新的健檢時，
 *   還接在取消／未到的健檢上的二返要講（`strandedOnNewExamLines()`）；沒給就不講。有 `plan` 時來訪讀 `plan.after`
 * @returns {{title: string, lines: string[]}}
 */
export function aboveeConsequences({
  plan = null, groups: given = [], coursesById = {}, today = null, tasksByVisit = {}, aliases = [], chartNos = [], marks = [], adopts = [], flagged = [],
  entitlementsBy = {}, visitsBy = {}, chainBy = {},
}) {
  const p = plan ?? planOfGroups(given, adopts, visitsBy);
  const writes = p.writes;
  const groups = writes.filter((w) => w.adds).map((w) => ({ ...w.adds, visit: w.visit }));
  const rows = p.rows ?? [];
  const changes = rows.filter((r) => r.kind !== 'new');
  const adopted = rows.filter((r) => r.kind === 'adopt');
  const changedKeys = new Set(changes.map((r) => r.key)).size;
  const reshaped = changes.some((r) => r.kind === 'status' || r.kind === 'move');

  const n = groups.reduce((sum, g) => sum + (g.items?.length ?? 0), 0);
  const people = new Set(groups.map((g) => g.customerId)).size;
  // 新的段記成什麼（03）
  const fresh = groups.flatMap((g) => addedIn(g).map((i) => ({ g, i, status: slotStatus(g.visit, g.visit?.slots?.[i]) })));
  const allPending = fresh.every((s) => s.status === INITIAL_STATUS);
  // 照片上那幾段待確認寫的是哪幾個字（「確認前往」「聯繫中」「待確認」）—— 以前寫死「確認前往」，照片上寫聯繫中的也被說成確認前往。
  // 讀不出來、還沒到就寫完成那幾種記成待確認的不算（那不是 Abovee 上的待確認）；沒有預約狀態那一欄的舊呼叫照舊講「確認前往」
  const itemAt = (g, i) => (g.items ?? []).find((it) => g.at?.[it.key] === i) ?? null;
  const pendingItems = fresh.filter((x) => x.status === INITIAL_STATUS).map(({ g, i }) => itemAt(g, i)).filter(Boolean);
  const words = [...new Set(pendingItems.filter((it) => it.photoStatus === INITIAL_STATUS && !it.statusUnread && it.statusText)
    .map((it) => String(it.statusText).trim()))];
  const sawStatus = pendingItems.some((it) => it.photoStatus);
  const notAsked = words.length ? `Abovee 上寫的${words.map((w) => `「${w}」`).join('、')}不等於問過客人`
    : sawStatus ? '還沒問過客人' : 'Abovee 上寫的「確認前往」不等於問過客人';
  const lines = n ? [`${people} 位・${groups.length} 天・${n} 段`] : [];
  if (n && allPending && !reshaped) {
    lines.push(`每一段都記成「待確認」—— ${notAsked}`);
  } else if (n) {
    const charged = sumCharge(rows.filter((r) => r.kind === 'new'));
    const parts = ['done', 'no_show', 'cancelled', INITIAL_STATUS]
      .map((s) => [s, fresh.filter((x) => x.status === s).length]).filter(([, k]) => k)
      .map(([s, k]) => `「${shortStatus(s)}」${k} 段`);
    lines.push(`新的 ${n} 段照 Abovee 記：${parts.join('、')}${timesSay(charged) || '（不扣次數）'}`);
    const waiting = fresh.filter((x) => x.status === INITIAL_STATUS).length;
    if (waiting) lines.push(`「${shortStatus(INITIAL_STATUS)}」的 ${waiting} 段 —— ${notAsked}`);
  }
  // 照片要改既有的段（04、05）：一種一句，括號是那幾段讓次數差幾次
  for (const to of ['done', 'no_show', 'cancelled']) {
    const list = changes.filter((r) => r.kind === 'status' && r.to === to);
    // 次數不變也寫出來（「要改的」那一塊那一行同一句，`changeLines()`）—— 她最在意的就是這一格
    if (list.length) lines.push(`照 Abovee 改成「${shortStatus(to)}」${list.length} 段${changeChargeSay(sumCharge(list), { free: list.every((r) => r.free) })}`);
  }
  const moves = changes.filter((r) => r.kind === 'move');
  if (moves.length) {
    lines.push(`照 Abovee 改期 ${moves.length} 段 —— 原本的時間取消、新的時間接在後面${changeChargeSay(sumCharge(moves), { free: moves.every((r) => r.free) })}`);
  }
  // 扣法跟 Abovee 不一樣（ADR-0154：EECP20 對上 app 上扣額度的 EECP 60，或反過來）
  for (const [to, what] of [['trial', '體驗、不扣次數'], ['counted', '扣額度']]) {
    const list = changes.filter((r) => r.kind === 'charge' && r.to === to);
    if (list.length) lines.push(`照 Abovee 改成${what} ${list.length} 段${changeChargeSay(sumCharge(list))}`);
  }
  // 點滴品項跟 Abovee 不一樣（abovee-mail-replay/01）
  const ivs = changes.filter((r) => r.kind === 'charge' && r.to === 'iv');
  if (ivs.length) {
    lines.push(`照 Abovee 換點滴品項 ${ivs.length} 段${changeChargeSay(sumCharge(ivs), { swaps: ivs.map((r) => r.swap).filter(Boolean) })}`);
  }

  // 提醒排在最前面（ADR-0138）：它是這一道裡唯一「不看就會記錯」的東西。同一天同一句只講一次
  //（兩列扣同一筆、合起來才超用時那一句兩列都有）；太多就列前幾句 —— 每一項一句話，不塞分隔線
  if (flagged.length) {
    const said = [...new Set(flagged.flatMap((f) => (f.texts ?? [])
      .map((text) => `${f.customerName} ${shortDate(f.date)}：${text}`)))];
    lines.push(`其中 ${flagged.length} 段有提醒 —— 照樣記得進去，記之前看一眼`);
    lines.push(...said.slice(0, FLAGGED_MAX));
    if (said.length > FLAGGED_MAX) lines.push(`還有 ${said.length - FLAGGED_MAX} 句 —— 回去看那幾列底下那一行`);
  }
  // 合併扣課（09）：她 10/5「拍照時要有寫說"合併扣課"或是可以多問一句」
  const merges = groups.flatMap((g) => g.items ?? []).filter((i) => i.merged);
  if (merges.length) {
    const minutes = [...new Set(merges.map((i) => i.merged.minutes).filter(Boolean))];
    lines.push(`其中 ${merges.length} 組合併扣課，各記成一段${minutes.length === 1 ? ` ${minutes[0]} 分` : ''}、扣一次`);
  }
  // 「跟客人確認時間」「簽療程單」：只數這一次多了一段待確認的那幾天（新的段、改期新的那一段）
  const pendingAt = (w) => [
    ...(w.adds ? addedIn(w.adds) : []),
    ...Object.entries(w.touch?.done ?? {}).filter(([, kinds]) => kinds.includes('move')).map(([key]) => w.touch.at[key]),
  ].filter((i) => slotStatus(w.visit, w.visit?.slots?.[i]) === INITIAL_STATUS);
  const settling = writes.map((w) => ({ w, at: pendingAt(w) })).filter((x) => x.at.length);
  const ahead = settling.filter((x) => !pastDay(x.w.visit, today));
  const past = settling.length - ahead.length;
  if (ahead.length) lines.push(`今天起的 ${ahead.length} 天會出現在待辦的「跟客人確認時間」`);
  if (past) lines.push(`已經過了的 ${past} 天，待辦上直接出現在「簽療程單」`);
  for (const g of groups.filter((x) => x.reopened)) {
    lines.push(`${g.customerName} ${shortDate(g.date)}：${settledDayLine()}`);
  }
  // 那一天已經結案了 → 另開一次新的來訪（`planAbovee()` 的 `afterClosed`，prelaunch-fixes/11）
  for (const g of groups.filter((x) => x.afterClosed)) {
    lines.push(`${g.customerName} ${shortDate(g.date)}：${closedDayLine(g.items?.length ?? 1)}`);
  }

  const later = ahead.flatMap(({ w, at }) => registrationsWhenSettled(w.visit, at, tasksByVisit[w.visit?.id] ?? [], coursesById, today));
  if (later.length) lines.push(`等客人說可以之後，待辦會再多${moreTasks(later)}`);

  // 照片上已經放掉的段（02）：「取消 Abovee」一出生就勾好 —— 講一句；Examine／耀聖照長（沒勾的那幾張照常講）、
  // 還沒勾的掛號會被收掉（10）。拿寫入那一支算（`cancelTasksFor()`／`syncTasksForVisit()`，同一份 `freed`）
  let ticked = 0;
  const cancels = new Set();
  const records = [];
  for (const w of writes) {
    const tasks = tasksByVisit[w.visit?.id] ?? [];
    const wasDead = (i) => Boolean(w.before?.slots?.[i]) && slotStatus(w.before, w.before.slots[i]) === 'cancelled';
    const died = (w.visit?.slots ?? []).some((s, i) => slotStatus(w.visit, s) === 'cancelled' && !wasDead(i));
    if (died) {
      ticked += cancelTasksFor(w.visit, tasks, coursesById, null, { freed: w.freed }).filter((t) => t.done)
        .reduce((sum, t) => sum + (t.slotIndexes?.length ?? 1), 0);
      for (const l of cancelTaskLines(w.visit, tasks, coursesById, { freed: w.freed })) cancels.add(l);
      for (const l of registrationDropLines(w.visit, tasks, coursesById)) cancels.add(l);
    }
    records.push(...syncTasksForVisit(w.visit, tasks, { coursesById, today, freed: w.freed }).create
      .filter((t) => t.kind === RECORD_TASK_KIND));
  }
  if (ticked) lines.push(`照片上已經放掉的 ${ticked} 段，待辦的「取消 Abovee」直接勾好 —— 不用再去 Abovee 放`);
  lines.push(...cancels);
  // 照片寫課程完成的二返、營養師諮詢那一種：客人走了之後要補的紀錄照長（她第 1 題：「照長」）
  if (records.length) {
    lines.push(`待辦會多${moreTasks(records.map((t) => t.kind))} —— 記成「${shortStatus('done')}」的那幾段，客人走了之後要補的那一份`);
  }

  // n返 與送的／體驗：同壓表那一道（`bookingConsequences()`）—— 一段「不用先加購」的來訪
  // 看起來像會偷扣一次。**只講這一次新加的段**：併進的那一天原本就有的三返不是這一次的事
  const nths = new Set();
  const free = new Set();
  const notMine = new Set();
  for (const g of groups) {
    const added = addedIn(g);
    for (const i of added) {
      // 帶標記的三返只講「健檢不是你排的」那一句（兩句講的是同一件事）；一次性的段不講次數（段五審查 R10）
      const s = g.visit?.slots?.[i];
      const label = isExamNotMine(s) || isOneTimeSlot(s) ? null : nthLabel(nthOf(s));
      if (label) nths.add(label);
    }
    for (const name of giftNames(g.visit, coursesById, added)) free.add(name);
    for (const name of notMineNames(g.visit, coursesById, added)) notMine.add(name);
  }
  for (const nth of nths) lines.push(`${nth}是加約的 —— 這一場不扣任何次數，客戶身上的數字一個都不會變`);
  for (const name of free) lines.push(`${name} —— 客戶身上的數字一個都不會變`);
  for (const name of notMine) lines.push(notMineLine(name));
  // 存一段新的健檢、這位還有一場二返接在取消的那一次上（ADR-0145）。同一位好幾天都有新的健檢時只講一次
  const stranded = new Set(groups.flatMap((g) => strandedOnNewExamLines({
    visit: g.visit, added: addedIn(g), entitlements: entitlementsBy[g.customerId] ?? chainBy[g.customerId]?.entitlements ?? [], coursesById,
    customerVisits: p.after?.[g.customerId] ?? visitsBy[g.customerId] ?? [],
  }).map((line) => `${g.customerName} ${line}`)));
  lines.push(...stranded);
  // 健檢那條鏈：這一位每一件改動都套上去之後算一次（`syncFollowupTasks()`）。存檔是一筆一筆存的，中途長出來、
  // 最後用不到的那幾張存完之後收掉（`followups.js` 的 `chainLeftovers()`），所以存完的樣子就是這裡講的
  for (const customerId of new Set(writes.map((w) => w.customerId))) {
    const chain = chainBy[customerId];
    if (!chain) continue;
    const name = writes.find((w) => w.customerId === customerId)?.customerName ?? '';
    const after = p.after?.[customerId] ?? [];
    const sync = syncFollowupTasks({
      customer: { id: customerId, name }, entitlements: chain.entitlements ?? [], visits: after, tasks: chain.tasks ?? [], coursesById,
    });
    const day = (id) => dayWord(after.find((v) => v.id === id)?.date);
    const chainLines = [
      ...sync.create.filter((t) => t.kind === REPORT_TASK_KIND)
        .map((t) => `待辦會多一張「${REPORT_TASK_KIND}」—— ${day(t.visitId)} 健檢做完要等報告出來`),
      ...bookingLinesOf(sync, after, chain.tasks),
      ...strandedFollowupLines({
        before: p.before?.[customerId] ?? [], after, entitlements: chain.entitlements ?? [], coursesById,
        verb: (status) => (status === 'no_show' ? '改成未到' : '取消'),
      }),
    ];
    lines.push(...chainLines.map((l) => `${name} ${l}`));
  }

  // 11：她按了「改成 Abovee 的」的那幾段。講清楚只動那兩格 —— 她最怕的是改了一格、別的跟著跑
  // 07：app 上空著、照片上有的那幾段是「補上」（合併檔匯進來的都空著，ADR-0011），跟真的換掉一個人分開講
  const whatOf = (list) => {
    const fields = new Set(list.flatMap((r) => r.fields ?? []));
    return [fields.has('therapistId') ? '治療師' : '', fields.has('roomId') ? '診間' : ''].filter(Boolean).join('與');
  };
  const swapped = adopted.filter((r) => !r.filled);
  const filled = adopted.filter((r) => r.filled);
  const only = reshaped ? '' : ' —— 只動這兩格，時間、狀態、待辦都不變';
  if (swapped.length) lines.push(`改 ${swapped.length} 段的${whatOf(swapped)}成 Abovee 上的${filled.length ? '' : only}`);
  if (filled.length) lines.push(`補上 ${filled.length} 段的${whatOf(filled)}（app 上原本空著）${only}`);

  for (const a of aliases) lines.push(`以後 Abovee 上的「${a.text}」都認成 ${a.name}`);
  for (const c of chartNos) lines.push(`${c.name} 的病歷號記成 ${c.chartNo}`);
  for (const m of marks) lines.push(`${m.names.join('、')} 在 ${m.month}壓表清單上標成壓完`);

  const title = n && changedKeys ? `記錄這 ${n} 段、改 ${changedKeys} 段？` : n ? `記錄這 ${n} 段？` : `改這 ${changedKeys} 段？`;
  return { title, lines };
}

/** 那一組這一次新加的是哪幾段（`planAbovee()` 的 `at`）。沒有 `at` 的那一組（測試手組的）新加的是最後那幾段 —— 新的段一律接在尾巴 */
const addedIn = (g) => (g.at ? Object.values(g.at)
  : Array.from({ length: g.items?.length ?? 0 }, (_, i) => (g.visit?.slots ?? []).length - 1 - i));

/**
 * 沒有 `plan` 的呼叫（`groups`／`adopts`）→ 跟 `photoDayPlan()` 同一種形狀（`writes`、`rows`、`before`、`after`），
 * 讓 `aboveeConsequences()` 底下只有一條路。新的段的 `charge` 一段一段問 `chargesEntitlement()`（`photoDayPlan()` 同一個定義）；
 * `adopts` 是舊的「改成 Abovee 的」那幾列（一律當成換掉，不是補上）。
 */
function planOfGroups(groups = [], adopts = [], visitsBy = {}) {
  const writes = groups.map((g) => ({
    id: g.visit?.id, customerId: g.customerId, customerName: g.customerName, date: g.date, visit: g.visit,
    adds: g, freed: g.freed ?? [], touch: null, keys: (g.items ?? []).map((i) => i.key),
  }));
  const rows = [
    ...groups.flatMap((g) => addedIn(g).map((i, n) => ({
      key: g.items?.[n]?.key ?? `${g.customerId}|${g.date}|${i}`, customerId: g.customerId, date: g.date, kind: 'new',
      to: slotStatus(g.visit, g.visit?.slots?.[i]), charge: chargesEntitlement(g.visit, g.visit?.slots?.[i]) ? 1 : 0,
    }))),
    ...adopts.map((i, n) => ({ key: i.key ?? `adopt:${n}`, kind: 'adopt', charge: 0, fields: (i.diffs ?? []).map((d) => d.field), filled: false })),
  ];
  const people = new Set(writes.map((w) => w.customerId));
  const before = Object.fromEntries([...people].map((c) => [c, visitsBy[c] ?? []]));
  const after = Object.fromEntries([...people].map((c) => {
    const mine = writes.filter((w) => w.customerId === c);
    const replaced = new Set(mine.map((w) => w.id).filter(Boolean));
    return [c, [...before[c].filter((v) => !replaced.has(v?.id)), ...mine.map((w) => w.visit)]];
  }));
  return { writes, rows, before, after };
}

/**
 * 這次新加的段裡有哪幾段是 n返，講成「三返」這種話。同一個返數只講一次。寫法照 `giftNames()`（只看 `added`）——
 * 那一天原本的三返不是這一次加的，新加的一段扣額度的復能會扣（段四審查 二、1）。
 */
function nthLabels(visit, added = null) {
  const slots = visit?.slots ?? [];
  const seen = new Set();
  for (const slot of (added ?? slots.map((_, at) => at)).map((i) => slots[i])) {
    // 帶標記的三返由 `notMineNames()` 那一句講（ADR-0169）；一次性的段本來就沒有數字可以講（段五審查 R10）
    if (isExamNotMine(slot) || isOneTimeSlot(slot)) continue;
    const label = nthLabel(nthOf(slot));
    if (label) seen.add(label);
  }
  return [...seen];
}

/**
 * 這次新加的段裡，**健檢不是她排的**那幾段叫什麼（去重）：`二返`、`三返`（ADR-0169）。寫法照 `giftNames()`
 *（只看 `added`），名字走 `followupName()`（n返 講返數、二返講主檔上的名字）。
 */
function notMineNames(visit, coursesById = {}, added = null) {
  const slots = visit?.slots ?? [];
  const seen = new Set();
  for (const i of added ?? slots.map((_, at) => at)) {
    if (isExamNotMine(slots[i])) seen.add(followupName(slots[i], coursesById));
  }
  return [...seen];
}

/** 確認框那一句：壓表、日曆新增、拍 Abovee 同一句。 */
const notMineLine = (name) => `${name}的健檢不是你排的 —— 這一場不扣任何次數、不接 app 裡的任何一次健檢`;

/**
 * 這次新加的段裡，**送的／體驗**的那幾段叫什麼（去重）：`心臟科評估(體驗)`、`復能(送的)`。
 *
 * 數的是 `giftKindOf()` 有值的段（gift-and-trial 01）—— 同一門課但扣著額度的那一段不算：
 * 那一段會扣，講「一個都不會變」就是假話（ADR-0070）。名字用課程（不是器材）：這一句講的是「不扣」，
 * 扣不扣跟哪一台無關。
 */
function giftNames(visit, coursesById = {}, added = null) {
  const slots = visit?.slots ?? [];
  const seen = new Set();
  for (const i of added ?? slots.map((_, at) => at)) {
    const slot = slots[i];
    if (!slot || slot.entitlementId || isNthSlot(slot)) continue;
    const label = giftLabel(giftKindOf(slot, coursesById));
    if (!label) continue;
    const name = coursesById[slot.courseId]?.name ?? slot.courseName ?? '這一段';
    seen.add(`${name}(${label})`);
  }
  return [...seen];
}

/**
 * 勾掉「跟客人確認時間」之後會發生什麼。待辦中心那張「已確認」的卡片用。
 *
 * **不是「加進日曆」** —— 那一筆壓表的時候就已經在日曆上了，這一步改的是
 * 顏色不是有沒有。寫成「加進日曆」會讓她以為在這之前日曆上是空的。
 *
 * **只講這一次從「待確認」走出去的那幾段**（ADR-0097，同 `describeConfirmed()`）。
 * 她在日曆上先確認掉 A 類那一段時，那一段的 Examine／耀聖當場就長了 ——
 * 抽屜裡確認下午那一段再說一次「待辦會多一張 Examine」是假話（ADR-0070）。
 * 所以「會多哪幾張」問的是真的會長它們的那一支（`taskRules.js` 的 `newRegistrations()`）——
 * 掛號逐段長（prelaunch-audit-2026-09-23/issues/02）：同一天早上那一段掛過號，
 * 確認下午那一段照樣會多一張。
 *
 * @param {object[]} visits 這位客戶還在等回覆的那幾筆（**寫入之前的**）
 * @param {Record<string, object>} coursesById
 * @param {boolean} [sheetSyncOn]
 * @param {Set<string>} [rejected] 抽屜裡被退掉的那幾段，key 是 `${visit.id}:${索引}`
 * @param {Record<string, object[]>} [tasksByVisit] 那幾筆身上現有的任務（連軟刪除的，
 *   `listByVisitForSync()`）。沒給就當沒有 —— 只有舊任務（沒有 `slotIndexes`）會因此多講一句
 * @param {Set<string>|null} [asked] 有按 ✓ 或 ✗ 的那幾段（ADR-0110），key 同 `rejected`。
 *   沒按的那幾段還在等，不可以講它們會長出什麼。沒給＝每一段都問過了
 */
export function confirmConsequences(
  visits = [], coursesById = {}, sheetSyncOn = false, rejected = new Set(), tasksByVisit = {},
  asked = null,
) {
  // 用短的那一版（`shortStatus`）不用完整那一句：她看的是日曆，而日曆的圖例
  // 上寫的就是「待確認」「已確認」。同一件事在兩個地方用兩種講法會讓她多想一秒。
  const lines = [`日曆上這幾段從「${shortStatus(INITIAL_STATUS)}」變成「${shortStatus('confirmed')}」`];

  // 這一次真的有段談定的那幾天，寫進去之後長什麼樣。**走真的那一支**
  // （`applyConfirmation()`，`home.js` 存的就是它的結果），不在這裡再推一次。
  const settled = [];
  for (const before of visits ?? []) {
    const all = (before.slots ?? []).map((_, i) => i);
    const mine = asked ? all.filter((i) => asked.has(`${before.id}:${i}`)) : all;
    const out = new Set(mine.filter((i) => rejected.has(`${before.id}:${i}`)));
    const confirming = mine.filter((i) => !out.has(i)
      && slotStatus(before, before.slots[i]) === 'pending_confirm');
    if (confirming.length) {
      settled.push({ before, after: applyConfirmation(before, out, undefined, asked ? new Set(mine) : null) });
    }
  }

  const later = new Set();
  for (const { before, after } of settled) {
    // 只講**這一次才談定**的那幾段長出來的 —— 沒給任務時，早就談定的段看起來也像沒掛過
    const now = (after.slots ?? []).map((_, i) => i).filter((i) =>
      slotStatus(before, before.slots[i]) === 'pending_confirm'
      && slotStatus(after, after.slots[i]) === 'confirmed');
    // 不帶 today：抽屜列的是 `visitsToConfirm()`，本來就只收今天以後 —— 日期那一道（ADR-0113）碰不到
    for (const k of registrationsWhenSettled(after, now, tasksByVisit[before.id], coursesById)) later.add(k);
  }
  if (later.size) lines.push(`待辦會多${moreTasks([...later])}`);

  // 二返不用簽療程單（`needsForm()`），所以整批都是二返的那一天不要講這一句 ——
  // 那一筆照樣要結案，但她那天不用拿單子給客人簽。
  if (settled.some(({ after }) => formSlotIndexes(after, coursesById).length)) {
    lines.push('來訪當天會多一張「簽療程單」');
  }

  if (sheetSyncOn) lines.push(SHEET_LINE);
  return lines;
}

/**
 * 這一次按了「做了」的段裡，**幾段真的扣次數**。只有扣著額度的段會扣（ADR-0121）——
 * n返 與不算次數的課沒有額度。只看還開著的段（`slotsToClose()`）：已經結掉的不會再被動到。
 *
 * 抽屜上那一句（`closeConsequences()`）與存完的那一句（`closedSay()`）問同一支。
 * 2026-10-07 之前存完那一句在畫面裡自己數「按了 ✓ 的有幾段」，於是抽屜寫「2 段裡 1 段扣掉次數」、
 * toast 寫「扣掉 2 次」。
 */
export function chargedOnClose(visit, picks = []) {
  return slotsToClose(visit)
    .filter(({ index }) => picks[index] === true && visit?.slots?.[index]?.entitlementId)
    .length;
}

/** 簽療程單存完之後那一句的前半。講的是**這一次**，不是整天。 */
export function closedSay(visit, picks = []) {
  const charged = chargedOnClose(visit, picks);
  if (charged) return `記好了，扣掉 ${charged} 次`;
  const did = slotsToClose(visit).filter(({ index }) => picks[index] === true).length;
  if (did) return `記好了，${did === 1 ? '這一段' : '這幾段'}不扣次數`;
  return '記好了，沒來的不扣次數';
}

/**
 * 結案（簽療程單）那一下會發生什麼。收尾抽屜底下那一句預告。
 *
 * **只講這一筆真的會發生的事**：整批都沒做就不要說「次數扣掉」，
 * 沒有健檢就不要說「會多一張追蹤健檢報告」。講一件不會發生的事，
 * 比沒講還糟（那正是她說看不懂的那幾句的毛病）。
 *
 * **照段講**（2026-09-24，ADR-0110）：她可以先結幾段、其餘留著。以前這裡照整天講
 * （「日曆上這一天改成已完成」「會多一張寫紀錄」）—— 營養諮詢沒來、SIS 做了時
 * 也說會多一張寫紀錄。「這一天改成…」只在最後一段也結掉時才講，
 * 結果走 `closeVisit()` 算（跟真的會寫下去的是同一支，ADR-0070）。
 *
 * **「會多一張追蹤健檢報告」問真的會長什麼**（2026-10-08，ADR-0139）：把 `closeVisit()` 的結果換進這位客戶的
 * 來訪裡，叫存檔時真的在跑的 `syncFollowupTasks()`。以前照「打勾的段裡有沒有健檢」自己推 ——
 * 健檢和二返同一次排好時抽屜說會多一張、存完一張都沒有；報告勾過、二返次數用完的那幾種也照講。
 * 所以**這位客戶的全部來訪與任務要一起傳進來**（抽屜打開時跟額度同一趟補讀）；沒傳就當成只有這一筆。
 *
 * **「約二返」長出來或收起來也講**（2026-10-09，ADR-0142）：名額先給報告勾過的那一次之後，簽**這一次**健檢那一下，
 * **另一次**健檢的「約二返」會長出來（二返簽成沒來也會）。同一次試算，一張一行、講出是哪一天那一次健檢的。
 * 追蹤健檢報告照舊只講這一筆的（ADR-0139）。
 *
 * **二返／n返接的那一次健檢還沒做完，那一段的 ✓ 不算**（ADR-0145）：跟 `closeVisit()` 帶著 guard 時擋的是同一支（`closeBlocks()`），
 * 底下每一句都照擋過之後的 `picks` 講，再多一句「這一段先不結」。
 *
 * @param {object} o
 * @param {object} o.visit 那一筆來訪
 * @param {(boolean|null)[]} o.picks 逐段：`true` 做了、`false` 沒來、`null` 先不結（`closeVisit()` 收的那一份）
 * @param {object[]} o.entitlements 這位客戶的額度（要判斷有沒有健檢配二返）
 * @param {Record<string, object>} o.coursesById
 * @param {boolean} [o.sheetSyncOn]
 * @param {object[]} [o.visits] 這位客戶的全部來訪（含這一筆現在的樣子）
 * @param {object[]} [o.tasks] 這位客戶的任務，**連清掉的**（`listByCustomerForSync()`，ADR-0106）
 * @returns {string[]}
 */
export function closeConsequences({
  visit, picks: asked = [], entitlements = [], coursesById = {}, sheetSyncOn = false, visits = [], tasks = [],
}) {
  const lines = [];
  // 給課程主檔：一次性的二返接的那一次一次性健檢才認得出來（ADR-0172，`cannotClose()`）
  const blocked = closeBlocks(visit, asked, { entitlements, visits, coursesById });
  const picks = asked.map((p, i) => (blocked.has(i) ? null : p));
  const open = slotsToClose(visit).map(({ index }) => index);
  const done = open.filter((i) => picks[i] === true);
  const missed = open.filter((i) => picks[i] === false);
  const left = open.length - done.length - missed.length;

  // **只有扣著額度的段會扣次數**（ADR-0121）。n返 與不算次數的課沒有額度，
  // 講「扣掉次數」是一件不會發生的事（ADR-0070）—— 2026-10-05 之前這一句對 n返 就講錯了
  const charged = chargedOnClose(visit, picks);
  if (done.length && charged === done.length) lines.push(`做了的 ${done.length} 段扣掉次數`);
  else if (charged) lines.push(`做了的 ${done.length} 段裡 ${charged} 段扣掉次數`);
  else if (done.length) lines.push(`做了的 ${done.length} 段記成「${shortStatus('done')}」，不扣次數`);
  if (missed.length) lines.push(`沒來的 ${missed.length} 段記成「${shortStatus('no_show')}」，次數不扣`);
  for (const [i, why] of blocked) {
    const name = followupName(visit?.slots?.[i], coursesById);
    lines.push(`「${name}」${closeBlockSay(why)}${PICKABLE_EXAM.has(why.status) ? ' —— 這一段先不結，健檢簽好再回來簽' : '；這一段先不結'}`);
  }
  if (left) {
    lines.push(`還有 ${left} 段先不結，留在這裡`);
  } else if (done.length || missed.length) {
    const after = closeVisit(visit, picks);
    lines.push(`日曆上這一天改成「${shortStatus(after.status)}」`);
  }

  const slots = visit?.slots ?? [];
  // 健檢結案才長「追蹤健檢報告」（ADR-0042：報告要兩三週，報告沒到就不可能約）。
  // **長不長問存檔時真的在跑的那一支**（ADR-0070、0139、0142），這一頁不自己推、也不認課程名字。
  const chain = (done.length || missed.length)
    ? chainAfterClose(visit, picks, { entitlements, coursesById, visits, tasks }) : null;
  if (chain?.create.some((t) => t.kind === REPORT_TASK_KIND && t.visitId === visit?.id)) {
    lines.push(`待辦會多一張「${REPORT_TASK_KIND}」—— 健檢做完要等報告出來`);
  }
  if (chain) lines.push(...bookingLinesOf(chain, chain.visits, tasks));
  // 健檢那一段按 ✗：接在它後面的二返不會跟著改（ADR-0145，她：「只提醒、不連動」）
  if (missed.length) {
    const others = (visits ?? []).filter((v) => v.id !== visit?.id);
    lines.push(...strandedFollowupLines({
      before: [...others, visit], after: [...others, closeVisit(visit, picks)], entitlements, coursesById, verb: '改成未到',
    }));
  }

  // 二返與營養師諮詢那一種：客人走了之後要去補一份文字紀錄（ADR-0066）。
  // 判斷走課程主檔上的那個勾，跟「要不要簽療程單」同一種做法。
  // **只講打勾的那幾段**（ADR-0112）—— 沒來就沒有紀錄要寫，而
  // `recordTasksForVisit()` 也真的不會為它長出來。
  if (done.some((i) => coursesById[slots[i]?.courseId]?.needsRecord)) {
    lines.push(`待辦會多一張「${RECORD_TASK_KIND}」—— 客人走了之後要補的那一份`);
  }

  if (sheetSyncOn) lines.push(SHEET_LINE);
  return lines;
}

/**
 * 簽不下去的那一段為什麼（`cannotClose()` 回的那一份）—— 抽屜那一列、存的那一下的提示、`closeConsequences()` 同一句。
 *
 * 接的那一次還排著：等它簽好。**取消、未到的不會再做了** —— 講「還沒做完」「健檢簽好再回來簽」是一件不會發生的事
 * （ADR-0070，10/9 審查），她要做的是先換連結。
 */
export function closeBlockSay({ examDate, status }) {
  const day = isValidDate(examDate) ? shortDate(examDate) : '另一天';
  if (PICKABLE_EXAM.has(status)) return `接的那一次健檢（${day}）還沒做完`;
  return `接的那一次健檢（${day}）${status ? `是「${shortStatus(status)}」` : '已經改成別的'} —— 先去日曆換這一段接哪一次`;
}

/**
 * 存完之後健檢那條鏈上的「約二返」會怎麼動 —— 拿存檔時真的在跑的那一支（`syncFollowupTasks()`）試算，一張一行
 * （ADR-0070、0142）。取消那一道用它；**一次取消好幾筆的入口（批次取消、確認抽屜）全部套上去之後叫一次**，
 * 逐筆算再合起來的話，取消兩場二返每一筆只看得到一場。
 *
 * @param {object} o
 * @param {{id:string, name?:string}} o.customer
 * @param {object[]} o.visits 這位客戶**存完之後**的全部來訪
 * @param {{entitlements:object[], tasks:object[]}|null} o.chain `data/visits.js` 的 `chainInputs()`；`null`＝沒有鏈或讀不到
 * @param {Record<string, object>} o.coursesById
 * @returns {string[]}
 */
export function followupBookingLines({ customer, visits = [], chain = null, coursesById = {} }) {
  // 真的一對、或一次性客人的那一對（`hasFollowupChain()`，03）—— 以前只問真的，一次性客人一句都不講
  if (!chain || !hasFollowupChain({ entitlements: chain.entitlements ?? [], visits, coursesById })) return [];
  const plan = syncFollowupTasks({
    customer, entitlements: chain.entitlements, visits, tasks: chain.tasks ?? [], coursesById,
  });
  return bookingLinesOf(plan, visits, chain.tasks);
}

/**
 * 一次健檢被取消、改成未到、或改成別的課程之後，**還接在它後面的二返／n返** —— 一場一句（ADR-0145）。
 *
 * 她 10/9：「健檢被取消或未到：二返不自動取消，取消的確認框要講『後面接著一場二返，不會跟著取消』」、
 * 「健檢改期……連結要跟著搬到新的那一段，或至少講出來」。連結記的是來訪 id，**不自動搬**（沒有任何一筆資料記著
 * 「這一次是那一次改期來的」，猜就是替她接錯），所以一句話講兩件事：不會跟著改、重新約好之後回去換。
 *
 * 判準是**那一次健檢本來接得上、之後接不上了**（`PICKABLE_EXAM`）。之後哪幾場還接在接不上的健檢上只問
 * `followups.js` 的 `strandedFollowups()` —— 另約健檢那一句（`strandedOnNewExamLines()`）與資料健檢同一支。
 * 同一天改時間（`rebookSlot()`）不講：新的健檢段在同一筆裡，那一次照樣接得上。
 *
 * @param {object} o
 * @param {object[]} o.before 這位客戶改之前的全部來訪
 * @param {object[]} o.after  改之後的全部來訪
 * @param {object[]} o.entitlements 這位客戶的額度（認得哪幾段是健檢）
 * @param {Record<string, object>} o.coursesById
 * @param {string|((status: string|null) => string)} [o.verb] 「不會跟著＿＿」；給一支的話照那一次健檢現在的狀態講
 *   （拍 Abovee 一次改好幾段：取消的「取消」、未到的「改成未到」）
 * @returns {string[]}
 */
export function strandedFollowupLines({ before = [], after = [], entitlements = [], coursesById = {}, verb = '取消' }) {
  // 「那一次本來接得上」在一次性客人的那一對裡問（一次性的健檢沒有額度，ADR-0172，03）。一般客人就是原本那兩份
  const was0 = withOneTimeChain({ entitlements, visits: (before ?? []).filter(Boolean), coursesById });
  const examIds = examEntitlementIds(was0.entitlements, coursesById);
  const was = new Map(was0.visits.map((v) => [v.id, v]));
  const day = (date) => (isValidDate(date) ? shortDate(date) : '另一天');
  return strandedFollowups(entitlements, coursesById, (after ?? []).filter(Boolean))
    .filter(({ exam }) => PICKABLE_EXAM.has(examStatusIn(was.get(exam.id), examIds)))
    .map(({ visit, slot, exam, status }) => {
      const name = followupName(slot, coursesById);
      return `${day(visit.date)} 那一場${name}接在 ${day(exam.date)} 那一次健檢後面 —— 不會跟著${typeof verb === 'function' ? verb(status) : verb}；`
        + `重新約好健檢之後，回到那一場${name}換「這是哪一次健檢的」`;
    });
}

/**
 * 取消一段或好幾段之後，健檢那條鏈會怎麼動：「約二返」長出來／收起來（`followupBookingLines()`）與
 * 還接在被取消的健檢後面的二返（`strandedFollowupLines()`）。**取消那一道的四個入口都走這一支**：
 * 單筆的（日曆長按、編輯器 ×）經 `cancelConsequences({ chain })`，一次好幾筆的（批次取消、確認抽屜）直接叫 ——
 * 以前那兩頁各寫一次「逐段套上取消 → 問約二返」（prelaunch-fixes 審查記下來的）。
 *
 * **全部套上去之後算一次**：逐筆算再合起來的話，取消兩場二返每一筆只看得到一場。套法跟真的存的一樣（逐段 `applyStatus()`）。
 *
 * @param {object} o
 * @param {{id:string, name?:string}} o.customer
 * @param {object[]} o.visits 這位客戶**取消之前**的全部來訪
 * @param {{visit:object, at:number[]|null}[]} o.cancels 每一筆要取消哪幾段（`at` 空的＝整天）
 * @param {{entitlements:object[], tasks:object[]}|null} o.chain `data/visits.js` 的 `chainInputs()`；`null`＝沒有鏈或讀不到
 * @param {Record<string, object>} o.coursesById
 * @returns {string[]}
 */
export function cancelChainLines({ customer, visits = [], cancels = [], chain = null, coursesById = {} }) {
  if (!chain) return [];
  const changed = new Map((cancels ?? []).map(({ visit, at }) => [visit.id, (at?.length
    ? at.reduce((v, slotIndex) => applyStatus(v, 'cancelled', { slotIndex }), visit)
    : applyStatus(visit, 'cancelled'))]));
  const stored = (visits ?? []).filter((v) => !changed.has(v.id));
  const before = [...stored, ...(cancels ?? []).map(({ visit }) => visit)];
  const after = [...stored, ...changed.values()];
  return [
    ...followupBookingLines({ customer, visits: after, chain, coursesById }),
    ...strandedFollowupLines({ before, after, entitlements: chain.entitlements ?? [], coursesById }),
  ];
}

/** 一份試算（`create`／`remove`）裡「約二返」那幾張，一張一行、講出是哪一天那一次健檢的。 */
function bookingLinesOf({ create = [], remove = [] }, visits, tasks) {
  const examDay = (id) => {
    const date = (visits ?? []).find((v) => v.id === id)?.date;
    return isValidDate(date) ? `${shortDate(date)} 那一次健檢` : '另一次健檢';
  };
  const lines = create.filter((x) => x.kind === FOLLOWUP_TASK_KIND)
    .map((t) => `待辦會多一張「${FOLLOWUP_TASK_KIND}」—— ${examDay(t.visitId)}的報告拿到了、二返還欠一次`);
  for (const r of remove) {
    const t = (tasks ?? []).find((x) => x.id === r.id);
    if (t?.kind === FOLLOWUP_TASK_KIND) lines.push(`${examDay(t.visitId)}的「${FOLLOWUP_TASK_KIND}」會收起來 —— ${r.reason}`);
  }
  return lines;
}

/**
 * 改了健檢或二返的額度（補一筆、刪掉、資料健檢補上）之後，健檢那條鏈三種待辦各會怎麼動 —— 一位客戶、一張一行（ADR-0159）。
 *
 * `plan` 是寫入那一支真的在算的那一份（`data/visits.js` 的 `chainAfterEntitlements()` → `syncFollowupTasks()`），
 * 這裡只翻成話（ADR-0070）。「約二返」那幾張的字跟取消那一道同一支（`bookingLinesOf()`）。
 *
 * @param {{create?:object[], remove?:{id:string, reason:string}[]}} plan
 * @param {object[]} visits 這位客戶的全部來訪（講日期用）
 * @param {object[]} tasks 這位客戶現有的任務（收起來的那幾張是哪一種）
 * @returns {string[]}
 */
export function chainPlanLines(plan = {}, visits = [], tasks = []) {
  const examDay = (id) => {
    const date = (visits ?? []).find((v) => v.id === id)?.date;
    return isValidDate(date) ? `${shortDate(date)} 那一次健檢` : '另一次健檢';
  };
  const lines = [];
  for (const t of plan.create ?? []) {
    if (t.kind === REPORT_TASK_KIND) lines.push(`待辦會多一張「${REPORT_TASK_KIND}」—— ${examDay(t.visitId)}做完了，報告還沒追`);
    if (t.kind === SEND_REPORT_TASK_KIND) lines.push(`待辦會多一張「${SEND_REPORT_TASK_KIND}」—— ${examDay(t.visitId)}的報告拿到了`);
  }
  for (const r of plan.remove ?? []) {
    const t = (tasks ?? []).find((x) => x.id === r.id);
    if (t && t.kind !== FOLLOWUP_TASK_KIND) lines.push(`${examDay(t.visitId)}的「${t.kind}」會收起來 —— ${r.reason}`);
  }
  return [...lines, ...bookingLinesOf(plan, visits, tasks)];
}

/**
 * 好幾位一起（資料健檢一次補好幾筆二返額度）：照種類數，一種一行（ADR-0159）。逐張講的話二十幾位會是一長串。
 *
 * @param {{create?:object[], remove?:object[], tasks?:object[]}[]} plans 每一位一份；`tasks` 給了才數得出收起來的是哪一種
 * @returns {string[]}
 */
export function chainCountLines(plans = []) {
  const grow = new Map();
  const drop = new Map();
  for (const p of plans ?? []) {
    for (const t of p?.create ?? []) grow.set(t.kind, (grow.get(t.kind) ?? 0) + 1);
    for (const r of p?.remove ?? []) {
      const kind = (p.tasks ?? []).find((x) => x.id === r.id)?.kind;
      if (kind) drop.set(kind, (drop.get(kind) ?? 0) + 1);
    }
  }
  const order = [REPORT_TASK_KIND, SEND_REPORT_TASK_KIND, FOLLOWUP_TASK_KIND];
  return [
    ...order.filter((k) => grow.has(k)).map((k) => `待辦會多 ${grow.get(k)} 張「${k}」`),
    ...order.filter((k) => drop.has(k)).map((k) => `${drop.get(k)} 張「${k}」會收起來`),
  ];
}

/**
 * 存完之後 toast 接在「已儲存」後面的那半句（before-golive-2026-10-19 issue 17）：改了二返的次數那一張表**沒有確認框**
 *（她常改，多一道框煩），重算出來的那幾張待辦（ADR-0159）不講的話，待辦上安靜地多一張、少一張。
 * issue 19 起其他沒有講到鏈的確認框的路也接（加購、拍訂購單加購、改購買日、還原、「把計數欄位改成重算值」）。
 * 讀寫入那一支真的算的那一份（`chainAfterEntitlements()` 的 `plan`）；沒有動到就是空字串。
 *
 * @param {{plan?: {create?: object[], remove?: {id: string}[]}, tasks?: object[]}|null} chain
 * @returns {string} 例：` —— 待辦多 1 張「約二返」`
 */
export function chainSavedSay(chain) {
  const plan = chain?.plan;
  if (!plan) return '';
  const grow = new Map();
  const drop = new Map();
  for (const t of plan.create ?? []) grow.set(t.kind, (grow.get(t.kind) ?? 0) + 1);
  for (const r of plan.remove ?? []) {
    const kind = (chain.tasks ?? []).find((x) => x.id === r.id)?.kind;
    if (kind) drop.set(kind, (drop.get(kind) ?? 0) + 1);
  }
  const order = [REPORT_TASK_KIND, SEND_REPORT_TASK_KIND, FOLLOWUP_TASK_KIND];
  const parts = [
    ...order.filter((k) => grow.has(k)).map((k) => `待辦多 ${grow.get(k)} 張「${k}」`),
    ...order.filter((k) => drop.has(k)).map((k) => `${drop.get(k)} 張「${k}」收起來了`),
  ];
  return parts.length ? ` —— ${parts.join('、')}` : '';
}

/**
 * 這一筆照 `picks` 結掉之後，存檔那一下健檢那條鏈會怎麼動（`syncFollowupTasks()` 的 `create`／`remove`），
 * 連同試算用的那一份來訪（講日期用）。沒有配得到二返的健檢額度就是 `null`。
 *
 * 跟 `data/visits.js` 的 `followupOps()` 餵同一支、同一種輸入：這位客戶的來訪裡把這一筆換成結完的樣子。
 * 死線的天數不影響長不長，所以不用讀設定。
 */
function chainAfterClose(visit, picks, { entitlements, coursesById, visits, tasks }) {
  const all = [...(visits ?? []).filter((v) => v.id !== visit?.id), closeVisit(visit, picks)];
  // 沒有配得到二返的健檢就不可能有鏈（同 `followupOps()` 的提前結束）—— 真的一對、或一次性客人的那一對（03）
  if (!hasFollowupChain({ entitlements, visits: all, coursesById })) return null;
  const { create, remove } = syncFollowupTasks({
    customer: { id: visit?.customerId ?? null, name: visit?.customerName ?? null },
    entitlements,
    visits: all,
    tasks,
    coursesById,
  });
  return { create, remove, visits: all };
}

// ---------- 反過來：拿回來、取消 ----------

/**
 * 拿回一張已經勾掉的待辦，會發生什麼。
 *
 * ## 只有兩種要問
 *
 * 鏈上那兩種（追蹤健檢報告、約二返）拿回來會**收掉別的張**，其餘五種
 * （Examine、耀聖、寫紀錄、寄報告給醫師、隨手記）什麼都不會發生。
 * 每一種都問的話她會學會閉著眼睛按，而那正是「批次勾掉」那一段
 * 已經寫過的同一句話 —— 多問一次的代價是真的該停的那次也停不下來。
 *
 * 判準是 `preview.remove` 有沒有東西，而 `preview` 是**同一台引擎**算出來的
 * （`data/visits.js` 的 `previewTaskChange()` → `syncFollowupTasks()`）。
 * 照著規則在這裡再推論一次的話，遲早會出現「說會收掉兩張、實際收掉三張」。
 *
 * ## 不可以嚇她
 *
 * 這一段最重要的一句話：**拿回一張待辦不會動到任何一筆來訪。**
 * 勾選那一路產生的操作全部落在 `tasks` 這個集合裡，一筆 `visits` 都沒碰
 * （ADR-0002：app 記錄決定，不做決定）。
 *
 * 所以二返已經約好的時候要講的是「那一筆來訪**不會被動到**」，
 * 而不是「將會取消已約好的二返」—— 後者是一句假話，而嚇錯一次之後，
 * 真的該停的那一次她也不會停。
 *
 * @param {object} o
 * @param {object} o.task 那一張待辦（勾選之前的樣子）
 * @param {{remove:object[], visits:object[], entitlements:object[],
 *          coursesById:object}} o.preview `previewTaskChange()` 的結果
 * @returns {{title:string, lines:string[], danger:boolean}|null}
 *   `null` 代表**不用問**（不是鏈上那兩種，或者拿回來什麼都不會少）
 */
export function untickConsequences({ task, preview } = {}) {
  const dropped = (preview?.remove ?? []).filter((r) => r.id !== task?.id);
  if (!task || !dropped.length) return null;

  const lines = [];

  const exam = (preview.visits ?? []).find((v) => v.id === task.visitId) ?? null;
  if (exam?.date) lines.push(`那一次健檢是 ${shortDate(exam.date)}`);

  // 會被收走的那幾張，一種一行。逐張講不逐類講 —— 她要看的是「我做過的
  // 哪一件會不見」，而不是「有 2 張會不見」。
  for (const row of dropped) {
    lines.push(`「${row.kind}」還沒勾，這一張會被收走`);
  }

  // **已經約好的那一場二返。** 這一行是整段話的重點：講出日期讓她知道
  // 系統看到了那一場，同時把「來訪不會被動到」講死。
  const booked = bookedFollowupFor(task, preview);
  if (booked) {
    lines.push(
      `${shortDate(booked.visit.date)} 那一場二返已經約好了 —— `
      + '那一天的來訪不會被動到，只有上面那幾張待辦會被收走',
    );
  }

  lines.push('收走的那幾張在「設定 → 已刪除項目」還原得回來');
  lines.push(`「${task.kind}」本身會回到未完成`);

  return {
    title: `拿回「${task.kind}」？`,
    lines,
    // 真的有東西會被收走才染紅。沒有下游的那一次根本不會走到這裡（回 null）。
    danger: true,
  };
}

/**
 * 這一張「追蹤健檢報告」對應的那一次健檢，二返約好了沒。
 *
 * 走 `followups.js` 現成的 `bookingForExam()` —— 「那一場二返約在哪一天」
 * 也不自己算。找不到配對就回 `null`，**不要回「還沒約」**：
 * 那是在斷言一件不知道的事（同 `bookingStateForTask()` 的判斷）。
 */
function bookedFollowupFor(task, preview) {
  if (!task?.visitId) return null;
  // 一次性客人的健檢與二返在那一對裡認（ADR-0172，03）；回去的是她資料裡的那一份（`originalOf()`）
  const given = preview.visits ?? [];
  const chain = withOneTimeChain({ entitlements: preview.entitlements ?? [], visits: given, coursesById: preview.coursesById ?? {} });
  const back = originalOf(given, chain.visits);
  const exam = chain.visits.find((v) => v.id === task.visitId);
  if (!exam) return null;

  for (const pair of pairsOf(chain.entitlements, preview.coursesById ?? {})) {
    if (!pair.followup) continue;
    if (!(exam.slots ?? []).some((sl) => sl.entitlementId === pair.source.id)) continue;
    const hit = bookingForExam(task.visitId, pair.followup.id, chain.visits);
    return hit ? { visit: back.visit(hit.visit), slot: back.slot(hit.visit, hit.slot) } : null;
  }
  return null;
}

/** 健檢那條鏈上的三種。取消一筆來訪時要另外講。 */
const CHAIN_KINDS = [REPORT_TASK_KIND, FOLLOWUP_TASK_KIND, SEND_REPORT_TASK_KIND];

/**
 * 取消或刪掉一筆來訪，會發生什麼。
 *
 * 日曆的長按選單與來訪編輯器的狀態卡**共用這一支**（ADR-0056：改得動一筆
 * 來訪的只有日曆，而那兩個入口都算在裡面）。刪除那一道也走它。
 *
 * 以前那兩道各自寫死「如果已經在 Abovee／Examine／耀聖登記過，要回去把舊的
 * 取消掉」—— 三個系統名字並列，而 `bookingSystemsForVisit()` 早就答得出來
 * **是哪一個**。這正是這一支檔案的檔頭抱怨過的同一件事：判斷早就有了，
 * 只是沒有人用它。
 *
 * @param {object} o
 * @param {object} o.visit 要取消的那一筆
 * @param {Record<string, object>} o.coursesById
 * @param {object[]} [o.tasks] 這一筆來訪身上現有的任務（含已完成的）
 * @param {boolean} [o.removing] 走的是刪除不是取消
 * @param {boolean} [o.sheetSyncOn]
 * @param {number|number[]} [o.slotIndex] 只取消其中哪幾段。不帶就是整筆。
 * @param {object[]} [o.customerVisits] 這位客戶的全部來訪（以前叫 `sameDay` —— 它從來不只是同一天的）。
 *   那一天已完成之後再加的段在另一筆裡（ADR-0083）—— 少了它，取消那一段會說「那一天就整個取消了」
 * @param {{entitlements:object[], tasks:object[]}|null} [o.chain] 這位客戶的額度與任務（`data/visits.js` 的 `chainInputs()`）。
 *   帶了才講健檢那條鏈（`cancelChainLines()`：「約二返」長出來／收起來、還接在這一次健檢後面的二返）；
 *   一次取消好幾筆的入口不要帶，全部套上去之後自己叫 `cancelChainLines()` 一次
 * @returns {string[]}
 */
export function cancelConsequences({
  visit, coursesById = {}, tasks: given = [], removing = false, sheetSyncOn = false, slotIndex = null,
  customerVisits = [], chain = null,
}) {
  // **只拿這一筆自己的任務**（abovee-status-follows-photo 10）：批次取消把好幾天的任務攤成一份傳進來，
  // 而 `cancelTasksFor()` 不看 `visitId` —— A 那一天勾掉的 Examine 會讓 B 那一天講「會多一張取消 Examine」，
  // 真的寫下去卻不長。沒有 `visitId` 的照留
  const tasks = (given ?? []).filter((t) => !t?.visitId || !visit?.id || t.visitId === visit.id);
  const customer = { id: visit?.customerId ?? null, name: visit?.customerName ?? null };
  const others = (customerVisits ?? []).filter((v) => v.id !== visit?.id);
  // 健檢那條鏈那幾句（`cancelChainLines()`）：取消這幾段（`at` 空的＝整天）
  const chainSaid = (at) => cancelChainLines({ customer, visits: [...others, visit], cancels: [{ visit, at }], chain, coursesById });

  const lines = [];
  const all = visit?.slots ?? [];
  const slots = all.length;

  // ---------- 只取消其中幾段（ADR-0081、0082） ----------
  //
  // 她 2026-09-08：「僅能取消被選中的該筆時段來訪」。所以這幾句話**不可以
  // 提到整天的段數** —— 她看到「3 個時段會退回去」會以為自己按錯了那一顆。
  //
  // **收得下一段也收得下好幾段。** 批次取消一次可能挑走同一天的兩段，而
  // 「剩下幾段」一定要把同一批的其他段也算進去 —— 只傳第一段進來的話，
  // 她會看到「剩下的 2 段不受影響」然後存完剩 1 段。挑到不存在的段落一律
  // 當它不存在（同 `slotsToShow()` 的退路）。
  const picked = new Set(
    (Array.isArray(slotIndex) ? slotIndex : [slotIndex])
      .filter((i) => Number.isInteger(i) && all[i]),
  );

  if (picked.size) {
    // 這幾段取消掉之後，那一天還剩幾段活著。全部沒了就是整筆取消 ——
    // 那時候要講的是整天那一種話，不然她會以為那一天還在。
    const left = all.filter((sl, i) => !picked.has(i) && isLiveSlot(sl)).length;

    lines.push(refundLine(picked.size, chargedOf(visit, picked)));
    const remain = left + liveElsewhere(visit, customerVisits);
    if (remain) lines.push(`那一天剩下的 ${remain} 段不受影響`);
    else lines.push('那一天就整個取消了 —— 沒有剩下的段');

    // **會多哪幾張，問真的會長出它們的那一支**（`cancelTasksFor()`，ADR-0070）。
    // 以前這裡自己用 `bookingSystemsForVisit()` 算一次，於是兩件事分岔了：
    // 上次那一段的「取消 Abovee」勾掉之後，這裡說「已經有了」而真的會多一張；
    // 只取消二返那一段時，這裡不講 Examine 而真的會長「取消 Examine」
    // （`.scratch/asks-2026-09-13/issues/02`）。
    //
    // 一天同時有健檢（Examine）與復能（Abovee）時，取消復能那一段跟 Examine 一點關係
    // 都沒有 —— 那一支本來就只收取消掉的那幾段。
    //
    // **挑走的是那一天剩下的每一段時，存下去就是整天取消**（`applyStatus()` 推得出整筆
    // cancelled），`cancelTasksFor()` 走的是整天那一條 —— 這裡也要照那一條問，不然
    // 歷史資料裡勾掉的登記（例如舊的「Abovee」任務）框上不講、存完卻多一張。
    const after = {
      ...visit,
      ...(left ? {} : { status: 'cancelled' }),
      slots: all.map((sl, i) => (picked.has(i) ? { ...sl, status: 'cancelled' } : sl)),
    };
    lines.push(...cancelTaskLines(after, tasks, coursesById));
    // 那幾段還沒勾的 Examine／耀聖會被收掉（或拿掉這一段）—— 她其實掛了只是忘了勾的話，取消之後沒有人提醒她回去收
    lines.push(...registrationDropLines(after, tasks, coursesById));
    lines.push(...chainSaid([...picked]));

    lines.push(RESCHEDULE_LINE);
    if (sheetSyncOn) lines.push(SHEET_LINE);
    return lines;
  }

  // **第一句就講範圍**（ADR-0087）：按鈕寫「取消一整天」，以前跳出來的第一句
  // 卻只講「3 個時段」—— 她得自己推出那是整天。
  // 那一天一段扣額度的都沒有（全是 n返 或不算次數的課）就不講次數（ADR-0121）
  const refund = all.some((sl) => sl?.entitlementId) ? '，次數也會還回來' : '';
  lines.push(removing
    ? `這是標記刪除，資料不會真的消失；這一整天的 ${slots} 個時段會退回去${refund}`
    : `這一整天的 ${slots} 個時段會退回去${refund}`);

  const alive = (tasks ?? []).filter((t) => !t.deletedAt);

  // **講出是哪一個系統。** 一筆來訪可以同時有健檢（Examine）與復能（Abovee），
  // 那時候兩個都要講，因為她真的要去兩個地方收。
  //
  // **問真的會長出它們的那一支**（`cancelTasksFor()`）：已經有那一張的不再承諾一次，
  // 勾過的 Examine／耀聖要收也講得出來 —— 兩件事都只寫在那裡。
  lines.push(...cancelTaskLines({ ...visit, status: 'cancelled' }, tasks, coursesById));

  const live = alive.filter((t) => !t.done);

  // 掛號與紀錄那兩族：沒做的就不用做了（`syncTasksForVisit()` 的 gone 那一段）。
  //
  // **取消類的那幾張不算。** 那一段的 `auto` 濾掉了它們 —— 它記的是
  // 「當初登記過、現在要收回來」，來訪本身怎麼變都不該動到它。
  // 把它列進「會被收掉」是一句假話，而且方向剛好相反（它是這一下**長出來**的）。
  const ownKinds = [...new Set(
    live
      .filter((t) => !CHAIN_KINDS.includes(t.kind) && !isCancelKind(t.kind))
      .map((t) => t.kind),
  )];
  if (ownKinds.length) {
    lines.push(`還沒做完的${ownKinds.map((k) => `「${k}」`).join('、')}會被收掉`);
  }
  // 其中有掛號那一族的話，講下一步（同只取消幾段那一條，10）
  const unticked = TASK_KINDS.filter((k) => ownKinds.includes(k));
  if (unticked.length) lines.push(untickedNextLine(unticked));

  // 健檢那條鏈：那一場沒發生，沒有東西要追（`keepsOpen()` 的 `stillDone`）
  const chainKinds = [...new Set(live.filter((t) => CHAIN_KINDS.includes(t.kind)).map((t) => t.kind))];
  if (chainKinds.length) {
    lines.push(
      `這一次健檢的${chainKinds.map((k) => `「${k}」`).join('、')}也會被收掉`
      + ' —— 那一場沒發生，沒有東西要追',
    );
  }
  // 刪掉的那一筆不在之後的來訪裡（「約二返」照它算）；取消整天走 `cancelChainLines()`
  lines.push(...(removing
    ? followupBookingLines({ customer, visits: others, chain, coursesById })
    : chainSaid(null)));

  lines.push(RESCHEDULE_LINE);
  lines.push(removing
    ? '可以在設定 → 已刪除項目 還原'
    : '取消後不能復原成已確認，但日曆上還看得到它（暗掉的那一列）');

  if (sheetSyncOn) lines.push(SHEET_LINE);
  return lines;
}

/** 取消那幾道共用的最後一句。 */
const RESCHEDULE_LINE = '改期不是改日期，是取消後重新排一次';

/** 這幾段會退回去。**沒扣額度的段沒有次數可以還**（n返、不算次數的課，ADR-0121）—— 以前一律講會還回來 */
function refundLine(n, charged) {
  const back = n === 1 ? '這一段會退回去' : `這 ${n} 段會退回去`;
  return charged ? `${back}，次數也會還回來` : `${back} —— 本來就不扣次數`;
}

const chargedOf = (visit, picked) => [...picked].filter((i) => visit?.slots?.[i]?.entitlementId).length;

/**
 * **那一天別筆來訪裡還活著的段也算剩下的**（2026-10-07）：這一筆沒有剩下的段，不代表那一天沒有 —— 已完成的那一段在另一筆裡。
 * 「同一天的別筆」只問 `sameDayState()`（ADR-0083：各寫一份的話遲早有一份漏掉一個狀態）。
 * `skip`：同一批也要取消的別筆（它們剩幾段由它們自己算）
 */
function liveElsewhere(visit, customerVisits, skip = new Set()) {
  const { open, closed } = sameDayState(
    (customerVisits ?? []).filter((v) => v.id === visit.id || !skip.has(v.id)),
    visit.customerId, visit.date, { excludeVisitId: visit.id },
  );
  return [open, ...closed].filter(Boolean).reduce((n, v) => n + liveSlots(v).length, 0);
}

/**
 * **一次取消好幾天**會發生什麼：批次取消、「確認時間」抽屜全部按 ✗。
 *
 * 以前兩個入口各自逐天叫 `cancelConsequences()` 再去重，於是一張框上同時寫「這一段會退回去」「這 2 段會退回去」
 * 「那一天就整個取消了」「那一天剩下的 1 段不受影響」—— 每一句都對，但看不出各是哪一天（2026-12-02 staging 代點）。
 *
 * - 段數加總講一次；剩幾段講是哪一天（同一天的兩筆算一天）
 * - 待辦那幾句：每一天都一樣的講一次、不標日期；只有某幾天的標那幾天
 * - 只有一筆就是 `cancelConsequences()` 那一份，一個字都不差
 * - 健檢那條鏈不在這裡：呼叫端全部套上去之後叫一次 `cancelChainLines()`
 *
 * @param {object} o
 * @param {{visit: object, at: number[]}[]} o.cancels 哪一筆的哪幾段（原本的索引，至少一段）
 * @param {object[]} [o.tasks] 那幾筆身上的任務，攤成一份就好（各筆只拿自己的）
 * @returns {string[]}
 */
export function cancelManyConsequences({ cancels: given = [], coursesById = {}, tasks = [], sheetSyncOn = false, customerVisits = [] }) {
  // 不存在的段當它不存在（同 `cancelConsequences()`）；一段都不剩的那一筆不算
  const cancels = given.map(({ visit, at }) => ({ visit, at: [...new Set(at ?? [])].filter((i) => visit?.slots?.[i]) }))
    .filter((c) => c.at.length);
  const each = ({ visit, at }, on) => cancelConsequences({ visit, slotIndex: at, coursesById, tasks, sheetSyncOn: on, customerVisits });
  if (cancels.length <= 1) return cancels.flatMap((c) => each(c, sheetSyncOn));

  const ids = new Set(cancels.map((c) => c.visit.id));
  const days = [...new Set(cancels.map((c) => c.visit.date))].sort();
  const say = (list) => [...list].sort().map(shortDate).join('、');
  let n = 0;
  let charged = 0;
  const remain = new Map(days.map((d) => [d, 0]));
  for (const { visit, at } of cancels) {
    const picked = new Set(at);
    n += picked.size;
    charged += chargedOf(visit, picked);
    remain.set(visit.date, remain.get(visit.date) + (visit.slots ?? []).filter((sl, i) => !picked.has(i) && isLiveSlot(sl)).length);
  }
  // 同一批之外的別筆一天只加一次（同一天的兩筆都在這一批裡時，各加一次會多算）
  for (const d of days) {
    const one = cancels.find((c) => c.visit.date === d).visit;
    remain.set(d, remain.get(d) + liveElsewhere(one, customerVisits, ids));
  }

  const lines = [refundLine(n, charged)];
  const gone = days.filter((d) => !remain.get(d));
  if (gone.length === days.length) lines.push(days.length === 1 ? '那一天就整個取消了 —— 沒有剩下的段' : `這 ${days.length} 天都整個取消了 —— 沒有剩下的段`);
  else if (gone.length) lines.push(`${say(gone)} 整天取消了 —— 沒有剩下的段`);
  for (const d of days) if (remain.get(d)) lines.push(`${shortDate(d)} 剩下的 ${remain.get(d)} 段不受影響`);

  // 待辦那幾句：拿掉每一筆開頭那兩句（段數、剩幾段）與結尾那一句，剩下的照「哪幾天講了它」收
  const rest = new Map();
  for (const c of cancels) {
    for (const line of each(c, false).slice(2).filter((l) => l !== RESCHEDULE_LINE)) {
      if (!rest.has(line)) rest.set(line, new Set());
      rest.get(line).add(c.visit.date);
    }
  }
  for (const [line, on] of rest) lines.push(on.size === days.length ? line : `${say(on)}：${line}`);

  lines.push(RESCHEDULE_LINE);
  if (sheetSyncOn) lines.push(SHEET_LINE);
  return lines;
}

/**
 * 勾完成「約二返」、但還沒看到那一場預約時，叫她先去哪裡記（`home.js` 的 `markDone()`）。
 *
 * 一次性那一串不在壓表上（`followupGoesToCalendar()`）—— 叫她去壓表是死路，跟那一列的按鈕一樣講「去日曆排」。
 *
 * @param {object[]} unbooked 還沒看到預約的那幾張
 * @param {Set<string>} toCalendar 其中去日曆排的那幾張的 id（`labelGuestBookings()` 問出來的）
 */
export function unbookedNextLine(unbooked = [], toCalendar = new Set()) {
  const guests = unbooked.filter((t) => toCalendar.has(t.id));
  if (!guests.length) return '如果只是還沒回來記，先去壓表比較安全';
  if (guests.length === unbooked.length) return '如果只是還沒回來記，先去日曆排比較安全';
  const names = [...new Set(guests.map((t) => t.customerName ?? '（沒有名字）'))];
  return `如果只是還沒回來記，先去壓表比較安全（${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''} 去日曆排）`;
}

/**
 * 「改這一段」改了時間或課程（`visits.js` 的 `rebookSlot()`，ADR-0108）存下去之前那一道。
 *
 * 她 2026-09-23：「我希望會提醒回 Abovee／Examine／耀聖改時間以及回去取消已經掛好的號等等」。
 * 要回去做什麼**由真的會長出來的那一份推**（`cancelTaskLines()` → `cancelTasksFor()`）——
 * 沒掛過號的系統不講（ADR-0070）。
 *
 * @param {object} o
 * @param {object} o.before 存下去之前那一筆
 * @param {object} o.after `rebookSlot()` 回的那一筆（舊那一段取消、新的接在尾巴）
 * @param {number} o.index 她改的是哪一段
 * @param {object[]} [o.tasks] 這一筆身上的任務（連軟刪除的，`listByVisitForSync()`）
 * @param {string|null} [o.today] 改到過去那一天時不講「會多一張 Examine」（ADR-0113）
 * @param {object[]} [o.customerVisits] 這位客戶的全部來訪、`entitlements` 額度 —— 健檢那一段改成別的課程時，
 *   還接在這一次後面的二返要講（`strandedFollowupLines()`，ADR-0145）；沒給就不講
 * @returns {{title: string, lines: string[]}}
 */
export function rebookConsequences({
  before, after, index, tasks = [], coursesById = {}, sheetSyncOn = false, today = null,
  customerVisits = [], entitlements = [],
}) {
  const old = before?.slots?.[index];
  const fresh = after?.slots?.[after.slots.length - 1];
  const settled = slotStatus(before, old) === 'confirmed';
  const lines = [
    `原本那一段（${timeLabel(old)}）會取消，日曆上變灰`,
    `新的那一段（${timeLabel(fresh)}）接在後面，標成「${shortStatus(INITIAL_STATUS)}」`
      + (settled ? ' —— 原本談定過了，要再問客人一次' : ''),
    ...cancelTaskLines(after, tasks, coursesById),
    // 舊那一段還沒勾的 Examine／耀聖會被收掉 —— 取消那一道同一句（10）
    ...registrationDropLines(after, tasks, coursesById),
  ];
  // 新那一段談定之後真的會長的（`registrationsWhenSettled()`）—— 舊的掛號待辦沒有
  // `slotIndexes` 時當成蓋住整天，新那一段就一張都不長，這一句也不講
  const later = registrationsWhenSettled(after, [after.slots.length - 1], tasks, coursesById, today);
  if (later.length) lines.push(`等客人說可以之後，待辦會再多${moreTasks(later)}`);
  const others = (customerVisits ?? []).filter((v) => v.id !== before?.id);
  lines.push(...strandedFollowupLines({ before: [...others, before], after: [...others, after], entitlements, coursesById }));
  lines.push('改期不是改日期，是取消後重新排一次');
  if (sheetSyncOn) lines.push(SHEET_LINE);
  // 不用壓的課（ADR-0126）沒有地方要她先去改，抬頭不可以印成「在 null 壓好了嗎？」
  const where = bookingSystemOf(coursesById[fresh?.courseId]);
  return {
    title: where ? `新的時間在 ${where} 壓好了嗎？` : '改到新的時間？',
    lines,
  };
}

/**
 * 來訪編輯器改了既有那幾段的**扣法**（staging-polish 09，ADR-0154）：扣額度 ⇔ 體驗／送的。她 10/18 選的是**原地改**
 * （不取消、不長「取消 Abovee」、不退回待確認）—— 開始時間與課程都沒變，不是 ADR-0108 的改期；Abovee 上那一格還在，
 * 只是要改成 EECP20（或預約來源改成體驗）。她的話：
 *
 * > the confirm dialog says "This slot becomes a trial, no package charge — remember to change it to EECP20 in Abovee too."
 *
 * 次數拿 `counts()` 試算前後的差（ADR-0070：講真的會發生的事，不照狀態推）。**沒有一段的扣法變了就回 `null`**（不跳這一道）——
 * 只改時長、治療師、記一句的照舊一道都不多跳。只看存過的那幾段（新加的那幾段由「在 X 壓好了嗎」那一道講）。
 *
 * @param {object} o
 * @param {object} o.before 打開編輯器那一刻的那一筆（存過的）
 * @param {object} o.after 要存下去的那一筆
 * @param {Record<string, object>} o.coursesById
 * @param {object[]} [o.entitlements] 這位客戶的額度（名字與次數）
 * @param {object[]} [o.customerVisits] 這位客戶的全部來訪（試算次數用）
 * @param {{courses?: object[], equipment?: object[], ivProducts?: object[]}|null} [o.master] 名字（`slotName()`）
 * @param {boolean} [o.sheetSyncOn]
 * @param {{id:string, name?:string}|null} [o.customer] 與 `chain`（`data/visits.js` 的 `chainInputs()`）：改了「健檢不是我排的」時
 *   健檢那條鏈的「約二返」會怎麼動（`followupBookingLines()`）；沒給就不講那幾句
 * @returns {{title: string, lines: string[], confirmLabel: string}|null}
 *
 * **改成帶「健檢不是我排的」、或拿掉它**（ADR-0169，exam-not-mine 04、過目 M7）也走這一道：同一門課、同一個時間，
 * 不是改期（`rebookSlot()` 只看那兩件），而以前一道都不跳 —— 扣著二返、接著某一次健檢的那一段改成帶標記，
 * 額度還回去、那一次健檢的「約二返」重新長出來。次數照樣 `counts()` 試算、鏈拿 `syncFollowupTasks()` 試算。
 */
export function chargeSwitchConsequences({
  before, after, coursesById = {}, entitlements = [], customerVisits = [], master = null, sheetSyncOn = false,
  customer = null, chain = null,
}) {
  const paid = (s) => Boolean(s?.entitlementId);
  const flipped = (old, now) => isExamNotMine(old) !== isExamNotMine(now);
  const switched = (before?.slots ?? []).map((old, i) => ({ old, now: after?.slots?.[i] }))
    .filter(({ old, now }) => now && isLiveSlot(now) && (flipped(old, now) || (paid(old) !== paid(now)
      && (Boolean(giftKindOf(old, coursesById)) || Boolean(giftKindOf(now, coursesById))))));
  if (!switched.length) return null;

  const names = master ?? { courses: Object.values(coursesById) };
  const others = (customerVisits ?? []).filter((v) => v?.id !== before?.id);
  const was = [...others, before];
  const will = [...others, after];
  const used = (e, visits) => {
    const c = counts(e, visits, e.id);
    return c.done + c.booked;
  };
  const lines = [];
  const examDay = (id, visits) => {
    const date = (visits ?? []).find((v) => v?.id === id)?.date;
    return isValidDate(date) ? `${shortDate(date)} 那一次健檢` : '另一次健檢';
  };
  const label = `「${EXAM_NOT_MINE_LABEL}」`;
  for (const { old, now } of switched) {
    const ent = (entitlements ?? []).find((e) => e.id === (old.entitlementId || now.entitlementId)) ?? null;
    const delta = ent ? used(ent, will) - used(ent, was) : 0;
    if (flipped(old, now)) {
      // Abovee 上那一格照舊是二返那門課，沒有要改的 —— 不講 Abovee 那一句
      const what = isExamNotMine(now)
        ? `改成${label}：${ent ? `不扣「${ent.label}」` : '不扣任何次數'}`
          + (old.followupForVisitId ? `、不再接 ${examDay(old.followupForVisitId, was)}` : '')
        : `拿掉${label}：${paid(now) ? `改成扣「${ent?.label ?? '額度'}」` : '照樣不扣次數'}`
          + (now.followupForVisitId ? `、接 ${examDay(now.followupForVisitId, will)}` : '');
      lines.push(`${slotName(now, names, 'short')} —— ${what}${timesSay(delta)}`);
      continue;
    }
    const kind = giftKindOf(now, coursesById);
    const what = paid(now) ? `改成扣「${ent?.label ?? '額度'}」` : `改成${giftLabel(kind)}、不扣${ent ? `「${ent.label}」` : '次數'}`;
    lines.push(`${slotName(now, names, 'short')} —— ${what}${timesSay(delta)}`);
    const course = coursesById[now.courseId] ?? null;
    if (bookingSystemOf(course) !== 'Abovee') continue;
    // Abovee 上 EECP 的體驗就叫 EECP20（名字＋分鐘，她 10/5）；別的課是預約來源那一欄
    const minutes = isValidTime(now.startsAt) && isValidTime(now.endsAt) ? toMinutes(now.endsAt) - toMinutes(now.startsAt) : null;
    const spelled = course.aboveeNames?.[0] ?? course.name;
    lines.push(bookingMinutesOf(course).length > 1 && minutes
      ? `Abovee 上記得改成 ${spelled}${minutes}`
      : `Abovee 上記得把預約來源改成${paid(now) ? '正式課' : giftLabel(kind)}`);
  }
  const anyFlip = switched.some(({ old, now }) => flipped(old, now));
  if (anyFlip) {
    // 健檢那條鏈：拿寫入之後真的在跑的那一支試算（ADR-0070）。沒給 chain 不講 —— 但也不說「待辦都不動」
    lines.push(...followupBookingLines({ customer: customer ?? { id: after?.customerId, name: after?.customerName }, visits: will, chain, coursesById }));
    lines.push('只改扣法與接不接健檢 —— 時間、狀態不動');
  } else {
    lines.push('只改扣法 —— 時間、狀態、待辦都不動');
  }
  if (sheetSyncOn) lines.push(SHEET_LINE);
  const one = switched.length === 1 ? switched[0] : null;
  const oneTitle = () => (flipped(one.old, one.now)
    ? `這一段${isExamNotMine(one.now) ? '改成' : '拿掉'}${label}？`
    : `這一段改成${paid(one.now) ? '扣額度' : giftLabel(giftKindOf(one.now, coursesById))}？`);
  return {
    title: one ? oneTitle() : `改 ${switched.length} 段的扣法？`,
    lines,
    confirmLabel: '照這樣存',
  };
}

/**
 * 「待辦會多一張『取消 X』」那幾句。**由真的會長出來的那一份推**（`cancelTasksFor()`）——
 * 畫面上的後果只能講真的會發生的事（ADR-0070）。
 *
 * 壓表登記與確認後的登記是兩句話：前者是「那個時段放掉」，後者是「那一段的登記取消掉」。
 *
 * **照片上已經放掉的段（`freed`）跟寫入那一支收同一個參數**（abovee-status-follows-photo 02）：那幾張一出生就勾好，
 * 不是「會多一張要去做的」—— 不講。要講「已經勾好了」的是拍 Abovee 的確認框自己（整批講一次）。
 *
 * @param {object} after 取消之後的那一筆來訪
 * @param {{freed?: number[]}} [opts]
 */
export function cancelTaskLines(after, tasks, coursesById, { freed = [] } = {}) {
  return cancelTasksFor(after, tasks ?? [], coursesById, null, { freed }).filter((t) => !t.done).map((t) => (cancelsBooking(after, t, coursesById)
    ? `待辦會多一張「${t.kind}」—— 回去把那個時段放掉`
    // 「那一段」不是「那一筆」：畫面上的單位只有段與天（ADR-0087）
    : `待辦會多一張「${t.kind}」—— 回去把那一段的登記取消掉`));
}

/**
 * 取消（或改期取消掉舊的）之後，那幾段**還沒勾**的掛號待辦（Examine、耀聖）會怎樣（abovee-status-follows-photo 10）。
 *
 * 她 10/15 問「忘記勾 Examine／耀聖的掛號待辦，會被當成沒做嗎？」—— 會：那一張被收掉（或蓋著好幾段時拿掉這一段），
 * `cancelTasksFor()` 第 2 條只收勾過的，所以也不長「取消 Examine」。她其實掛了只是忘了勾的話，沒有人提醒她回去收 ——
 * 所以講出來，而且講下一步。
 *
 * **拿 `syncTasksForVisit()` 算**（`remove` 與 `update.slotIndexes`，ADR-0070），不照規則在這裡推。只算掛號那一族（`TASK_KINDS`）。
 * 拍 Abovee 的確認框（照片改成已取消的段）也要講同一句 —— 句子只有這一支。
 *
 * @param {object} after 取消之後的那一筆
 * @param {object[]} tasks 這一筆自己的任務（連軟刪除的，`listByVisitForSync()`）
 * @returns {string[]}
 */
export function registrationDropLines(after, tasks, coursesById) {
  const own = tasks ?? [];
  const byId = new Map(own.map((t) => [t.id, t]));
  const { remove, update } = syncTasksForVisit(after, own, { coursesById });
  const ofKind = (id) => (TASK_KINDS.includes(byId.get(id)?.kind) ? byId.get(id).kind : null);
  const goneKinds = new Set(remove.map((r) => ofKind(r.id)).filter(Boolean));
  const shrunk = update.filter((u) => u.changes?.slotIndexes && ofKind(u.id) && !goneKinds.has(ofKind(u.id)));
  const shrunkKinds = new Set(shrunk.map((u) => ofKind(u.id)));
  const list = (kinds) => TASK_KINDS.filter((k) => kinds.has(k)).map((k) => `「${k}」`).join('、');
  const lines = [];
  if (goneKinds.size) lines.push(`還沒勾的${list(goneKinds)}會被收掉`);
  if (shrunkKinds.size) {
    const many = shrunk.some((u) => (byId.get(u.id)?.slotIndexes?.length ?? 0) - u.changes.slotIndexes.length > 1);
    lines.push(`還沒勾的${list(shrunkKinds)}會拿掉${many ? '這幾段' : '這一段'}（還在的段照舊）`);
  }
  const kinds = TASK_KINDS.filter((k) => goneKinds.has(k) || shrunkKinds.has(k));
  if (kinds.length) lines.push(untickedNextLine(kinds));
  return lines;
}

/** 掛號那一族還沒勾、要被收掉時的下一步。勾了再取消，`cancelTasksFor()` 第 2 條才會長「取消 X」。 */
function untickedNextLine(kinds) {
  return `已經在 ${kinds.join('、')} 掛了、只是還沒勾的話，先去待辦勾掉${kinds.length > 1 ? '' : '它'}`
    + ` —— 這樣才會長${kinds.map((k) => `「${cancelKindFor(k)}」`).join('、')}提醒你回去收`;
}

// ---------- 存課程之前：談定的那幾天要跟著變（ADR-0140）----------

/**
 * 改了一門課「壓哪幾個系統」或「寫紀錄」，存之前講一次：哪幾天的待辦會跟著變。
 *
 * **數字是試算出來的，不是照規則在這裡推的**（ADR-0070）：`plan` 是 `data/visits.js` 的
 * `courseTaskPlan()` 回的那一份，而存下去的那一支（`saveCourseWithTasks()`）跑的是同一段。
 *
 * 一天都不影響就回 `null` —— 那代表「不用問」。改的是名字、時長、診間那幾格時走的就是這一條。
 *
 * 「天」是來訪（ADR-0087：畫面上不講筆）。同一天兩位客人算兩天，跟簽療程單那一頁的「還有 N 天沒結案」同一種數法。
 *
 * @param {object} o
 * @param {{name?: string}} o.course 要存的那一門
 * @param {{rows: {create:object[], update:object[], remove:{kind?:string}[]}[]}} o.plan
 * @returns {{title:string, consequences:string[], confirmLabel:string}|null}
 */
export function courseChangeConsequences({ course, plan } = {}) {
  const rows = (plan?.rows ?? []).filter(
    (r) => (r.create?.length ?? 0) + (r.update?.length ?? 0) + (r.remove?.length ?? 0) > 0,
  );
  if (!rows.length) return null;

  const tally = (list) => {
    const by = new Map();
    for (const t of list) by.set(t.kind, (by.get(t.kind) ?? 0) + 1);
    return [...by];
  };
  const grown = tally(rows.flatMap((r) => r.create ?? []));
  const gone = tally(rows.flatMap((r) => r.remove ?? []));
  const shrunk = rows.reduce((n, r) => n + (r.update?.length ?? 0), 0);

  const lines = [`會影響 ${rows.length} 天的待辦`];
  for (const [kind, n] of grown) lines.push(`多 ${n} 張「${kind}」`);
  for (const [kind, n] of gone) lines.push(`還沒做的「${kind}」收掉 ${n} 張`);
  if (shrunk) lines.push(`有 ${shrunk} 張改成只掛還要掛的那幾段`);
  if (gone.length || shrunk) lines.push('勾過的不動');

  return { title: `儲存「${course?.name ?? ''}」？`, consequences: lines, confirmLabel: '儲存' };
}

/**
 * 「轉成我的客戶」那一道確認框（ADR-0172 決定二、spec 第 6 題）。只講真的會發生的事（ADR-0070）：
 *
 * - 他會上客戶清單、壓表、問這輪的時間、試算表的名單（他現在身上沒有額度 —— 要先加購才排得進壓表）
 * - 當一次性客人時記的那幾段**照舊算一次性**：不扣之後買的額度、不進試算表（段上那一格不動）
 * - 一次性時做的健檢還欠的二返照舊不扣、接回那一次（`oneTimeOwed()`：轉之前、轉之後算的一樣 —— 段上的標記沒變）
 *
 * 數的是還算數的一次性段（取消的不算，同 ADR-0135 數段的規矩）。
 *
 * @param {{visits?: object[], entitlements?: object[], coursesById?: Record<string, object>}} o 這位的全部來訪
 * @returns {string[]}
 */
export function toMyCustomerConsequences({ visits = [], entitlements = [], coursesById = {} } = {}) {
  const live = (visits ?? []).filter((v) => v && !v.deletedAt && v.status !== 'cancelled');
  const slots = live.reduce((n, v) => n + liveSlots(v).filter(isOneTimeSlot).length, 0);
  const owedTotal = oneTimeOwed({ entitlements, visits: (visits ?? []).filter((v) => v && !v.deletedAt), coursesById }).reduce((n, r) => n + r.owed, 0);
  return [
    // 只講真的會發生的（ADR-0070，段五審查 R6）：沒有額度不會進壓表那一批、不會被列進問時間
    '會出現在客戶清單與試算表上；他身上還沒有任何額度 —— 加購之後才會進壓表、問這輪的時間',
    ...(slots ? [`當一次性客人時記的 ${slots} 段照舊算一次性：不扣之後買的額度、不進試算表`] : []),
    ...(owedTotal ? [`那時候做的健檢還欠 ${owedTotal} 場二返 —— 之後約的那一場照舊不扣、接回那一次`] : []),
    '轉了就不能轉回一次性客人',
  ];
}
