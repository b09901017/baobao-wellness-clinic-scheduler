// 拍 Abovee → 一次新增很多來訪（issue 13，ADR-0104）。純函式。
//
// 她 2026-09-17：「拍壓表的電腦畫面（Abovee）→ 一口氣新增很多來訪…可以說辯識到什麼…
// 必須要能夠主次分明一目瞭然」「讓我一次上傳兩張圖片，也接受上傳一張」「直接標成壓完」。
//
// AI 只抄字（`functions/transcripts/aboveeList.js`：十三欄、照照片的順序），這一支：
//
// 1. **兩張怎麼對**（`mergeAboveePhotos()`）：Abovee 列表二十幾欄塞不進一個畫面，右半邊沒有姓名、
//    日期、時段 —— 兩張只能照「第幾列」對上，**列數不一樣就不對**。兩張都有姓名（兩頁、同一頁拍兩次）
//    就接起來：**只拿不同張的列比**（`sameRow()`），同一張照片裡的兩列永遠不互相去掉
// 2. **每一列分成四種**（`readAbovee()`）：新的、已經記了、對不上、認不得人。
//    認人走 11 的 `identifyCustomer()`，課程／診間／治療師走 12 的 `courseFrom()` 等。
//    **「已經記了」認得三種形狀**：同一天同一個開始時間（`existingAt()`）、合併扣課的後一半（`claimHalves()`）、
//    合併檔匯進來沒有開始時間的舊段（`claimTimeless()`）
// 3. **組成來訪**（`planAbovee()`）：一律走 10 的 `slotFromPicks()`／`visitWithSlot()`（同一組接下來的段 `withPlannedSlot()`）。
//    **每一段的狀態照照片**（`photoSlotStatus()`，abovee-status-follows-photo 03）：課程完成、客戶失約、已取消照記，
//    不合理的（還沒到就完成、讀不出來）記成待確認；整筆照時段推
// 4. **直接標成壓完**（`queueMarksAfter()`）
//
// **Abovee 上的預約狀態**（「預約狀態」那一格）：原字留著（`statusText`，畫面照印），翻成 app 的哪一種只有
// `statusFromAbovee()` 一支（六種，abovee-status-follows-photo 01）→ 每一列的 `photoStatus`。
// 整張照片沒拍到那一欄時是 `null`（看不出來），跟「那一格讀不出來」（`statusUnread`）是兩件事。

import { identifyCustomer, nearNameSay, chartNoSay, chartNoWrites, normalizeChartNo, normalizeName } from './identify.js';
import { bedMissingIn, courseFrom, roomFrom, staffFrom, staffRoleFor } from './abovee.js';
import { ATTENDEE_MAX, slotFromPicks, visitWithSlot, withPlannedSlot } from './slotDraft.js';
import {
  INITIAL_STATUS, acceptsMoreSlots, applyStatus, assignsFor, closeVisit, coursesForEntitlement, equipmentAfterSwitch, equipmentChoicesFor,
  isActive, isLiveSlot, isOpenStatus, lockedAt, mustSee, picksEquipment, rebookSlot, sameDayState, shortStatus, slotMinutes,
  slotMinutesField, slotSay, slotStatus, validateVisit, warningDetails, withExtraSlot, withSlotStatuses,
} from './visits.js';
import { chargesEntitlement, counts, isProduct } from './entitlements.js';
import {
  cannotClose, closeBlocks, examChoicesFor, examStatusIn, isFollowupCourse, oneTimeExamChoices, pairsOf, PICKABLE_EXAM,
} from './followups.js';
import { changeChargeSay, closeBlockSay } from './consequences.js';
import { DOCTOR_ROLE, THERAPIST_ROLE, normalizeAlias, isBedlessOf, oneCharOff, GIFT_KINDS, canBeGift,
  giftKindOf, isTrialMinutes, trialMinutesOf, EXAM_NOT_MINE_LABEL, picksDoctor, isOneTime,
} from './masterData.js';
import { noticeFlags } from './contraindications.js';
import { endOf, isValidTime, toMinutes } from './visitTime.js';
import { markInQueue, monthRange } from './scheduling.js';
import {
  NTH_PICK, NOT_MINE_PICK, ONE_TIME_SECOND_PICK, EXTRA_GROUP, giftCourseIdOf, giftPick, guestCourseIdOf, guestPick, notMineOption,
  oneTimeSecondOptions, slotOptionsFor, trialFromMinutes,
} from './slotOptions.js';
import { MIN_NTH, nthLabel, nthOf } from './nthFollowup.js';
import { attendeeOf, fullNameOf, nameOf, slotName } from './naming.js';
import { isValidDate, shortDate } from './dates.js';
import { bookingSystemOf } from './taskRules.js';

/** 照片上的欄名 → 列上的欄位。只有這十三欄（`ABOVEE_COLUMNS`）。 */
export const ABOVEE_KEYS = Object.freeze({
  預約狀態: 'status', 預約日期: 'date', 預約時段: 'time', 姓名: 'name', 病歷號: 'chartNo',
  課程: 'course', 合併扣課: 'merged', 實際扣課病歷號: 'actualChartNo', 關係: 'relation', 預約來源: 'source',
  診間: 'room', 服務資源: 'resource', 取消原因: 'cancelReason',
});

/**
 * 右半邊那幾格：左右兩張配對時才從右半補進來。「合併扣課」在 Abovee 上緊跟著課程（左半），
 * 但她拍的那一半切在哪不一定 —— 左半那一格空著、右半有的話照樣補（左半有字的不會被蓋掉）。
 * 「實際扣課病歷號」「關係」在合併扣課與預約來源之間，同一個理由（family-merge-round 03）。
 */
const RIGHT_KEYS = ['room', 'resource', 'cancelReason', 'merged', 'actualChartNo', 'relation', 'source'];

/**
 * 交界上的那幾欄：**兩張都有字時取比較長的那一個**（prelaunch-fixes/13）。「預約來源」也在交界（gift-and-trial 06）。
 *
 * Abovee 的列表太寬，她拍左右兩張；「診間」剛好在交界，左半張常切到一半。10/5 那次考試 AI 把被切掉的字
 * 照抄成「治療」—— 以前「左半那一格空著才用右半的」，右半完整的「治療室5」就被丟掉；EECP 的服務資源寫的是
 * 機器（EECP1）推不回診間，那幾段存進去沒有診間。
 *
 * 不寫成「右半有字就用右半」：右半從那一欄中間開始拍時，右半那一格只有後半個字，反過來蓋掉左半完整的。
 * **被切掉的一定比完整的短**，取長的兩個方向都對。「合併扣課」不在這裡 —— 它屬於左半，照舊左半有字就不動。
 * 「實際扣課病歷號」「關係」也在交界附近（family-merge-round 03）：切到一半的號碼比完整的短，同一條。
 */
const EDGE_KEYS = ['room', 'resource', 'cancelReason', 'actualChartNo', 'relation', 'source'];

/** 兩張上同一格取哪一個：只有一邊有字就用那一邊；都有字取比較長的；一樣長取 `tie`。 */
function fullerCell(first, second, tie = 'first') {
  if (!first || !second) return first || second || '';
  if (first.length === second.length) return tie === 'second' ? second : first;
  return second.length > first.length ? second : first;
}

const clean = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

// ---------- 讀字 ----------

/** `2026-09-10`、`2026/9/3`、民國 `115/09/10` → ISO。讀不出來回 null。 */
export function aboveeDate(text) {
  const m = clean(text).match(/(\d{2,4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (!m) return null;
  let year = Number(m[1]);
  if (year < 1000) year += 1911;
  const iso = `${year}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidDate(iso) ? iso : null;
}

/** `09:00 - 10:15` → `09:00`。結束時間不用：長度由 `slotMinutes()` 推（Abovee 的區塊是 75 分）。 */
export function aboveeStart(text) {
  const m = clean(text).match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** `09:00 - 10:15` → `10:15`。只寫了開始時間就是 null。合併扣課靠它判斷兩列接不接得上。 */
export function aboveeEnd(text) {
  const m = [...clean(text).matchAll(/(\d{1,2})\s*[:：]\s*(\d{2})/g)][1];
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/**
 * 這一列 Abovee 寫的是體驗嗎（gift-and-trial 06）：「預約來源」那一格去空白後含「體驗」。**只有這一支。**
 * 抄字沒有那一欄（Function 還沒重新部署）就是空的 → 不是體驗，跟以前一模一樣。
 */
export const isTrialRow = (row) => clean(row?.source).replace(/\s/g, '').includes('體驗');

/**
 * 照片上這一列是不是體驗：預約來源寫體驗（ADR-0148），**或**課程那一格的分鐘＝那門課的「體驗的時候排幾分」
 * （`EECP20`，ADR-0154 —— Abovee 上 EECP 的體驗就叫這個，她 10/5：「EECP20 就是 EECP 體驗」）。只看照片，不看身上有沒有額度；
 * 健檢、二返照舊不是（`canBeGift()`）。預選（`resolveItem()`）、扣法對不上（`chargeChangeOf()`）、那一句提醒（`trialSay()`）都問它。
 */
function photoSaysTrial(item, courses = []) {
  const course = (courses ?? []).find((c) => c.id === item?.course?.courseId) ?? null;
  if (!canBeGift(course, courses)) return false;
  return isTrialRow(item?.row) || isTrialMinutes(course, item?.course?.durationMin, courses);
}

/**
 * 照片上這一列**清楚是正式課**：那門課有「體驗的時候排幾分」、照片上寫著別的分鐘（`EECP60`）、預約來源沒寫體驗。
 * 別的課看不出來（沒拍到預約來源那一欄、或那一欄空著，跟正式課長得一樣）—— 只有分鐘講得出來的才算（ADR-0154）。
 */
function photoSaysPaid(item, courses = []) {
  const course = (courses ?? []).find((c) => c.id === item?.course?.courseId) ?? null;
  const minutes = item?.course?.durationMin;
  return trialMinutesOf(course) != null && minutes != null && !isTrialRow(item?.row) && !isTrialMinutes(course, minutes, courses);
}

/** 「合併扣課」那一格有沒有勾。Abovee 上寫「是」；抄成勾勾也算。 */
export function mergedMark(text) {
  const s = clean(text);
  if (!s || /否|不|no/i.test(s)) return false;
  return /是|有|勾|✓|✔|☑|^v$|^y|true|^1$/i.test(s);
}

// ---------- 兩張怎麼對 ----------

function tableOf(transcript, photo) {
  const keys = (transcript?.columns ?? []).map((c) => ABOVEE_KEYS[clean(c)] ?? null);
  // 這一張有沒有拍到「預約狀態」那一欄（01）：沒拍到的列狀態是「看不出來」，不是「那一格讀不出來」
  const statusSeen = keys.includes('status');
  return {
    photo,
    hasName: keys.includes('name'),
    rows: (transcript?.rows ?? []).map((cells, line) => {
      const row = { photos: [photo], line, statusSeen };
      keys.forEach((key, j) => { if (key) row[key] = clean(cells?.[j]); });
      return row;
    }),
  };
}

const hasWho = (r) => Boolean(clean(r.name) || clean(r.chartNo));

/**
 * **不同張**照片上的兩列是不是同一列（prelaunch-fixes/10）。兩張都有姓名時（兩頁、同一頁拍了兩次）靠它接。
 *
 * - **是誰**：兩列都有病歷號就比病歷號（AI 抄名字會錯一個字，號碼考試時 10/10 全對），不然比名字
 * - 同一天、同一個開始時間
 * - **課程**與**取消了沒**也要一樣：同一位同一個時間可以有兩門課（ILIB＋復健門診）、可以取消之後在同一格重約 ——
 *   那是兩列。狀態只分取消／沒取消（`statusFromAbovee()`），不比原字
 * - **某一張沒有那一欄（那一格空著）時，那一格不參加比較** —— 不然第二張沒拍到課程欄，每一段都變成兩列
 *
 * 以前的鑰匙是「名字原字＋病歷號＋日期＋開始時間」而且連同一張裡的列一起去重：少記一段（同一格的第二列）、
 * 或同一段記兩次（名字差一個字）。她 5～10 月的 353 筆裡真的有 2 組同一格兩列。
 */
function sameRow(a, b) {
  const [na, nb] = [normalizeChartNo(a.chartNo), normalizeChartNo(b.chartNo)];
  if (na && nb ? na !== nb : normalizeName(a.name) !== normalizeName(b.name)) return false;
  if (aboveeDate(a.date) !== aboveeDate(b.date) || aboveeStart(a.time) !== aboveeStart(b.time)) return false;
  const [ca, cb] = [normalizeAlias(a.course), normalizeAlias(b.course)];
  if (ca && cb && ca !== cb) return false;
  const gone = (r) => statusFromAbovee(r.status).status === 'cancelled';
  if (clean(a.status) && clean(b.status) && gone(a) !== gone(b)) return false;
  return true;
}

/**
 * 後一張的列接到前面那幾列上：對得上的**併成一列**（空的那幾格從另一張補 —— 第二張獨有的診間、服務資源不可以不見），
 * 對不上的照原本的順序接在後面（`extra`）。
 *
 * **一列只配一次、只跟前面那幾張的列比**：這一張自己的列是等整張比完才接上去的，所以同一張照片裡的兩列
 * 永遠不互相去掉。`photoSpan()` 數「不重複的列」也走這一支 —— 兩邊數的是同一份列。
 *
 * **兩張都讀得出預約狀態、讀出來的不一樣**（同一頁拍兩次、中間在 Abovee 上改過）：記下兩個原字（`statusConflict`）——
 * 以前先傳的那一張贏、差異安靜地沒了（段一中途發現 3）。照片的狀態拿來寫之後，那一列不改、不預設勾、講一句
 *（abovee-status-follows-photo 04 第 4 點）。`sameRow()` 只分取消／沒取消，所以會併起來的是「課程完成」與「確認前往」那一種。
 */
function joinPages(base, incoming) {
  const taken = new Set();
  const rows = [...base];
  const extra = [];
  for (const row of incoming) {
    const at = base.findIndex((b, i) => !taken.has(i) && sameRow(b, row));
    if (at < 0) {
      extra.push(row);
      continue;
    }
    taken.add(at);
    // 兩張有一張拍到「預約狀態」那一欄就算拍到了（狀態從那一張補，底下那一圈）
    const merged = { ...base[at], photos: [...base[at].photos, ...row.photos], statusSeen: base[at].statusSeen || row.statusSeen };
    for (const key of Object.values(ABOVEE_KEYS)) if (!merged[key] && row[key]) merged[key] = row[key];
    // 交界上那幾欄可能有一張切到一半（13）：兩張都有字就取比較長的，一樣長留第一張的
    for (const key of EDGE_KEYS) if (base[at][key] && row[key]) merged[key] = fullerCell(base[at][key], row[key]);
    const conflict = statusConflictOf(base[at], row);
    if (conflict) merged.statusConflict = conflict;
    rows[at] = merged;
  }
  return { rows: [...rows, ...extra], extra };
}

/** 兩張上同一列的預約狀態：兩張都拍到那一欄、都讀得出來、翻出來的不一樣 → 兩個原字（照上傳的順序）；不然 null。 */
function statusConflictOf(a, b) {
  if (a.statusConflict) return a.statusConflict;
  if (!a.statusSeen || !b.statusSeen) return null;
  const [sa, sb] = [statusFromAbovee(a.status), statusFromAbovee(b.status)];
  if (sa.unread || sb.unread || sa.status === sb.status) return null;
  return [clean(a.status), clean(b.status)];
}

/**
 * @param {object[]} transcripts `aboveeList` 的抄字，照拍的順序（一張或兩張）
 * @returns {{rows: object[], pairing: 'single'|'halves'|'mismatch'|'pages'|'noNames'|'noRows',
 *            counts: {left: number, right: number}|null}}
 *   `halves`：照列的順序對上（畫面上要常駐講出來 —— 它會改變寫進去的東西）；
 *   `mismatch`：列數不一樣，沒配對，右半那幾格空著；`noNames`：有列、沒有姓名那一欄；`noRows`：一列都沒讀到（不是沒拍到姓名）
 */
export function mergeAboveePhotos(transcripts = []) {
  const tables = (transcripts ?? []).map((t, i) => tableOf(t, i));
  const named = tables.filter((t) => t.hasName);
  const unnamed = tables.filter((t) => !t.hasName && t.rows.length);
  if (!named.length) return { rows: [], pairing: unnamed.length ? 'noNames' : 'noRows', counts: null };

  if (named.length > 1) {
    // 兩頁（或上下兩半、同一頁拍了兩次）：接起來，別張上同一列的併成一列（`joinPages()`）
    let rows = named[0].rows.filter(hasWho);
    for (const t of named.slice(1)) ({ rows } = joinPages(rows, t.rows.filter(hasWho)));
    return { rows, pairing: 'pages', counts: null };
  }

  const [left] = named;
  if (!unnamed.length) return { rows: left.rows.filter(hasWho), pairing: 'single', counts: null };

  const [right] = unnamed;
  const counts = { left: left.rows.length, right: right.rows.length };
  if (counts.left !== counts.right) return { rows: left.rows.filter(hasWho), pairing: 'mismatch', counts };

  const rows = left.rows.map((row, i) => {
    const out = { ...row, photos: [...row.photos, right.photo] };
    for (const key of RIGHT_KEYS) if (!out[key] && right.rows[i][key]) out[key] = right.rows[i][key];
    // 交界上那幾欄：左半切到一半的不可以蓋掉右半完整的（一樣長取右半 —— 那幾欄本來就在右半）
    for (const key of EDGE_KEYS) {
      if (row[key] && right.rows[i][key]) out[key] = fullerCell(row[key], right.rows[i][key], 'second');
    }
    return out;
  });
  return { rows: rows.filter(hasWho), pairing: 'halves', counts };
}

// ---------- 每一列 ----------

/**
 * 照片上認得的是哪幾位（prelaunch-fixes/09）。確認層打開時替他們**各讀一次全部來訪** ——
 * 算「還剩幾次」、預選、提醒都拿那一份（`ctx.visitsBy[那一位]`）。壓表那一頁手上的只有最近 180 天，
 * 半年前打完的那一筆在那一份裡看起來還有剩。認人跟翻譯同一支（`identifyCustomer()`）。
 */
export function customersOnPhoto(transcripts, customers) {
  const { rows } = mergeAboveePhotos(transcripts);
  // 家人用別人的額度的那一列（`familyOf()`）：要算次數的是被扣的那一位；來的那一位也要讀 ——
  // 那一段可能先記在他自己身上（實際扣課後來才補，`ownSlotsOf()`）
  const ids = rows.flatMap((row) => {
    const payer = familyOf(row, customers)?.payerId ?? null;
    const who = identifyCustomer({ name: row.name, chartNo: row.chartNo }, customers).customer?.id ?? null;
    return payer ? [payer, who] : [who];
  });
  return [...new Set(ids.filter(Boolean))];
}

/**
 * 這一列是家人用別人的額度嗎（family-merge-round 03，ADR-0184）：Abovee 的「實際扣課病歷號」有字、而且跟這一列的病歷號不一樣。
 * 平常那一欄是空的（5～10 月 1,488 列裡 9 列有字，全是夫妻）；抄字沒有那一欄（Function 沒重新部署）就是空的 → `null`，跟以前一模一樣。
 *
 * **被扣的那一位只照號碼認，候選剛好一位就是他** —— ADR-0103 的例外：`identifyCustomer()` 只給號碼時刻意不挑人
 *（`numberOnly`，怕手打的名字與號碼兜錯人），而這一欄是 Abovee 系統自己帶出來的號碼、旁邊沒有名字可以交叉比對。
 * 月底對帳的 `paidByOf()` 同一個認法。對不到（`none`）、對到好幾位（`many`）→ `payerId: null`，不猜。
 *
 * @returns {null|{chartNo: string, relation: string, attendee: string, payerId: string|null, payerName: string, how: 'found'|'none'|'many'}}
 *   `attendee`：「誰來的」那一格要寫的（照片上的名字＋關係，`王小明（夫妻）`，最多 `ATTENDEE_MAX` 字）
 */
export function familyOf(row, customers = []) {
  const no = normalizeChartNo(row?.actualChartNo);
  if (!no || no === normalizeChartNo(row?.chartNo)) return null;
  const { customer, candidates } = identifyCustomer({ chartNo: no }, customers);
  const payer = customer ?? (candidates.length === 1 ? candidates[0] : null);
  const relation = clean(row?.relation);
  const name = clean(row?.name) || '家人';
  return {
    chartNo: no,
    relation,
    attendee: (relation ? `${name}（${relation}）` : name).slice(0, ATTENDEE_MAX),
    payerId: payer?.id ?? null,
    payerName: payer?.name ?? '',
    how: payer ? 'found' : candidates.length > 1 ? 'many' : 'none',
  };
}

/**
 * 這一列（記在 `customerId` 身上的話）「誰來的」寫什麼：家人那一列記在**來的那一位本人以外**的人身上 → 照片上的名字＋關係；
 * 換成來的那一位本人（他其實用自己的）、或不是家人那一列 → `null`（本人）。
 *
 * 她「換一位」選了別人（被扣的那一位認不得、或號碼抄錯）照樣寫：來的人是照片上的事，換的是扣誰的。
 */
function attendeeFor(item, customerId) {
  const f = item?.family;
  if (!f || !customerId) return null;
  if (customerId === item.who?.customer?.id && customerId !== f.payerId) return null;
  return f.attendee || null;
}

/** 照片自己指到的那一位：家人那一列是被扣的那一位（認不得就沒有），其餘是認人那一次認出的那一位。 */
const photoPickOf = (item) => (item?.family ? item.family.payerId ?? null : item?.who?.customer?.id ?? null);

/** 被扣那一位的另一半只有一位：她常把「誰來的」改寫成這幾個稱呼（編輯器的提示就寫「例：先生」），照片的「關係」是夫妻就是他。 */
const SPOUSE = /夫|妻|配偶/;
const SPOUSE_WORDS = ['先生', '太太', '老公'];

/**
 * app 上寫了「誰來的」的那一段，跟照片上家人那一列是不是**同一位**（ADR-0187）：
 *
 * - `same`：字一樣、寫著他的名字（或名字的一截）、或夫妻（改寫成稱呼、名字差一個字）—— 另一半只有一位
 * - `other`：兩邊都是名單上的人、而且不是同一位 —— **兩邊都確定是誰才判**：判錯就是多記一段
 * - `likely`：改寫成「兒子」「女兒」而照片的關係對得上。小孩可能不只一位 → 跟 `unsure` 一樣不拿照片去改它，只是兩位都對到時先給他
 * - `unsure`：看不出來（`阿德`、不在名單上的全名、差一個字的小孩）→ 照舊認那一段（不多記），但不拿照片去改它（`comerUnsure`）
 */
function comerMatch(slot, item, ctx) {
  const text = attendeeOf(slot);
  const bare = normalizeName(text.replace(/[（(][^（）()]*[）)]\s*$/, ''));
  const comer = item?.who?.customer ?? null;
  const names = [item?.row?.name, comer?.name].map(normalizeName).filter(Boolean);
  if (normalizeName(text) === normalizeName(item?.attendee) || names.includes(bare)) return 'same';
  const short = Array.from(bare).length > 1 && names.some((n) => n.includes(bare));
  // 整格剛好是名單上另一位的名字：是他 —— 可是也是這一位名字的一截（名單上真有一位叫「小明」）就看不出來
  if ((ctx?.customers ?? []).some((c) => c && !c.deletedAt && c.id !== comer?.id && normalizeName(c.name) === bare)) return comer && !short ? 'other' : 'unsure';
  if (short || names.some((n) => bare.includes(n) && SPOUSE_WORDS.includes(bare.replace(n, '')))) return 'same';
  const relation = normalizeName(item?.row?.relation);
  if (SPOUSE.test(relation) && SPOUSE_WORDS.includes(bare)) return 'same';
  if (SPOUSE.test(relation) && SPOUSE.test(text) && names.some((n) => oneCharOff(bare, n))) return 'same';
  return (bare === '兒子' && /子$/.test(relation)) || (bare === '女兒' && /女$/.test(relation)) ? 'likely' : 'unsure';
}

/**
 * app 上那一段跟照片這一列**可不可能**是同一個人來的：本人那一列只對誰來的空著的、家人那一列只對有寫的（ADR-0183），
 * 而且不是明明另一位家人（`comerMatch()`，ADR-0187）。不要求字一樣 —— 她可能把「王小明（夫妻）」改寫成「先生」。
 */
const sameAttendee = (slot, item, ctx) => Boolean(attendeeOf(slot)) === Boolean(item?.attendee)
  && (!item?.attendee || comerMatch(slot, item, ctx) !== 'other');

/** 家人那一列對到的那一段，看不看得出是同一位（本人那一列沒有這個問題）。 */
const comerSure = (slot, item, ctx) => !item?.attendee || !attendeeOf(slot) || comerMatch(slot, item, ctx) === 'same';

/** 兩個病歷號差得夠多（兩碼以上、或長度不一樣）—— 差一碼可能是抄錯。 */
const farApart = (a, b) => a.length !== b.length || Array.from(a).filter((ch, i) => ch !== b[i]).length > 1;

/**
 * 照片上兩列家人**明明是不同位**（ADR-0187）：都認出來就比是誰；名字一樣、有一邊空著當同一位；
 * 名字差一個字的看病歷號（兄弟姊妹的名字常常只差一個字；號碼也只差一碼才當成抄錯）。
 */
function otherComer(a, b) {
  if (!a?.family || !b?.family) return false;
  const [x, y] = [a.who?.customer?.id, b.who?.customer?.id];
  if (x && y) return x !== y;
  const [cx, cy] = [normalizeChartNo(a.row?.chartNo), normalizeChartNo(b.row?.chartNo)];
  const [nx, ny] = [normalizeName(a.row?.name), normalizeName(b.row?.name)];
  return Boolean(cx && cy && nx && ny) && nx !== ny && cx !== cy && (!oneCharOff(nx, ny) || farApart(cx, cy));
}

/** 兩列是不是同一個人來的（本人對本人、同一位家人對同一位家人）。 */
export const sameWho = (a, b) => Boolean(a?.attendee) === Boolean(b?.attendee) && !otherComer(a, b);

/** 這一位的全部來訪讀不到（`ctx.partial`：確認層記著的那幾位）—— 手上那一份算出來的次數不可信。 */
const historyPartial = (ctx, customerId) => Boolean(customerId) && new Set(ctx.partial ?? []).has(customerId);

/**
 * 「新的」那一列：這一位過去的來訪沒有讀到全部（網路、或那一下讀失敗）。**不安靜地照算** ——
 * 那一列不預設打勾（`resolveItem()`）、講這一句。她在那一列「換一位」再選一次同一位會重讀。
 */
export function partialSay(item) {
  return item?.kind === 'new' && item.partialHistory
    ? '這一位過去的來訪沒有讀到全部，這裡的「剩幾次」與提醒可能不準 —— 確定再勾（「換一位」再選一次他會重讀）。'
    : '';
}

const liveEnts = (ctx, customerId) =>
  (ctx.entitlementsBy?.[customerId] ?? []).filter((e) => e && !e.deletedAt && !isProduct(e));

/**
 * 這一列這位客戶可以扣哪幾筆。擇一池要裝得下那一台（沒有器材就看課程），單一課程比課程。
 * 有剩的排前面；時長跟照片上一樣的優先（`SIS(30)` 與 `SIS(60)` 是兩筆）。
 */
export function entitlementChoices(customerId, course, ctx) {
  if (!customerId || !course) return [];
  const { courses = [], equipment = [] } = ctx.master ?? {};
  const visits = ctx.visitsBy?.[customerId] ?? [];
  return liveEnts(ctx, customerId)
    .filter((e) => (e.type === 'pool'
      ? (course.equipmentId
        ? (e.optionEquipmentIds ?? []).includes(course.equipmentId)
        : coursesForEntitlement(e, courses, equipment).some((c) => c.id === course.courseId))
      : e.courseId === course.courseId))
    .map((e) => ({ entitlement: e, remaining: counts(e, visits, e.id).remaining }))
    .sort((a, b) => (b.remaining > 0) - (a.remaining > 0));
}

/**
 * 選得出來的只有一個才預選。一層一層收窄，**收窄之後還有剩才算數**：有剩的優先 →
 * 品項跟照片上一樣的優先（同時買了腸道修復與護肝排毒的客戶，照片上寫哪一款就扣哪一筆）→
 * 時長跟照片上一樣的優先（`SIS(30)` 與 `SIS(60)` 是兩筆）。
 */
function obviousEntitlement(choices, course) {
  let pool = choices;
  const narrow = (fn) => {
    const hit = pool.filter(fn);
    if (hit.length) pool = hit;
  };
  narrow((c) => c.remaining > 0);
  if (course?.ivProductId) narrow((c) => c.entitlement.ivProductId === course.ivProductId);
  if (course?.durationMin) narrow((c) => c.entitlement.durationMin === course.durationMin);
  return pool.length === 1 ? pool[0].entitlement : null;
}

/**
 * 二返：接哪一次健檢。只有一次沒被佔走時才預選（壓表那一頁的 `pickExamIfObvious()`）。
 *
 * **帶了 `items`（這一張照片上的每一列）就連同這一批勾著的一起列**（ADR-0145，她 10/9：「那不能讓我當下決定接誰嗎」）：
 * 同一張照片上健檢和二返都是新的時，那一次健檢還沒有來訪 id —— 用跟驗證同一套的暫時 id（`plannedId()`），
 * 存的時候先存那一天、再換成真的（`resolveSaved()`）。
 *
 * `row`：畫的是哪一列。它現在接著的那一次不算被佔走（這一批裡它自己那一組也佔著那一次 —— 同來訪編輯器的 `selected`）；
 * **它自己那一天、這一次才要記的健檢列得出來但按不下去**（`unsaved`）：連結記的是來訪 id，而那一段跟這一列同一次寫進去
 * （來訪編輯器同一條：「這一天的健檢存好之後才接得上」）。那一天存著的那一份本來就有健檢的照舊接得上。
 * 以前先選好自己那一天的暫時 id，驗證認不得它，那一天整組記不進去（10/9 審查）。沒給 `row` 就不分自己別人（`refreshNoExam()`）。
 */
export function examChoices(customerId, entitlement, ctx, items = null, row = null) {
  if (!entitlement?.followupForEntitlementId) return [];
  const ents = liveEnts(ctx, customerId);
  const coursesById = Object.fromEntries((ctx.master?.courses ?? []).map((c) => [c.id, c]));
  const pair = pairsOf(ents, coursesById).find((x) => x.followup?.id === entitlement.id);
  if (!pair) return [];
  const stored = ctx.visitsBy?.[customerId] ?? [];
  if (!items) return examChoicesFor(pair, stored);
  const groups = planAbovee(items, ctx).groups.filter((g) => g.customerId === customerId);
  // 記完之後的樣子（`afterPhoto()`，06）：照片取消掉的那一場二返不再佔著那一次健檢、照片改成已完成的健檢照樣接得上 ——
  // 只看存著的那一份的話，驗證放行（`photoDayPlan()`）的那一次在這一排卻按不下去
  const choices = examChoicesFor(pair, afterPhoto(customerId, groups, items, ctx), { selected: row?.followupForVisitId ?? null });
  const own = row ? groups.find((g) => g.date === row.date) : null;
  if (!own) return choices;
  const ownId = plannedId(own);
  if (PICKABLE_EXAM.has(examStatusIn(stored.find((v) => v.id === ownId), [pair.source.id]))) return choices;
  return choices.map((x) => (x.visitId === ownId ? { ...x, pickable: false, unsaved: true } : x));
}

/**
 * 還沒存的那一組（一位一天）在驗證、「接哪一次健檢」那一排、存檔排先後與換 id 時叫什麼。併進既有那一天的就是那一筆的 id。
 * **只有這一支在拼那個暫時的 id** —— 存檔那一圈以前自己拼一次、只認得暫時的，健檢併進既有那一天時排不到前面（10/9 審查）。
 */
export const plannedId = (group) => group.visit?.id ?? `abovee:${group.key}`;

/** 「接哪一次健檢」只有一次按得下去才先選好（她回的第 3 題）。讀照片那一下、她自己按一顆、換一位都問這一支。 */
const onlyOpen = (choices) => {
  const open = choices.filter((x) => x.pickable);
  return open.length === 1 ? open[0].visitId : null;
};

/** 暫時的 id 嗎（`plannedId()` 給還沒存的那幾組的）。 */
const isPlannedId = (id) => typeof id === 'string' && id.startsWith('abovee:');

/**
 * **一次性的二返**接哪一次健檢（ADR-0172）：這位的一次性健檢（`oneTimeExamChoices()`，按不按得下去同 ADR-0145）。
 * `examChoices()` 的一次性版 —— 帶了 `items` 就連同這一張照片上勾著的一起列（還沒存的那一次用 `plannedId()` 的暫時 id）、
 * 它自己那一天這一次才要記的健檢列得出來但按不下去（`unsaved`），兩條規則跟那一支一模一樣。
 * 一般客戶（沒有一次性的段）回空的。一次性客人、轉成我的客戶之後還欠的那一場（`ONE_TIME_SECOND_PICK`）都問它。
 *
 * @param {string} customerId
 * @param {string|null} courseId 這一段的二返課程：只列配這門二返的健檢
 */
export function guestExamChoices(customerId, courseId, ctx, items = null, row = null) {
  if (!customerId) return [];
  const coursesById = Object.fromEntries((ctx.master?.courses ?? []).map((c) => [c.id, c]));
  const entitlements = liveEnts(ctx, customerId);
  const stored = ctx.visitsBy?.[customerId] ?? [];
  const ask = (visits, selected = null) => oneTimeExamChoices({ entitlements, visits, coursesById, courseId, selected });
  if (!items) return ask(stored);
  const groups = planAbovee(items, ctx).groups.filter((g) => g.customerId === customerId);
  const choices = ask(afterPhoto(customerId, groups, items, ctx), row?.followupForVisitId ?? null);
  const own = row ? groups.find((g) => g.date === row.date) : null;
  if (!own) return choices;
  const ownId = plannedId(own);
  if (ask(stored).some((x) => x.visitId === ownId && PICKABLE_EXAM.has(x.status))) return choices;
  return choices.map((x) => (x.visitId === ownId ? { ...x, pickable: false, unsaved: true } : x));
}

/** 這一位是一次性客人嗎（ADR-0172）—— 列上的 `guest` 由 `resolveItem()` 照這一支寫。 */
const guestOf = (ctx, customerId) => isOneTime((ctx.customers ?? []).find((c) => c.id === customerId));

/**
 * 轉成我的客戶之後，這一位的一次性健檢還欠的二返（ADR-0172 第 6 題）—— `slotOptionsFor()` 那一顆「二返（一次性那一次）」同一份。
 * 一般客戶回空的。
 */
const owedGuestSeconds = (customerId, ctx) => oneTimeSecondOptions({
  entitlements: liveEnts(ctx, customerId),
  visits: ctx.visitsBy?.[customerId] ?? [],
  courses: ctx.master?.courses ?? [],
});

/**
 * 存的時候：這一列接的是同一批裡還沒存的那一次健檢 → 換成先存好的那一天的真的 id（`savedIds`：暫時 id → 真的 id）。
 * 換不到（那一天沒存成）就**不接** —— 寫一個指到不存在的連結比沒接糟（資料健檢、試算表都會讀到它）。
 */
export function resolveSaved(item, savedIds = new Map()) {
  if (!isPlannedId(item?.followupForVisitId)) return item;
  return { ...item, followupForVisitId: savedIds.get(item.followupForVisitId) ?? null };
}

/**
 * 接著同一批**另一天才要記的健檢**、而那一天這一次記不進去（有一列有問題）的那幾列 —— 這一列也先不記、講出來。
 * 照樣存的話換不到那一天的 id（`resolveSaved()`），她選好的那一次被安靜地存成沒接上（10/9 審查）。
 *
 * @param {object[]} groups `planAbovee()` 的每一組
 * @param {Record<string, string[]>} problems 列的 key → 記不進去的原因
 * @returns {Record<string, string>} 列的 key → 那一句
 */
export function stuckLinks(groups, problems, ctx) {
  const stuck = new Map((groups ?? []).filter((g) => g.items.some((i) => problems?.[i.key])).map((g) => [plannedId(g), g]));
  const out = {};
  for (const g of groups ?? []) {
    for (const i of g.items) {
      const day = stuck.get(i.followupForVisitId);
      const exam = secondEntOf(i, ctx)?.followupForEntitlementId;
      if (!day || day === g || !exam || !day.items.some((x) => x.entitlementId === exam)) continue;
      out[i.key] = `接的那一次健檢（${shortDate(day.date)}）那一天還記不進去 —— 先處理那一天，或換「接哪一次健檢」`;
    }
  }
  return out;
}

/**
 * 那一天那一個開始時間 app 裡已經有的段。**活著的優先**；沒有活著的才回取消掉的（`live: false`）——
 * 以前只找活著的，app 上取消掉、Abovee 上還掛著的那一段就被當成「新的」（ADR-0116）。
 * 整天取消的那一筆也看。「活著」走既有的兩支（`isActive()` 看整筆、`isLiveSlot()` 看那一段），不另寫一份。
 *
 * **誰來的要一樣**（`sameAttendee()`，family-merge-round 03；明明另一位家人的那一段不算，ADR-0187）：
 * 家人那一列（`item.attendee` 有字）只認 app 上有「誰來的」的那一段，本人那一列只認沒有的 —— 不然先生那一列會認領太太自己同一個時間那一段，變「已經記了」、漏記一次。
 * 舊資料（8/27 那種：先生那一段記在太太身上、誰來的空著）：家人那一列找不到有誰來的那一段時，**照片上別列沒認領的**、
 * 誰來的空著的那一段也算（`spare`，`resolveItem()` 照整張別列認領過的那一份給；沒給就不放寬）。
 *
 * @param {{item?: object|null, spare?: ((visitId: string, index: number, slot: object) => boolean)|null}} [o] `item`：照片那一列（沒給＝本人）
 * @returns {null|{visit, slots, live: boolean, oldFamily?: boolean}} `oldFamily`：認的是誰來的空著的舊段
 */
function existingAt(customerId, date, startsAt, ctx, { item = null, spare = null } = {}) {
  // **那一天每一筆來訪都看**（審查 12/1）：結案那天再記一段會另開一筆（ADR-0083），只看第一筆的話，第二筆那一段每再拍一次就多記一段
  // 讓給別位家人的那幾段不再認（`apartFor()`，ADR-0187）
  const apart = new Set(item?.apart?.customerId === customerId ? item.apart.keys : []);
  const all = slotsAt(customerId, date, startsAt, ctx).filter((x) => !apart.has(keyOf(x)));
  const here = all.filter(({ slot }) => sameAttendee(slot, item, ctx));
  const live = here.filter(({ visit, slot }) => isActive(visit) && isLiveSlot(slot));
  if (live.length) return { visit: live[0].visit, slots: live, live: true };
  const loose = item?.attendee && spare ? looseAt(customerId, date, startsAt, ctx, spare) : [];
  if (loose.length) return { visit: loose[0].visit, slots: loose, live: true, oldFamily: true };
  return here.length ? { visit: here[0].visit, slots: here, live: false } : null;
}

/** 那一天那一個開始時間的每一段（每一筆來訪、取消的也在）。 */
const slotsAt = (customerId, date, startsAt, ctx) => (ctx.visitsBy?.[customerId] ?? [])
  .filter((visit) => visit && !visit.deletedAt && visit.date === date)
  .flatMap((visit) => (visit.slots ?? []).map((slot, index) => ({ visit, slot, index, status: slotStatus(visit, slot) })))
  .filter(({ slot }) => slot.startsAt === startsAt);

/** 那一格誰來的空著、還活著、`spare` 說可以的那幾段。 */
const looseAt = (customerId, date, startsAt, ctx, spare) => slotsAt(customerId, date, startsAt, ctx)
  .filter(({ visit, slot, index }) => isActive(visit) && !attendeeOf(slot) && isLiveSlot(slot) && spare(visit.id, index, slot));

/**
 * 照片這一列跟 app 那一段**明明是不同地方**：兩邊都寫了診間而且不是同一間（沒寫床的不算），或兩邊都有治療師而且不是同一位。
 * 只拿來擋「家人那一列放寬認誰來的空著的舊段」（abovee-mail-replay/03）—— 那一段是被扣那一位自己的，不是家人的。
 */
function elsewhere(item, slot, ctx) {
  const roomOf = (id) => (ctx.master?.rooms ?? []).find((r) => r.id === id) ?? null;
  const [mine, theirs] = [roomOf(item.roomId), roomOf(slot.roomId)];
  if (mine && theirs && mine.id !== theirs.id && !isBedlessOf(mine, theirs) && !isBedlessOf(theirs, mine)) return true;
  return Boolean(item.therapistId && slot.therapistId && item.therapistId !== slot.therapistId);
}

/**
 * 家人那一列：**來的那一位自己名下**同一天同一門課、還活著、照片上沒有別列認走的那幾段（abovee-mail-replay/03）。
 * 先拍到家人那一列、實際扣課還空著的時候，那一段記在他自己身上；之後 Abovee 才補了扣誰的。
 *
 * @returns {{here: object|null, elsewhen: object|null}} `here`：同一個時間（或蓋得住這一列 —— 合併扣課的後一半）的那一段；
 *   `elsewhen`：同一天別的時間的（可能連時間也改了）。每一個是 `{ visit, slot, index, status }`
 */
function ownSlotsOf(item, ctx, others) {
  const comer = item.who?.customer?.id ?? null;
  const none = { here: null, elsewhen: null };
  if (!item.attendee || !comer || comer === item.customerId || !item.course || !item.date || !item.startsAt) return none;
  const held = takenSlots((others ?? []).filter((o) => o.customerId === comer), item.key);
  const mine = (ctx.visitsBy?.[comer] ?? [])
    .filter((v) => v && !v.deletedAt && v.date === item.date && isActive(v))
    .flatMap((visit) => (visit.slots ?? []).map((slot, index) => ({ visit, slot, index, status: slotStatus(visit, slot) })))
    .filter(({ visit, slot, index }) => isLiveSlot(slot) && !attendeeOf(slot) && slot.startsAt && !held.has(`${visit.id}:${index}`)
      && sameCourseHere({ slots: [{ slot }] }, item.course).length > 0 && !ivDiffers(item.course, slot));
  const end = rowEnd(item);
  return {
    // 合併扣課的後一半只看課程不看器材：app 那一段記的是前一半那一台
    here: mine.find(({ slot }) => slot.startsAt === item.startsAt) ?? (end ? mine.find(({ slot }) => covers(slot, item.startsAt, end)) : null) ?? null,
    elsewhen: mine.find(({ slot }) => slot.startsAt !== item.startsAt) ?? null,
  };
}

/** 照片上別列已經認領的 app 那幾段（`visitId:第幾段`）—— 家人那一列放寬認舊段時跳過（`existingAt()` 的 `spare`）。 */
function takenSlots(items, exceptKey) {
  return new Set(holdersOf(items, exceptKey).keys());
}

/** 同上，連是哪一列認走的（`visitId:第幾段` → 那一列）。 */
function holdersOf(items, exceptKey) {
  return new Map((items ?? []).filter((i) => i && i.key !== exceptKey && i.existing?.visitId && Number.isInteger(i.existing?.slotIndex))
    .map((i) => [`${i.existing.visitId}:${i.existing.slotIndex}`, i]));
}

/** `existingAt()` 那幾段的鑰匙（`visitId:第幾段`）。 */
const keyOf = ({ visit, index }) => `${visit.id}:${index}`;

/** `existingAt()` 找到的那幾段裡，跟照片上這一門課一樣的（有一邊沒寫器材就不比器材）。 */
const sameCourseHere = (at, course) => (at?.slots ?? []).filter(({ slot }) => Boolean(course) && slot.courseId === course.courseId
  // 二返與三返借同一門課（ADR-0063），不是同一段
  && (course.nth ?? null) === (nthOf(slot) ?? null)
  && (!course.equipmentId || !slot.equipmentId || slot.equipmentId === course.equipmentId));

/** 照片上這一列的點滴品項跟那一段不一樣（abovee-mail-replay/01）。有一邊沒寫品項就不算 —— 那是看不出來，不是不一樣。 */
const ivDiffers = (course, slot) => Boolean(course?.ivProductId && slot?.ivProductId) && course.ivProductId !== slot.ivProductId;

/**
 * 同一個時間同一門課那幾段裡，品項跟照片一樣（或有一邊沒寫）的；一段都沒有才回全部（那就是品項換了，`chargeChangeOf()`）。
 * **是過濾、不是排序**：同一個時間 app 上有兩種點滴時，`crossCheck()` 會先找狀態一樣的那一段 —— 只排序的話照片上的護肝會認到已完成的腸道。
 */
function sameIvFirst(slots, course) {
  const exact = (slots ?? []).filter(({ slot }) => !ivDiffers(course, slot));
  return exact.length ? exact : (slots ?? []);
}

/** 家人那一列跟 app 那一段對得多好：看得出是同一位 ＞ 品項一樣 ＞ 沒取消。同一段兩位都對到時，好的那一位拿走（`apartFor()`）。 */
const gradeOf = (item, slot, ctx) => (comerSure(slot, item, ctx) ? 8 : comerMatch(slot, item, ctx) === 'likely' ? 4 : 0) + (ivDiffers(item.course, slot) ? 0 : 2) + (item.cancelled ? 0 : 1);

/**
 * 家人那一列要**讓給別位家人**的那幾段（ADR-0187）：照片上另一位家人的列也對到同一段 —— 他們兩位各來一次，app 那一段只會是其中一位的。
 * 對得好的那一位留著（`gradeOf()`），一樣好的照照片順序（「換一位」時先認的留著，`late`）；讓的那一列改認還沒人認的那一段，沒有就是新的一段
 *（以前兩列都「已經記了」：app 有兩段時第二段被說照片上沒有，只有一段時少記一堂）。
 * **同一位家人的兩列不讓**（Abovee 上真的重複的列，照舊）。換一位之後重算；記在列上，合併扣課重算那一列（`mergedItem()`）才不會又認回去。
 */
function apartFor(item, customerId, ctx, others, { late = false } = {}) {
  const kept = item.apart?.customerId === customerId ? item.apart.keys : [];
  if (!item.attendee || !others) return kept.length ? { customerId, keys: kept } : null;
  const orderOf = (x) => others.findIndex((o) => o.key === x.key);
  const given = others.filter((o) => o.key !== item.key && o.customerId === customerId && o.attendee && o.reason !== 'ivCancelled'
    && Number.isInteger(o.existing?.slotIndex) && o.reason !== 'payerChanged' && otherComer(o, item)).filter((o) => {
    const slot = (ctx.visitsBy?.[customerId] ?? []).find((v) => v?.id === o.existing.visitId)?.slots?.[o.existing.slotIndex];
    // 看不出是誰、品項也不一樣的那一列不算拿走它（那一列會變成新的、要她看）
    if (!slot || (!comerSure(slot, o, ctx) && ivDiffers(o.course, slot))) return false;
    // 她「換一位」時只重算這一列，別列不會讓出來 —— 已經有別位家人的列認走的就不搶
    if (late) return true;
    const [mine, theirs] = [gradeOf(item, slot, ctx), gradeOf(o, slot, ctx)];
    return theirs > mine || (theirs === mine && orderOf(o) < orderOf(item));
  }).map((o) => `${o.existing.visitId}:${o.existing.slotIndex}`);
  const keys = [...new Set([...kept, ...given])];
  return keys.length ? { customerId, keys } : null;
}

/** 同一門課那幾段裡，看得出是同一位家人的先（ADR-0187）；一段都沒有才回全部（看不出來的照舊認）。本人那一列不動。 */
function sameComerFirst(slots, item, ctx) {
  const sure = (slots ?? []).filter(({ slot }) => comerSure(slot, item, ctx));
  if (sure.length) return sure;
  const likely = (slots ?? []).filter(({ slot }) => comerMatch(slot, item, ctx) === 'likely');
  return likely.length ? likely : (slots ?? []);
}

/**
 * 勾著的新的那一列，app 上那一天那個時間**已經有一段活著的同一門課**了（10/16 審查）。
 * 打開確認層時沒有（不然 `resolveItem()` 就認成「已經記了」）—— 有，就是那之後在別的地方記了，
 * 或上一次按「記錄」那一趟其實寫進去了、只是沒收到回應。照記的話同一天另開一筆、同一段多扣一次。
 */
function alreadyInApp(item, ctx) {
  // 照片上已取消的那一列不算：取消之後同一格重約的那一種（`rebookedHere()`）app 上活著的那一段是另一列的
  if (item.kind !== 'new' || item.cancelled || !item.customerId || !item.date || !item.startsAt) return false;
  const at = existingAt(item.customerId, item.date, item.startsAt, ctx, { item });
  // 品項不一樣的不是同一段（同一個時間兩種點滴）
  return Boolean(at?.live) && sameCourseHere(at, item.course).some(({ slot }) => !ivDiffers(item.course, slot));
}
export const ALREADY_IN_APP = 'app 上已經有這一段了（剛在別的地方記了）—— 不用再記，把勾拿掉';

/** Abovee 上「還沒結案」的那三種字。整格一模一樣才算（`statusFromAbovee()`）。 */
const PENDING_WORDS = Object.freeze(['待確認', '聯繫中', '確認前往']);

/**
 * Abovee「預約狀態」那一格 → app 的哪一種狀態（abovee-status-follows-photo 01）。**判那一格的只有這一支。**
 *
 * Abovee 上有六種（她 10/5 給的欄位結構）：
 *
 * | Abovee | app |
 * |---|---|
 * | 課程完成 | `done` |
 * | 待確認、聯繫中、確認前往 | `pending_confirm` |
 * | 已取消 | `cancelled` |
 * | 客戶失約 | `no_show` |
 *
 * - **先判失約、取消、完成**（字裡有沒有那兩個字），**再判待確認那三種**（整格一模一樣）——
 *   「待確認」「確認前往」都含「確認」，拿「確認」當鑰匙會互相吃掉
 * - 空的、認不出來的（抄壞的「確認前往X」、近似的「聯絡中」）→ 待確認＋`unread`：**不猜成完成或取消**，那一列要講一句
 * - 比之前去掉每一個空白（`clean()` 已經把全形換成半形）
 * - 整張照片沒拍到這一欄不歸這裡（`readAbovee()` 那一列的 `photoStatus` 是 `null`）—— 那不是讀不出來，是沒拍到
 *
 * 9/24 的 `aboveeState()` 只認「取消」「完成」兩個字（從當時的截圖歸納的，ADR-0116）：客戶失約被當成還排著。
 *
 * @returns {{status: 'done'|'pending_confirm'|'cancelled'|'no_show', unread: boolean}}
 */
export function statusFromAbovee(statusText) {
  const text = clean(statusText).replace(/\s/g, '');
  if (/失約/.test(text)) return { status: 'no_show', unread: false };
  if (/取消/.test(text)) return { status: 'cancelled', unread: false };
  if (/完成/.test(text)) return { status: 'done', unread: false };
  return { status: 'pending_confirm', unread: !PENDING_WORDS.includes(text) };
}

/**
 * 照片上這個狀態，在**那一天**看來合不合理（01）。她 10/15：「不合理的（例如未來的完成了或是過去的沒取消也沒完成）也提醒」。
 *
 * - 還沒到的完成、還沒到的失約 → 講
 * - 過了的待確認（三種都算）→ 講
 * - 今天的什麼都不講；已取消不看日期
 *
 * `today` 是拍照那一刻的日期，由呼叫端傳（`todayISO()`，lessons 七）—— 這裡不 `new Date()`。
 * 回的是那一句的核心，要不要勾、勾了記成什麼是呼叫端的事。沒有要講的就是空字串。
 */
export function photoTimeSays(status, date, today) {
  if (!date || !today) return '';
  if (date > today && status === 'done') return '還沒到就寫完成了';
  if (date > today && status === 'no_show') return '還沒到就寫失約了';
  if (date < today && status === 'pending_confirm') return PAST_OPEN;
  return '';
}

/** 照片上日子過了、Abovee 上還是待確認那三種的那一句（`photoTimeSays()`）。 */
const PAST_OPEN = '日子過了還沒結案';

/**
 * 這一列的預約狀態要講的那一句：那一格讀不出來就講讀不出來（不再拿它去比時間 —— 不知道 Abovee 上寫什麼），
 * 讀得出來就照 `photoTimeSays()`。那一張沒拍到那一欄（`photoStatus` 是 `null`）不在這裡講 —— 抬頭講一次（`statusColumnSay()`）。
 */
export function photoStatusSay(item, today) {
  if (!item?.photoStatus) return '';
  if (item.statusUnread) {
    return item.statusText ? `讀不出預約狀態（照片上是「${item.statusText}」）` : '讀不出預約狀態（照片上那一格是空的）';
  }
  return photoTimeSays(item.photoStatus, item.date, today);
}

/**
 * 確認層抬頭那一句：照片沒拍到「預約狀態」那一欄（01）。**整張講一次**，不是每一列各講一次。
 * `read` 是 `readAbovee()` 回的那一份（看它的 `noStatusColumn`）。
 */
export function statusColumnSay(read) {
  if (read?.noStatusColumn === 'all') return '這張照片沒拍到「預約狀態」那一欄 —— 看不出哪幾段完成或取消了，照舊記成待確認。';
  if (read?.noStatusColumn === 'some') return '有一張照片沒拍到「預約狀態」那一欄 —— 只在那一張上的列看不出完成或取消，照舊記成待確認。';
  return '';
}

// ---------- 新的一列：照照片上的狀態記（abovee-status-follows-photo 03）----------
//
// 她 10/15：「只要是abovee上寫課程完成，那就是完成了 … 已取消就是取消，客戶失約就是未到」
// 「我幾乎都是先完成abovee上的壓表或取消後才會想要記錄到app上，app只是記錄用的」。
// 以前新的一段一律待確認（ADR-0104 第 3 點）、已經過的一律不預設勾（ADR-0030 借來的）。

/** 合併扣課那一對（`mergedItem()` 只抄第一列）兩列的預約狀態不一樣。 */
const mergedStatusesDiffer = (item) => {
  const parts = item?.merged?.parts ?? [];
  return parts.length > 1
    && parts.some((p) => p.photoStatus !== parts[0].photoStatus || p.statusUnread || p.statusConflict);
};

/** 照片上這一列的狀態拿不準（不是「沒拍到那一欄」那一種）：讀不出來、兩張寫的不一樣、合併扣課兩列不一樣。 */
const photoUnsure = (item) => Boolean(item?.statusUnread || item?.statusConflict || mergedStatusesDiffer(item));

/**
 * 一列新的記進 app 時，那一段是什麼狀態（03）。照片上寫什麼就記什麼（`statusFromAbovee()` 的對照），**不合理的記成待確認**：
 *
 * - 那一張沒拍到那一欄（`photoStatus` 是 null）、拿不準的（`photoUnsure()`）→ 待確認（不猜成完成或取消）
 * - 還沒到的完成、還沒到的失約 → 待確認（不預設勾，`photoTime` 那一句講；勾了才會走到這裡）
 * - 已取消不看日期
 *
 * 二返／n返 接的那一次健檢還沒做完 → 也是待確認，但那要整批一起看（`planAbovee()` 的第二圈），不在這裡。
 * `today` 是拍照那一刻的日期（`todayISO()`，lessons 七）；沒給就當成看不出過去未來 → 待確認。
 *
 * @returns {'pending_confirm'|'done'|'no_show'|'cancelled'}
 */
export function photoSlotStatus(item, today) {
  if (!item?.photoStatus || photoUnsure(item)) return INITIAL_STATUS;
  if (item.photoStatus === 'cancelled') return 'cancelled';
  if (item.photoStatus === 'done' || item.photoStatus === 'no_show') {
    return today && item.date && item.date <= today ? item.photoStatus : INITIAL_STATUS;
  }
  return INITIAL_STATUS;
}

/**
 * 新的那一列照照片上的狀態要不要先勾好（03）。她 10/15：「如果app沒有但是課程完成已過去的，為什麼預設不勾呢??」——
 * 換掉 ADR-0030 借來的「已經過的不勾」（那裡的假設是「過去的事合併檔都匯過了」；她是剛壓完就拍）。
 *
 * | 照片 | 過去 | 今天 | 未來 |
 * |---|---|---|---|
 * | 課程完成 | 勾 | 勾 | 不勾（「還沒到就寫完成了」） |
 * | 待確認、聯繫中、確認前往 | 不勾（「日子過了還沒結案」） | 勾 | 勾 |
 * | 客戶失約 | 勾（記成未到、不扣 —— 她第 2 題） | 勾 | 不勾 |
 * | 已取消 | 不勾 | 不勾 | 不勾 |
 *
 * 拿不準的（`photoUnsure()`）不勾。**那一張沒拍到那一欄 → 照舊**：還沒到的勾、已經過的不勾。
 * 這只是照片那一條；認不得人、讀不到全部來訪、app 上取消過……那幾條照舊在 `resolveItem()`。
 */
function photoWantsChecked(item, today) {
  const date = item?.date;
  if (!date || !today) return false;
  if (!item.photoStatus) return date >= today;
  if (photoUnsure(item)) return false;
  if (item.photoStatus === 'done' || item.photoStatus === 'no_show') return date <= today;
  if (item.photoStatus === 'pending_confirm') return date >= today;
  return false;
}

/**
 * 新的那一列，照片上的預約狀態要講的那幾句（03）。**勾不勾都要看得到**：沒勾的時候講為什麼沒先勾好、
 * 勾著的時候講記成什麼 —— 畫面沒勾的時候畫，勾著的時候 `warningsByRow()` 放進 `mustSee`（確認框的 `flagged` 才數得到）。
 *
 * @param {object} item
 * @param {{examDate: string, status: string|null}|null} [block] 二返／n返 簽不成已完成的原因（`cannotClose()`）。
 *   沒給就看列上記著的那一個（`closeBlock`，讀照片那一下算的）；勾著的列由 `planAbovee()` 那一組的 `blocked` 給
 * @returns {string[]}
 */
export function photoRowSays(item, block = item?.closeBlock ?? null) {
  const why = photoRowReason(item, block);
  return why ? [why.text] : [];
}

/**
 * `photoRowSays()` 那一句是哪一種（`code`）＋那一句。**要問「是哪一種」的問 `code`，不要比句子**（10/16 審查：
 * 「要你看」底下收起來那一組以前拿句子的開頭比，句子一改就安靜地不收了）。只回最前面那一種。
 *
 * @returns {{code: 'photosDiffer'|'unread'|'halvesDiffer'|'closeBlock'|'pastOpen'|'time', text: string}|null}
 */
function photoRowReason(item, block = item?.closeBlock ?? null) {
  if (item?.kind !== 'new' || item.cancelled) return null;
  if (item.statusConflict) {
    return { code: 'photosDiffer', text: `兩張照片上這一段的預約狀態不一樣（${item.statusConflict.map((t) => `「${t}」`).join('、')}）—— 記成待確認，照 Abovee 現在的樣子確定再勾` };
  }
  if (item.statusUnread) return { code: 'unread', text: `${photoStatusSay(item, null)} —— 記成待確認，確定再勾` };
  if (mergedStatusesDiffer(item)) {
    const texts = item.merged.parts.map((p) => `「${p.statusText || '空的'}」`).join('＋');
    return { code: 'halvesDiffer', text: `合併扣課兩列的預約狀態不一樣（${texts}）—— 記成待確認，確定再勾` };
  }
  if (block) return { code: 'closeBlock', text: `${closeBlockSay(block)}；Abovee 上寫課程完成，這一段先記成待確認` };
  if (item.photoTime === PAST_OPEN) return { code: 'pastOpen', text: `${PAST_OPEN} —— Abovee 上還不是完成、取消或失約；勾了記成待確認` };
  if (item.photoTime) return { code: 'time', text: `${item.photoTime} —— 勾了記成待確認` };
  return null;
}

/**
 * 同一格上 app 那一段跟 Abovee 那一格比一次。**照片為準**（abovee-status-follows-photo 04，推翻 ADR-0116 的「只講不改」）：
 * 她是先在 Abovee 上改好才拍的（她 10/15：「如果是本來app上還沒取消的客拍照拍到已取消了，那也幫我把這堂課的狀態改成已取消」）。
 * 回 `null` ＝ 那不是同一段，照新的一段走。
 *
 * | Abovee ↓ ／ app → | 待確認 | 已確認 | 已完成 | 未到 |
 * |---|---|---|---|---|
 * | 待確認三種 | 不動（過去的日子 ⚠ `bothOpen`） | 不動，**不退回待確認**（同左） | ⚠ `aboveeNotDone` | ⚠ `aboveeNotNoShow` |
 * | 課程完成 | **改成已完成** | **改成已完成** | 不動 | **改成已完成** |
 * | 客戶失約 | **改成未到** | **改成未到** | ⚠ `appDoneStays` | 不動 |
 * | 已取消 | **改成已取消** | **改成已取消** | ⚠ `appDoneStays` | ⚠ `noShowStays` |
 *
 * 「改成已完成／未到」只在今天或過去，還沒到的只提醒（`futureDone`／`futureNoShow`）；「改成已取消」不看日期。
 * 要改的那一列是 `{ kind: 'recorded', statusChange: { from, to } }`（app 已經有這一段了，照片要它換狀態）；
 * 只提醒的是對不上（`kind: 'mismatch'`，進「要你看」，句子在 `mismatchSay()`）。**這裡只判表上那一格** ——
 * 二返簽不簽得成（`cannotClose()`）、讀不讀得到全部來訪、合併扣課兩列一不一樣、沒有時間的舊段，由呼叫端與後處理那幾步再收。
 *
 * - **課程不一樣的不算同一段**：Abovee 上 10:00 的 ILIB 取消了、app 上 10:00 是 SIS —— 那是兩段不同的東西
 * - app 上 10:00 那一段取消了、Abovee 上同一格還掛著（**不管課程一不一樣**，ADR-0144）：照新的一段走、不預設打勾。
 *   Abovee 上也是已取消 → 兩邊都取消、已經記了；Abovee 上是客戶失約 → 只提醒（`appCancelled`）
 * - 拿不準的不比：那一張沒拍到那一欄（`photoStatus` 是 null）、那一格讀不出來 → 已經記了；兩張照片寫的不一樣 → 只提醒（`photosDiffer`）
 *
 * @param {object} item 那一列（`photoStatus`、`statusUnread`、`statusConflict`、`date`）
 * @param {{live: boolean, slots: object[]}} found `existingAt()`
 * @param {object[]} sameCourse `found.slots` 裡課程（與器材）跟這一列一樣的那幾段
 * @param {string} today 拍照那一刻的日期（`todayISO()`）
 * @returns {null|{kind: 'recorded', statusChange?: {from: string, to: string}, hit?: object}
 *   |{kind: 'mismatch', reason: string, appStatus?: string, hit?: object}}  `hit`：比的是 app 上哪一段
 */
function crossCheck(item, found, sameCourse, today) {
  const said = item.statusUnread ? null : item.photoStatus;
  if (!found.live) {
    if (!sameCourse.length) return null;
    // 取消之後在同一格重約的那一段要記得進去；她沒重約、只是還沒回 Abovee 放掉的那一種，那一句照樣講（`newRowSay()`）
    if (said === 'cancelled') return { kind: 'recorded' };
    if (said === 'no_show' && !item.statusConflict) return { kind: 'mismatch', reason: 'appCancelled', appStatus: 'cancelled' };
    return null;
  }
  if (!sameCourse.length) return said === 'cancelled' ? null : { kind: 'mismatch', reason: 'course' };
  // 同一個時間同一門課有兩段（少見）：先找狀態已經一樣的那一段 —— 有的話就是已經記了
  const hit = sameCourse.find((x) => x.status === said) ?? sameCourse[0];
  const app = hit.status;
  const remind = (reason) => ({ kind: 'mismatch', reason, appStatus: app, hit });
  // 品項不一樣（abovee-mail-replay/01）：照片上取消的是另一種點滴 —— 不可以拿它去取消 app 上這一段
  if (said === 'cancelled' && !item.statusConflict && ivDiffers(item.course, hit.slot)) return remind('ivCancelled');
  if (item.statusConflict) return remind('photosDiffer');
  if (!said) return { kind: 'recorded', hit };
  const change = (to) => ({ kind: 'recorded', statusChange: { from: app, to }, hit });
  // 今天或過去才改得成已完成／未到（`todayISO()`；沒給今天就當成看不出來 → 只提醒）
  const happened = Boolean(today) && Boolean(item.date) && item.date <= today;

  if (said === 'pending_confirm') {
    if (app === 'done') return remind('aboveeNotDone');
    if (app === 'no_show') return remind('aboveeNotNoShow');
    // app 待確認或已確認、Abovee 待確認：不動 —— **不退回待確認**（app 的「已確認」是她問過客人，Abovee 那一格可能只是沒改）。
    // 日子過了兩邊都還沒結案才講
    return today && item.date && item.date < today ? remind('bothOpen') : { kind: 'recorded', hit };
  }
  if (app === said) return { kind: 'recorded', hit };
  if (said === 'done') return happened ? change('done') : remind('futureDone');
  if (said === 'no_show') {
    if (app === 'done') return remind('appDoneStays');
    return happened ? change('no_show') : remind('futureNoShow');
  }
  // 已取消：不看日期。已完成的鎖著、未到取消不掉（ADR-0111）
  if (app === 'done') return remind('appDoneStays');
  if (app === 'no_show') return remind('noShowStays');
  return change('cancelled');
}

/**
 * 「新的」那一列另外要講的一句。現在只有一種：app 上這個時間有一段取消了、課程跟這一列不一樣 ——
 * 可能是她在 Abovee 上換了課程，也可能是課程那一格抄錯了，所以不預設打勾（ADR-0116）。
 */
export function newRowSay(item) {
  // 病歷號對得上、名字讀錯的已取消列（P8）：app 上那一位那一段還活著
  if (item?.kind === 'unknown' && item.stillThere) {
    const { name, startsAt, what } = item.stillThere;
    return `病歷號是${name}的、名字對不上；Abovee 上已取消，app 上 ${name} ${startsAt} 的 ${what} 還在 —— 是同一位的話「換一位」選他。`;
  }
  if (item?.kind !== 'new') return '';
  // 不默默記成一般的一段（09）：她 10/5「拍照時要有寫說"合併扣課"或是可以多問一句」
  if (item.mergeOrphan) return 'Abovee 上勾了合併扣課，照片上找不到另一半 —— 確定是單獨一段再勾。';
  // 10：Abovee 上改了時間、app 還沒改
  if (item.movedFrom) {
    return `app 上 ${item.movedFrom.startsAt} 有一段 ${item.movedFrom.name} —— 是改了時間的話去日曆改期；確定是另一段再勾。`;
  }
  // ADR-0145：系統裡沒有、照片上也沒有（勾著的）健檢 —— 她 10/9：「先預設不壓，也提醒要先去約健檢 ? 但還是可以先存然後去日曆接」
  if (item.noExam) return '還沒有接得上的健檢 —— 先去約健檢；要先記的話勾起來，約好健檢之後去日曆接。';
  // ADR-0169：照片上是回訪、這位走不了一般那一條 —— 沒替她按、沒替她勾（`notMineHintFor()`）
  if (item.notMineHint) return notMineSay(item.notMineHint);
  // 家人的扣課後來才補、連時間也改了（abovee-mail-replay/03）
  const comer = item.who?.customer?.name ?? '來的那一位';
  if (item.payerMaybe) {
    return `${comer}自己身上 ${item.payerMaybe.startsAt} 有一段 ${item.payerMaybe.name} —— 是它改了時間又改扣別人的話，先去日曆取消那一段；確定是另一段再勾。`;
  }
  // 被扣那一位同一個時間另有一段、在別間（不是家人那一段）
  if (item.familyBeside) {
    const { startsAt, name, where } = item.familyBeside;
    return `${item.family?.payerName ?? '被扣的那一位'}自己 ${startsAt} 另有一段 ${name}${where ? `（${where}）` : ''} —— 確定家人這一段是另外一段再勾。`;
  }
  // 別列改期搬走、這一格空出來（abovee-mail-replay/02，`freeByMove()`）
  if (item.freedBy) {
    return `app 上 ${item.freedBy.startsAt} 那一段 ${item.freedBy.name} 這一次改到 ${item.freedBy.to}，這一格空出來了 —— 確定再勾。`;
  }
  // 佔著這一格的那一段，照片上是已取消、app 上取消不掉（已完成、未到）
  if (item.stuckBy) {
    return `app 上 ${item.stuckBy.startsAt} 那一段 ${item.stuckBy.name} 已經是「${shortStatus(item.stuckBy.status)}」、Abovee 上是已取消，改不回來 —— 確定這一列是另外一段再勾。`;
  }
  // 同一個時間照片上兩種點滴、app 上一段都不一樣：拿不準是哪一種換的（abovee-mail-replay/01，`splitIvRows()`）
  if (item.ivBeside?.comer) {
    return `app 上 ${item.ivBeside.startsAt} 有一段 ${item.ivBeside.name}，看不出「${item.ivBeside.comer}」跟照片上的${clean(item.row?.name) || '家人'}是不是同一位`
      + ' —— 是同一位換品項的話去日曆改；確定是另一段再勾。';
  }
  if (item.ivBeside) {
    return `app 上 ${item.ivBeside.startsAt} 有一段 ${item.ivBeside.name}，照片上這個時間不只一種點滴 —— 是換品項的話去日曆改；確定是另一段再勾。`;
  }
  // 轉成我的客戶之後（ADR-0172）：一次性那一次還欠一場二返、身上也有真的二返額度 —— 照片分不出是哪一場，不替她選
  if (item.bothSeconds) return '這位還欠一場一次性那一次的二返，身上也有二返額度 —— 選這一場是哪一個再勾。';
  if (!item.appCancelledHere) return '';
  // 同一門課：取消之後又約了同一格（ADR-0144，她 2026-10-09：「預設不勾並提醒已取消過」），或她還沒回 Abovee 放掉
  return item.appCancelledSame
    ? 'app 上這一段取消過 —— 是重新約的再勾；沒有重約的話回 Abovee 放掉那個時段。'
    : 'app 上這個時間有一段取消了，課程跟這一列不一樣 —— 確定是新的一段再勾。';
}

/**
 * 照片上是二返或三返～十返，而這位客戶**走不了一般那一條**（exam-not-mine 08，ADR-0169）：
 *
 * - 三返～十返：「要做什麼」那一排上沒有「＋ n返」（沒有接得上的健檢）—— 跟那一排畫不畫它問同一支 `slotOptionsFor()`
 * - 二返：身上**一筆**二返額度都沒有（`entitlementChoices()` 是空的；有一筆用完的照舊預選那一筆＋超用的提醒，過目 S9）
 *
 * 讀照片那一下**不替她按、不替她勾**（她 11/2：「多一點步驟…讓一般的時候不會不小心多送」）—— 那一列講一句（`notMineSay()`），
 * 她自己點開「其他」按「健檢不是我排的」（`pickOption()` 的 `NOT_MINE_PICK`）。照片上已取消的那一列不講（不會去記它）。
 *
 * @returns {{nth: number, offered: boolean}|null} `nth`：照片上第幾返（二返是 2）；`offered`：那一排上有沒有那一顆
 *   （二返那門課不是剛好一門時沒有 —— 那一句就不叫她去按）。不是這種情況回 `null`
 */
function notMineHintFor(item, ctx) {
  const course = item?.course;
  if (!course?.courseId || !item.customerId) return null;
  const courses = ctx.master?.courses ?? [];
  const guest = guestOf(ctx, item.customerId);
  let nth = null;
  if (course.nth) {
    // 一次性客人的「＋ n返」也是有接得上的健檢才有（`guestOptions()` 的 `nthExams`）—— 跟 `slotOptionsFor()` 問同一支
    if (nthOffered(item.customerId, ctx)) return null;
    nth = course.nth;
  } else if (isFollowupCourse(course.courseId, courses)) {
    // 一次性客人的二返（ADR-0172）：那一排上一定有「二返」那一顆；接不接得上要整張一起看（`linkBatchExams()` 寫 `guestHint()`）
    if (guest) return null;
    if (entitlementChoices(item.customerId, course, ctx).length) return null;
    // 轉成我的客戶之後還欠一場一次性那一次的二返：那一排上有「二返（一次性那一次）」
    if (owedGuestSeconds(item.customerId, ctx).length) return null;
    nth = 2;
  } else {
    return null;
  }
  return guest ? guestHint(nth, ctx) : { nth, offered: Boolean(notMineOption(courses)) };
}

/** 一次性客人那一列的 `notMineHint`（ADR-0172）：多一格 `guest`，那一句講「這位一次性客人」（`notMineSay()`）。 */
const guestHint = (nth, ctx) => ({ nth, offered: Boolean(notMineOption(ctx.master?.courses ?? [])), guest: true });

/** 這位客戶「要做什麼」那一排上有沒有「＋ n返」（確認層畫的那一排，`aboveeConfirm.js` 的 `optionsFor()` 同一份）。 */
function nthOffered(customerId, ctx) {
  return slotOptionsFor({
    entitlements: ctx.entitlementsBy?.[customerId] ?? [],
    visits: ctx.visitsBy?.[customerId] ?? [],
    courses: ctx.master?.courses ?? [],
    equipment: ctx.master?.equipment ?? [],
  }, { includeUsedUp: true }).some((o) => o.isNth);
}

/**
 * `notMineHintFor()` 那一列的那一句（`newRowSay()` 講）。指的是畫面上真的有的那兩個字：收合「送的／體驗／其他…」
 * 裡的「其他」（`EXTRA_GROUP`）、那一顆「健檢不是我排的」（`EXAM_NOT_MINE_LABEL`）。那一顆不畫的時候講原本那一句（選別的）。
 */
function notMineSay({ nth, offered, guest = false }) {
  const label = nthLabel(nth) ?? '回訪';
  const nthBack = nth >= MIN_NTH;
  // 一次性客人沒有額度（ADR-0172）：二返也是看有沒有接得上的一次性健檢
  const why = guest ? '這位一次性客人在 app 裡沒有接得上的健檢'
    : nthBack ? '這位客戶沒有接得上的健檢' : '這位客戶身上沒有二返額度';
  if (!offered) {
    return nthBack || guest
      ? `照片上是${label}，這位客戶還沒有排著或做完的健檢可以接 —— 選別的，或先去約健檢。`
      : `照片上是${label}，${why} —— 選別的，或先去加購。`;
  }
  return `照片上是${label}，${why} —— 健檢不是你排的話，在「送的／體驗／其他…」裡點「${EXTRA_GROUP}」、按「${EXAM_NOT_MINE_LABEL}」。`;
}

/**
 * 認得、但不是一字不差的那幾格（ADR-0128）：病歷號對上而名字差一個字、課程那一格差一個字。
 * 收起來也看得到 —— **不是安靜地當成完全吻合**。名字那一句只在這一列還是認人那一次認的那一位時講
 *（她換了人就不是那一次的事了）。沒有就是空字串。
 *
 * 照片上寫了點滴8、沒寫哪一床的那一格也在這裡講（ADR-0155）：診間空著，**她選了一間就不講了**。
 */
export function nearSay(item) {
  const out = [];
  const family = familySay(item);
  if (family) out.push(family);
  const who = nearNameSay(item?.who, item?.row?.name, item?.customerId ?? null);
  if (who) out.push(who);
  const chart = chartNoSay(item?.who, item?.row?.chartNo, item?.customerId ?? null);
  if (chart) out.push(chart);
  const near = item?.course?.near;
  if (near) out.push(`課程那一格照片上是「${shortCell(near.seen)}」，${NEAR_WHY[near.how] ?? '差一個字'}，認成「${near.as}」—— 不對的話點開選`);
  if (item?.bedless && !item.roomId) out.push(`照片上寫「${item.bedless}」，沒寫哪一床 —— 點開選一間`);
  return out.join('；');
}

/** 課程那一格怎麼認出來的（`courseFrom()` 的 `near.how`，ADR-0186）；差一個字的那一種沒有 `how`。 */
const NEAR_WHY = { tail: '後面多了字', space: '後面多了字', glued: '後面黏了字', numeral: '返字讀不清楚' };
/** 黏進來的備註可能是一長串 —— 只印前面。 */
const shortCell = (text) => (text.length > 14 ? `${text.slice(0, 14)}…` : text);
/** 猜的成分比較大的那幾種：講出來、**不先勾**（差一個字、名字後面是分鐘的照常勾）。 */
const looseCourse = (course) => ['space', 'glued', 'numeral'].includes(course?.near?.how);

/**
 * 家人用別人的額度的那一列那一句（family-merge-round 03）。跟名字差一個字那幾句同一層（`nearSay()`）：收著的列在「發現問題」那一頁、點開之後。
 *
 * **不進 `mustSee`**：照片怎麼寫就怎麼記（她：「是扣誰的就扣誰的」），不是要她攔下來的事；收著的那一行看得到記在誰身上
 *（名字）與誰來的（課程後面接 `(王小明（夫妻）來)`，`rowGlance()` 印的是存完之後那一段）。
 * 認不得被扣的那一位才是要她決定的 —— 那一種排進要你看（`needsAttention()`）、不先勾。
 */
export function familySay(item) {
  const f = item?.family;
  if (!f || item.kind === 'recorded' || item.kind === 'mismatch') return '';
  const rel = f.relation ? `（${f.relation}）` : '';
  if (f.payerId && item.customerId === f.payerId) return `扣${f.payerName} 的${rel} —— 來的是${clean(item.row?.name) || '家人'}，記在${f.payerName}身上`;
  if (!item.customerId || item.customerId === item.who?.customer?.id) {
    if (f.payerId) return `照片上實際扣課的是${f.payerName}${rel} —— 照你選的記成本人的`;
    const why = f.how === 'many' ? '對到好幾位' : 'app 裡沒有這個號碼';
    return `照片上實際扣課病歷號是 ${f.chartNo}${rel}，${why}，認不出被扣的是誰 —— 沒有先勾；「換一位」選被扣的那一位`;
  }
  return f.payerId
    ? `照片上實際扣課的是${f.payerName}${rel} —— 照你選的這一位扣，「誰來的」寫「${item.attendee ?? f.attendee}」`
    : `照片上實際扣課病歷號 ${f.chartNo}${rel} 認不出是誰 —— 照你選的這一位扣，「誰來的」寫「${item.attendee ?? f.attendee}」`;
}

/**
 * 「對不上」那一列要講的那一句。句子在這裡，畫面只畫（`aboveeConfirm.js`）。
 * 狀態的字走 `shortStatus()`（跟日曆同一組），Abovee 那一側照原字印。
 */
export function mismatchSay(item) {
  const said = mismatchBaseSay(item);
  // 扣法、點滴品項也不一樣（ADR-0154、0186）：同「已經記了」那一列（`recordedSay()`）—— 已完成鎖著的那一種只有這裡講得到
  return item?.kind === 'mismatch' && item.chargeChange ? `${said}${chargeSay(item)}` : said;
}

function mismatchBaseSay(item) {
  const app = item?.appStatus ? shortStatus(item.appStatus) : '';
  const photo = `Abovee 上是「${item?.statusText || '？'}」`;
  switch (item?.reason) {
    // 只提醒、不改的那幾格（04 的表上 ⚠ 那幾格）。改了的那幾種不在這裡 —— 它們是「已經記了」＋要改成什麼
    case 'aboveeNotDone': return `${photo}，app 上已經是「${app}」—— Abovee 上還沒改成課程完成。`;
    case 'aboveeNotNoShow': return `${photo}，app 上記「${app}」—— Abovee 上還沒改成客戶失約。`;
    case 'bothOpen': return `日子過了，${photo}、app 上還是「${app}」—— 兩邊都還沒結案。`;
    case 'futureDone': return `還沒到就寫完成了（${photo}），app 上照舊是「${app}」。`;
    case 'futureNoShow': return `還沒到就寫失約了（${photo}），app 上照舊是「${app}」。`;
    case 'appDoneStays': return `${photo}，app 上已經是「已完成」—— 已完成的改不回來，要更正去日曆。`;
    case 'noShowStays': return `${photo}，app 上記「未到」—— 未到取消不掉，要取消先在日曆「退回簽療程單」。`;
    case 'appCancelled': return `${photo}，app 上這一段已經取消了 —— 沒有改。`;
    case 'photosDiffer':
      return `兩張照片上這一段的預約狀態不一樣（${(item.statusConflict ?? []).map((t) => `「${t}」`).join('、')}），`
        + `app 上是「${app}」—— 沒有改，照 Abovee 現在的樣子再拍一次或去日曆改。`;
    case 'closeBlocked': return `${item.closeBlock ? closeBlockSay(item.closeBlock) : '接的那一次健檢還沒做完'}；${photo}，app 這一段先不改。`;
    case 'halvesDiffer': return `合併扣課兩列的預約狀態不一樣（${halvesTexts(item)}），app 上是「${app}」—— 沒有改，去日曆看那一段。`;
    case 'cancelledUnread':
      return `${photo}，課程那一格認不出來（「${shortCell(clean(item.row?.course)) || '空的'}」）；app 上 ${item.ownSlot?.startsAt ?? ''} 有 ${item.ownSlot?.name ?? ''} —— 是它的話去日曆取消。`;
    case 'payerChanged': {
      const comer = item.who?.customer?.name ?? '來的那一位';
      const payer = item.family?.payerName || '別人';
      const where = `app 上 ${item.ownSlot?.startsAt ?? ''} 的 ${item.ownSlot?.name ?? '這一段'} 記在${comer}自己身上`;
      if (item.cancelled) return `${where}，${photo} —— 去日曆取消那一段。`;
      if (item.appStatus === 'done') return `${where}、已完成，Abovee 上改扣${payer}的 —— 要更正去日曆點那一段（先解鎖）。`;
      return `${where}（扣${comer}的），Abovee 上改扣${payer}的 —— 去日曆取消${comer}那一段，再拍一次就記在${payer}身上（「取消 Abovee」那一張勾掉就好）。`;
    }
    case 'ivCancelled': return `${photo}，可是照片上是「${clean(item.row?.course)}」、app 上這個時間是另一種點滴 —— 沒有改，是它的話去日曆取消。`;
    case 'timelessIv':
      return 'app 上這一天的這一段沒有時間（匯入的舊資料），點滴品項跟 Abovee 不一樣 —— 沒有自動改，去日曆改。';
    case 'timeless':
      return `app 上這一天的這一段沒有時間（匯入的舊資料），${photo}、app 上是「${app}」—— 沒有自動改，去日曆改。`;
    default: return item?.movedFrom
      ? `app 裡已經有一段，但做的不一樣；app 上 ${item.movedFrom.startsAt} 有一段 ${item.movedFrom.name} —— 是改了時間的話去日曆改期。`
      : 'app 裡已經有一段，但做的不一樣。';
  }
}

/** 合併扣課那一對（照片兩列、app 一段）兩列的原字：`「課程完成」＋「確認前往」`。 */
const halvesTexts = (item) => (item?.halfTexts ?? []).map((t) => `「${t || '空的'}」`).join('＋');

/**
 * 認得人之後（或她選了人之後）才算得出來的那幾格：種類、預選的額度／器材／品項／健檢、要不要勾。
 * 她在畫面上換一個人就重算一次。
 */
export function resolveItem(item, customerId, ctx, items = null, { taken = null, others = items } = {}) {
  const next = {
    ...item, customerId: customerId ?? null,
    // 家人用別人的額度（family-merge-round 03）：「誰來的」照這一位重算 —— 換成來的那一位本人就清掉（`attendeeFor()`）
    attendee: attendeeFor(item, customerId ?? null), oldFamily: false,
    entitlementId: null, equipmentId: null, ivProductId: null, followupForVisitId: null, existing: null,
    // 送的／體驗也是上一位的（gift-and-trial 02）：換一個人重算，留著的話她剛換的那一位會被記成送的
    isNth: false, nth: null, giftCourseId: null, giftKind: null, minutes: null,
    // 「健檢不是我排的」（ADR-0169）是她替上一位按的；那一句也是上一位的（下面照這一位重算）
    notMine: false, notMineHint: null,
    // 一次性客人（ADR-0172）：是不是一次性客人照這一位重算；按的那一門、「二返（一次性那一次）」、「兩種二返都有」都是上一位的
    guest: guestOf(ctx, customerId ?? null), guestCourseId: null, guestSecond: false, bothSeconds: false,
    // 照片上別列的時間要整張一起看才算得出來（`flagMoved()`）；換一個人就不是那一位的段了
    movedFrom: null, diffs: null, adopt: false, locked: false,
    // 換一個人重算時，上一位的比對結果不可以留著 —— 「照片要把這一段改成什麼」（04）也是：留著的話換成的那一位被改狀態
    reason: null, appStatus: null, appCancelledHere: false, appCancelledSame: false, partialHistory: false,
    statusChange: null, adoptStatus: false, halfTexts: null,
    // 扣法跟 app 那一段不一樣（ADR-0154）也是那一位的那一段：換了人重算
    chargeChange: null, adoptCharge: false, chargeLocked: false, ivBeside: null, freedBy: null, stuckBy: null,
    // 對到的那一段看不出是不是同一位家人（ADR-0187）
    comerUnsure: null,
    // 家人的扣課後來才補（abovee-mail-replay/03）：上一位的也不留
    ownSlot: null, payerMaybe: null, familyBeside: null, stillThere: null,
    // 照片為準改期（05）也是整張一起看的（`flagMoved()`）—— 換了人就不是那一位的段了
    move: null, adoptMove: false, moveWarnings: null,
    // 「看起來跟另一列是同一段」是整張一起看的（`flagRepeats()`）；換了人由 `markRepeat()` 再看一次
    repeatOf: null,
    // 「合併扣課的後一半」「沒有時間的舊段」也是整張一起看才認領的（`asRecorded()`）—— 換了人就不是那一段了，
    // 留著的話這一列又對到別的段時會照講「這是合併扣課的後一半」（2026-10-09 審查）
    halfOf: null, halfGuess: false, timeless: false,
    // 合併扣課照額度的分鐘合／拆（family-merge-round 05，`mergeRows()`）是照上一位的額度算的
    mergeGuess: null, mergeSplit: false,
    // 「一次健檢都沒有」也是整張一起看的（`linkBatchExams()`）
    noExam: false,
    // 二返簽不成已完成（03）也是整張一起看的（`flagCloseBlocks()`）
    closeBlock: null,
    // 照片上的狀態在那一天看來合不合理（03）：只看照片與日期，換了人照樣算
    photoTime: item.photoStatus && !item.statusUnread && !item.statusConflict
      ? photoTimeSays(item.photoStatus, item.date, ctx.today) : '',
  };
  if (!next.customerId) return { ...next, kind: 'unknown', checked: false, stillThere: stillThereOf(next, ctx, others) };
  // **她自己選的人不自動勾**（認人沒認出這一位 —— 選了才能勾，勾是她勾）：新的一段、改狀態、換治療師／診間都是（10/16 審查）。
  // **只有名字對上、沒用號碼核對過的也不勾**（`nameNoChart`，ADR-0160）：app 那一位沒有病歷號、照片上有 ——
  // 照片上可能是另一個同名的人。她勾了，存的時候順便把號碼記上（`chartNoWrites()`）
  const recognized = !pickedByHand({ ...item, customerId: next.customerId }) && !unverified({ ...item, customerId: next.customerId });

  next.apart = apartFor(next, next.customerId, ctx, others, { late: Boolean(items) });
  // 家人那一列認舊段（誰來的空著的那種）時跳過照片上別列已經認領的（`existingAt()` 的 `spare`）：讀照片那一下 `readAbovee()` 給 `taken`，
  // 她「換一位」時從 `items` 算；兩個都沒有就不放寬
  const claimed = next.attendee ? taken ?? (others ? takenSlots(others, item.key) : null) : null;
  // 放寬認的那一段還要是同一門課、而且不是明明在別間（abovee-mail-replay/03：那是被扣那一位自己的段）
  const free = claimed ? (visitId, index, slot) => !claimed.has(`${visitId}:${index}`)
    && sameCourseHere({ slots: [{ slot }] }, next.course).length > 0 && !ivDiffers(next.course, slot) : null;
  // 那一格已經有寫了誰來的段（別位家人的、或他自己另一門課）：空著的那一段多半是被扣那一位自己的 → 不放寬，底下講一句（`familyBeside`）
  // （照片上已取消的照舊放寬：只會講、不先勾）
  const familyHere = Boolean(free) && !next.cancelled && slotsAt(next.customerId, next.date, next.startsAt, ctx)
    .some(({ visit, slot }) => isActive(visit) && isLiveSlot(slot) && attendeeOf(slot));
  const spare = free && !familyHere ? (visitId, index, slot) => free(visitId, index, slot) && !elsewhere(next, slot, ctx) : null;
  // 整張看過、app 那一格的段是照片上別列的（`splitIvRows()`、底下「第二門課」、`freeByMove()`）：不跟 app 上那一格比、當成新的。
  // 記著的是「替哪一位看的」（同 `rebookedFor`）—— 換成別位就不算，換回來照算
  const aside = item.aside?.customerId && item.aside.customerId === next.customerId ? item.aside : null;
  next.ivBeside = aside?.ivBeside ?? null;
  next.freedBy = aside?.freedBy ?? null;
  next.stuckBy = aside?.stuckBy ?? null;
  const at = next.date && next.startsAt && !aside
    ? existingAt(next.customerId, next.date, next.startsAt, ctx, { item: next, spare }) : null;
  // 家人的扣課後來才在 Abovee 補上（abovee-mail-replay/03）：被扣那一位身上還沒有他那一段 → 先看**來的那一位自己名下**有沒有。
  // 有 → 那是改扣法，不是被扣那一位自己的段，也不是新的一段：只提醒（她 12/1：要動兩個人的額度，她去日曆取消再拍一次）。
  // 「有他那一段」要**同一門課（同一種點滴）、看得出是他**（ADR-0187）：那一格有別位家人的、或他自己另一門課的都不算 ——
  // 只看「有沒有任何一段家人的」的話，先記好一門之後另一門就被當成新的，同一堂扣兩次
  const recordedHere = Boolean(at?.live) && !at.oldFamily
    && sameCourseHere(at, next.course).some(({ slot }) => !ivDiffers(next.course, slot) && comerSure(slot, next, ctx));
  if (next.attendee && others && !recordedHere) {
    const { here, elsewhen } = ownSlotsOf(next, ctx, others);
    if (here) {
      // 額度先挑好（不寫）：月底對帳要把這一列算進被扣那一位的那一筆
      const left = entitlementChoices(next.customerId, next.course, ctx);
      return {
        ...next, kind: 'mismatch', reason: 'payerChanged', checked: false, appStatus: here.status,
        entitlementId: obviousEntitlement(left, next.course)?.id ?? null,
        ownSlot: { startsAt: here.slot.startsAt, name: slotName(here.slot, ctx.master ?? {}, 'short') },
        existing: { visitId: here.visit.id, date: here.visit.date, slotIndex: here.index, startsAt: here.slot.startsAt, courseId: here.slot.courseId, status: here.status },
      };
    }
    if (elsewhen && !next.cancelled) next.payerMaybe = { startsAt: elsewhen.slot.startsAt, name: slotName(elsewhen.slot, ctx.master ?? {}, 'short') };
    // 被扣那一位同一個時間同一門課另有一段誰來的空著的、上面沒認它（明明在別間、或那一格另有家人的段）：講出來，不先勾
    if (!at?.oldFamily && free && !next.cancelled) {
      const slot = looseAt(next.customerId, next.date, next.startsAt, ctx, free)[0]?.slot ?? null;
      const where = slot ? (ctx.master?.rooms ?? []).find((r) => r.id === slot.roomId)?.name ?? '' : '';
      if (slot) next.familyBeside = { startsAt: slot.startsAt, name: slotName(slot, ctx.master ?? {}, 'short'), where };
    }
  }
  if (at) {
    const same = sameComerFirst(sameIvFirst(sameCourseHere(at, next.course), next.course), next, ctx);
    // 10：取消之後在同一格重約 —— 照片上這一格另有一列還掛著（`rebookedHere()`），app 上活著的那一段是那一列的。
    // 取消的這一列**不拿去比**（不然 04 會把重約的那一段取消掉）：照新的、已取消的走（不打勾、不進要你看）。
    // 記著的是「替哪一位看的」—— 她把這一列換成別人就不算了
    const rebooked = next.photoStatus === 'cancelled' && at.live && same.length > 0
      && Boolean(item.rebookedFor) && item.rebookedFor === next.customerId
      // 重約的是**別的品項**、而那個品項在 app 上本來就另有一段：取消的這一列講的是自己這一段，照樣拿去比（取消、還一次）
      && !(item.rebookedIvs?.length && !same.some(({ slot }) => ivDiffers(next.course, slot))
        && item.rebookedIvs.every((x) => at.slots.some(({ slot }) => slot.ivProductId === x)));
    // 預約狀態照照片（04，`crossCheck()` 的表）：要改的那一列是「已經記了」＋`statusChange`、只提醒的是對不上
    let verdict = rebooked ? null : crossCheck(next, at, same, ctx.today);
    // 同一個人同一個時間的**第二門課**（abovee-mail-replay/02）：app 那一格每一段都已經是照片上別列的（已經記了、只是狀態對不上的都算）→
    // 這一列是新的，不是「做的不一樣」。記在 `aside` 上：之後合併扣課重算那一列（`mergedItem()`）不會又打回對不上
    const holders = others ? holdersOf(others, item.key) : new Map();
    const nameOfSlot = (slot) => slotName(slot, ctx.master ?? {}, 'short');
    if (verdict?.reason === 'course' && others && at.slots.every((x) => holders.has(keyOf(x)))) {
      verdict = null;
      const by = at.slots.map((x) => ({ ...x, row: holders.get(keyOf(x)) }));
      // 那一列這一次不一定放得掉那一格 → 新的、**不先勾**、講一句：改期的勾可能被拿掉；照片上已取消、app 上取消不掉的（已完成、未到）那一段照樣算
      const moving = by.find((x) => x.row.move);
      const stuck = by.find((x) => x.row.cancelled && x.row.statusChange?.to !== 'cancelled');
      next.freedBy = moving ? { startsAt: moving.slot.startsAt, name: nameOfSlot(moving.slot), to: moving.row.move.slot.startsAt } : null;
      next.stuckBy = !moving && stuck ? { startsAt: stuck.slot.startsAt, name: nameOfSlot(stuck.slot), status: stuck.status } : null;
      next.aside = { customerId: next.customerId, freedBy: next.freedBy, stuckBy: next.stuckBy };
    }
    // 一段 app 上的點滴**只給一列換品項**（abovee-mail-replay/01）：品項不一樣、而那一段已經是照片上別列的 → 這一列是新的一段。
    // 那一列的品項也跟它不一樣 → 拿不準是哪一種換的：兩列都不先勾、講一句（`ivBeside`）。「換一位」也走這裡（`items`）
    // **看不出是不是同一位家人的那一段不換**（ADR-0187）：可能是另一位家人打的 —— 新的、不先勾、講那一段寫誰。
    // 要整張看過才判（別列可能正是那一位，那這一列就是另一段）
    if (verdict?.hit && others && !next.cancelled && ivDiffers(next.course, verdict.hit.slot) && !comerSure(verdict.hit.slot, next, ctx)) {
      const { slot } = verdict.hit;
      verdict = null;
      next.ivBeside = { startsAt: slot.startsAt, name: slotName(slot, ctx.master ?? {}, 'short'), comer: attendeeOf(slot) };
      next.aside = { customerId: next.customerId, ivBeside: next.ivBeside };
    }
    if (verdict?.hit && !next.cancelled && ivDiffers(next.course, verdict.hit.slot) && holders.has(keyOf(verdict.hit))) {
      const { hit } = verdict;
      const by = holders.get(keyOf(hit));
      const sure = !by.chargeChange?.ivProductId;
      verdict = null;
      next.ivBeside = sure ? null : { startsAt: hit.slot.startsAt, name: nameOfSlot(hit.slot) };
      // 佔著的那一列照片上已取消、app 取消不掉（已完成、未到）：同「第二門課」，不先勾、講一句
      next.stuckBy = by.cancelled && by.statusChange?.to !== 'cancelled'
        ? { startsAt: hit.slot.startsAt, name: nameOfSlot(hit.slot), status: hit.status } : null;
      next.aside = { customerId: next.customerId, ivBeside: next.ivBeside, stuckBy: next.stuckBy };
    }
    // 課程認不出來的已取消列（ADR-0186）：app 那一格還有照片別列沒認走的段 → 要她看是不是它。不替她取消（看不出是哪一門）
    if (!verdict && !rebooked && next.cancelled && !next.course && at.live && others) {
      const there = at.slots.filter((x) => !holders.has(keyOf(x)));
      if (there.length) {
        return {
          ...next, kind: 'mismatch', reason: 'cancelledUnread', checked: false, existing: { visitId: there[0].visit.id, date: next.date },
          ownSlot: { startsAt: next.startsAt, name: there.map(({ slot }) => nameOfSlot(slot)).join('、') },
        };
      }
    }
    if (verdict) {
      const { hit, ...said } = verdict;
      // 比的是 app 上哪一段、那一段她在這一層看到的是什麼（寫之前再比一次，`applyPhotoStatus()`）
      const existing = hit
        ? { visitId: hit.visit.id, date: hit.visit.date, slotIndex: hit.index, startsAt: hit.slot.startsAt ?? null,
          courseId: hit.slot.courseId ?? null, status: hit.status }
        : { visitId: (same[0]?.visit ?? at.visit).id, date: next.date };
      // 認的是誰來的空著的舊段（8/27 那種）：「已經記了」那一句講一聲（`recordedBaseSay()`）
      // 看不出是不是同一位家人（ADR-0187）：照舊是「已經記了」，但不拿照片去改那一段（狀態、扣法、診間都不先勾）
      const unsure = Boolean(hit) && !comerSure(hit.slot, next, ctx);
      const out = { ...next, payerMaybe: null, familyBeside: null, ...said, existing, checked: false, oldFamily: Boolean(at.oldFamily), comerUnsure: unsure ? attendeeOf(hit.slot) : null };
      if (said.statusChange) {
        // 照片要改這一段的狀態：**預設打勾**（她第 3 題）；這一位的全部來訪讀不到時不勾（次數拿不準）、人是她選的不勾
        const partialHistory = historyPartial(ctx, next.customerId);
        // 認的是誰來的空著的舊段（放寬的）：可能是被扣那一位自己的，不替她改
        // 課程是猜的（黏了字、返字讀不清楚）也不先勾
        Object.assign(out, { adoptStatus: recognized && !partialHistory && !at.oldFamily && !unsure && !looseCourse(next.course), partialHistory });
      }
      // 11：app 上那一段（還活著、同一門課）的治療師或診間跟 Abovee 不一樣 → 講出來。狀態只提醒的那幾種也比
      //（那一段照樣在，她可能只想換診間）；**照片上已經取消的那一段不比**（spec 07：被取消的那一段不再列治療師／診間）
      // 品項不一樣的已取消那一列（`ivCancelled`）講的不是這一段，也不比
      if (!hit || said.statusChange?.to === 'cancelled' || said.reason === 'ivCancelled') return out;
      // 扣法不一樣（ADR-0154：照片是體驗、app 那一段扣著額度，或反過來）→ 要改的一行，預設勾；已完成的鎖著只提醒。
      // 以前 EECP20 是另一門課、配不上；合成一門之後不比的話，那一段照舊扣額度、安安靜靜地「已經記了」
      const charged = chargeChangeOf(next, hit.visit, hit, ctx);
      if (charged) {
        Object.assign(out, {
          chargeChange: charged.change, chargeLocked: charged.locked,
          adoptCharge: recognized && charged.adoptable && !historyPartial(ctx, next.customerId) && !at.oldFamily && !unsure,
          // 寫之前比的那兩格：那一段她看到的時候扣著哪一筆、哪一種品項（`applyPhotoCharge()`）
          existing: { ...out.existing, entitlementId: hit.slot.entitlementId ?? null, ivProductId: hit.slot.ivProductId ?? null },
        });
      }
      // 放寬認的舊段不拿照片去改它的治療師／診間（同一個理由）
      if (at.oldFamily) return out;
      const diffs = aboveeDiffs(next, hit.visit, [hit], ctx);
      // 07：治療師／診間預設照 Abovee 改（推翻 ADR-0123 的「她按了才改」）—— 已完成的鎖著，不勾
      return diffs.diffs ? { ...out, ...diffs, adopt: recognized && !diffs.locked && !unsure, existing: { ...out.existing, ...diffs.existing } } : out;
    }
    // app 上這個時間有一段取消了（課程一樣或不一樣）：照新的一段走，**不預設打勾**（見 `crossCheck()`）。
    // 哪一種要講的那一句不一樣，所以記著課程一不一樣
    next.appCancelledHere = !at.live;
    next.appCancelledSame = !at.live && same.length > 0;
  }

  const course = next.course;
  // 照片上的分鐘交給 `slotFromPicks()`：只有約的時候選時長的課（二返60）會用到（ADR-0122）
  next.minutes = course?.durationMin ?? null;

  // 「要做什麼」那一排先按好哪一顆。**n返 與不算次數的課在挑額度之前就走自己的路**：`三返` 認出來的
  // 課程是二返那一門，照常去挑額度的話會預選二返那一筆、扣到健檢配的那一次（ADR-0063：n返 不是額度）
  let value = null;
  const courses = ctx.master?.courses ?? [];
  // 照片上是回訪、而這位走不了一般那一條（ADR-0169）：一顆都不替她按（以前預選 n返，那一排上卻沒有 n返 ——
  // 一顆都沒按著、組不出來、還先勾了），也不勾，那一列講一句（`newRowSay()`）
  const notMineHint = notMineHintFor(next, ctx);
  // 轉成我的客戶之後的二返（ADR-0172 第 6 題）：一次性那一次還欠一場時，那一排上有「二返（一次性那一次）」——
  // 身上沒有真的二返額度就按它；兩種都有就拿不準，不替她選（`bothSeconds`）
  const owesGuest = !next.guest && !notMineHint && Boolean(course?.courseId) && !course.nth
    && isFollowupCourse(course.courseId, courses)
    && owedGuestSeconds(next.customerId, ctx).some((o) => o.course.id === course.courseId);
  let bothSeconds = false;
  if (notMineHint) value = null;
  else if (course?.nth) value = NTH_PICK;
  // 一次性客人（ADR-0172 第 4 題）：課程照照片、不扣任何東西。**不走體驗那條路**（他本來就不扣）、不看預約來源。
  // 課程那一格認不出來就一顆都不按
  else if (next.guest) value = course?.courseId ? guestPick(course.courseId) : null;
  else if (owesGuest) {
    bothSeconds = entitlementChoices(next.customerId, course, ctx).length > 0;
    value = bothSeconds ? null : ONE_TIME_SECOND_PICK;
  }
  // Abovee 寫體驗（06）、或課程那一格寫 EECP20（分鐘＝體驗的時候排幾分，ADR-0154；預約來源寫正式課也一樣 ——
  // 她 10/5：「EECP20 就是 EECP 體驗」）：那門課的體驗，**不看身上有沒有額度**（她選的：「就算他身上有買那門課也不扣」）。
  // 健檢、二返沒有體驗 → 照下面挑額度，那一列多一句（`trialSay()`）
  else if (photoSaysTrial(next, courses)) value = giftPick(course.courseId);
  else {
    const choices = entitlementChoices(next.customerId, course, ctx);
    // 不算次數的課（ADR-0121）：身上還有那門課的額度就照舊扣；沒有剩的才不扣
    const left = choices.filter((c) => c.remaining > 0);
    const ent = obviousEntitlement(course?.uncounted ? left : choices, course);
    value = ent?.id ?? (course?.uncounted && !left.length ? giftPick(course.courseId) : null);
  }
  // 按好之後那幾排（器材、品項、接哪一次健檢）跟她自己按那一顆走同一支
  Object.assign(next, pickOption(next, value, ctx, items));
  // `pickOption()` 清掉那一句（她按了任何一顆就不講了）—— 讀照片那一下的放在它之後。已取消的那一列不講（不會去記它）
  next.notMineHint = notMineHint && !next.cancelled ? notMineHint : null;
  next.bothSeconds = bothSeconds && !next.cancelled;

  // 照照片上的狀態決定（03，`photoWantsChecked()`：過去的完成與失約勾、過去的待確認不勾、未來的完成與失約不勾、
  // 已取消不勾；那一張沒拍到那一欄照舊 ADR-0030 的「還沒到的勾」）；她自己選的人不自動勾（上面的 `recognized`）
  // 09：這一位的全部來訪讀不到 → 上面的預選是拿不完整的那一份算的，不替她勾（`partialSay()` 講出來）
  // 家人那一列連**來的那一位**的也要讀到全部：那一段可能先記在他自己身上（`ownSlotsOf()`）
  const partialHistory = historyPartial(ctx, next.customerId) || (Boolean(next.attendee) && historyPartial(ctx, next.who?.customer?.id ?? null));
  const checked = recognized && !next.cancelled && photoWantsChecked(next, ctx.today)
    && !next.appCancelledHere && !partialHistory && !notMineHint && !bothSeconds && !next.ivBeside && !next.freedBy && !next.stuckBy
    && !next.payerMaybe && !next.familyBeside && !looseCourse(course);
  return { ...next, kind: 'new', checked, partialHistory };
}

/**
 * 認不得人的已取消列（P8）：病歷號對到剛好一位（名字讀錯了，`numberOnly`），他同一天同一個時間同一門課那一段在 app 上還活著 → 講出來。
 * 以前已取消的認不得人一律不排進「要你看」（ADR-0116：沒有候選可以選），app 上那一段就照樣留著。
 */
function stillThereOf(item, ctx, others) {
  // 那一段是不是照片上別列的要看整張（同格重約的那一列）—— 沒給整張就先不講，`readAbovee()` 讀完每一列會再看一次
  if (!others || !item.cancelled || item.who?.how !== 'numberOnly' || item.who.candidates?.length !== 1 || !item.date || !item.startsAt || item.family) return null;
  const [who] = item.who.candidates;
  const at = existingAt(who.id, item.date, item.startsAt, ctx);
  const held = takenSlots(others, item.key);
  const [hit] = at?.live ? sameCourseHere(at, item.course).filter((x) => !ivDiffers(item.course, x.slot) && !held.has(keyOf(x))) : [];
  return hit ? { name: who.name, startsAt: hit.slot.startsAt, what: slotName(hit.slot, ctx.master ?? {}, 'short') } : null;
}

/**
 * 這一列的人是她自己選的（照片沒有指到這一位）。家人那一列照片指到的是被扣的那一位（`photoPickOf()`）——
 * 認不得被扣的那一位時，誰都不是照片指到的：不先勾。
 */
const pickedByHand = (item) => Boolean(item?.customerId) && photoPickOf(item) !== item.customerId;

/** 名字對上、照片上有號碼、app 那一位沒有（ADR-0160）—— 那一列還是認人那一次那一位時才算。 */
export const unverified = (item) => item?.who?.how === 'nameNoChart' && Boolean(item?.customerId)
  && item.who.customer?.id === item.customerId;

/** 這一列在「要做什麼」那一排按著哪一顆（`slotOptionsFor()` 那一排上的值）。 */
export function optionValueOf(item) {
  // 「健檢不是我排的」排在 n返 前面：帶標記的三返也有返數，但它不是 n返 那一顆（ADR-0169）
  if (item?.notMine) return NOT_MINE_PICK;
  if (item?.isNth) return NTH_PICK;
  // 一次性的段（ADR-0172）：轉成我的客戶之後還欠的那一場是那一顆、一次性客人是他按的那一門
  if (item?.guestSecond) return ONE_TIME_SECOND_PICK;
  if (item?.guestCourseId) return guestPick(item.guestCourseId);
  if (item?.giftCourseId) return giftPick(item.giftCourseId);
  return item?.entitlementId ?? null;
}

/**
 * 「要做什麼」那一排按了一顆（`slotOptionsFor()` 的值：額度 id、`NTH_PICK`、`giftPick()`）→
 * 這一列變成什麼（abovee-and-master/08）。翻譯時先按好的那一顆（`resolveItem()`）也走這一支 ——
 * 兩條路各寫一份的話，她自己按一次跟翻譯按好的那一列會長得不一樣。
 *
 * 接著那幾排照新的那一顆重設，照片上讀得到的先選好：
 * - 擇一池：照片上那一台在池子裡就選它，池子只有一台就選那一台
 * - 品項：**照片上寫的那一款優先**（營養點滴那一格直接寫品項名），沒寫才是額度上買的那一款
 * - 二返：接哪一次健檢只有一次按得下去才選（`onlyOpen()`）。**帶了 `items`（這一張照片上的每一列）就連同這一批一起看** ——
 *   讀照片那一下的預選（`linkBatchExams()`）看整批，她自己再按一次只看資料庫的話，同一列按一次就換一個答案（10/9 審查）
 * - n返：返數照照片（`三返` → 3），照片上不是 n返 就預選三返（她 10/5）；
 *   接哪一次健檢**不替她選**（壓表同一條：n返 是她特地要加的一場，替她決定會讓她漏看）
 * - 「健檢不是我排的」（`NOT_MINE_PICK`，ADR-0169）：返數照照片（`三返` → 3、`二返` → 2）；**照片上不是回訪就不預選**
 *   （日曆、壓表同一條：她自己按）—— 勾了交給 `slotFromPicks()` 擋「先選第幾返」，確認層照「還差一步」講出來。
 *   不扣、不接健檢：那幾格在 `base` 已經清掉。**讀照片那一下從來不按它**（`resolveItem()`）
 *
 * 時長（`minutes`）、診間、治療師、醫師是照片上的，不跟著這一排動。
 */
export function pickOption(item, value, ctx, items = null) {
  const base = {
    ...item,
    entitlementId: null, isNth: false, nth: null, giftCourseId: null, giftKind: null,
    equipmentId: null, followupForVisitId: null, noExam: false,
    // 換一顆就不是「健檢不是我排的」了；讀照片那一下那一句（`notMineHintFor()`）她按了任何一顆就不講
    notMine: false, notMineHint: null,
    // 一次性的那一顆（ADR-0172）也是換一顆就不是了；「兩種二返都有」那一句她按了任何一顆就不講
    guestCourseId: null, guestSecond: false, bothSeconds: false,
    ivProductId: item.course?.ivProductId ?? null,
  };
  if (value === NOT_MINE_PICK) return { ...base, notMine: true, nth: photoNthOf(item, ctx) };
  if (value === NTH_PICK) return { ...base, isNth: true, nth: item.course?.nth ?? MIN_NTH };
  const guestCourse = guestCourseIdOf(value);
  if (guestCourse) return guestRow(base, guestCourse, ctx, items);
  if (value === ONE_TIME_SECOND_PICK) {
    // 轉成我的客戶之後還欠的那一場（ADR-0172 第 6 題）：照片上那一門二返配得上就是它，不然第一門（幾乎都只有一門）
    const owed = owedGuestSeconds(item.customerId, ctx);
    const hit = owed.find((o) => o.course.id === item.course?.courseId) ?? owed[0] ?? null;
    return hit ? guestRow(base, hit.course.id, ctx, items, { guestSecond: true }) : base;
  }
  const courseId = giftCourseIdOf(value);
  if (courseId) return { ...base, ...giftRow(item, courseId, ctx) };

  const ent = liveEnts(ctx, item.customerId).find((e) => e.id === value) ?? null;
  if (!ent) return base;
  const wanted = item.course?.equipmentId;
  const row = {
    ...base,
    entitlementId: ent.id,
    // 照片上那一台在池子裡就選它，池子只有一台就選那一台（跟來訪編輯器換額度同一支）
    equipmentId: equipmentAfterSwitch(ent, wanted),
    ivProductId: item.course?.ivProductId ?? ent.ivProductId ?? null,
  };
  // 這一列換成剛選的樣子再問：它原本接著的那一次不可以把自己擋住
  const batch = items ? items.map((i) => (i.key === row.key ? row : i)) : null;
  return { ...row, followupForVisitId: onlyOpen(examChoices(row.customerId, ent, ctx, batch, row)) };
}

/** 照片上這一列是第幾返：`三返`～`十返` 照字、二返那門課是 2、別的課 `null`（不預選）。 */
function photoNthOf(item, ctx) {
  const course = item?.course;
  if (course?.nth) return course.nth;
  return course?.courseId && isFollowupCourse(course.courseId, ctx.master?.courses ?? []) ? 2 : null;
}

/**
 * 確認層「排多久」那一排按了一個數字（ADR-0122）。**按的是那門課的「體驗的時候排幾分」、這一列扣著那門課的額度 →
 * 換成那門課的體驗**（ADR-0154：EECP 按 20），跟壓表、來訪編輯器同一支 `trialFromMinutes()`；換過去走她自己按那一顆的
 * `pickOption()`（器材、診間、治療師照片上的照舊）。其餘只換分鐘。
 */
export function pickMinutes(item, minutes, ctx, items = null) {
  const value = optionValueOf(item);
  const ent = liveEnts(ctx, item.customerId).find((e) => e.id === value) ?? null;
  const course = ent ? (coursesForEntitlement(ent, ctx.master?.courses ?? [], ctx.master?.equipment ?? [])[0] ?? null) : null;
  const toTrial = trialFromMinutes({ value, course, minutes, courses: ctx.master?.courses ?? [] });
  return { ...(toTrial ? pickOption(item, toTrial.value, ctx, items) : item), minutes: Number(minutes) };
}

/**
 * 「送的／體驗」那一顆按下去，這一列多哪幾格（gift-and-trial 02）。
 *
 * - **體驗還是送的**：這一列原本就是送的／體驗就照舊（換一門送的課還是送的）；其餘是體驗（她：「四門都寫體驗」）
 * - **照片上那一台器材留著**，只要它屬於這門課（`equipmentChoicesFor()`：復能那三台）—— 以前這一條直接回 `base`，
 *   照片上寫的 INDIBA 被丟掉，確認層又只有擇一池才畫器材那一排，停在「先選上面那一台」、沒有東西可以按
 */
function giftRow(item, courseId, ctx) {
  const course = (ctx.master?.courses ?? []).find((c) => c.id === courseId) ?? null;
  const wanted = item.course?.equipmentId ?? null;
  const fits = Boolean(wanted) && equipmentChoicesFor(null, course, ctx.master?.equipment ?? []).some((e) => e.id === wanted);
  return {
    giftCourseId: courseId,
    giftKind: item.giftCourseId && GIFT_KINDS.includes(item.giftKind) ? item.giftKind : 'trial',
    equipmentId: fits ? wanted : null,
  };
}

/**
 * 一次性的那一顆按下去（ADR-0172）：這一列多哪幾格。`slotFromPicks({ oneTime: true, courseId })` 讀（`picksOf()`）。
 *
 * - 照片上那一台器材屬於這門課就留著（同 `giftRow()`）
 * - **二返**：接哪一次健檢只有一次按得下去才先選（`onlyOpen()`，同一般的二返），問的是他的一次性健檢（`guestExamChoices()`）；
 *   帶了 `items` 就連同這一批一起看
 *
 * @param {object} extra 轉成我的客戶之後還欠的那一場多一格 `guestSecond`
 */
function guestRow(base, courseId, ctx, items, extra = {}) {
  const courses = ctx.master?.courses ?? [];
  const course = courses.find((c) => c.id === courseId) ?? null;
  const wanted = base.course?.equipmentId ?? null;
  const fits = Boolean(wanted) && equipmentChoicesFor(null, course, ctx.master?.equipment ?? []).some((e) => e.id === wanted);
  const row = { ...base, guestCourseId: courseId, equipmentId: fits ? wanted : null, ...extra };
  if (!isFollowupCourse(courseId, courses)) return row;
  const batch = items ? items.map((i) => (i.key === row.key ? row : i)) : null;
  return { ...row, followupForVisitId: onlyOpen(guestExamChoices(row.customerId, courseId, ctx, batch, row)) };
}

/**
 * 抄字 → 一列一列的「要不要記、記成什麼」。
 *
 * @param {object[]} transcripts
 * @param {{customers, entitlementsBy, visitsBy, master: {courses, equipment, rooms, staff, ivProducts}, today}} ctx
 * @returns {{pairing: string, counts: object|null, items: object[]}}
 */
export function readAbovee(transcripts, ctx) {
  const { rows, pairing, counts: sizes } = mergeAboveePhotos(transcripts);
  const { rooms = [], staff = [] } = ctx.master ?? {};
  // 照片沒拍到「預約狀態」那一欄的列有幾列（01）：整張講一次（`statusColumnSay()`），不每一列各講
  const unseen = rows.filter((r) => !r.statusSeen).length;
  const noStatusColumn = !unseen ? null : unseen === rows.length ? 'all' : 'some';

  const bases = rows.map((row, i) => {
    const who = identifyCustomer({ name: row.name, chartNo: row.chartNo }, ctx.customers);
    // 先認課程、再認人：知道這一列要治療師還是醫師，才不會被另一種人的名字搶走（07）
    const course = courseFrom(row.course, ctx.master);
    const person = staffFrom(row.resource, staff, { role: staffRoleFor(course, ctx.master) });
    const base = {
      key: `a${i}`,
      row,
      photos: row.photos,
      date: aboveeDate(row.date),
      startsAt: aboveeStart(row.time),
      statusText: clean(row.status),
      ...photoStatusOf(row),
      who,
      // 家人用別人的額度（family-merge-round 03）：被扣的那一位、「誰來的」寫什麼。不是就 null
      family: familyOf(row, ctx.customers),
      course,
      roomId: roomFrom(row.room, row.resource, rooms)?.id ?? null,
      // 照片上寫了點滴8、沒寫哪一床（ADR-0155）：診間留空、那一列講一句（`nearSay()`）
      bedless: bedMissingIn(row.room, row.resource, rooms),
      therapistId: person?.role === THERAPIST_ROLE ? person.id : null,
      doctorId: person?.role === DOCTOR_ROLE ? person.id : null,
      // 服務資源那一格有沒有認出人。她選了人時，認不出來的那個寫法才記住（`aliasWrites()`）
      staffKnown: Boolean(person),
    };
    return base;
  });
  // 取消之後在同一格重約要整張一起看才知道（10）—— 先認完每一列是誰、做什麼，才分種類
  const first = bases.map((base) => {
    const rebooked = rebookedHere(base, bases);
    return resolveItem(
      { ...base, rebookedFor: rebooked ? ownerOf(base) : null, rebookedIvs: rebooked?.ivs ?? null },
      ownerOf(base),
      ctx,
    );
  });
  // 兩位家人對到同一段：一段只給一位（`splitFamilyRows()`）。
  // 家人那一列找不到有「誰來的」的那一段時，再看誰來的空著的舊段（8/27 那種）—— 要等每一列都認完，才知道哪幾段是別列的
  // 一段點滴只給一列換品項；同一個時間的第二門課要看別列認走了哪幾段（都是整張看過才知道的，排在合併扣課之前）
  const known = splitIvRows(withOldFamilySlots(splitFamilyRows(first, ctx), ctx), ctx);
  const items = known.map((i) => ((i.kind === 'mismatch' && i.reason === 'course') || (i.kind === 'new' && i.cancelled && !i.course)
    || (i.kind === 'unknown' && i.cancelled)
    ? resolveItem(i, i.customerId, ctx, null, { others: known }) : i));
  // 重約那一列沒有認走的那一段，取消那一列拿回來比（`backToCancelled()`）—— 要等 `yieldIv()` 判完才知道
  const settled = backToCancelled(yieldIv(items, ctx), ctx);

  // 照片上有沒有「合併扣課」那一欄（拍兩張時，有一張有就算）
  const hasColumn = (transcripts ?? []).some((t) => (t?.columns ?? []).some((c) => ABOVEE_KEYS[clean(c)] === 'merged'));
  // 整張一起看才知道的事，照這個順序：合併扣課的後一半（要趕在 `mergeRows()` 把它標成找不到另一半之前）→
  // 合併扣課 → 沒有時間的舊段（一對先合成一列，才對得到那一段舊的）→ 搬了時間 → 看起來是同一段 →
  // 二返接哪一次健檢 → 二返照片寫完成、接的那一次還沒做完（要知道接哪一次，排在最後）
  // 改期要知道這張照片看得到哪一段時間（跟「app 有、這次照片上沒有」同一支，05）
  const together = (list) => {
    const paired = claimTimeless(mergeRows(claimHalves(list, ctx, { hasColumn }), ctx, { hasColumn }), ctx);
    return flagMoved(paired, ctx, photoBounds(transcripts, paired));
  };
  const once = together(settled);
  // 別列改期搬走、那一格空出來給這一列的（`freeByMove()`）：當成新的**整串重跑一次** —— 那一列可能是合併扣課的一半、
  // 可能對得到沒有時間的舊段，跳過那幾步就多記一段
  const freed = freeByMove(once, ctx);
  const moved = freed.size ? together(settled.map((i) => (freed.has(i.key) ? freed.get(i.key) : i))) : once;
  const linked = linkBatchExams(flagRepeats(moved), ctx);
  // 二返簽不簽得成已完成：既有的那幾段先（要改的 → 對不上），新的那幾列看「記完之後」的健檢；
  // 改期的那一天最後驗一次（撞到別人、二返簽不成 → 不先勾）
  return {
    pairing, counts: sizes, noStatusColumn, items: checkMoves(flagCloseBlocks(gateStatusChanges(linked, ctx), ctx), ctx),
  };
}

/**
 * 一列的預約狀態那三格（01）：`photoStatus`（app 的哪一種；**那一張沒拍到那一欄是 `null`**）、
 * `statusUnread`（拍到了、但那一格空的或認不出來）、`cancelled`（＝照片上已取消；失約不算取消）。
 */
function photoStatusOf(row) {
  if (!row.statusSeen) return { photoStatus: null, statusUnread: false, cancelled: false, statusConflict: null };
  const { status, unread } = statusFromAbovee(row.status);
  // 兩張寫的不一樣（`joinPages()`）：`photoStatus` 照先傳的那一張（畫面印得出來），但拿不準 —— 不寫、不改（04）
  return { photoStatus: status, statusUnread: unread, cancelled: status === 'cancelled', statusConflict: row.statusConflict ?? null };
}

// ---------- 二返接哪一次健檢：整張一起看（ADR-0145）----------

/**
 * 二返那幾列「接哪一次健檢」**連同這一張照片上勾著的健檢一起看**（`examChoices(…, items)`）。後處理的最後一步 ——
 * 前面幾步會改哪幾列是新的、勾不勾，而這一步要知道這一批有哪幾次健檢。
 *
 * - 剛好一次接得上 → 先選好（她回的第 3 題：照舊「剛好一顆按得下去才選」，`onlyOpen()`）；兩次以上就不選
 *   （`resolveItem()` 那時候只看得到資料庫裡的，那一份要重算）
 * - **一列一列接**：前面那一列先選好的那一次，後面那一列看得到它被約走了 —— 各看各的話，一次健檢、兩列二返會各選同一次、
 *   存的時候互相擋住（一次健檢只接一場）
 * - **一次接得上的健檢都沒有**（沒有排著或做完的，系統裡、照片上都沒有）→ 不預設打勾、`noExam`（`newRowSay()` 講「先去約健檢」）
 *
 * n返 不在這裡：它本來就不替她選（`pickOption()`）。
 */
function linkBatchExams(items, ctx, keys = null) {
  // 一次性的二返（ADR-0172）也在這一圈：接他的一次性健檢（`guestExamChoices()`）；一次都接不上 → 不勾、指她去「健檢不是我排的」
  //（`guestHint()`，`newRowSay()` 講）—— 一次性的二返沒接健檢存不下去，「先去約健檢、先記也可以」那一句（`noExam`）不對。
  // `keys`：只動這幾列（`recordGuestOnPhoto()`：剛建好名字卡的那幾列；別列她可能已經選過了）
  const linkable = (i) => (!keys || keys.has(i.key)) && Boolean(secondEntOf(i, ctx) || guestSecondOf(i, ctx));
  if (!items.some(linkable)) return items;
  const out = items.map((i) => (linkable(i) ? { ...i, followupForVisitId: null } : i));
  out.forEach((i, at) => {
    if (!linkable(i)) return;
    const ent = secondEntOf(i, ctx);
    const choices = ent ? examChoices(i.customerId, ent, ctx, out, i) : guestExamChoices(i.customerId, guestSecondOf(i, ctx), ctx, out, i);
    const open = choices.some((c) => PICKABLE_EXAM.has(c.status));
    if (ent) out[at] = open ? { ...i, followupForVisitId: onlyOpen(choices) } : { ...i, noExam: true, checked: false };
    else out[at] = open ? { ...i, followupForVisitId: onlyOpen(choices), notMineHint: null } : { ...i, notMineHint: guestHint(2, ctx), checked: false };
  });
  return out;
}

/**
 * 照片寫課程完成、會記成已完成的新的二返／n返，哪幾列接的那一次健檢還沒做完（03，ADR-0145 的閘門 `cannotClose()`）。
 * **當成每一列都勾著、整批組一次**（`planAbovee()` 的第二圈）：同一張照片上還沒存的健檢要算進去 ——
 * 只看資料庫的話找不到那一次健檢 → 不擋 → 二返記成已完成而健檢還是待確認。
 * 擋的依據只有健檢那幾段，二返彼此不影響，所以一起當成勾著算不會互相干擾。
 *
 * @returns {Map<string, {examVisitId: string, examDate: string, status: string|null}>} 列的 key → 為什麼
 */
function closeBlockedKeys(items, ctx) {
  const wanted = new Set(items.filter((i) => i.kind === 'new' && i.customerId && (i.isNth || secondEntOf(i, ctx) || guestSecondOf(i, ctx))
    && photoSlotStatus(i, ctx.today) === 'done').map((i) => i.key));
  if (!wanted.size) return new Map();
  const { groups } = planAbovee(items.map((i) => (wanted.has(i.key) && !i.checked ? { ...i, checked: true } : i)), ctx);
  return new Map(groups.flatMap((g) => Object.entries(g.blocked ?? {})).filter(([key]) => wanted.has(key)));
}

/**
 * 讀照片那一下（`readAbovee()` 的最後一步）：簽不成已完成的那幾列**不預設打勾**、記著為什麼（`closeBlock`，
 * `photoRowSays()` 講 `closeBlockSay()` 那一句）。勾了照樣記得進去，記成待確認（`planAbovee()`）。
 */
function flagCloseBlocks(items, ctx) {
  const blocked = closeBlockedKeys(items, ctx);
  // 只管新的列：既有那一段的（04，`gateStatusChanges()`）是對不上的理由，不在這裡清
  return items.map((i) => {
    if (i.kind !== 'new') return i;
    if (blocked.has(i.key)) return { ...i, closeBlock: blocked.get(i.key), checked: false };
    return i.closeBlock ? { ...i, closeBlock: null } : i;
  });
}

/**
 * 她勾起／拿掉一列之後重算「二返簽不成已完成」那一個記號（`closeBlock`）—— **只動記號**，勾不勾是她的
 *（同 `refreshNoExam()`）。拿掉照片上那一次健檢的勾，二返那一列的那一句要跟著出來。
 */
export function refreshCloseBlocks(items, ctx) {
  const blocked = closeBlockedKeys(items, ctx);
  return items.map((i) => {
    if (i.kind !== 'new') return i;
    const why = blocked.get(i.key) ?? null;
    return (why === null && !i.closeBlock) ? i : { ...i, closeBlock: why };
  });
}

/** 這一列是新的一場二返嗎：回它扣的那一筆二返額度（不是就 null）。 */
function secondEntOf(item, ctx) {
  if (item?.kind !== 'new' || item.isNth || !item.customerId) return null;
  return liveEnts(ctx, item.customerId).find((e) => e.id === item.entitlementId && e.followupForEntitlementId) ?? null;
}

/** 這一列是新的一場**一次性的**二返嗎（ADR-0172）：回它的二返課程（不是就 null）。n返、「健檢不是我排的」不算。 */
function guestSecondOf(item, ctx) {
  if (item?.kind !== 'new' || item.isNth || item.notMine || !item.customerId || !item.guestCourseId) return null;
  return isFollowupCourse(item.guestCourseId, ctx.master?.courses ?? []) ? item.guestCourseId : null;
}

/**
 * 她在畫面上勾起／拿掉一列之後，重算「一次接得上的健檢都沒有」那一個旗標（`noExam`）—— **只動旗標**，
 * 勾不勾、接哪一次照舊是她的（讀照片那一下的預設才由 `linkBatchExams()` 決定）。勾起照片上那一次健檢之後，
 * 二返那一列「先去約健檢」那一句要跟著收掉；接好了的也收掉。
 */
export function refreshNoExam(items, ctx) {
  return items.map((i) => {
    // 一次性的二返（ADR-0172）：那一句是 `notMineHint`（`guestHint()`），同樣只動那一格
    const guestCourse = guestSecondOf(i, ctx);
    if (guestCourse) {
      const none = !i.followupForVisitId
        && !guestExamChoices(i.customerId, guestCourse, ctx, items).some((c) => PICKABLE_EXAM.has(c.status));
      return none === Boolean(i.notMineHint) ? i : { ...i, notMineHint: none ? guestHint(2, ctx) : null };
    }
    const ent = secondEntOf(i, ctx);
    const none = Boolean(ent) && !i.followupForVisitId
      && !examChoices(i.customerId, ent, ctx, items).some((c) => PICKABLE_EXAM.has(c.status));
    return none === Boolean(i.noExam) ? i : { ...i, noExam: none };
  });
}

/**
 * 「記成一次性客人」建好名字卡之後（ADR-0172 第 4 題，她按了才建）：照片上**認不得、app 裡沒有這個名字**的那幾列重認一次 ——
 * 認出的是剛建好的這一位就照「換一位」那一圈重算（`resolveItem()`；認人認出的是他，所以照照片勾不勾），同一個名字的別列跟著認得。
 * 她按的那一列（`key`）名字改過、認不出來的話照樣算是他（她選的人：不自動勾）。別人的列一列都不動。
 * 二返那幾列接他的一次性健檢只看這幾列（`linkBatchExams()` 的 `keys`），連同這一張照片上他的健檢。
 *
 * `ctx.customers`、`ctx.visitsBy`、`ctx.entitlementsBy` 要已經有這一位。
 *
 * @param {object[]} items
 * @param {{id: string}} customer 剛建好的名字卡
 * @param {object} ctx
 * @param {{key?: string|null}} [o] 按「記成一次性客人」的那一列
 */
export function recordGuestOnPhoto(items, customer, ctx, { key = null } = {}) {
  if (!customer?.id) return items;
  const out = [...items];
  const keys = new Set();
  out.forEach((item, at) => {
    if (item.kind !== 'unknown' || item.customerId || item.who?.how !== 'none') return;
    const who = identifyCustomer({ name: item.row?.name, chartNo: item.row?.chartNo }, ctx.customers);
    const mine = who.customer?.id === customer.id;
    if (!mine && item.key !== key) return;
    out[at] = resolveItem(mine ? { ...item, who } : item, customer.id, ctx, out);
    keys.add(item.key);
  });
  return keys.size ? linkBatchExams(out, ctx, keys) : out;
}

// ---------- 「已經記了」的另外兩種形狀（prelaunch-fixes/11）----------
//
// `existingAt()` 只認「同一天、同一個開始時間」。app 上存的形狀跟照片上不一樣的那兩種，再拍一次會被當成新的：
//
// - **合併扣課**：app 上是一段（10:30–11:30、記一句「合併扣課：IN 30＋SIS 30」），照片上是兩列。第一列對到那一段，
//   第二列（11:00）找不到同一個開始時間的；`mergeRows()` 又只在「新的」裡找另一半 —— 於是它變成「要你看：
//   照片上找不到另一半，確定是單獨一段再勾」，沒有那一欄的照片更糟：普通的新的一段、預設打勾
// - **合併檔匯進來的舊段沒有開始時間**（行事曆上沒寫的那幾段）：比不到，抬頭寫「新的 1 段」，看起來像 app 漏記了

/** 這一列變成「已經記了」（或對不上）：它不是新的一段了，翻譯時先按好的那幾顆一起拿掉。 */
const asRecorded = (item, existing, extra = {}) => ({
  ...item,
  entitlementId: null, equipmentId: null, ivProductId: null, followupForVisitId: null,
  isNth: false, nth: null, giftCourseId: null, giftKind: null, minutes: null, notMine: false, notMineHint: null,
  guestCourseId: null, guestSecond: false, bothSeconds: false,
  mergeOrphan: false, mergeGuess: null, mergeSplit: false, halfGuess: false,
  movedFrom: null, appCancelledHere: false, appCancelledSame: false, partialHistory: false, noExam: false, oldFamily: false,
  closeBlock: null, statusChange: null, adoptStatus: false, halfTexts: null, move: null, adoptMove: false, moveWarnings: null,
  chargeChange: null, adoptCharge: false, chargeLocked: false, ivBeside: null, freedBy: null, stuckBy: null, reason: null, appStatus: null,
  ownSlot: null, payerMaybe: null, familyBeside: null, stillThere: null, comerUnsure: null,
  kind: 'recorded', checked: false, existing, ...extra,
});

/** 一列對到的 app 上那一段（同一個開始時間、同一門課、還活著）。 */
function appSlotOf(item, ctx) {
  const visit = (ctx.visitsBy?.[item.customerId] ?? []).find((v) => v?.id === item.existing?.visitId);
  // 認領的就是那一段（family-merge-round 03：同一個時間同一門課兩段 —— 太太本人與先生那一段 —— 照時間找會找到另一段）
  const claimed = Number.isInteger(item.existing?.slotIndex) ? visit?.slots?.[item.existing.slotIndex] : null;
  if (claimed && isLiveSlot(claimed) && claimed.startsAt === item.startsAt && claimed.courseId === item.course?.courseId) return claimed;
  return (visit?.slots ?? []).find((s) => isLiveSlot(s) && s.startsAt === item.startsAt
    && s.courseId === item.course?.courseId) ?? null;
}

const covers = (slot, from, to) => Boolean(slot?.startsAt && slot?.endsAt)
  && toMinutes(slot.startsAt) <= toMinutes(from) && toMinutes(slot.endsAt) >= toMinutes(to);

/** app 那一段扣的那一筆額度，每次的分鐘＝照片兩列加起來（`rowMinutes()`）—— 沒勾的後一半要這樣才算合併扣課的一半。 */
function slotFitsPair(slot, a, b, ctx) {
  const [ma, mb] = [rowMinutes(a), rowMinutes(b)];
  if (!slot?.entitlementId || !ma || !mb) return false;
  const ent = liveEnts(ctx, a.customerId).find((e) => e.id === slot.entitlementId);
  return Number(ent?.durationMin) === ma + mb;
}

/**
 * 合併扣課的後一半：前一列對到 app 上的一段、同一位同一天、時間接得上（前一列的結束＝這一列的開始）、同一門課，
 * 而且 **app 上那一段的時間蓋得住這一半**（開始到結束包住它）→ 這一列也是「已經記了」。
 *
 * - 少了「蓋得住」那一條：app 上真的只記了前一半（30 分的一段）時，後一半會被吞掉
 * - 照片上**有**「合併扣課」那一欄時另外要求這一列勾了；**沒有**那一欄時上面那幾條就夠
 * - 前一列**對到 app 上那一段還活著的都算**：已經記了、照片要改它的狀態（04）、狀態只提醒的對不上（那一段在，只是狀態講不一樣 ——
 *   那一句前一列講了，這一列不再喊一次）。**新的種類或理由沒算進來的話，後一半變成新的一段、預設打勾 → 多扣一次**；
 *   課程不一樣的對不上不算（那不是同一段，`existing` 上也沒有 `slotIndex`）
 * - 後一半寫已取消也認領（04：兩列都寫已取消 → 那一段改成已取消，後一半不可以變成一段新的已取消）
 * - **兩列的預約狀態不一樣 → 前一列不改、只提醒**（`halvesDiffer`）：照片兩列、app 一段，改成哪一個都是猜的
 * - 這一列**不給「改成 Abovee 的」**：那一段的治療師／診間由前一列比（`aboveeDiffs()`），兩列各比一次會指到同一段兩次
 */
function claimHalves(items, ctx, { hasColumn = false } = {}) {
  const held = items.filter((a) => Number.isInteger(a.existing?.slotIndex) && a.course && a.startsAt
    && (a.kind === 'recorded' || a.kind === 'mismatch'));
  if (!held.length) return items;
  const firstOf = new Map();
  const guessed = new Set();
  for (const b of items) {
    if (b.kind !== 'new' || !b.customerId || !b.date || !b.startsAt || !b.course) continue;
    // 做到幾點照 `rowEnd()`：Abovee 多排 15 分（13:30–14:15 的「IN 30」）時，app 13:00–14:00 那一段照樣蓋得住它
    const end = rowEnd(b);
    if (!end) continue;
    const marked = !hasColumn || mergedMark(b.row?.merged);
    const first = held.find((a) => a.customerId === b.customerId && a.date === b.date && sameWho(a, b)
      && aboveeEnd(a.row?.time) === b.startsAt && a.course.courseId === b.course.courseId
      && covers(appSlotOf(a, ctx), b.startsAt, end)
      // 有那一欄、這一列沒勾（family-merge-round 05）：app 那一段扣的那一筆每次的分鐘＝兩列加起來才認領（照分鐘、講一句）
      && (marked || slotFitsPair(appSlotOf(a, ctx), a, b, ctx)));
    if (!first) continue;
    firstOf.set(b.key, first);
    if (!marked) guessed.add(b.key);
  }
  if (!firstOf.size) return items;
  // 前一列 → 後一列的原字（兩列的狀態不一樣時前一列要講）
  const differ = new Map([...firstOf].filter(([key, a]) => statusesDiffer(a, items.find((b) => b.key === key)))
    .map(([key, a]) => [a.key, [a.statusText, items.find((b) => b.key === key).statusText]]));
  return items.map((x) => {
    const first = firstOf.get(x.key);
    if (first) {
      return asRecorded(x, { visitId: first.existing.visitId, date: first.existing.date },
        { halfOf: first.startsAt, halfGuess: guessed.has(x.key) });
    }
    if (!differ.has(x.key) || x.kind === 'mismatch') return x;
    return {
      ...x, kind: 'mismatch', reason: 'halvesDiffer', appStatus: x.existing.status ?? null,
      statusChange: null, adoptStatus: false, halfTexts: differ.get(x.key),
    };
  });
}

/** 合併扣課那一對兩列的預約狀態一不一樣（拿不準的也算不一樣：讀不出來、兩張照片不一樣）。 */
const statusesDiffer = (a, b) => (a?.photoStatus ?? null) !== (b?.photoStatus ?? null)
  || Boolean(a?.statusUnread) !== Boolean(b?.statusUnread) || Boolean(a?.statusConflict || b?.statusConflict);

/**
 * 沒有開始時間的舊段：找不到同一個開始時間時，再找「那一天、同一位、同一門課、**沒有開始時間**、還算數」的段。
 *
 * - **先讓沒取消的列認領**，Abovee 上已取消的列只認剩下的、**還開著的**那一段 —— 不然拿取消的那一列去對，
 *   會喊「Abovee 上取消了，app 上還是已完成」，而真的那一列反而變成新的（同一天取消一段、另一段做完了）
 * - **一段舊的只蓋一列**：同一天同一門課真的做了兩次時，第二列照舊是新的。所以要整張一起看（跟 `flagMoved()` 同一層）
 * - 「同一門課」比的是認出來的課程（`sameCourse()`）：擇一池那一列是器材推出來的課程，舊段上有記器材就要同一台，
 *   沒記（匯入的常常沒有）就只比課程
 * - 預約狀態照樣對一次（`crossCheck()`），但**只提醒、不改**（04，spec「我自己定」）：照時間找不到它，照位置找又拿不準是哪一段 ——
 *   照片要改它的話是對不上（`timeless`），去日曆改
 * - **不給「改成 Abovee 的」**：`adoptAbovee()` 靠開始時間找那一段，這一段沒有；匯入的舊段本來就沒有治療師與診間（ADR-0011）
 */
function claimTimeless(items, ctx) {
  const taken = new Set();
  const claim = (item, { openOnly = false, differs = false } = {}) => {
    if (!item.customerId || !item.date || !item.course) return null;
    const days = (ctx.visitsBy?.[item.customerId] ?? [])
      .filter((visit) => visit && !visit.deletedAt && visit.date === item.date && isActive(visit));
    for (const visit of days) {
      // 本人那一列只認誰來的空著的；家人那一列兩種都認（匯入的舊段本來就沒有誰來的，family-merge-round 03）
      const index = (visit.slots ?? []).findIndex((s, i) => isLiveSlot(s) && !s.startsAt && !taken.has(`${visit.id}:${i}`)
        && (Boolean(item.attendee) || !attendeeOf(s))
        // 寫著別位家人的那一段不認（ADR-0187）
        && (!attendeeOf(s) || sameAttendee(s, item, ctx))
        && (!openOnly || isOpenStatus(slotStatus(visit, s)))
        && ivDiffers(item.course, s) === differs
        && sameCourse({ courseId: s.courseId, equipmentId: s.equipmentId, nth: nthOf(s) }, item.course));
      if (index < 0) continue;
      taken.add(`${visit.id}:${index}`);
      const hit = { slot: visit.slots[index], index, status: slotStatus(visit, visit.slots[index]) };
      if (differs) {
        return asRecorded(item, { visitId: visit.id, date: visit.date },
          { kind: 'mismatch', reason: 'timelessIv', appStatus: hit.status, timeless: true });
      }
      const verdict = crossCheck(item, { live: true, slots: [hit] }, [hit], ctx.today);
      const said = verdict.statusChange
        ? { kind: 'mismatch', reason: 'timeless', appStatus: hit.status }
        : { kind: verdict.kind, reason: verdict.reason ?? null, appStatus: verdict.appStatus ?? null };
      return asRecorded(item, { visitId: visit.id, date: visit.date }, { ...said, timeless: true });
    }
    return null;
  };
  // 本人那幾列先認、家人那幾列認剩下的（不然先生那一列先搶走太太自己那一段舊的）—— 都沒有家人那一列時跟以前一樣。
  // **整張先配品項一樣的（或有一邊沒寫），都配完才配品項不一樣的** —— 認了要講（`timelessIv`，abovee-mail-replay/01）；
  // 已取消的列不配品項不一樣的（那不是這一段）
  const open = (item, family) => item.kind === 'new' && !item.cancelled && Boolean(item.attendee) === family;
  let out = items.map((item) => (open(item, false) ? claim(item) ?? item : item));
  out = out.map((item) => (open(item, true) ? claim(item) ?? item : item));
  out = out.map((item) => (item.kind === 'new' && item.cancelled ? claim(item, { openOnly: true }) ?? item : item));
  out = out.map((item) => (open(item, false) ? claim(item, { differs: true }) ?? item : item));
  return out.map((item) => (open(item, true) ? claim(item, { differs: true }) ?? item : item));
}

/**
 * 「已經記了」那一列點開之後那一句：是哪一種已經記了。句子在 domain（同 `mismatchSay()`、`newRowSay()`）。
 */
export function recordedSay(item) {
  const said = recordedBaseSay(item);
  return said && item.chargeChange ? `${said}${chargeSay(item)}` : said;
}

/** 扣法跟 Abovee 不一樣的那一句（ADR-0154）。改得了的照 Abovee 改；已完成的鎖著，講去哪裡改。 */
function chargeSay(item) {
  const c = item.chargeChange;
  if (c.to === 'iv') {
    if (item.chargeLocked) return `點滴品項跟 Abovee 不一樣（app 是「${c.ivWas}」、Abovee 是「${c.ivName}」）—— 已完成的鎖著，要改去日曆點這一段（先解鎖）。`;
    if (c.stuck) return `點滴品項跟 Abovee 不一樣（app 是「${c.ivWas}」、Abovee 是「${c.ivName}」）—— 身上挑不出「${c.ivName}」要扣哪一筆，要改去日曆點這一段選。`;
    return `點滴品項跟 Abovee 不一樣 —— 照 Abovee 從「${c.ivWas}」改成「${c.ivName}」。`;
  }
  const what = c.to === 'trial' ? '體驗、不扣次數' : '扣額度';
  if (item.chargeLocked) return `扣法跟 Abovee 不一樣（Abovee 上是${c.to === 'trial' ? '體驗' : '正式課'}）—— 已完成的鎖著，要改去日曆點這一段（先解鎖）。`;
  if (c.to === 'counted' && !c.entitlementId) return 'Abovee 上是正式課、app 記成體驗 —— 身上挑不出要扣哪一筆，要扣去日曆點這一段選。';
  return `扣法跟 Abovee 不一樣 —— 照 Abovee 改成${what}。`;
}

function recordedBaseSay(item) {
  if (item?.kind !== 'recorded') return '';
  if (item.halfOf && item.halfGuess) {
    return `Abovee 沒勾合併扣課，可是 app 上 ${item.halfOf} 那一段扣的額度剛好是兩列加起來的分鐘 —— 當成合併扣課的後一半，不用再記。`;
  }
  if (item.halfOf) return `這是合併扣課的後一半 —— app 上 ${item.halfOf} 那一段已經包著它，不用再記。`;
  if (item.statusChange) {
    return `這一段 app 裡已經有了（「${shortStatus(item.statusChange.from)}」）—— 照 Abovee 改成「${shortStatus(item.statusChange.to)}」。`;
  }
  if (item.move) {
    const to = item.move.status === INITIAL_STATUS ? '' : `、記成「${shortStatus(item.move.status)}」`;
    const said = `app 上 ${item.existing.startsAt} 那一段 ${item.movedFrom?.name ?? ''}，Abovee 上改到 ${item.move.slot.startsAt}`
      + ` —— 照 Abovee 改期（${item.existing.startsAt} 那一段取消、${item.move.slot.startsAt} 接上${to}）。`;
    // 讀完整張才知道的那兩種不先勾（`checkMoves()`）：講出來
    const why = item.closeBlock ? closeBlockSay(item.closeBlock) : (item.moveWarnings ?? [])[0];
    return why ? `${said}${why} —— 確定再勾。` : said;
  }
  if (item.cancelled) return '兩邊都是取消的，不用記。';
  if (item.timeless) return 'app 上這一天已經有這一段了（匯入的舊資料，沒有時間），不用再記。';
  // 家人那一列認的是誰來的空著的舊段（8/27 那種，family-merge-round 03）
  if (item.oldFamily) return 'app 上這一段已經記在這一位身上了，不用再記（那一段沒寫誰來的，要的話去日曆那一段補）。';
  // 照片上那一格讀不出來：不比、不改（`crossCheck()`），但要講（spec 01）—— 不然她以為狀態對過了
  if (item.statusUnread) return `這一段 app 裡已經有了，不用再記。${photoStatusSay(item, null)} —— 狀態沒有拿來比。`;
  return '這一段 app 裡已經有了，不用再記。';
}

// ---------- 同一格的兩列：重約、看起來是同一段（prelaunch-fixes/10）----------

/** 兩列認出來的是不是同一種東西：同一門課、同一台（有一邊沒寫器材就不比器材）、同一個返數。 */
const sameCourse = (a, b) => Boolean(a && b) && a.courseId === b.courseId
  && (!a.equipmentId || !b.equipmentId || a.equipmentId === b.equipmentId)
  && (a.nth ?? null) === (b.nth ?? null);

/**
 * 這一列是取消的，而照片上**同一位、同一天、同一個開始時間、同一門課另有一列沒取消** ＝ 取消之後在同一格重約。
 * 353 筆裡真的有。兩列都留；`resolveItem()` 看到就不拿取消的那一列去跟 app 上活著的那一段比。
 * 重約的是別的課不算（那是兩件事：一段取消了、同一格另外排了別的）。
 * 重約成**別的點滴品項**也算（同一門課）—— 重約那一列自己會去換品項（`chargeChangeOf()`），取消的這一列再拿去比就是兩列改同一段。
 *
 * @returns {{ivs: string[]|null}|null}
 */
function rebookedHere(base, bases) {
  const who = ownerOf(base);
  if (!base.cancelled || !who || !base.date || !base.startsAt) return false;
  // 家人那一列與本人那一列不是同一段（family-merge-round 03）
  const hits = bases.filter((o) => o !== base && !o.cancelled && ownerOf(o) === who && Boolean(o.family) === Boolean(base.family)
    && !otherComer(o, base)
    && o.date === base.date && o.startsAt === base.startsAt && sameCourse(o.course, base.course));
  if (!hits.length) return null;
  // 重約的每一列都是別的品項 → 記著是哪幾種（`resolveItem()` 看 app 上是不是本來就各有一段）；有一列品項一樣或沒寫 → 不記
  const ivs = hits.map((o) => o.course?.ivProductId ?? null);
  return { ivs: base.course?.ivProductId && ivs.every((iv) => iv && iv !== base.course.ivProductId) ? ivs : null };
}

/** 讀照片那一下這一列記在誰身上：家人那一列是被扣的那一位（認不得就照名字認的那一位，不先勾 —— `pickedByHand()`），其餘照名字＋病歷號。 */
const ownerOf = (base) => base.family?.payerId ?? base.who?.customer?.id ?? null;

/**
 * 兩位家人的列對到 app 上同一段 → 一段只給一位（`apartFor()`，判斷只寫在那裡）。讓的那一列改認別段時可能又跟第三位撞到，
 * 所以看到沒有人撞為止；讓過的段只會多、不會少，走得完。
 */
function splitFamilyRows(items, ctx) {
  // 認到的那一段看不出是不是他、他自己名下同一個時間真的有 → 先放掉（`payerChanged`）：不先放的話，別位會以為那一段是他的、多記一段
  let list = items.map((i) => (i.comerUnsure && ownSlotsOf(i, ctx, items).here ? resolveItem(i, i.customerId, ctx, null, { others: items }) : i));
  for (let left = items.length ** 2; left > 0; left -= 1) {
    const clash = list.find((a) => a.attendee && Number.isInteger(a.existing?.slotIndex) && a.reason !== 'payerChanged' && a.reason !== 'ivCancelled'
      && (apartFor(a, a.customerId, ctx, list)?.keys ?? []).includes(`${a.existing.visitId}:${a.existing.slotIndex}`));
    if (!clash) return list;
    const again = resolveItem(clash, clash.customerId, ctx, null, { others: list });
    list = list.map((i) => (i === clash ? again : i));
  }
  return list;
}

/**
 * 家人那一列（`attendee` 有字）讀完還是新的：拿整張別列認領過的那一份再認一次，誰來的空著的舊段也算（`existingAt()` 的 `spare`）。
 * 一列認了一段就加進去，兩列家人不會搶同一段。不是家人的列一個字都不動。
 * 來的那一位自己名下有沒有那一段（`ownSlotsOf()`）也在這裡看 —— 一樣要等別列都認完，才知道哪幾段是別列的。
 * 認了一段、卻看不出是不是同一位的（`comerUnsure`）也再看一次：他自己名下真的有，那一段就不是他的（ADR-0187）。
 */
function withOldFamilySlots(items, ctx) {
  const lookAgain = (i) => Boolean(i.attendee) && (i.kind === 'new' || Boolean(i.comerUnsure));
  if (!items.some(lookAgain)) return items;
  const taken = takenSlots(items, null);
  const look = (item) => {
    const again = resolveItem(item, item.customerId, ctx, null, { taken, others: items });
    if (Number.isInteger(again.existing?.slotIndex)) taken.add(`${again.existing.visitId}:${again.existing.slotIndex}`);
    return again;
  };
  // 沒取消的先認舊段（同 `claimTimeless()`）：先生已取消、兒子還在，空著的那一段是兒子的
  const open = items.map((item) => (lookAgain(item) && !item.cancelled ? look(item) : item));
  return open.map((item) => (lookAgain(item) && item.cancelled ? look(item) : item));
}

/**
 * 一段 app 上的點滴**只給一列換品項**（abovee-mail-replay/01）：照片同一個時間兩列點滴、app 上只有一段時，
 * 品項一樣的那一列認它，另一列是**新的一段** —— 單列判不出來，照判就是把腸道那一段改成護肝、少一段。
 * 每一列都認完再拿整張看一次（`resolveItem()` 的 `others`，判斷只寫在那裡；「換一位」走同一條）。
 */
function splitIvRows(items, ctx) {
  return items.map((item) => (item.chargeChange?.ivProductId ? resolveItem(item, item.customerId, ctx, null, { others: items }) : item));
}

/**
 * **改時間先配同一種點滴，配不到的才當成換品項**（審查 12/1）：app 10:30 腸道＋12:00 護肝、Abovee 改成 09:00 腸道＋10:30 護肝 ——
 * 10:30 那一列只看自己的話是「腸道換成護肝」，其實是兩段都往前改。這一列的品項 app 上別的時間還有一段沒人認、
 * 或它要換掉的那一段，照片上別的時間另有一列是同一種 → 不當換品項，退回「做的不一樣」交給 `flagMoved()`／`freeByMove()`：
 * 拿得準就是改期，拿不準就講。
 */
function yieldIv(items, ctx) {
  // 狀態只提醒的（`bothOpen`、`aboveeNotDone`…）也算：它比的那一段品項不一樣，講的就不是這一列（ADR-0187）
  const ivRow = (i) => (i.kind === 'recorded' || i.kind === 'mismatch') && Boolean(i.chargeChange?.ivProductId) && Number.isInteger(i.existing?.slotIndex);
  if (!items.some(ivRow)) return items;
  const held = takenSlots(items.filter((i) => !ivRow(i) && i.reason !== 'ivCancelled'), null);
  const sameDay = (a, b) => a.customerId === b.customerId && a.date === b.date && sameWho(a, b);
  /** 這一列的同一門課同一種點滴，app 上別的時間、照片上沒有人認的那幾段 */
  const elsewhen = (item) => movedSlots(item, items.filter((o) => sameDay(o, item)).flatMap(spotsOf), ctx)
    .filter((o) => !held.has(o.id) && !ivDiffers(item.course, o.slot));
  return items.map((item) => {
    if (!ivRow(item)) return item;
    const key = `${item.existing.visitId}:${item.existing.slotIndex}`;
    const slot = (ctx.visitsBy?.[item.customerId] ?? []).find((v) => v?.id === item.existing.visitId)?.slots?.[item.existing.slotIndex];
    const rival = slot?.ivProductId && items.some((o) => o !== item && sameDay(o, item) && o.kind === 'new' && !o.cancelled
      && o.course?.courseId === slot.courseId && o.course.ivProductId === slot.ivProductId && !elsewhen(o).some((x) => x.id !== key));
    if (!rival && !elsewhen(item).length) return item;
    return asRecorded(item, { visitId: item.existing.visitId, date: item.existing.date },
      { kind: 'mismatch', reason: 'course', diffs: null, adopt: false, locked: false });
  });
}

/**
 * 取消的點滴那一列，以為同格另一種點滴是「取消之後重約」而跳過不比（`rebookedHere()`）—— 重約那一列**最後沒有認走這一段**
 *（它其實是從別的時間搬來的、或拿不準）的話，這一段就是單純取消了：拿回來比（ADR-0187）。不然腸道照樣算、一句都沒講。
 * 認走了的（同格換品項）照舊不動 —— 兩列改同一段會把剛換好的取消掉。
 * 取消那一列認走之後，同一格「做的不一樣」的那一列重看一次：app 那一格是照片別列的了 → 新的（拿得準的交給 `flagMoved()` 改期）。
 */
function backToCancelled(items, ctx) {
  const skipped = (i) => i.kind === 'new' && i.cancelled && i.rebookedIvs?.length && i.customerId && i.rebookedFor === i.customerId;
  if (!items.some(skipped)) return items;
  const back = new Map();
  for (const item of items.filter(skipped)) {
    const held = holdersOf([...items, ...back.values()], item.key);
    const again = resolveItem({ ...item, rebookedFor: null, rebookedIvs: null }, item.customerId, ctx, null, { others: items });
    const key = Number.isInteger(again.existing?.slotIndex) && again.reason !== 'ivCancelled' ? `${again.existing.visitId}:${again.existing.slotIndex}` : null;
    if (key && !held.has(key)) back.set(item.key, again);
  }
  if (!back.size) return items;
  const list = items.map((i) => back.get(i.key) ?? i);
  // 「同一個時間不只一種點滴」的那幾列也是：那一段確定是取消的，它們就都是新的
  const beside = (i) => ((i.kind === 'mismatch' && i.reason === 'course') || (i.kind === 'new' && i.ivBeside && !i.ivBeside.comer))
    && [...back.values()].some((b) => b.customerId === i.customerId && b.date === i.date && b.startsAt === i.startsAt);
  return list.map((i) => {
    if (!beside(i)) return i;
    const again = resolveItem({ ...i, aside: null }, i.customerId, ctx, null, { others: list });
    // 那一格還有別段沒人認的話又會判成「換品項」—— `yieldIv()` 剛判過不是，照它的
    return again.kind === 'new' ? again : i;
  });
}

/** 還要她決定記不記的列（新的、認不得人的），而且沒取消、讀得出是哪一天幾點。 */
const undecided = (i) => (i?.kind === 'new' || i?.kind === 'unknown') && !i.cancelled && Boolean(i.date && i.startsAt);

/**
 * 兩列看起來是不是同一段：**在不同張照片上**、同一天同一個開始時間、同一位、同一門課，都沒取消。
 * `sameRow()` 的鑰匙擋不住的那幾種（同一頁拍了兩次，其中一張的名字或病歷號被抄錯）會落到這裡。
 *
 * - 同一張照片裡的兩列不猜 —— Abovee 上真的有兩列（只送一張、左右兩半的每一列都在同一張上，所以永遠不會被標）
 * - 是誰：兩列都認出來就比認出來的那一位；有一列還沒認出來就比照片上的名字（一樣，或差一個字 `oneCharOff()`）
 * - 做什麼：兩列的課程都認出來就比課程、器材、返數、品項；不然比課程那一格的原字
 */
function looksRepeated(a, b) {
  if (!a || !b || a.key === b.key || !undecided(a) || !undecided(b)) return false;
  if ((a.photos ?? []).some((p) => (b.photos ?? []).includes(p))) return false;
  if (a.date !== b.date || a.startsAt !== b.startsAt) return false;
  if (a.customerId && b.customerId) {
    if (a.customerId !== b.customerId || !sameWho(a, b)) return false;
  } else {
    const [x, y] = [normalizeName(a.row?.name), normalizeName(b.row?.name)];
    if (!x || !y || (x !== y && !oneCharOff(x, y))) return false;
  }
  if (!a.course || !b.course) return normalizeAlias(a.row?.course) === normalizeAlias(b.row?.course);
  return a.course.courseId === b.course.courseId
    && (a.course.equipmentId ?? null) === (b.course.equipmentId ?? null)
    && (a.course.nth ?? null) === (b.course.nth ?? null)
    && (a.course.ivProductId ?? null) === (b.course.ivProductId ?? null);
}

/**
 * 看起來是同一段的那幾列**只留一列先勾好**，其餘不預設打勾、講一句（`repeatSay()`）。
 * 留哪一列：本來就勾著的第一列 → 第一列新的 → 第一列。跟 `flagMoved()` 同一層，整張一起看。
 */
function flagRepeats(items) {
  const repeatOf = new Map();
  const grouped = new Set();
  for (const item of items) {
    if (grouped.has(item.key)) continue;
    const group = items.filter((o) => o.key === item.key || looksRepeated(item, o));
    if (group.length < 2) continue;
    const keeper = group.find((o) => o.kind === 'new' && o.checked) ?? group.find((o) => o.kind === 'new') ?? group[0];
    for (const o of group) {
      grouped.add(o.key);
      if (o !== keeper) repeatOf.set(o.key, keeper.key);
    }
  }
  return items.map((i) => (repeatOf.has(i.key) ? { ...i, repeatOf: repeatOf.get(i.key), checked: false } : i));
}

/**
 * 她替一列換了人之後再看一次那一列（`resolveItem()` 只看得到自己那一列）：跟別張照片上的哪一列看起來是同一段，
 * 就不打勾、講一句 —— 認不得的那一列她選了人，常常正是「同一頁拍了兩次、這一張名字抄錯」的那一列。
 * **只動這一列**：整張重跑的話她剛勾好的別列會被取消。
 */
export function markRepeat(item, items = []) {
  const twin = (items ?? []).find((o) => looksRepeated(item, o));
  return twin ? { ...item, repeatOf: twin.key, checked: false } : { ...item, repeatOf: null };
}

/** 「看起來是同一段」那一句。收起來也看得到（那一列沒有先勾好的理由）。 */
export function repeatSay(item) {
  return item?.repeatOf && undecided(item)
    ? '這一列跟另一張照片上同一個時間的那一列看起來是同一段（同一頁拍了兩次？）—— 確定是另一段再勾。'
    : '';
}

// ---------- 治療師、診間跟 Abovee 不一樣（11）----------

/**
 * 已經記了的那一段：治療師或診間跟 Abovee 不一樣（abovee-and-master/11）。她 10/5：
 *
 * > 那一列寫出「app 是 A、Abovee 是 B」，旁邊一顆「改成 Abovee 的」，你按了才改。只改治療師和診間
 *
 * 照片上**認得出**的才比 —— 那一格空著或寫法沒人認得，不比（那不是「不一樣」，是「看不出來」）。
 * 比哪一種照那一段自己要什麼（`assignsFor()`）：復能那一段不比診間、ILIB 那一段不比治療師。
 * 醫師不比（她只說治療師和診間）；時間不一樣是 10 那一條（去日曆改期）。
 *
 * @returns {{diffs?: {field: 'therapistId'|'roomId', app: string|null, abovee: string}[],
 *            existing?: object, locked?: boolean}} 沒有不一樣就是空物件
 */
function aboveeDiffs(item, visit, same, ctx) {
  const hit = same.find(({ slot }) => isLiveSlot(slot));
  if (!hit) return {};
  const { slot, index } = hit;
  const course = (ctx.master?.courses ?? []).find((c) => c.id === slot.courseId);
  const ent = liveEnts(ctx, item.customerId).find((e) => e.id === slot.entitlementId) ?? null;
  const assigns = course ? assignsFor(ent, course, slot.equipmentId) : null;
  const diffs = [];
  if (assigns === 'therapist' && item.therapistId && item.therapistId !== slot.therapistId) {
    diffs.push({ field: 'therapistId', app: slot.therapistId ?? null, abovee: item.therapistId });
  }
  // **Abovee 那一格沒寫床、app 上已經選了床的不算不一樣**（ADR-0127）：主檔上還有「點滴8」那一間時 `點滴室8` 認成它，
  // 而 app 上是點滴8A —— 那只是照片上比較不精確，照 Abovee 改會把她選好的床弄丟。種子上沒有那一間了（ADR-0155）：
  // `點滴室8` 認不出來（`item.roomId` 是 null）就不比；這一行留給她自己的主檔上還有那一間的資料庫
  const roomOf = (id) => (ctx.master?.rooms ?? []).find((r) => r.id === id) ?? null;
  if (assigns === 'room' && item.roomId && item.roomId !== slot.roomId
      && !isBedlessOf(roomOf(item.roomId), roomOf(slot.roomId))) {
    diffs.push({ field: 'roomId', app: slot.roomId ?? null, abovee: item.roomId });
  }
  if (!diffs.length) return {};
  return {
    diffs,
    existing: { visitId: visit.id, date: visit.date, slotIndex: index, startsAt: slot.startsAt, courseId: slot.courseId },
    // 已完成的鎖著（`lockedAt()` 問那一段）：照樣寫出不一樣，但不給按
    locked: lockedAt(visit, index),
  };
}

/**
 * app 上那一段（同一個時間、同一門課、還活著）跟照片**扣法不一樣**（staging-polish 09，ADR-0154）。
 *
 * EECP 合成一門之前，`EECP20` 是另一門課、永遠配不上 app 上的 EECP 60；合成之後同一門課、同一個時間 —— 不比的話，
 * 照片上的體驗對上 app 上扣額度的那一段，被認成安安靜靜的「已經記了」，**那一段照舊扣額度**。照 ADR-0149「照片為準」：
 *
 * - 照片是體驗（`photoSaysTrial()`）、app 那一段扣著額度 → 改成體驗（`to: 'trial'`）
 * - 照片清楚是正式課（`photoSaysPaid()`：`EECP60`）、app 那一段是送的／體驗 → 改成扣額度：扣哪一筆照新的那一列挑額度那一套
 *   （`entitlementChoices()`＋`obviousEntitlement()`，只看還有剩的）；挑不出來 → `entitlementId: null`、不先勾（`chargeSay()` 講為什麼）
 * - 已完成的鎖著（`lockedAt()`）：照樣講出來，不給勾（「要你看」）
 * - n返 不比（它借二返那門課，不會是體驗）；別的課沒拍到預約來源看不出是不是體驗 —— 照舊不比
 * - **點滴品項不一樣**（abovee-mail-replay/01：同一門課、同一個時間，以前整列「已經記了」，簽單扣的是原本那一包）→ `to: 'iv'`，
 *   帶著 `ivProductId`（換成哪一種）與換完扣哪一筆：現在這一筆沒寫品項、或本來就是照片上那一種 → 額度照舊；
 *   寫著別的品項 → 照新的那一列挑額度那一套，挑不出來 `stuck`（不先勾、去日曆選）；沒扣額度的（送的／體驗）只換品項。
 *   扣法也不一樣的同一列只有一件（`trial`／`counted`），品項跟著換。有一邊沒寫品項不比（空著補上不在這裡）。
 *   差一個字才認得的品項（`course.near`）不先勾 —— 會換扣哪一包
 *
 * `minutes`：照片上的分鐘（沒寫是 null —— 改成體驗時照「體驗的時候排幾分」）。
 *
 * @returns {{change: {to: 'trial'|'counted'|'iv', entitlementId: string|null, minutes: number|null,
 *   ivProductId?: string, ivName?: string, ivWas?: string, stuck?: boolean}, locked: boolean, adoptable: boolean}|null}
 */
function chargeChangeOf(item, visit, hit, ctx) {
  const courses = ctx.master?.courses ?? [];
  const slot = hit?.slot;
  if (!slot || !isLiveSlot(slot) || (slot.followupNth != null && slot.followupNth !== '')) return null;
  const coursesById = Object.fromEntries(courses.map((c) => [c.id, c]));
  const minutes = item.course?.durationMin ?? null;
  let change = null;
  if (slot.entitlementId && photoSaysTrial(item, courses)) change = { to: 'trial', entitlementId: null, minutes };
  else if (!slot.entitlementId && giftKindOf(slot, coursesById) && photoSaysPaid(item, courses)) {
    const left = entitlementChoices(item.customerId, item.course, ctx).filter((c) => c.remaining > 0);
    change = { to: 'counted', entitlementId: obviousEntitlement(left, item.course)?.id ?? null, minutes };
  }
  if (ivDiffers(item.course, slot) && slot.courseId === item.course.courseId) {
    const nameOfIv = (id) => (ctx.master?.ivProducts ?? []).find((p) => p.id === id)?.name ?? '（已刪除）';
    const iv = { ivProductId: item.course.ivProductId, ivName: nameOfIv(item.course.ivProductId), ivWas: nameOfIv(slot.ivProductId) };
    change = { ...(change ?? { to: 'iv', minutes, ...ivEntitlement(item, slot, ctx) }), ...iv };
  }
  if (!change) return null;
  const locked = lockedAt(visit, hit.index);
  const sure = change.to === 'iv' ? !change.stuck && (!item.course.near || item.course.near.how === 'tail') : change.to === 'trial' || Boolean(change.entitlementId);
  return { change, locked, adoptable: !locked && sure };
}

/** 換成照片上那一種點滴之後扣哪一筆（`chargeChangeOf()`）。 */
function ivEntitlement(item, slot, ctx) {
  if (!slot.entitlementId) return { entitlementId: null };
  const iv = item.course.ivProductId;
  const now = liveEnts(ctx, item.customerId).find((e) => e.id === slot.entitlementId);
  if (now && (!now.ivProductId || now.ivProductId === iv)) return { entitlementId: now.id };
  const left = entitlementChoices(item.customerId, item.course, ctx)
    .filter((c) => c.remaining > 0 && (!c.entitlement.ivProductId || c.entitlement.ivProductId === iv));
  const ent = obviousEntitlement(left, item.course);
  return ent ? { entitlementId: ent.id } : { entitlementId: null, stuck: true };
}

/**
 * 照片要改的扣法（ADR-0154）套到**剛讀回來的那一份**上。照 `adoptAbovee()` 的形狀：只動那一段的
 * `entitlementId`、`giftKind`、`minutes`、`endsAt`、換品項時的 `ivProductId`（與擇一池換成體驗之後還要不要記器材）—— 狀態、開始時間、診間、記一句一格都不碰，
 * 不取消、不重排（開始時間與課程都沒變，不是 ADR-0108 的改期；來訪編輯器把扣額度改成體驗也是原地改，她 10/18 選的）。
 *
 * 找那一段照 `existing.slotIndex`，再核對開始時間、課程、**扣著哪一筆**跟她看到的一樣（`stale`）、沒鎖著（`refused`）。
 * 時長：照片上寫了就照照片（`EECP20` → 20），沒寫照那一段的規則重算（體驗 → 體驗的時候排幾分、扣額度 → 額度／課程）。
 *
 * @returns {{visit: object, missed: object[]}}
 */
export function applyPhotoCharge(visit, items = [], ctx = {}) {
  const mine = (items ?? []).filter((i) => i?.chargeChange && i.adoptCharge && visit?.id && i.existing?.visitId === visit.id);
  const missed = [];
  if (!mine.length) return { visit, missed };
  const slots = [...(visit.slots ?? [])];
  const { courses = [], ivProducts = [] } = ctx.master ?? {};
  for (const item of mine) {
    const want = item.existing;
    const at = want.slotIndex;
    const slot = slots[at];
    const same = visit.date === want.date && Boolean(slot) && isLiveSlot(slot) && (slot.startsAt ?? null) === (want.startsAt ?? null)
      && slot.courseId === want.courseId && (slot.entitlementId ?? null) === (want.entitlementId ?? null)
      && (!item.chargeChange.ivProductId || (slot.ivProductId ?? null) === (want.ivProductId ?? null));
    if (!same) { missed.push({ ...item, missedWhy: 'stale' }); continue; }
    const change = item.chargeChange;
    // 換品項時沒扣額度的照舊不扣；扣著的要找得到換過去那一筆
    const wantsEnt = change.to === 'counted' || (change.to === 'iv' && Boolean(slot.entitlementId));
    const entitlement = wantsEnt
      ? (liveEnts(ctx, item.customerId).find((e) => e.id === change.entitlementId) ?? null) : null;
    if (lockedAt({ ...visit, slots }, at) || (wantsEnt && !entitlement)) {
      missed.push({ ...item, missedWhy: 'refused' });
      continue;
    }
    const course = courses.find((c) => c.id === slot.courseId) ?? null;
    const giftKind = change.to === 'trial' ? 'trial' : change.to === 'iv' ? (slot.giftKind ?? null) : null;
    const ivProductId = change.ivProductId ?? slot.ivProductId;
    const productOf = (id) => (course?.requiresIvProduct ? (ivProducts.find((x) => x.id === id) ?? null) : null);
    const ivProduct = productOf(ivProductId);
    const timing = { entitlement, course, ivProduct, minutes: change.minutes, giftKind };
    if (change.to === 'iv') {
      // 只換品項（與它扣的那一筆）：時長跟著品項，換之前換之後算出來一樣長就照舊那一段（她可能自己調過）
      const was = liveEnts(ctx, item.customerId).find((e) => e.id === slot.entitlementId) ?? null;
      const stays = slotMinutes({ ...timing, minutes: slot.minutes })
        === slotMinutes({ entitlement: was, course, ivProduct: productOf(slot.ivProductId), minutes: slot.minutes, giftKind });
      slots[at] = {
        ...slot,
        ivProductId,
        entitlementId: entitlement?.id ?? null,
        endsAt: !stays && isValidTime(slot.startsAt) ? endOf(slot.startsAt, slotMinutes({ ...timing, minutes: slot.minutes })) : slot.endsAt,
      };
      continue;
    }
    slots[at] = {
      ...slot,
      ...(change.ivProductId ? { ivProductId } : {}),
      entitlementId: entitlement?.id ?? null,
      giftKind,
      equipmentId: picksEquipment(entitlement, course) ? (slot.equipmentId ?? null) : null,
      minutes: slotMinutesField(timing),
      endsAt: isValidTime(slot.startsAt) ? endOf(slot.startsAt, slotMinutes(timing)) : slot.endsAt,
    };
  }
  return { visit: missed.length === mine.length ? visit : { ...visit, slots }, missed };
}

/** 「治療師：app 是 A、Abovee 是 B」。名字問主檔；app 上那一格空著就說還沒選。 */
export function diffSay(diff, { staff = [], rooms = [] } = {}) {
  const room = diff?.field === 'roomId';
  const pool = room ? rooms : staff;
  const name = (id) => (pool ?? []).find((x) => x.id === id)?.name ?? '（已刪除）';
  const label = room ? '診間' : '治療師';
  return diff.app
    ? `${label}：app 是 ${name(diff.app)}、Abovee 是 ${name(diff.abovee)}`
    : `${label}：app 上還沒選、Abovee 是 ${name(diff.abovee)}`;
}

// ---------- 確認層「要改的」那一塊（abovee-status-follows-photo 07）----------
//
// 她 10/15：「如果是修改的，可以區分開來…就是寫的簡短，誰的什麼時候的甚麼改了，打勾就只是改狀態那些等等，
// 不要多記或少記次數! 次數不能弄錯這很重要 ! !」

/** 這一列有沒有要改 app 上既有那一段的事：狀態（04）、改期（05）、治療師／診間（11，鎖著的不算）。抬頭的「要改 N 段」也問它。 */
export const offersChange = (item) => Boolean(item?.customerId)
  && Boolean(item.statusChange || item.move || ((item.diffs?.length ?? 0) > 0 && !item.locked)
    || (item.chargeChange && !item.chargeLocked));

/** 治療師／診間那一格的名字（人員走全名，CLAUDE.md「人員的全名與簡寫」）。 */
function assignName(field, id, { staff = [], rooms = [] } = {}) {
  if (field === 'roomId') return (rooms ?? []).find((r) => r.id === id)?.name ?? '（已刪除）';
  return fullNameOf((staff ?? []).find((x) => x.id === id)) || '（已刪除）';
}
const ASSIGN_LABEL = { therapistId: '治療師', roomId: '診間' };

/** 對到的那一段看不出是不是同一位家人（`comerUnsure`，ADR-0187）：沒先勾的那幾行講的那一句。 */
const comerUnsureSay = (item) => `那一段寫「${item.comerUnsure}」來的，看不出跟照片上的${clean(item.row?.name) || '家人'}是不是同一位`;

/**
 * 「要改的」那一塊每一行（07）。**一行一件事**，`field` 是勾的那一格（`adoptStatus`／`adoptMove`／`adopt`），勾了只改那一件。
 * 句子：`客戶A 9/16 09:00 SIS(60)：已確認 → 已取消（還 1 次）`。括號讀計畫（`plan.rows`）：勾著而計畫裡沒有那一列 ＝ 這一次改不成，
 * 講為什麼（`plan.missed`／`plan.problems`）；沒勾的寫「不改」（＋為什麼沒先勾）。
 * 治療師／診間「app 上空著、照片上有」收成一行（`fill`）—— 合併檔匯進來的都空著（ADR-0011），一列一列攤開會把要看的淹掉。
 *
 * @param {object[]} items 還沒記的列
 * @param {object} plan 那一份 `photoDayPlan()`
 * @param {{customers, visitsBy, master}} ctx
 * @returns {{lines: {key: string, field: string, on: boolean, text: string}[],
 *            fill: {keys: string[], on: boolean, text: string, details: string[]}|null}}
 */
export function changeLines(items, plan, ctx) {
  const rowOf = (key, kind) => (plan?.rows ?? []).find((r) => r.key === key && r.kind === kind) ?? null;
  const stuck = (key, field) => {
    const m = (plan?.missed ?? []).find((x) => x.key === key && (!x.missedField || x.missedField === field));
    if (m?.missedWhy === 'closeBlocked') return m.closeBlock ? closeBlockSay(m.closeBlock) : '接的那一次健檢還沒做完';
    if (m?.missedWhy === 'stale') return '那一段剛在別的地方改過';
    if (m?.missedWhy === 'refused') return '那一段現在的狀態不准這樣改';
    const problem = plan?.problems?.[key]?.[0];
    return problem ? `還差一步：${problem}` : '';
  };
  const offWhy = (item) => (item.closeBlock ? closeBlockSay(item.closeBlock)
    : (item.moveWarnings ?? [])[0] ?? (item.partialHistory ? '這一位過去的來訪沒有讀到全部，次數拿不準'
      : pickedByHand(item) ? '人是你選的，確定再勾' : item.comerUnsure ? `${comerUnsureSay(item)}，確定再勾` : item.oldFamily ? '認到的是沒寫誰來的那一段，確定是家人那一段再勾'
        : looseCourse(item.course) ? `課程那一格是照「${shortCell(item.course.near.seen)}」認的，確定再勾` : ''));
  const FIELD_OF = { status: 'adoptStatus', move: 'adoptMove', adopt: 'adopt', charge: 'adoptCharge' };
  const notNow = (item, kind) => {
    const why = stuck(item.key, FIELD_OF[kind]);
    return why ? `（這一次改不成 —— ${why}）` : '';
  };
  const tail = (item, kind, on, why0 = '') => {
    if (!on) {
      const why = why0 || offWhy(item);
      return `（不改${why ? ` —— ${why}` : ''}）`;
    }
    // 次數那一個括號：拿計畫那一列的 `charge`（扣 +1、還 −1，`photoDayPlan()` 拿寫入那一份算的），不在這裡推；確認框同一支
    const row = rowOf(item.key, kind);
    return row ? changeChargeSay(row.charge, { free: row.free, swaps: row.swap ? [row.swap] : [] }) : notNow(item, kind);
  };

  const lines = [];
  const filling = [];
  for (const item of (items ?? []).filter(offersChange)) {
    const ex = item.existing ?? {};
    const visit = (ctx.visitsBy?.[item.customerId] ?? []).find((v) => v?.id === ex.visitId);
    const slot = visit?.slots?.[ex.slotIndex] ?? null;
    const who = (ctx.customers ?? []).find((c) => c.id === item.customerId)?.name ?? '';
    const head = [who, ex.date ? shortDate(ex.date) : '', ex.startsAt ?? '', slot ? slotName(slot, ctx.master ?? {}, 'short') : '']
      .filter(Boolean).join(' ');
    if (item.statusChange) {
      const { from, to } = item.statusChange;
      lines.push({ key: item.key, field: 'adoptStatus', on: Boolean(item.adoptStatus),
        text: `${head}：${shortStatus(from)} → ${shortStatus(to)}${tail(item, 'status', item.adoptStatus)}` });
    }
    // 扣法（ADR-0154）：「改成體驗 20 分，不扣（還 1 次）」／「改成扣 EECP、60 分（扣 1 次）」。括號照樣讀計畫的 `charge`
    if (item.chargeChange && !item.chargeLocked) {
      const c = item.chargeChange;
      const label = c.entitlementId
        ? (ctx.entitlementsBy?.[item.customerId] ?? []).find((e) => e.id === c.entitlementId)?.label ?? '' : '';
      const what = c.to === 'trial'
        ? `改成體驗${c.minutes ? ` ${c.minutes} 分` : ''}，不扣`
        : `改成扣${label ? `「${label}」` : '額度'}${c.minutes ? `、${c.minutes} 分` : ''}`;
      const iv = c.ivProductId ? `品項 ${c.ivWas} → ${c.ivName}` : '';
      const noEnt = c.to === 'counted' && !c.entitlementId ? '身上挑不出要扣哪一筆額度，要扣去日曆點這一段選'
        : c.to === 'iv' && c.stuck ? `身上挑不出「${c.ivName}」要扣哪一筆額度，要改去日曆點這一段選`
          : c.to === 'iv' && item.course?.near ? `課程那一格是照「${item.course.near.seen}」認的，確定再勾` : '';
      lines.push({ key: item.key, field: 'adoptCharge', on: Boolean(item.adoptCharge),
        text: `${head}：${c.to === 'iv' ? iv : [what, iv].filter(Boolean).join('，')}${tail(item, 'charge', item.adoptCharge, noEnt)}` });
    }
    if (item.move) {
      const to = item.move.status === INITIAL_STATUS ? '' : `、記成「${shortStatus(item.move.status)}」`;
      lines.push({ key: item.key, field: 'adoptMove', on: Boolean(item.adoptMove),
        text: `${head}：${ex.startsAt} → ${item.move.slot.startsAt}${to}${tail(item, 'move', item.adoptMove)}` });
    }
    if ((item.diffs?.length ?? 0) > 0 && !item.locked) {
      const said = item.diffs.map((d) => (d.app
        ? `${ASSIGN_LABEL[d.field]} ${assignName(d.field, d.app, ctx.master)} → ${assignName(d.field, d.abovee, ctx.master)}`
        : `${ASSIGN_LABEL[d.field]} ${assignName(d.field, d.abovee, ctx.master)}`)).join('、');
      // 治療師與診間不動次數 —— 不寫括號（她：「不會動到次數的，就是寫的簡短」）；勾著卻改不成的講為什麼
      const off = !item.adopt ? (item.comerUnsure ? `（不改 —— ${comerUnsureSay(item)}，確定再勾）` : '（不改）') : plan && !rowOf(item.key, 'adopt') ? notNow(item, 'adopt') : '';
      if (item.diffs.every((d) => !d.app)) filling.push({ item, text: `${head}：${said}${off}` });
      else lines.push({ key: item.key, field: 'adopt', on: Boolean(item.adopt), text: `${head}：${said}${off}` });
    }
  }
  if (!filling.length) return { lines, fill: null };
  const fields = new Set(filling.flatMap(({ item }) => item.diffs.map((d) => ASSIGN_LABEL[d.field])));
  const on = filling.every(({ item }) => item.adopt);
  return {
    lines,
    fill: {
      keys: filling.map(({ item }) => item.key),
      on,
      text: `${lines.length ? '另外 ' : ''}${filling.length} 段補上${['治療師', '診間'].filter((x) => fields.has(x)).join('／')}${on ? '' : '（不補）'}`,
      details: filling.map(({ text }) => text),
    },
  };
}

/**
 * 「改成 Abovee 的」：她按著的那幾列，把 app 上那一段的治療師／診間換成 Abovee 上的。
 *
 * **只動這兩格**（換診間時順手清掉 `bed` —— 床位 2026-09-08 取消了，舊資料上的 A／B 跟新的診間對不上）；
 * 狀態、時間、記一句一格都不碰，不取消、不重排、不動任何待辦（ADR-0108 本來就把這兩樣當成原地改）。
 *
 * 找那一段：同一天、同一個開始時間、同一個課程、還活著、沒鎖著，**而且那一格還是她看到的那個值** ——
 * 她在別的裝置上剛改過的話不蓋掉，回在 `missed` 裡讓畫面講一句。純函式，呼叫端拿剛讀回來的那一份來套。
 *
 * @returns {{visit: object, missed: object[]}}
 */
export function adoptAbovee(visit, items = []) {
  const slots = [...(visit?.slots ?? [])];
  const missed = [];
  for (const item of items ?? []) {
    const want = item.existing ?? {};
    const fits = (s) => isLiveSlot(s) && s.startsAt === want.startsAt && s.courseId === want.courseId;
    // 先認比的那一段（`existing.slotIndex`）：同一個時間同一門課兩段（本人與家人那一段，family-merge-round 03）照時間找會改到另一段
    const claimed = Number.isInteger(want.slotIndex) && slots[want.slotIndex] && fits(slots[want.slotIndex]) ? want.slotIndex : -1;
    const at = visit?.date !== want.date ? -1 : claimed >= 0 ? claimed : slots.findIndex(fits);
    const current = slots[at];
    if (!current || lockedAt({ ...visit, slots }, at)
      || (item.diffs ?? []).some((d) => (current[d.field] ?? null) !== d.app)) {
      missed.push(item);
      continue;
    }
    const next = { ...current };
    for (const d of item.diffs ?? []) {
      next[d.field] = d.abovee;
      if (d.field === 'roomId') next.bed = null;
    }
    slots[at] = next;
  }
  return { visit: { ...visit, slots }, missed };
}

// ---------- 照片要改既有那一段的狀態（abovee-status-follows-photo 04）----------
//
// 她 10/15：「如果是本來app上還沒取消的客拍照拍到已取消了，那也幫我把這堂課的狀態改成已取消」
// 「打勾就只是改狀態那些等等，不要多記或少記次數! 次數不能弄錯這很重要 ! !」
// 要改成什麼是 `crossCheck()` 判的（`statusChange`），這一段只管「怎麼套上去」與「差幾次」。

/**
 * 照片要改的狀態套到**剛讀回來的那一份**來訪上。純函式，照 `adoptAbovee()` 的形狀：她在這一層看到的跟現在不一樣就不蓋。
 *
 * - 套哪幾列：指到這一筆的、有 `statusChange`、勾著的（`adoptStatus`）
 * - 找那一段照 `existing.slotIndex`，再核對開始時間、課程、狀態跟她看到的一樣 —— 不一樣 → 不改（`stale`：剛在別的地方改過）
 * - 一律走既有的那幾支，**不另寫一份轉移表**：取消走 `applyStatus(…, 'cancelled', { slotIndex, reason })`
 *  （照片上的「取消原因」記在那一段上，issue 11；那一天全部取消時整筆那一格也寫）；已完成與未到**一次**交給 `closeVisit()`
 *  （`attended: true/false`，跟簽療程單同一個形狀）—— 同一天健檢與二返都要改成已完成時，同一份 `attended` 裡打勾的健檢才算數
 * - **未到 → 已完成**：先退回簽療程單（`applyStatus(…, 'confirmed')`，ADR-0111 唯一的路）再結。二返／n返 接的那一次健檢
 *   還沒做完（`cannotClose()`，ADR-0145）→ **一格都不動**（`closeBlocked`）—— 停在半路的已確認會多扣一次、又回到簽療程單
 * - 每一步都問狀態機（`applyStatus()`／`closeVisit()` 自己問 `canTransition()`），沒有轉成的是 `refused`
 *
 * @param {object} visit 剛讀回來的那一筆
 * @param {object[]} items 照片上的列（只看指到這一筆的）
 * @param {{at?: string, guard?: {entitlements: object[], visits: object[]}|null}} [o]
 *   `guard`：這位客戶的額度與全部來訪（`closeVisit()` 那一份）—— 二返要看接的那一次健檢。**跨天的時候那一份要是改完之後的**
 *  （別天的健檢這一次也從照片改成已完成）。沒給就不擋（只拿來試算）
 * @returns {{visit: object, missed: object[], freed: number[]}}
 *   `missed`：沒改成的那幾列，多一格 `missedWhy`（`stale`／`closeBlocked`（`closeBlock` 是為什麼）／`refused`）；
 *   `freed`：改成已取消的那幾段（位置）—— 存的時候交給 `save()` 的 `freed`，「取消 Abovee」一出生就勾好（02）
 */
export function applyPhotoStatus(visit, items = [], { at = new Date().toISOString(), guard = null } = {}) {
  const mine = (items ?? []).filter((i) => i?.statusChange && i.adoptStatus && visit?.id && i.existing?.visitId === visit.id);
  const missed = [];
  const freed = [];
  if (!mine.length) return { visit, missed, freed };
  const miss = (item, missedWhy, extra = {}) => missed.push({ ...item, missedWhy, ...extra });
  const seen = withSlotStatuses(visit);
  const ok = mine.filter((item) => {
    const want = item.existing;
    const slot = seen.slots?.[want.slotIndex];
    const same = visit.date === want.date && Boolean(slot) && (slot.startsAt ?? null) === (want.startsAt ?? null)
      && slot.courseId === want.courseId && slotStatus(seen, slot) === want.status;
    if (!same) miss(item, 'stale');
    return same;
  });

  // 已完成與未到：一次交給 `closeVisit()`。未到 → 已完成的先退回簽療程單
  const closing = ok.filter((i) => i.statusChange.to === 'done' || i.statusChange.to === 'no_show');
  const picks = [];
  for (const i of closing) picks[i.existing.slotIndex] = i.statusChange.to === 'done';
  const back = closing.filter((i) => i.existing.status === 'no_show');
  const reopen = (v, list) => list.reduce((x, i) => applyStatus(x, 'confirmed', { slotIndex: i.existing.slotIndex, at }), v);
  // 閘門拿「退回之後」的那一份問：同一天的健檢也是未到 → 已完成時，它要先開著才算「同一份裡打勾」
  const blocked = guard ? closeBlocks(reopen(seen, back), picks, guard) : new Map();
  for (const i of closing) {
    if (!blocked.has(i.existing.slotIndex)) continue;
    miss(i, 'closeBlocked', { closeBlock: blocked.get(i.existing.slotIndex) });
    picks[i.existing.slotIndex] = null;
  }
  let next = reopen(seen, back.filter((i) => !blocked.has(i.existing.slotIndex)));
  if (picks.some((p) => p === true || p === false)) next = closeVisit(next, picks, at, guard);
  for (const i of closing) {
    if (!blocked.has(i.existing.slotIndex) && slotStatus(next, next.slots[i.existing.slotIndex]) !== i.statusChange.to) miss(i, 'refused');
  }

  for (const i of ok.filter((x) => x.statusChange.to === 'cancelled')) {
    const after = applyStatus(next, 'cancelled', { slotIndex: i.existing.slotIndex, reason: i.row?.cancelReason ?? null, at });
    if (after === next || slotStatus(after, after.slots[i.existing.slotIndex]) !== 'cancelled') {
      miss(i, 'refused');
      continue;
    }
    next = after;
    freed.push(i.existing.slotIndex);
  }
  return { visit: missed.length === mine.length ? visit : next, missed, freed };
}

/**
 * 這一次記完之後這一位的全部來訪（**閘門還沒擋的樣子**）：存著的那幾筆套上照片要改的狀態（`applyPhotoStatus()`）、
 * 加上這一次要記的那幾組（暫時 id，`plannedId()`）。二返簽不簽得成已完成要看接的那一次健檢**記完之後**是什麼 ——
 * 那一次可能這一次才從照片改成已完成（04），也可能是同一張照片上新記的（03）。
 * 擋的依據只有健檢那幾段（健檢不會被擋），所以「沒擋的樣子」就是健檢記完之後的樣子。
 */
function afterPhoto(customerId, groups, items, ctx) {
  const planned = (groups ?? []).filter((g) => g.customerId === customerId && g.visit).map((g) => ({ ...g.visit, id: plannedId(g) }));
  const replaced = new Set(planned.map((v) => v.id));
  return [...(ctx.visitsBy?.[customerId] ?? []).filter((v) => v && !replaced.has(v.id)), ...planned]
    .map((v) => applyPhotoMove(applyPhotoStatus(applyPhotoCharge(v, items, ctx).visit, items).visit, items).visit);
}

/**
 * 二返簽不簽得成（`cannotClose()`）要的課程主檔：**給了才認得一次性客人的那一對**（ADR-0172，03）——
 * 一次性的二返接的那一次一次性健檢還沒做完，照片寫課程完成時照樣擋。這一支裡四個 guard／`cannotClose()` 都拿它。
 */
const chainCoursesOf = (ctx) => Object.fromEntries((ctx.master?.courses ?? []).map((c) => [c.id, c]));

/**
 * 讀照片那一下：照片要把哪一段二返／n返 改成已完成、接的那一次健檢**記完之後**還是沒做完的（`cannotClose()`，ADR-0145）→
 * 不改、對不上（`closeBlocked`，`mismatchSay()` 講 `closeBlockSay()` 那一句）。spec：「簽不成已完成 → 只提醒」。
 * 她之後拿掉健檢那一列的勾：寫的時候 `applyPhotoStatus()` 的 guard 再擋一次（`missed`）。
 */
function gateStatusChanges(items, ctx) {
  const wanted = items.filter((i) => i.statusChange?.to === 'done' && i.customerId);
  if (!wanted.length) return items;
  const { groups } = planAbovee(items, ctx);
  const blocked = new Map();
  for (const customerId of new Set(wanted.map((i) => i.customerId))) {
    const visits = afterPhoto(customerId, groups, items, ctx);
    const entitlements = ctx.entitlementsBy?.[customerId] ?? [];
    for (const i of wanted.filter((x) => x.customerId === customerId)) {
      const visit = visits.find((v) => v.id === i.existing.visitId);
      const why = visit ? cannotClose(visit, i.existing.slotIndex, [], { entitlements, visits, coursesById: chainCoursesOf(ctx) }) : null;
      if (why) blocked.set(i.key, why);
    }
  }
  if (!blocked.size) return items;
  return items.map((i) => (blocked.has(i.key)
    ? { ...i, kind: 'mismatch', reason: 'closeBlocked', appStatus: i.existing.status, closeBlock: blocked.get(i.key),
      statusChange: null, adoptStatus: false }
    : i));
}

/**
 * 改之前與改之後，每一筆額度差幾次（04 第 7 點）：同一份來訪各跑一次 `counts()` 相減 —— **跟寫入同一份輸入**，
 * 不在畫面上照表推（ADR-0070、lessons 五）。營養品不算（排不進來訪）。只回有變的那幾筆，每一格是「改之後 − 改之前」：
 * 已確認 → 已完成是 `done +1、booked −1、remaining 0`（次數不變）；已確認 → 已取消是 `remaining +1`（還 1 次）。
 *
 * @returns {{entitlementId: string, remaining: number, done: number, booked: number, noShow: number}[]}
 */
export function countDeltas(entitlements = [], before = [], after = []) {
  return (entitlements ?? []).filter((e) => e && !e.deletedAt && !isProduct(e)).map((e) => {
    const [was, now] = [counts(e, before, e.id), counts(e, after, e.id)];
    return {
      entitlementId: e.id,
      remaining: now.remaining - was.remaining,
      done: now.done - was.done,
      booked: now.booked - was.booked,
      noShow: now.noShow - was.noShow,
    };
  }).filter((d) => d.remaining || d.done || d.booked || d.noShow);
}

// ---------- Abovee 改了時間、app 還沒改（10）----------

/**
 * Abovee 上把 10:00 的 SIS 改到 11:00、app 上還沒改：11:00 那一列找不到同一個時間的段。
 *
 * **拿得準的那一對 → 照片為準改期**（abovee-status-follows-photo 05，她 10/15：「我都在abovee改好了，不用再叫我去取消和重排啊」）：
 * 那一列變成「已經記了」＋`move`（不再是新的一段 —— 不然舊的沒取消、新的多一段，多扣一次；`planAbovee()`、
 * `linkBatchExams()`、`examChoices()` 都只收新的列），預設打勾（`adoptMove`）。拿得準＝
 * - **剛好一對**：這一列只對得到 app 上一段、那一段也只被這一列對到（兩段對一列、一段對兩列都拿不準）
 * - 舊的那個時間**落在這張照片的範圍裡**（`photoBounds()`，跟「app 有、這次照片上沒有」同一支）—— 照片從 10:30 才開始拍的話，
 *   10:00 那一段可能在上一頁
 * - 舊的那一段還開著（待確認／已確認 —— 已完成、未到不搬，`rebookSlot()` 本來就不搬）、照片上這一列不是已取消（已取消的不叫改期）
 *
 * **拿不準的照舊**（abovee-and-master/10）：新的、不預設打勾、講一句、給一顆去日曆；勾了就是她確定是另一段。
 * 不判成「對不上」：`planAbovee()` 只收新的列，判成對不上的話照片只拍到同一天的第二段（真的是另一段）時就記不了。
 *
 * **不同天的改期不在這裡**（只看同一天）：舊的那一段留在「app 有、這次照片上沒有」、新的那一列照新列的規則。
 */
function flagMoved(items, ctx, bounds) {
  const olds = new Map();
  for (const item of items) {
    // 對不上（同一格 app 記的是別門課，`course`）的也可能是改期：那一格的別段也改了時間（兩個時段對調，abovee-mail-replay/02）
    if (item.kind !== 'new' && !(item.kind === 'mismatch' && item.reason === 'course')) continue;
    if (item.cancelled || !item.customerId || !item.date || !item.course) continue;
    // app 上這個時間有一段取消了（ADR-0144）：常常是日曆上先改了時間、Abovee 還沒改 —— 那不是 Abovee 改了時間，
    // 照 ADR-0144 走（新的、不預設勾、「app 上這一段取消過」）。以前會被認成「Abovee 把 11:00 改回 10:00」（中途發現 17）
    if (item.appCancelledHere) continue;
    // 照片上這一位這一天每一個時間的**那一門課**算「有人對到了」（取消的列也算）—— 先把同一個時間的配完，
    // 再看剩下的：同一天上午、下午各一段 SIS 時兩列各對各的，不會互相搶。
    // **要同一門課**（abovee-mail-replay/02）：15:30 那三樣改到 14:45、15:30 換成 SIS 時，只看時間的話 15:30 那三樣以為有人對到了，
    // 認不出改期 —— 舊的留著、新的又記一段。課程認不出來的那一列擋整個時間（看不出來就不猜）
    // 家人那一列只跟家人那幾列、家人那幾段配（`sameWho()`／`sameAttendee()`，family-merge-round 03）：先生 11:00 那一列不是太太 10:00 那一段改了時間
    const seen = items.filter((o) => o.customerId === item.customerId && o.date === item.date && sameWho(o, item)).flatMap(spotsOf);
    // 同一天兩種點滴都改時間：先跟品項一樣的那一段配（都不一樣才配品項換了的）
    // **照片上別列認走的段不再被搬**（審查 12/1：09:30 那一列換品項、11:30 那一列又把同一段改期搬走，少一段）；
    // 認了卻講明不是它的（`ivCancelled`）不算認走
    const held = takenSlots(items.filter((o) => o.reason !== 'ivCancelled'), item.key);
    const all = movedSlots(item, seen, ctx).filter((o) => !held.has(o.id));
    const exact = all.filter((o) => !ivDiffers(item.course, o.slot));
    // 同品項的那一段 app 上有、已經是照片上別列的：不退而搬不同品項的那一段（拿不準，只講）
    const spoken = !exact.length && movedSlots(item, [], ctx).some((o) => !ivDiffers(item.course, o.slot));
    const pool = exact.length ? exact : all;
    // 看得出是同一位家人的先；都看不出來的不搬、只講（ADR-0187：可能是另一位家人的）
    const sureComer = pool.filter((o) => comerSure(o.slot, item, ctx));
    const found = sureComer.length ? sureComer : pool;
    // 同品項的那一段是照片上**已取消**的列認走的：取消之後另約，跟同一門課取消另約一樣是一般新的一段 —— 不指著另一種點滴叫她改期（ADR-0187）
    if (spoken && movedSlots(item, [], ctx).filter((o) => !ivDiffers(item.course, o.slot))
      .every((o) => items.some((x) => x.cancelled && x.statusChange?.to === 'cancelled' && x.existing?.slotIndex === o.index && x.existing.visitId === o.visit.id))) continue;
    if (found.length) olds.set(item.key, spoken || !sureComer.length ? Object.assign([...found], { unsure: true }) : found);
  }
  const claims = new Map();
  for (const found of olds.values()) if (!found.unsure) for (const o of found) claims.set(o.id, (claims.get(o.id) ?? 0) + 1);

  return items.map((item) => {
    const found = olds.get(item.key);
    if (!found) return item;
    const [old] = found;
    const movedFrom = { id: old.id, startsAt: old.slot.startsAt, name: slotName(old.slot, ctx.master ?? {}, 'short') };
    // 照片上這一列讀不出時間就不知道改到哪裡 —— 照舊
    const sure = Boolean(item.startsAt) && !found.unsure && found.length === 1 && claims.get(old.id) === 1 && acceptsMoreSlots(old.status)
      && inPhoto(bounds, item.date, old.slot.startsAt);
    // 拿不準：新的那一列照舊不先勾；對不上的照舊對不上（那一格 app 上另有一段），兩種都講是哪一段
    if (!sure) return { ...item, movedFrom, checked: false };
    const existing = {
      visitId: old.visit.id, date: old.visit.date, slotIndex: old.index,
      startsAt: old.slot.startsAt, courseId: old.slot.courseId, status: old.status,
    };
    const partialHistory = historyPartial(ctx, item.customerId);
    // 照片上的狀態那一張表（過去還寫確認前往、還沒到就寫完成……不勾）、讀不到全部來訪、app 上新的那個時間取消過 —— 不先勾。
    // 撞到別人、二返簽不成已完成是讀完整張之後才知道的（`checkMoves()`）。
    // 名字對上、沒用號碼核對過的也不先勾（`unverified()`，ADR-0160）：這一條不經過 `resolveItem()` 的 `recognized`
    const adoptMove = photoWantsChecked(item, ctx.today) && !partialHistory && !item.appCancelledHere && !unverified(item)
      && !looseCourse(item.course);
    // 扣法也不一樣（ADR-0154，staging-polish 16：Abovee 上改了時間、也改成 EECP20）→ 同一列多一件「要改的」。
    // 拿照片這一列跟 app 上**舊的那一段**比（同一個時間對到時是 `resolveItem()` 那一條比的，改期那一列不經過它）。
    // 預設勾跟著改期：改期沒先勾就不先勾 —— 只改舊時間那一段的扣法、不搬，對不上照片上任何一列
    const charged = chargeChangeOf(item, old.visit, { slot: old.slot, index: old.index }, ctx);
    return asRecorded(item, charged
      ? { ...existing, entitlementId: old.slot.entitlementId ?? null, ivProductId: old.slot.ivProductId ?? null } : existing, {
      movedFrom,
      move: { slot: movedSlotFields(item, old, ctx), status: photoSlotStatus(item, ctx.today) },
      adoptMove,
      partialHistory,
      ...(charged ? {
        chargeChange: charged.change, chargeLocked: charged.locked,
        adoptCharge: adoptMove && charged.adoptable && !pickedByHand(item),
      } : {}),
    });
  });
}

/**
 * 別列改期搬走之後，那一格空出來的列（abovee-mail-replay/02）：Abovee 上 10:00 的點滴改到 10:30、10:00 另外排了功醫門診 ——
 * 功醫門診那一列是「對不上」，可是 app 10:00 那一段這一次就要搬走了。app 那一格每一段都是別列的（搬走的、原地認走的）→ 當成新的一段。
 * **一律不先勾**、講一句：改期那一個勾可能被拿掉（`checkMoves()` 撞期、她自己按），那時 10:00 那一段還在。
 *
 * @returns {Map<string, object>} 列的 key → 重判過的那一列
 */
function freeByMove(items, ctx) {
  const out = new Map();
  const moving = new Map(items.filter((i) => i.move && Number.isInteger(i.existing?.slotIndex))
    .map((i) => [`${i.existing.visitId}:${i.existing.slotIndex}`, i]));
  if (!moving.size) return out;
  for (const item of items) {
    if (item.kind !== 'mismatch' || item.reason !== 'course' || !item.customerId) continue;
    const at = existingAt(item.customerId, item.date, item.startsAt, ctx, { item });
    if (!at?.live) continue;
    const held = takenSlots(items, item.key);
    const keys = at.slots.map(keyOf);
    if (!keys.every((k) => held.has(k))) continue;
    const gone = keys.map((k) => moving.get(k)).find(Boolean);
    if (!gone) continue;
    const freedBy = { startsAt: gone.existing.startsAt, name: gone.movedFrom?.name ?? '', to: gone.move.slot.startsAt };
    out.set(item.key, resolveItem({ ...item, aside: { customerId: item.customerId, freedBy } }, item.customerId, ctx));
  }
  return out;
}

/** 一列（合併扣課連後一半）在照片上佔的「時間＋那一門課」。 */
const spotsOf = (i) => (i.merged?.parts?.length ? i.merged.parts : [i]).filter((p) => p.startsAt)
  .map((p) => ({ startsAt: p.startsAt, course: p.course ?? null }));

/** 照片上那一格是不是 app 這一段：同一個時間、同一門課（器材有一邊沒寫不比、返數一樣、品項不一樣不算）。課程認不出來的當成是。 */
const spotCovers = ({ startsAt, course }, slot) => startsAt === slot.startsAt && (!course
  || (course.courseId === slot.courseId && (!course.equipmentId || !slot.equipmentId || course.equipmentId === slot.equipmentId)
    && (course.nth ?? null) === (nthOf(slot) ?? null) && !ivDiffers(course, slot)));

/** app 上那一天還活著、同一個課程（器材對得上、返數一樣）、照片上那個時間沒有這一門課的那幾段。 */
function movedSlots(item, seen, ctx) {
  const { courseId, equipmentId, nth = null } = item.course;
  const out = [];
  for (const visit of ctx.visitsBy?.[item.customerId] ?? []) {
    if (!visit || visit.deletedAt || visit.date !== item.date || !isActive(visit)) continue;
    (visit.slots ?? []).forEach((slot, index) => {
      if (isLiveSlot(slot) && slot.courseId === courseId && sameAttendee(slot, item, ctx)
        && (!equipmentId || !slot.equipmentId || slot.equipmentId === equipmentId)
        && (nthOf(slot) ?? null) === nth
        // 同一個開始時間不叫改期
        && slot.startsAt && slot.startsAt !== item.startsAt && !seen.some((x) => spotCovers(x, slot))) {
        out.push({ id: `${visit.id}:${index}`, visit, index, slot, status: slotStatus(visit, slot) });
      }
    });
  }
  return out;
}

/**
 * 改期之後新的那一段跟舊的不一樣的那幾格：時間（**時長照舊** —— 額度沒變，Abovee 那一格的結束時間常常多算了準備的時間）、
 * 治療師、醫師、診間照照片（照片上認不出來的那一格留著原本的；診間只比要診間的課，同 `aboveeDiffs()`，換了清 `bed`）。
 * 額度、器材、品項、接哪一次健檢照舊那一段 —— 換了就不是改期了。
 */
function movedSlotFields(item, old, ctx) {
  const { slot } = old;
  const span = slot.startsAt && slot.endsAt ? toMinutes(slot.endsAt) - toMinutes(slot.startsAt) : null;
  const course = (ctx.master?.courses ?? []).find((c) => c.id === slot.courseId);
  const ent = liveEnts(ctx, item.customerId).find((e) => e.id === slot.entitlementId) ?? null;
  const assigns = course ? assignsFor(ent, course, slot.equipmentId) : null;
  const roomOf = (id) => (ctx.master?.rooms ?? []).find((r) => r.id === id) ?? null;
  const room = assigns === 'room' && item.roomId && item.roomId !== slot.roomId
    && !isBedlessOf(roomOf(item.roomId), roomOf(slot.roomId)) ? item.roomId : null;
  return {
    startsAt: item.startsAt,
    endsAt: span > 0 ? endOf(item.startsAt, span) : (aboveeEnd(item.row?.time) ?? slot.endsAt ?? null),
    therapistId: item.therapistId ?? slot.therapistId ?? null,
    doctorId: item.doctorId ?? slot.doctorId ?? null,
    ...(room ? { roomId: room, bed: null } : {}),
  };
}

/**
 * 照片為準改期，套到**剛讀回來的那一份**來訪上（05）。純函式，照 `applyPhotoStatus()` 的形狀：她在這一層看到的跟現在不一樣就不改。
 *
 * - 套哪幾列：指到這一筆的、有 `move`、勾著的（`adoptMove`）
 * - 舊的那一段照 `existing.slotIndex` 找，核對開始時間、課程、狀態跟她看到的一樣 —— 不一樣 → 不改（`stale`）
 * - 一律走 `rebookSlot()`（ADR-0108：舊的取消、新的接在尾巴），新的那一段的狀態照照片（`move.status`）
 * - 照片寫課程完成的二返／n返，接的那一次健檢還沒做完（`cannotClose()`，ADR-0145）→ 照樣改期、**新的那一段記成待確認**（同 03 的新列），
 *   回在 `blocked`。閘門拿 `guard`（這位客戶記完之後的全部來訪）問；沒給就不擋（只拿來試算）
 *
 * @returns {{visit: object, missed: object[], freed: number[], blocked: Record<string, object>, at: Record<string, number>}}
 *   `at`：列的 key → 新的那一段在這一筆裡的位置；`freed`：取消掉的舊時間那幾段 —— 存的時候交給 `save()` 的 `freed`，「取消 Abovee」一出生就勾好（02）
 */
export function applyPhotoMove(visit, items = [], { at = new Date().toISOString(), guard = null } = {}) {
  const mine = (items ?? []).filter((i) => i?.move && i.adoptMove && visit?.id && i.existing?.visitId === visit.id);
  const missed = [];
  const freed = [];
  const blocked = {};
  /** 列的 key → 新的那一段在這一筆裡的位置（提醒、次數歸到這一列，06） */
  const where = {};
  let next = visit;
  for (const item of mine) {
    const want = item.existing;
    const seen = withSlotStatuses(next);
    const old = seen.slots?.[want.slotIndex];
    const same = next.date === want.date && Boolean(old) && (old.startsAt ?? null) === (want.startsAt ?? null)
      && old.courseId === want.courseId && slotStatus(seen, old) === want.status;
    if (!same) {
      missed.push({ ...item, missedWhy: 'stale' });
      continue;
    }
    // 時長照**現在**這一段（扣法那一步套過的話是改過的時長，staging-polish 16）—— `move.slot.endsAt` 是讀照片那一刻照舊的時長算的
    const span = old.startsAt && old.endsAt ? toMinutes(old.endsAt) - toMinutes(old.startsAt) : null;
    const moved = {
      ...old, ...item.move.slot,
      ...(span > 0 && item.move.slot.startsAt ? { endsAt: endOf(item.move.slot.startsAt, span) } : {}),
    };
    let after = rebookSlot(next, want.slotIndex, moved, { status: item.move.status, at });
    const why = after && item.move.status === 'done' && guard
      ? cannotClose(after, after.slots.length - 1, [], guard) : null;
    if (why) {
      blocked[item.key] = why;
      after = rebookSlot(next, want.slotIndex, moved, { at });
    }
    if (!after) {
      missed.push({ ...item, missedWhy: 'refused' });
      continue;
    }
    next = after;
    freed.push(want.slotIndex);
    where[item.key] = after.slots.length - 1;
  }
  return { visit: next, missed, freed, blocked, at: where };
}

/**
 * 讀照片的最後一步（05）：拿得準、預設打勾的改期，**套上去之後**那一天驗一次（`validateVisit()` 與 `warningDetails()`）——
 * 新的時間撞到別人（同一間診間、同一位治療師）、跟同一天別段重疊、二返簽不成已完成 → **不預設打勾、講出來**（`moveWarnings`／`closeBlock`）。
 * 勾了照樣改（撞期在 app 裡從來不擋，ADR-0094）；有錯誤的照片上的計畫會擋（06）。驗證拿這一次記完之後的全部來訪（`afterPhoto()`）。
 */
function checkMoves(items, ctx) {
  const wanted = items.filter((i) => i.move && i.adoptMove);
  if (!wanted.length) return items;
  const notes = new Map();
  // **這張照片上要取消的先拿掉再驗**（ADR-0187）：腸道取消、護肝搬進那一格時，拿還沒取消的那一份驗會喊「時間重疊」而不先勾 ——
  // 寫的時候本來就是先套狀態再改期（`photoDayPlan()`）。別人那一天取消的也算（空出診間）
  const cancels = items.filter((i) => i.statusChange?.to === 'cancelled' && i.adoptStatus);
  const cancelled = (v) => applyPhotoStatus(v, cancels).visit;
  const freed = cancels.length
    ? { ...ctx, visitsBy: Object.fromEntries(Object.entries(ctx.visitsBy ?? {}).map(([id, list]) => [id, (list ?? []).map((v) => (v ? cancelled(v) : v))])) } : ctx;
  for (const visitId of new Set(wanted.map((i) => i.existing.visitId))) {
    const { customerId } = wanted.find((i) => i.existing.visitId === visitId);
    const visit = (ctx.visitsBy?.[customerId] ?? []).find((v) => v?.id === visitId);
    if (!visit) continue;
    // **同一天的改期一起套完再驗**（abovee-mail-replay/02）：兩個時段對調時一列一列驗，每一列都撞到另一列還沒搬走的那一段。
    // 有一列驗不過就不先勾、其餘的再驗一次（它沒搬的話別列可能就撞了）—— 每一圈至少少一列，走得完
    for (;;) {
      const list = items.map((i) => (notes.has(i.key) ? { ...i, ...notes.get(i.key) } : i));
      const mine = list.filter((i) => i.move && i.adoptMove && i.existing.visitId === visitId);
      if (!mine.length) break;
      const { groups } = planAbovee(list, ctx);
      const guard = {
        entitlements: ctx.entitlementsBy?.[customerId] ?? [], visits: afterPhoto(customerId, groups, list, ctx), coursesById: chainCoursesOf(ctx),
      };
      // 扣法勾著的話先套（staging-polish 16）：不然拿舊的時長去驗撞期與重疊
      const charged = applyPhotoCharge(visit, mine, ctx).visit;
      const { visit: after, blocked, at } = applyPhotoMove(cancelled(charged), mine, { guard });
      const check = checkCtxFor(groups, { customerId, date: after.date, visit: after }, freed);
      const { errors } = validateVisit(after, check);
      // 搬之前就疊著的那一對（身體組成＋體適能＋營養諮詢一起做、整組搬時間）不是改期造成的 —— 不因此不先勾
      const oldOf = new Map(mine.filter((i) => Number.isInteger(at[i.key])).map((i) => [at[i.key], i.existing.slotIndex]));
      const pairOf = (w) => w.slots.map((n) => oldOf.get(n) ?? n).sort((x, y) => x - y).join('|');
      const already = new Set(warningDetails(visit, check).filter((w) => w.source === 'overlap').map(pairOf));
      const warnings = warningDetails(after, check).filter((w) => mustSee(w) && !(w.source === 'overlap' && already.has(pairOf(w))));
      const bad = mine.flatMap((item) => {
        if (blocked[item.key]) return [[item.key, { adoptMove: false, adoptCharge: false, closeBlock: blocked[item.key] }]];
        const said = [...errors, ...warnings.filter((w) => w.slots.includes(at[item.key])).map((w) => w.text)];
        // 改期不先勾，扣法也不先勾（理由同 `flagMoved()`）
        return said.length ? [[item.key, { adoptMove: false, adoptCharge: false, moveWarnings: said }]] : [];
      });
      if (!bad.length) break;
      for (const [key, note] of bad) notes.set(key, note);
    }
  }
  return items.map((i) => (notes.has(i.key) ? { ...i, ...notes.get(i.key) } : i));
}

// ---------- 合併扣課 ----------

/**
 * 這一列做了幾分鐘：**課程那一格寫的分鐘與起訖算的，取較小的那個**（family-merge-round 05）。
 * Abovee 常多排 15 分空檔（「高能量 30」排 16:00–16:45），也有課程字寫 60、起訖只排 30 的（「SIS 60」排 16:15–16:45）——
 * 只看起訖的話 30＋45≠60，忘了勾的那一對認不出來、勾得對的那一對會被誤拆。兩個都讀不出來就是 null。
 */
function rowMinutes(item) {
  const end = aboveeEnd(item?.row?.time);
  const span = item?.startsAt && end ? toMinutes(end) - toMinutes(item.startsAt) : null;
  const said = Number(item?.course?.durationMin) || null;
  const spans = span > 0 ? span : null;
  return said && spans ? Math.min(said, spans) : (said ?? spans);
}

/** 這一列做到幾點（開始時間＋`rowMinutes()`）—— 「app 那一段蓋不蓋得住它」比這個，不比 Abovee 多排的那一格結束。 */
function rowEnd(item) {
  const minutes = rowMinutes(item);
  return item?.startsAt && minutes ? endOf(item.startsAt, minutes) : aboveeEnd(item?.row?.time);
}

/** 記一句裡那一列叫什麼：器材印別稱（沒有就全名），不是器材的列印課程。 */
function partLabel(item, master = {}) {
  const eq = (master.equipment ?? []).find((e) => e.id === item.course?.equipmentId);
  const course = (master.courses ?? []).find((c) => c.id === item.course?.courseId);
  const name = eq ? (eq.shortName || eq.name) : (course?.shortName || course?.name || clean(item.row?.course));
  const minutes = rowMinutes(item);
  return minutes ? `${name} ${minutes}` : name;
}

/**
 * 兩列像不像一對合併扣課：服務資源同一個人、兩列都是擇一池的器材、
 * 對到同一筆額度、那一筆的時長剛好是兩列加起來（60 ＝ 30＋30；**不寫死 60**，規則就是「額度分鐘＝兩列加起來」）。
 * 353 筆裡勾了的那三對都長這樣；兩列各自扣一筆 30 分的、兩列各 60 分扣兩次 60 的就不是。
 * 照片上沒有那一欄時靠它認；有那一欄時兩列沒勾（或只勾一列）也問它（family-merge-round 05，ADR-0185）。
 */
function looksMerged(a, b, ctx) {
  const who = normalizeAlias(a.row?.resource);
  if (!who || who !== normalizeAlias(b.row?.resource)) return false;
  if (!a.course?.equipmentId || !b.course?.equipmentId) return false;
  if (!a.entitlementId || a.entitlementId !== b.entitlementId) return false;
  const ent = liveEnts(ctx, a.customerId).find((e) => e.id === a.entitlementId);
  const total = (rowMinutes(a) ?? 0) + (rowMinutes(b) ?? 0);
  return ent?.type === 'pool' && Boolean(rowMinutes(a) && rowMinutes(b)) && Number(ent.durationMin) === total;
}

/**
 * 合併扣課（abovee-and-master/09）：Abovee 上兩列半小時、合起來扣一次 60 分。她 10/5：
 *
 * > 我選一段 60 分並且「記一句」自動寫「合併扣課：IN 30＋SIS 30」，試算表也要呈現合併扣課
 *
 * **一對**：兩列都是新的、沒取消、同一位、同一天、前一列的結束＝後一列的開始、**推出來的課程一樣**
 *（四選一含 ILIB，IN＋ILIB 不可以合成一段「IN 60」），而且：照片上有「合併扣課」那一欄就兩列都勾了；
 * 沒有那一欄就要長得像一對（`looksMerged()`）。
 *
 * 一對換成一列：開始時間、器材、治療師、診間照第一列，**用合起來的分鐘重挑額度**（每一半單獨挑會挑到
 * (30) 那一筆），記一句自動寫。`merged.parts` 留著原本那兩列 —— 「拆開成兩段」就換回去。
 *
 * 照片上勾了、旁邊找不到另一半的那一列：`mergeOrphan`，不預設打勾、排進要你看 —— 不默默記成一般的一段。
 *
 * **勾跟額度的分鐘對不起來時照分鐘、講一句**（family-merge-round 05，ADR-0185 推翻 ADR-0123「有那一欄就只看勾」）。
 * 她 11/9：「abovee 這個，主要是給櫃檯看的，所以有時候我可能會忘記勾，或是多勾…但是拍到 app 裡，真的要記錄扣額度時就不能出錯，所以要提醒」：
 *
 * | 照片上 | 額度 | 記成 | 旗標 |
 * |---|---|---|---|
 * | 兩列都沒勾（或只勾一列） | 分鐘＝兩列加起來（`looksMerged()`） | 一段、扣一次 | 合起來那一列 `mergeGuess`（`'none'`／`'one'`） |
 * | 沒有那一欄（只拍了一半、或舊照片） | 分鐘＝兩列加起來（`looksMerged()`） | 一段、扣一次 | `mergeGuess: 'noColumn'`（她 11/9 段四：也講一句） |
 * | 兩列都勾 | 合起來挑不到分鐘＝加起來的、兩列各自挑得到分鐘一樣的 | 兩段、各扣一次 | 兩列都 `mergeSplit`（`{ with: 另一列的 key, tail }`） |
 * | 其餘 | —— | 照勾（跟以前一樣） | —— |
 *
 * 句子在 `mergeMinutesSay()`（進 `mustSee`）；「拆開成兩段」照舊按得到（拆開之後沒有合回去的按鈕 —— 那是她拆的）。
 */
export function mergeRows(items, ctx, { hasColumn = false } = {}) {
  const pool = (items ?? []).filter((i) => i.kind === 'new' && !i.cancelled && i.customerId && i.date && i.startsAt
    && !i.isNth && !i.giftCourseId && !i.guestCourseId && i.course)
    .slice()
    // 家人那幾列與本人那幾列分開排（family-merge-round 03）：同一個時間兩人各一列時，本人那一對不會被家人那一列隔開
    // 兩位家人也分開排（ADR-0187）：同一個時間各一對時，列是交錯的
    .sort((a, b) => `${a.customerId}|${comerKey(a)}|${a.date}|${a.startsAt}`.localeCompare(`${b.customerId}|${comerKey(b)}|${b.date}|${b.startsAt}`));
  const pairs = new Map();
  const used = new Set();
  // 拆開的那兩列：列 → `{ with: 另一列的 key, tail }`（月底對帳照它配回一對，不自己照時間猜 —— 四列連著都勾時猜得出中間那一對，段四審查）
  const split = new Map();
  // **兩列都勾的那幾對先配**，剩下的才照分鐘配（段四審查）：沒勾、勾、勾三列連著時，一格一格往下配的話
  // 「沒勾＋勾」那一對先被照分鐘合走，勾得對的那一對被拆散（後一列變找不到另一半、少扣一次）
  const marksOf = (a, b) => [mergedMark(a.row?.merged), mergedMark(b.row?.merged)].filter(Boolean).length;
  for (const ticked of hasColumn ? [true, false] : [false]) {
    const rest = pool.filter((i) => !used.has(i.key));
    for (let k = 0; k + 1 < rest.length; k += 1) pairUp(rest[k], rest[k + 1], ticked);
  }

  function pairUp(a, b, ticked) {
    if (used.has(a.key) || used.has(b.key)) return;
    if (a.customerId !== b.customerId || a.date !== b.date || !sameWho(a, b)) return;
    if (aboveeEnd(a.row?.time) !== b.startsAt || a.course.courseId !== b.course.courseId) return;
    const marks = marksOf(a, b);
    if (ticked !== (hasColumn && marks === 2)) return;
    let merged = null;
    if (ticked) {
      merged = mergedItem(a, b, ctx);
      // 多勾了（這位的額度是單列的分鐘）：拆成兩段各扣一次、兩列都講
      if (!fitsMinutes(merged, rowMinutes(a) && rowMinutes(b) ? rowMinutes(a) + rowMinutes(b) : null, ctx)
        && fitsMinutes(a, rowMinutes(a), ctx) && fitsMinutes(b, rowMinutes(b), ctx)) {
        used.add(a.key);
        used.add(b.key);
        split.set(a.key, { with: b.key, tail: false }).set(b.key, { with: a.key, tail: true });
        return;
      }
    } else if (looksMerged(a, b, ctx)) {
      // 有那一欄卻沒勾全 → 照分鐘合、講一句；沒有那一欄也照分鐘合、也講一句（`'noColumn'`，她 11/9 段四：「合成一段＋也講一句」）
      merged = mergedItem(a, b, ctx, { guess: hasColumn ? (marks ? 'one' : 'none') : 'noColumn' });
    }
    if (!merged) return;
    used.add(a.key);
    used.add(b.key);
    pairs.set(a.key, merged);
  }

  return (items ?? []).flatMap((i) => {
    if (pairs.has(i.key)) return [pairs.get(i.key)];
    if (split.has(i.key)) return [{ ...i, mergeSplit: split.get(i.key) }];
    if (used.has(i.key)) return [];
    // 送的／體驗的列不扣，沒有「扣兩次」的風險 —— 不標（06）；一次性的段也不扣（ADR-0172），同一條
    if (hasColumn && i.kind === 'new' && !i.cancelled && !i.giftCourseId && !i.guestCourseId && mergedMark(i.row?.merged)) {
      return [{ ...i, mergeOrphan: true, checked: false }];
    }
    return [i];
  });
}

/** 排列用：本人在前、家人照是誰分。 */
const comerKey = (item) => (item.attendee
  ? `1${item.who?.customer?.id ?? (normalizeChartNo(item.row?.chartNo) || normalizeName(item.row?.name))}` : '0');

/** 這一列預選的那一筆額度，每次的分鐘是不是 `minutes`（挑不到、分鐘沒寫、讀不出幾分鐘都算不是）。 */
function fitsMinutes(item, minutes, ctx) {
  if (!item?.entitlementId || !minutes) return false;
  const ent = liveEnts(ctx, item.customerId).find((e) => e.id === item.entitlementId);
  return Number(ent?.durationMin) === minutes;
}

/**
 * 一對換成一列。`guess`：照分鐘合的、Abovee 沒勾全（`'none'` 兩列都沒勾、`'one'` 只勾一列、`'noColumn'` 照片上沒有那一欄）——
 * 要放在 `resolveItem()` 之後（它清掉整張一起看的旗標，換一位時那一句就不留著）。
 */
function mergedItem(a, b, ctx, { guess = null } = {}) {
  const [ma, mb] = [rowMinutes(a), rowMinutes(b)];
  const minutes = ma && mb ? ma + mb : null;
  const labels = [partLabel(a, ctx.master), partLabel(b, ctx.master)];
  const item = resolveItem({
    ...a,
    key: `${a.key}+${b.key}`,
    // 合起來的分鐘去挑額度：客戶同時有 (30) 與 (60) 時扣 (60) 那一筆
    course: { ...a.course, durationMin: minutes ?? a.course.durationMin },
    merged: { parts: [a, b], labels, minutes, note: `合併扣課：${labels.join('＋')}` },
  }, a.customerId, ctx);
  // 整張一起看才知道的那幾句（別列改期搬走才空出來、來的那一位自己身上另有一段、被扣那一位在別間另有一段…）重算那一下會弄丟 ——
  // 任一半有就帶著、合起來也不先勾（審查 12/1）
  const carried = Object.fromEntries(['ivBeside', 'freedBy', 'stuckBy', 'payerMaybe', 'familyBeside']
    .map((k) => [k, item[k] ?? a[k] ?? b[k] ?? null]).filter(([, v]) => v));
  const keep = Object.keys(carried).length ? { ...carried, checked: false } : {};
  return { ...item, ...(guess ? { mergeGuess: guess } : {}), ...keep };
}

/**
 * 合併扣課的勾跟額度的分鐘對不起來、照分鐘記的那一句（family-merge-round 05，ADR-0185）。**進 `mustSee`**（`warningsByRow()`）——
 * 會改變扣幾次。換一位之後旗標清掉、不講（`resolveItem()`）。
 */
export function mergeMinutesSay(item) {
  // 分鐘就是那一筆額度的分鐘：照分鐘合的是兩列加起來（`looksMerged()`），拆開的是單列（`fitsMinutes()`）
  // 照片上沒有那一欄：沒有勾可以比，不說「沒勾」（她 11/9 段四：「舊照片照分鐘合的也在『發現問題』講一句」）
  if (item?.mergeGuess === 'noColumn' && item.merged) {
    return [`照片上看不到「合併扣課」那一欄，這位的額度是 ${item.merged.minutes} 分一次 —— 照分鐘當成合併扣課、記成一段扣一次；是兩次的話按「拆開成兩段」`];
  }
  if (item?.mergeGuess && item.merged) {
    const said = item.mergeGuess === 'one' ? 'Abovee 只勾了一列合併扣課' : 'Abovee 沒勾合併扣課';
    return [`${said}，這位的額度是 ${item.merged.minutes} 分一次 —— 先當成一段、扣一次；是兩次的話按「拆開成兩段」`];
  }
  if (item?.mergeSplit) {
    return [`Abovee 勾了合併扣課，可是這位的額度是 ${rowMinutes(item)} 分一次 —— 先記成兩段、各扣一次`];
  }
  return [];
}

/** 合併扣課那一列底下那一行：「IN 30＋SIS 30 → 記成一段 60 分、扣一次」。 */
export function mergedLine(item) {
  const m = item?.merged;
  if (!m) return '';
  return `${m.labels.join('＋')} → 記成一段${m.minutes ? ` ${m.minutes} 分` : ''}、扣一次`;
}

/**
 * 合併扣課那一段只記第一台（`equipmentId`）—— 第二台要提醒的事（SIS 的體內金屬）不可以跟著消失
 *（ADR-0074：提醒不擋，但一定要看得到）。回的是要加進那一列提醒的句子。
 */
export function mergedNotices(item, customer, equipment = []) {
  const others = (item?.merged?.parts ?? []).slice(1)
    .map((p) => p.course?.equipmentId)
    .filter((id) => id && id !== item.equipmentId);
  return others
    .map((id) => (equipment ?? []).find((e) => e.id === id))
    .filter(Boolean)
    .map((eq) => ({ eq, reasons: noticeFlags(customer, eq) }))
    .filter((x) => x.reasons.length)
    .map(({ eq, reasons }) => `合併扣課的另一台 ${eq.name} 對「${reasons.join('、')}」要注意`);
}

/**
 * 這一列要不要排進「要你看」：對不上、或認不得人而且有得選（`none` 沒有候選，選不了）。
 * 確認層底下那一組與最上面那個數字都問這一支 —— 各寫一份的時候
 * 抬頭算了已取消的對不上、底下沒排，兩邊差一列。
 *
 * **Abovee 上已取消的：認不得人的不用看，對不上的要看**（ADR-0116）。以前已取消的一律跳過，
 * 於是 Abovee 上取消了、app 上還活著的那一段她看不到。課程不一樣的那種 `crossCheck()` 已經當成新的了，
 * 不會排進來喊。
 */
export const needsAttention = (item) => item?.kind === 'mismatch'
  // 治療師／診間不一樣：改得了的在「要改的」那一塊（07，`changeLines()`），不再排進來 —— 同一列兩邊都出現就是兩個地方各記一份。
  // 已完成鎖著、改不了的照舊要你看（只能提醒）
  || (item?.kind === 'recorded' && Boolean(item?.locked) && (item?.diffs ?? []).some((d) => d.app))
  // 扣法跟 Abovee 不一樣、那一段已完成鎖著（ADR-0154）：改不了，只能提醒
  || (item?.kind === 'recorded' && Boolean(item?.chargeChange) && Boolean(item?.chargeLocked))
  // app 上取消過的同一段（ADR-0144）：以前是「對不上」，現在是新的一段 —— 照舊排在最前面要她看
  // 照片上是回訪、這位走不了一般那一條（ADR-0169）：沒先按、沒先勾，要她決定是不是「健檢不是我排的」
  || (!item?.cancelled && item?.kind === 'new'
    && Boolean(item?.mergeOrphan || item?.movedFrom || item?.appCancelledSame || item?.noExam || item?.notMineHint || item?.bothSeconds
      || item?.ivBeside || item?.freedBy || item?.stuckBy || item?.payerMaybe || item?.familyBeside || looseCourse(item?.course)))
  // 照片上的預約狀態不合理或拿不準（03）：還沒到就寫完成／失約、日子過了還沒結案、讀不出來、兩張不一樣、
  // 合併扣課兩列不一樣、二返簽不成已完成 —— 這幾種都沒先勾好，要她決定（`photoRowSays()` 講為什麼）
  || (!item?.cancelled && item?.kind === 'new' && photoRowSays(item).length > 0)
  || (!item?.cancelled && item?.kind === 'unknown' && item?.who?.how !== 'none')
  // 已取消、認不得人的照舊不用看 —— 除了病歷號對得上剛好一位、他那一段在 app 上還活著的（P8，ADR-0186）
  || (item?.kind === 'unknown' && Boolean(item?.stillThere))
  // 名字對上、app 那一位沒有病歷號（ADR-0160）：沒先勾，要她看是不是同一個人
  || (!item?.cancelled && item?.kind !== 'unknown' && unverified(item))
  // 家人用別人的額度、被扣的那一位認不得（family-merge-round 03）：沒先勾，要她選扣誰的。她「換一位」選了人就不排了
  || (!item?.cancelled && (item?.kind === 'new' || item?.kind === 'unknown') && Boolean(item?.family) && !item.family.payerId
    && (item.customerId ?? null) === (item.who?.customer?.id ?? null));

/**
 * 「要你看」裡面收起來的那一種（中途發現 5，她 10/15：「應該不常發生…用收合的就好」）：**日子過了、Abovee 上還是待確認那三種**，
 * app 上沒有（新的那一列只剩「日子過了還沒結案」那一句）或 app 上也還沒結案（`bothOpen`）。拍一張比較舊的頁面時一次好幾列，
 * 排在最上面會把真的要決定的擠下去。別的理由也在的（二返簽不成、找不到另一半、取消過…）不收。
 */
export const pastStillOpen = (item) => (item?.kind === 'mismatch' && item.reason === 'bothOpen' && !item.closeBlock)
  || (item?.kind === 'new' && !item.cancelled && !newRowSay(item)
    && photoRowReason(item)?.code === 'pastOpen');

/** 照片上讀得到的每一個日期（`aboveeDate()` 的讀法，排好、不重複）。確認層靠它補讀那幾天的來訪。 */
export function aboveeDatesIn(transcripts = []) {
  const cells = (transcripts ?? []).flatMap((t) => (t?.rows ?? []).flatMap((r) => (Array.isArray(r) ? r : [])));
  return [...new Set(cells.map(aboveeDate).filter(Boolean))].sort();
}

/**
 * 最上面那一行：新的幾段、已經記了幾段、要你看幾段。
 * `absent`（`absentFromPhoto()` 的 `slots`）也算進「要你看」—— 底下那一組畫的就是它們，
 * 兩邊的數字要一樣（上一輪就差過一列）。
 */
export function summarizeAbovee(items = [], absent = []) {
  const count = (fn) => items.filter(fn).length;
  return {
    total: items.length,
    new: count((i) => i.kind === 'new' && !i.cancelled),
    // 兩邊都取消的那一列不算「已經記了」—— 它是已取消（ADR-0116）；要改的那幾段另外數（07）
    recorded: count((i) => i.kind === 'recorded' && !i.cancelled && !offersChange(i)),
    changes: count(offersChange),
    // 收起來的那幾列（`pastStillOpen()`）另外數，不算進「要你看」—— 抬頭的數字要跟攤開的那一組一樣
    attention: count((i) => needsAttention(i) && !pastStillOpen(i)) + (absent ?? []).length,
    // 照片上這個名字 app 裡沒有（列上標「app 裡沒有」）：不在「要你看」裡，以前抬頭一個字都不講 ——
    // 每一列都是這種時抬頭寫「照片上沒有讀到預約」（backlog 20）
    notInApp: count((i) => !i.cancelled && i.kind === 'unknown' && i.who?.how === 'none'),
    pastOpen: count((i) => needsAttention(i) && pastStillOpen(i)),
    cancelled: count((i) => i.cancelled),
    checked: count((i) => i.checked),
  };
}

/**
 * 確認層最上面那一行（`summarizeAbovee()` 的數字＋這一次已經記好的段數）。**照實講**：
 * 「照片上沒有讀到預約」只在一列都沒有時講 —— 底下列著東西、抬頭卻說沒讀到，她會以為照片拍壞了。
 * 已取消的平常不講（淡掉的那幾列一眼看得出來），只有整張都是取消的才講。
 */
export function aboveeSummaryLine(s, { saved = 0 } = {}) {
  const bits = [
    saved ? `記好了 ${saved} 段` : '',
    s.new ? `新的 ${s.new} 段` : '',
    s.changes ? `要改 ${s.changes} 段` : '',
    s.recorded ? `已經記了 ${s.recorded} 段` : '',
    s.attention ? `要你看 ${s.attention} 段` : '',
    s.notInApp ? `app 裡沒有 ${s.notInApp} 段` : '',
    s.pastOpen ? `過了還沒結案 ${s.pastOpen} 段` : '',
  ].filter(Boolean);
  if (bits.length) return bits.join('・');
  if (s.cancelled) return `已取消 ${s.cancelled} 段`;
  return '照片上沒有讀到預約';
}

// ---------- app 有、這次照片上沒有（ADR-0129）----------
//
// 她 2026-10-06：
//
// > 能不能同個月，如果有這次拍照沒有的來訪也列出，原因是我通常都會一次拍一個月一個人的所有壓表來訪，
// > 所以如果沒有拍到但是我app卻有紀錄的話那可能是錯的，如果已取消那abovee上也會標取消
// > 我拍照通常有兩種，一種是一次拍某段時間內的很多人，或是一個月內的一個人
//
// **一次確認層就是一頁**（Abovee 一頁 10 筆，一次最多兩張）。所以範圍預設是照片上第一列到最後一列之間，
// **兩頭那個時間不算**（翻頁常常切在同一天、同一個時間的中間）；知道是第一頁／最後一頁才往外放寬。
// 讀不出是第幾頁就不放寬 —— 少對幾段，好過把下一頁的喊成沒拍到。句子講「這次照片上沒有」，不講「Abovee 沒有」。
// 只講不改（ADR-0056、0116）：不勾、不存、不取消。

/** 這一列在照片上佔了哪幾個時間：開始時間＋合併扣課另一半的。 */
const timesOf = (i) => [i.startsAt, ...(i.merged?.parts ?? []).map((p) => p.startsAt)].filter(Boolean);

/** `75筆第1/8頁` → `{ total: 75, page: 1, pages: 8 }`。讀不到（或讀出來不合理）的那一格是 null。 */
export function aboveePage(text) {
  const s = clean(text);
  const total = s.match(/(\d+)\s*筆/);
  const at = s.match(/(\d+)\s*[/／]\s*(\d+)/);
  const page = at && Number(at[1]) >= 1 && Number(at[1]) <= Number(at[2]) ? at : null;
  return {
    total: total ? Number(total[1]) : null,
    page: page ? Number(page[1]) : null,
    pages: page ? Number(page[2]) : null,
  };
}

const pointKey = (p) => `${p.date} ${p.time ?? ''}`;
// 那一天所在那個月的頭尾（壓表那一支 `monthRange()`，不另算一次）
const monthStartOf = (iso) => monthRange(iso.slice(0, 7)).from;
const monthEndOf = (iso) => monthRange(iso.slice(0, 7)).to;

/** 照片上的列是不是由早到晚（讀不出時間的那幾列只比日期）。 */
function inOrder(points) {
  for (let k = 1; k < points.length; k += 1) {
    const [a, b] = [points[k - 1], points[k]];
    if (b.date < a.date) return false;
    if (b.date === a.date && a.time && b.time && b.time < a.time) return false;
  }
  return true;
}

/**
 * 這一次照片看得到哪幾段時間（ADR-0129）。有「姓名」那一欄的每一張是一段；
 * 兩張的頁數接得上（同一頁、或前後頁）就併成一段 —— 接不上（第 1 頁與第 3 頁）中間那一頁沒拍，不可以一起算。
 *
 * - `firstPage`／`lastPage`：讀得出是第一頁／最後一頁，或總筆數不多於這幾張的列數（`all`：每一列都在這裡）
 * - **列數照不重複的列算**（別張上同一列的只算一次，跟 `mergeAboveePhotos()` 同一支 `joinPages()`）——
 *   同一頁拍了兩次的話照張數加，15 筆的第一頁就會被算成「20 列 ≥ 15 筆、每一列都在這裡」（審查查到的）。
 *   **同一張裡同一個時間的兩列各算一列**（Abovee 的「N 筆」數的是列）
 * - 列不是照時間排的那一段：除非每一列都在這裡，不然丟掉 —— 別頁的列可能在任何一天
 *
 * Function 還沒重新部署（沒有起訖那兩格）時 `from`／`to` 是 null，照樣算得出來。
 *
 * @returns {{segments: {first: object, last: object, firstPage: boolean, lastPage: boolean, all: boolean}[],
 *            from: string|null, to: string|null, why: null|'noDates'|'unsorted'}}
 */
export function photoSpan(transcripts = []) {
  const list = transcripts ?? [];
  const from = list.map((t) => aboveeDate(t?.dateFromText)).find(Boolean) ?? null;
  const to = list.map((t) => aboveeDate(t?.dateToText)).find(Boolean) ?? null;
  const named = list.map((t, i) => ({ t, table: tableOf(t, i) })).filter((x) => x.table.hasName);
  const known = (p) => Boolean(p.page || p.total);
  // 頁數那一句可能在沒有姓名的那一半 —— 只有一張有姓名時，那一句就是它的
  const loose = named.length === 1 ? list.map((t) => aboveePage(t?.pageText)).find(known) ?? null : null;

  const pointsOf = (rows) => rows.map((r) => ({ date: aboveeDate(r.date), time: aboveeStart(r.time) })).filter((p) => p.date);
  const pieces = named.map(({ t, table }) => {
    const own = aboveePage(t?.pageText);
    return { points: pointsOf(table.rows), rows: table.rows, page: known(own) ? own : (loose ?? own) };
  }).filter((p) => p.points.length);
  if (!pieces.length) return { segments: [], from, to, why: 'noDates' };

  pieces.sort((a, b) => pointKey(a.points[0]).localeCompare(pointKey(b.points[0])));
  const runs = [];
  for (const p of pieces) {
    const last = runs[runs.length - 1];
    const step = last && last.page.page && p.page.page && last.page.pages === p.page.pages ? p.page.page - last.page.page : null;
    if (step === 0 || step === 1) {
      // 已經算過的列（同一頁拍了兩次、上下兩半重疊的那幾列）不再接一次 —— 接了的話順序看起來是亂的
      const joined = joinPages(last.rows, p.rows);
      last.points.push(...pointsOf(joined.extra));
      last.rows = joined.rows;
      last.page = { ...last.page, lastOf: p.page };
    } else {
      runs.push({ ...p, points: [...p.points], rows: [...p.rows] });
    }
  }

  let unsorted = false;
  const segments = [];
  for (const run of runs) {
    const total = run.page.total ?? run.page.lastOf?.total ?? null;
    const all = Boolean(total) && total <= run.rows.length;
    if (!all && !inOrder(run.points)) { unsorted = true; continue; }
    const sorted = [...run.points].sort((a, b) => pointKey(a).localeCompare(pointKey(b)));
    const end = run.page.lastOf ?? run.page;
    segments.push({
      first: sorted[0],
      last: sorted[sorted.length - 1],
      firstPage: all || run.page.page === 1,
      lastPage: all || (Boolean(end.page) && end.page === end.pages),
      all,
    });
  }
  if (!segments.length) return { segments, from, to, why: unsorted ? 'unsorted' : 'noDates' };
  return { segments, from, to, why: null };
}

/**
 * 一段的下界與上界。`key` 拿來比（`YYYY-MM-DD HH:MM`），`date`／`time` 拿來講。
 * 第一頁：讀得到「起」用那一天；讀不到、拍的是一個人、**而且每一列都在這裡**（`all`），用第一列那個月的一號；
 * 都沒有就從第一列（含）。不是第一頁：從第一列那個時間之後（不含 —— 同一個時間的別段可能在上一頁）。上界反過來。
 *
 * 「拍的是一個人」只是照這幾列猜的：很多人的列表最後一頁剛好只剩一位時也長這樣（審查查到的）。
 * 不是每一列都在這裡、又讀不到起訖時不猜整個月 —— 少對幾段，好過把別人查詢範圍外的喊成沒拍到。
 */
function boundsOf(seg, span, onePerson) {
  const { first, last } = seg;
  const month = onePerson && seg.all;
  let lo;
  if (seg.firstPage) {
    const base = span.from ?? (month ? monthStartOf(first.date) : null);
    lo = base
      ? { date: base < first.date ? base : first.date, time: null }
      : { date: first.date, time: first.time };
    lo.key = `${lo.date} ${lo.time ?? '00:00'}`;
    lo.open = false;
  } else {
    // 第一列讀不出時間：那一整天都不知道哪幾段在上一頁 —— 從隔天算起
    lo = { date: first.date, time: first.time, key: `${first.date} ${first.time ?? '24:00'}`, open: Boolean(first.time) };
  }
  let hi;
  if (seg.lastPage) {
    const base = span.to ?? (month ? monthEndOf(last.date) : null);
    hi = base
      ? { date: base > last.date ? base : last.date, time: null }
      : { date: last.date, time: last.time };
    hi.key = `${hi.date} ${hi.time ?? '24:00'}`;
    hi.open = false;
  } else {
    hi = { date: last.date, time: last.time, key: `${last.date} ${last.time ?? '00:00'}`, open: true };
  }
  return { lo, hi };
}

/** 那一段落不落在範圍裡。沒有開始時間的段（合併檔匯進來的）要整天都在裡面才算。 */
function within(range, date, startsAt) {
  const [start, stop] = startsAt ? [`${date} ${startsAt}`, `${date} ${startsAt}`] : [`${date} 00:00`, `${date} 23:59`];
  const { lo, hi } = range;
  const above = lo.open ? start > lo.key : start >= lo.key;
  const below = hi.open ? stop < hi.key : stop <= hi.key;
  return above && below;
}

/**
 * 這一次照片看得到哪幾段時間（`photoSpan()` → `boundsOf()`）。**「app 有、這次照片上沒有」（ADR-0129）與
 * 「Abovee 改了時間」（`flagMoved()`，abovee-status-follows-photo 05）共用這一支** —— 各算一次的話，
 * 一邊把 10:00 喊成沒拍到、另一邊卻當成拍到了去改期。照片上每一列都認出來、而且是同一位 → `customerId` 是他（放寬到整個月的那一條要它）。
 * **這個 `customerId` 只管範圍放不放寬，不管對誰**（ADR-0153）—— 對誰是 `photoWho()`，判準比這裡寬（一列沒認出來不退回對大家）；
 * 拿寬的那一個來放寬的話，很多人的列表最後一頁剛好只剩一兩位時會被放寬到整個月，`flagMoved()` 也跟著變。
 *
 * @returns {{customerId: string|null, ranges: {lo: object, hi: object}[], why: null|'noDates'|'unsorted'}}
 */
export function photoBounds(transcripts, items) {
  const span = photoSpan(transcripts);
  if (span.why) return { customerId: null, ranges: [], why: span.why };
  const ids = new Set((items ?? []).map((i) => i.customerId ?? null));
  const customerId = ids.size === 1 && !ids.has(null) ? [...ids][0] : null;
  return { customerId, ranges: span.segments.map((seg) => boundsOf(seg, span, Boolean(customerId))), why: null };
}

/** 照片上有幾位以上就當成「拍大家」（ADR-0153）：1～2 位只對那幾位。 */
export const EVERYONE_FROM = 3;

/**
 * 照片上有幾位（ADR-0153）：**看照片上的字，不看認不認得出來** —— 認人（`identifyCustomer()`）對不上時不挑人，
 * 拿它來數的話一列抄錯一個字就多一位「沒認出來的」。
 * 先照病歷號分組（補零、空白一樣）；沒有病歷號的那一列，名字跟某一組一樣或差一個字（`oneCharOff()`）→ 併進那一組，都不像 → 自己一組。
 * 拿不準的當成不同的兩位（寧可多算一位 —— 多算的代價是多對大家一次）。名字與病歷號都空的那一列不算人。
 *
 * @param {object[]} items `readAbovee()` 的那幾列（讀 `row.name`／`row.chartNo`，照片上的原字）
 * @returns {{label: string, chartNo: string, names: string[], items: object[]}[]} `label` 是照片上的原字（講的時候用）
 */
export function photoPeople(items = []) {
  const groups = [];
  const rows = (items ?? []).map((item) => ({
    item,
    no: normalizeChartNo(item?.row?.chartNo),
    name: normalizeName(item?.row?.name),
    text: clean(item?.row?.name),
    noText: clean(item?.row?.chartNo),
  })).filter((r) => r.no || r.name);
  const add = (g, r) => {
    if (r.name && !g.names.includes(r.name)) g.names.push(r.name);
    if (!g.label && r.text) g.label = r.text;
    g.items.push(r.item);
  };
  for (const r of rows.filter((x) => x.no)) {
    let g = groups.find((x) => x.chartNo === r.no);
    if (!g) groups.push(g = { label: '', chartNo: r.no, noText: r.noText, names: [], items: [] });
    add(g, r);
  }
  for (const r of rows.filter((x) => !x.no)) {
    let g = groups.find((x) => x.names.some((n) => n === r.name || oneCharOff(n, r.name)));
    if (!g) groups.push(g = { label: '', chartNo: '', noText: '', names: [], items: [] });
    add(g, r);
  }
  return groups.map(({ noText, ...g }) => ({ ...g, label: g.label || `病歷號 ${g.chartNo}` }));
}

/**
 * 「app 有、這次照片上沒有」對誰（ADR-0153，補 ADR-0129 的「對象」）。照片上（`photoPeople()`）1～2 位 → 只對那幾位：
 * 那幾列**認出來的人**（她「換一位」之後照她換的 —— 照片上一位、她說了是兩個人，認出來的為準）；
 * 其中一位一列都沒認出來 → 那一位先不對、講一句（`unknown`），**不退回對大家**。3 位以上（或一位都數不出來）→ 對大家（`customerIds: null`）。
 *
 * @returns {{customerIds: string[]|null, unknown: string[]}}
 */
export function photoWho(items = []) {
  const people = photoPeople(items);
  if (!people.length || people.length >= EVERYONE_FROM) return { customerIds: null, unknown: [] };
  const customerIds = [...new Set((items ?? []).map((i) => i?.customerId).filter(Boolean))];
  const unknown = people.filter((g) => !g.items.some((i) => i.customerId)).map((g) => g.label);
  return { customerIds, unknown };
}

/** 那一天那個時間落不落在這張照片看得到的範圍裡（`photoBounds()`）。 */
const inPhoto = (bounds, date, startsAt) => (bounds?.ranges ?? []).some((r) => within(r, date, startsAt));

/**
 * app 上有、這次照片上沒有的那幾段（ADR-0129）。確認層每畫一次就算一次 —— 她換了某一列是誰，結果跟著變。
 *
 * **對象**（`photoWho()`，ADR-0153）：照片上 1～2 位 → 只對那幾位（認出來的人）；3 位以上 → 範圍裡 app 上有來訪的每一位。
 * `everyone` → 不看照片上幾位、對每一位（月底對帳：一整個月、每一位都要對）。**範圍**照舊只看 `photoBounds()`。
 * **哪幾段算 app 有**：來訪還在、那一段還活著（未到也算 —— Abovee 上失約的那一列還在）、**那門課壓在 Abovee**
 *（`bookingSystemOf()`：健檢壓 Examine、HRV 不用壓，都不算；認不得的課照它的猜法算 Abovee）。
 * **哪幾段算照片上有**：同一位、同一天，而且開始時間一樣、**同一門課**（合併扣課的另一半也算，ADR-0186）；那一段沒有開始時間的話，
 * 照片上那一天有同一門課；被「搬了時間」指到的那一段也算；照片上那一位那一天有一列讀不出時間 → 那一天都算。
 * **照片上那一天那個時間有一列還沒認出是誰、課程一樣或認不出來** → 先不列（那一列可能就是他）。
 *
 * @param {object[]} transcripts 那一次的抄字（`photoSpan()` 讀）
 * @param {object[]} items `readAbovee()` 的那幾列（她改過之後的）
 * @param {{customers, visitsBy, master}} ctx
 * @param {{everyone?: boolean}} [opts]
 * @returns {{checked: {customerIds: string[]|null, unknown: string[], ranges: object[]}|null, why: null|'noDates'|'unsorted', slots: object[]}}
 *   `customerIds: null` ＝ 對每一位
 */
export function absentFromPhoto(transcripts, items, ctx, { everyone = false } = {}) {
  const list = items ?? [];
  if (!list.length) return { checked: null, why: null, slots: [] };
  const { ranges, why } = photoBounds(transcripts, list);
  if (why) return { checked: null, why, slots: [] };
  const { customerIds, unknown } = everyone ? { customerIds: null, unknown: [] } : photoWho(list);
  const courses = new Map((ctx.master?.courses ?? []).map((c) => [c.id, c]));
  const nameOf = (id, visit) => (ctx.customers ?? []).find((c) => c.id === id)?.name ?? visit?.customerName ?? '';

  const onPhoto = (who, date, slot, id) => {
    const here = list.filter((i) => i.date === date);
    // 照片上哪一列認的就是這一段（已經記了、對不上、改期的舊時間）
    if (here.some((i) => Number.isInteger(i.existing?.slotIndex) && `${i.existing.visitId}:${i.existing.slotIndex}` === id)) return true;
    // 已經認了 app 上某一段的列只算那一段（上面那一行比過了）—— 同一個時間同一門課 app 有兩段、照片一列時，另一段照樣要列；
    // 家人那一列講明了不是這一段的（`familyBeside`）也不算
    const covers = (i) => !Number.isInteger(i.existing?.slotIndex) && !i.familyBeside && spotsOf(i).some((x) => spotCovers(x, slot));
    // 還沒認出是誰的那一列可能就是他（時間一樣、課程一樣或認不出來的才算 —— 課程不一樣的不會是這一段，abovee-mail-replay/02）
    if (here.some((i) => !i.customerId && (!slot.startsAt || !i.startsAt || covers(i)))) return true;
    // 有「誰來的」的那一段只算家人那幾列（family-merge-round 03）；誰來的空著的照舊誰都算（舊資料可能就是家人那一段）
    const mine = here.filter((i) => i.customerId === who && (!attendeeOf(slot) || (Boolean(i.attendee) && sameAttendee(slot, i, ctx))));
    if (mine.some((i) => !i.startsAt)) return true;
    if (!slot.startsAt) return mine.some((i) => i.course?.courseId === slot.courseId);
    // **同一個時間要同一門課**（02）；那一列已經喊「做的不一樣」、「不只一種點滴」的就是在講這一段，不再列一次
    return mine.some((i) => covers(i) || (i.kind === 'mismatch' && i.reason === 'course' && i.startsAt === slot.startsAt)
      || i.ivBeside?.startsAt === slot.startsAt
      // 「改了時間」講的就是這一段（同一個時間的另一門課、另一種點滴不算）
      || i.movedFrom?.id === id);
  };

  const slots = [];
  const people = customerIds ?? Object.keys(ctx.visitsBy ?? {});
  for (const who of people) {
    for (const visit of ctx.visitsBy?.[who] ?? []) {
      if (!visit || visit.deletedAt || !isActive(visit) || !visit.date) continue;
      (visit.slots ?? []).forEach((slot, index) => {
        if (!isLiveSlot(slot)) return;
        if (bookingSystemOf(courses.get(slot.courseId) ?? null) !== 'Abovee') return;
        if (!inPhoto({ ranges }, visit.date, slot.startsAt)) return;
        if (onPhoto(who, visit.date, slot, `${visit.id}:${index}`)) return;
        slots.push({
          key: `${visit.id}:${index}`,
          customerId: who,
          customerName: nameOf(who, visit),
          visitId: visit.id,
          date: visit.date,
          startsAt: slot.startsAt ?? null,
          slotIndex: index,
          name: slotName(slot, ctx.master ?? {}, 'short'),
          status: slotStatus(visit, slot),
        });
      });
    }
  }
  slots.sort((a, b) => `${a.date}|${a.startsAt ?? ''}|${a.customerName}`.localeCompare(`${b.date}|${b.startsAt ?? ''}|${b.customerName}`));
  return { checked: { customerIds, unknown, ranges }, why: null, slots };
}

const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const pointSay = (p) => (p.time ? `${md(p.date)} ${p.time}` : md(p.date));
/** 照片上那幾位還沒認出是誰（ADR-0153，名字照照片上的原字）—— `absentSay()` 與 `absentShown()` 同一句 */
const notYetOf = (unknown) => `照片上的 ${unknown.join('、')} 還沒認出是誰`;

/**
 * 那一塊上面那一句：對了誰（一位、兩位、每一位，ADR-0153）、哪一段日期、結果。**講「這次照片上沒有」，不講「Abovee 沒有」** —— 可能在別頁。
 * 照片上有一位還沒認出是誰（`unknown`）→ 接一句「照片上的 ○○ 還沒認出是誰，先沒對」（名字照照片上的原字）。
 * 沒有對的時候講為什麼（不然她分不出沒列出來是「沒有」還是「沒檢查」）。照片上一列都沒有就不講。
 *
 * @param {ReturnType<typeof absentFromPhoto>} result
 * @param {{id: string, name: string}[]} customers
 */
export function absentSay(result, customers = []) {
  if (result?.why === 'unsorted') {
    return '照片上的列不是照時間排的，看不出這一頁是哪一段時間 —— 沒有對「app 有、這次照片上沒有」。';
  }
  if (result?.why === 'noDates') return '照片上讀不到日期 —— 沒有對「app 有、這次照片上沒有」。';
  if (!result?.checked) return '';
  const { customerIds, unknown = [], ranges } = result.checked;
  const notYet = unknown.length ? notYetOf(unknown) : '';
  if (customerIds && !customerIds.length) return `${notYet} —— 沒有對「app 有、這次照片上沒有」。`;
  const when = ranges.map(({ lo, hi }) => `${pointSay(lo)}–${pointSay(hi)}`).join('、');
  const names = (customerIds ?? []).map((id) => (customers ?? []).find((c) => c.id === id)?.name ?? '').filter(Boolean).join('、');
  const scope = customerIds ? `對過 ${names} ${when} 在 app 上的段` : `對過 ${when} 每一位在 app 上的段`;
  const n = result.slots.length;
  const said = n ? `${scope}：這 ${n} 段這次照片上沒有。` : `${scope}：都在這次的照片上。`;
  return notYet ? `${said}${notYet}，先沒對。` : said;
}

/**
 * 「app 有、這次照片上沒有」那一塊在「發現問題」那一頁講什麼、算幾件（ADR-0170）。
 *
 * - 都在照片上 → **不畫、0 件**（ADR-0129 那一句「都在這次的照片上」她劃掉了：「發現問題」那一顆灰掉就是檢查過了、沒事）
 * - 沒拍到的段 → 照段數；照片上有一位還沒認出是誰（ADR-0153）再加一件。句子照舊是 `absentSay()`
 * - 只有「還沒認出是誰」→ 只講那一句、算一件（不接「都在這次的照片上」）
 * - 沒有對（列不是照時間排、讀不到日期、照片上的人一個都沒認出）→ 照講、算一件：那時候 0 件不等於沒事
 *
 * @param {ReturnType<typeof absentFromPhoto>} result
 * @param {{id: string, name: string}[]} customers
 * @returns {{say: string, count: number}}
 */
export function absentShown(result, customers = []) {
  if (result?.why) return { say: absentSay(result, customers), count: 1 };
  if (!result?.checked) return { say: '', count: 0 };
  const { customerIds, unknown = [] } = result.checked;
  const n = result.slots?.length ?? 0;
  if (customerIds && !customerIds.length) return { say: absentSay(result, customers), count: 1 };
  if (n) return { say: absentSay(result, customers), count: n + (unknown.length ? 1 : 0) };
  if (unknown.length) return { say: `${notYetOf(unknown)}，先沒對。`, count: 1 };
  return { say: '', count: 0 };
}

/**
 * 「發現問題」那一頁列哪幾件、N 是多少（ADR-0170）。**畫面照它回的畫，那一顆上的 N 就是它的 `count`** ——
 * 各算一份的話 N 會跟列出來的對不上。
 *
 * - `notes`：照片層級的問題，一種一件（`statusColumn`：沒拍到「預約狀態」那一欄、`mismatch`：左右兩張列數不一樣、
 *   `noNames`：沒有姓名那一欄；`noRows`：一列都沒讀到）。左右兩半正常配上（`halves`）不是問題，不列
 * - `changes`：「要改的」那一塊管的列（`offersChange()`；照列數，同抬頭的「要改 N 段」）
 * - `look`／`later`：「要你看」與收起來的「日子過了還沒結案」—— 打開這一層時定的那幾列排前面（呼叫端記著，之後不跟著跳），
 *   之後才變成要看的（`needsAttention()`）接在後面
 * - `flagged`：「有提醒的」—— 辨識結果上有紅字短標記（`rowTag()`，連還差一步）、或列底下有一句（`hasRowNote()`），
 *   又不在 `look`／`later` 裡的列。標記與整句一對一：她在辨識結果看到一個 ⚠，切過來一定找得到那一列
 * - `absent`：`absentShown()`
 * - `count`：不重複的列（同一列在兩塊只算一件）＋沒拍到的段與那幾句＋照片層級
 *
 * @param {object[]} items **還沒記的**列（記好了的不算也不列）
 * @param {ReturnType<typeof photoDayPlan>|null} plan
 * @param {{attention?: Set<string>, later?: Set<string>, absent?: object, customers?: object[], pairing?: string,
 *          noStatusColumn?: string|null}} [o]
 * @returns {{notes: string[], changes: string[], look: string[], later: string[], flagged: string[],
 *            absent: {say: string, count: number}, count: number}}
 */
export function problemsPage(items = [], plan = null, {
  attention = new Set(), later = new Set(), absent = null, customers = [], pairing = 'single', noStatusColumn = null,
} = {}) {
  const list = items ?? [];
  const notes = [
    ...(statusColumnSay({ noStatusColumn }) ? ['statusColumn'] : []),
    ...(pairing === 'mismatch' ? ['mismatch'] : []),
    ...(pairing === 'noNames' ? ['noNames'] : []),
    ...(pairing === 'noRows' ? ['noRows'] : []),
  ];
  const keys = (fn) => list.filter(fn).map((i) => i.key);
  const changes = keys(offersChange);
  // 打開之後才變成要看的（她換了一位、那一段跟照片對不上，審查 R1）接在後面：`attention` 是「位置不跳」，不是「名單不變」
  const lateLook = (i) => !attention.has(i.key) && needsAttention(i);
  const isLater = (i) => later.has(i.key) || (lateLook(i) && pastStillOpen(i));
  const look = [...keys((i) => attention.has(i.key) && !isLater(i)), ...keys((i) => lateLook(i) && !isLater(i))];
  const stale = keys(isLater);
  const flagged = keys((i) => !attention.has(i.key) && !isLater(i) && !lateLook(i) && (Boolean(rowTag(i, plan)) || hasRowNote(i)));
  const gone = absentShown(absent, customers);
  const rows = new Set([...changes, ...look, ...stale, ...flagged]);
  return { notes, changes, look, later: stale, flagged, absent: gone, count: notes.length + rows.size + gone.count };
}

/**
 * 這一列底下有沒有一句話要講（「發現問題」那一頁畫的那幾行，`aboveeConfirm.js` 的 `hintsHtml()`）：
 * 為什麼沒先勾（`newRowSay()`、`partialSay()`、`repeatSay()`、不會寫進去的那幾列的 `photoRowSays()`）、
 * 認得但不是一字不差（`nearSay()`）、已完成鎖著的那一段跟照片不一樣（`locked` 的 `diffs`）。
 * 這幾句以前收著也畫（ADR-0116、0128）；只有一句、不在要你看、也沒有紅字的列不收進那一頁的話，
 * 那一句只剩點開才看得到，「發現問題 0」灰掉講的「沒事」也不是真的（段二（續）中途發現）
 */
export function hasRowNote(item) {
  if (!item) return false;
  return Boolean(newRowSay(item) || partialSay(item) || repeatSay(item) || nearSay(item)
    || (!wantsWrite(item) && photoRowSays(item).length)
    || (item.kind === 'recorded' && item.diffs?.length && item.locked));
}

/**
 * 那一塊底下那一顆的字：按下去會發生什麼（句子在 domain，同 `newRowSay()`、`mismatchSay()`）。
 * 有勾起來還沒記的 → 先走既有的存檔、記好才換頁；沒有 → 直接去。**兩種都講照片不會留著**（ADR-0101）——
 * 她看完那幾段之前不可以因為按了什麼而失去那張照片、卻沒有被告知。去的是第一段那一天（日曆上那個月的其餘幾段一翻就到）。
 */
export function goneButtonSay(pending, date) {
  const day = shortDate(date);
  return pending
    ? `先記勾起來的 ${pending} 段，再去日曆 ${day}（照片不會留著）`
    : `去日曆 ${day}（照片不會留著）`;
}

/**
 * 打開確認層時要補讀哪幾天的來訪：照片上讀得到的每一個日期（含起訖那兩格），放寬到整個月 ——
 * 範圍可能放寬到「起」那一天或整個月（`boundsOf()`），讀少了會把有的喊成沒有。多讀一兩個月不貴。
 */
export function aboveeLoadRange(transcripts = []) {
  const dates = [
    ...aboveeDatesIn(transcripts),
    ...(transcripts ?? []).flatMap((t) => [aboveeDate(t?.dateFromText), aboveeDate(t?.dateToText)]),
  ].filter(Boolean).sort();
  if (!dates.length) return null;
  return { from: monthStartOf(dates[0]), to: monthEndOf(dates[dates.length - 1]) };
}

/** 一列交給 `slotFromPicks()` 的那一份。 */
export function picksOf(item) {
  return {
    entitlementId: item.isNth || item.notMine ? null : item.entitlementId,
    isNth: Boolean(item.isNth),
    // 「健檢不是我排的」（ADR-0169）：標記＋返數交給 `slotFromPicks()` 那一條（它贏）。只認 `true`
    examNotMine: item.notMine === true,
    // 一次性的段（ADR-0172）：一次性客人每一段都是（「健檢不是我排的」、n返 也是）；轉成我的客戶之後還欠的那一場也是。
    // 課程是那一顆按的那一門
    oneTime: item.guest === true || Boolean(item.guestCourseId),
    courseId: item.guestCourseId ?? null,
    giftCourseId: item.giftCourseId ?? null,
    // 沒有 giftCourseId 的列這一格不算數（`slotFromPicks()` 只在走送的／體驗那一條時讀它）
    giftKind: item.giftCourseId ? (item.giftKind ?? 'trial') : null,
    equipmentId: item.equipmentId,
    ivProductId: item.ivProductId,
    startsAt: item.startsAt,
    roomId: item.roomId,
    bed: null,
    therapistId: item.therapistId,
    doctorId: item.doctorId,
    // 返數只有 n返 與「健檢不是我排的」交出去（後者二返是 2；`null` ＝ 還沒選，`slotFromPicks()` 擋「先選第幾返」）
    nth: item.isNth || item.notMine ? (item.nth ?? null) : null,
    followupForVisitId: item.followupForVisitId,
    minutes: item.minutes ?? null,
    // 合併扣課那一段身上那一句（她 10/5）。記一句是她的欄位，之後改掉也可以
    note: item.merged?.note ?? null,
    // 家人用這一位的額度（family-merge-round 03，ADR-0183）：照片上的名字＋關係。本人那一段 `null`，`slotFromPicks()` 不寫這一格
    attendee: item.attendee ?? null,
  };
}

// ---------- 組成來訪 ----------

/**
 * 勾起來的那幾列 → 一位一天一筆來訪（ADR-0083）。同一天已經有收得下的就併進去。
 *
 * @returns {{groups: {key: string, customerId: string, customerName: string, date: string,
 *                     visit: object, items: object[], reopened: boolean, afterClosed: boolean}[],
 *            problems: Record<string, string[]>}}
 *   `problems`：勾了卻組不起來的那幾列（還沒選額度、沒有時間），照列的 key。
 *   `afterClosed`：那一天已經結案了（已完成／未到），所以這幾段另開一次新的來訪（ADR-0083）——
 *   確認框要講出來（`consequences.js` 的 `closedDayLine()`）。問的是 `sameDayState()`，跟日曆同一支。
 *   `at`：每一列在那一筆來訪裡是第幾段（列的 key → 位置）—— 提醒要歸到它講的那一列（`warningsByRow()`）
 *   `blocked`：照片寫課程完成、卻簽不成已完成的二返／n返（列的 key → `cannotClose()` 的為什麼），那一段記成待確認
 *   `freed`：照片上已經放掉、記成已取消的那幾段（在那一筆來訪裡的位置）—— 存的時候交給 `save()` 的 `freed`，
 *   「取消 Abovee」一出生就勾好（abovee-status-follows-photo 02）
 *
 * **每一段的狀態照照片**（03，`photoSlotStatus()`），整筆照時段推（`visitWithSlot()`、`withPlannedSlot()`）。
 * **同一組（一位一天）的段一律接進這一組自己那一筆**：要不要併進 app 上那一天既有的那一筆只在第一段問 ——
 * 以前每一段都重問，第一段把新的那一筆推成已完成之後，第二段另開一筆、把第一段蓋掉。
 *
 * 二返／n返 照片寫完成、接的那一次健檢還沒做完（ADR-0145）：**組好整批再看一次**（同一張照片上還沒存的健檢要算進去，
 * `visitsForCheck()`），擋到的那幾段改成待確認、整批重組一次。擋的依據只有健檢那幾段 —— 二返改成待確認不會讓別段變，
 * 所以重組一次就定了。
 */
export function planAbovee(items, ctx) {
  const first = composeGroups(items, ctx, new Map());
  const blocked = blockedInGroups(first.groups, items, ctx);
  const { groups, problems } = blocked.size ? composeGroups(items, ctx, blocked) : first;
  for (const g of groups) {
    g.blocked = Object.fromEntries(g.items.filter((i) => blocked.has(i.key)).map((i) => [i.key, blocked.get(i.key)]));
  }
  return { groups, problems };
}

/** `planAbovee()` 的一圈：勾著的列組成一位一天一筆。`blocked` 裡的那幾列記成待確認。 */
function composeGroups(items, ctx, blocked) {
  const { courses = [], equipment = [], ivProducts = [] } = ctx.master ?? {};
  const byId = new Map((ctx.customers ?? []).map((c) => [c.id, c]));
  const groups = new Map();
  const problems = {};

  const chosen = (items ?? []).filter((i) => i.checked && i.customerId && i.kind === 'new')
    .slice()
    .sort((a, b) => `${a.customerId}|${a.date}|${a.startsAt}`.localeCompare(`${b.customerId}|${b.date}|${b.startsAt}`));

  for (const item of chosen) {
    const status = blocked.has(item.key) ? INITIAL_STATUS : photoSlotStatus(item, ctx.today);
    const { slot, errors } = slotFromPicks({ ...picksOf(item), status, cancelReason: item.row?.cancelReason ?? null }, {
      courses, equipment, ivProducts,
      entitlements: ctx.entitlementsBy?.[item.customerId] ?? [],
      visits: ctx.visitsBy?.[item.customerId] ?? [],
    });
    if (!item.date) errors.push('讀不出是哪一天');
    if (errors.length || !slot) {
      problems[item.key] = errors;
      continue;
    }

    const key = `${item.customerId}|${item.date}`;
    const customerName = byId.get(item.customerId)?.name ?? '';
    const group = groups.get(key) ?? {
      key, customerId: item.customerId, customerName, date: item.date, visit: null, items: [], reopened: false,
      afterClosed: false, at: {}, freed: [],
    };
    // 第一段才問那一天有沒有收得下的那一筆；接下來的段接進這一組自己那一筆（`withPlannedSlot()`）
    const step = group.visit
      ? withPlannedSlot(group.visit, slot)
      : intoDayClosedByPhoto(ctx, key, slot)
        ?? visitWithSlot({ customerId: item.customerId, customerName }, item.date, slot, ctx.visitsBy?.[item.customerId] ?? []);
    // 這一組的第一段沒有併進任何一筆、而那一天有結案的 → 另開一次（同一組接下來的段併進剛開的那一筆）
    if (!group.visit && !step.merged) {
      group.afterClosed = sameDayState(ctx.visitsBy?.[item.customerId] ?? [], item.customerId, item.date).closed.length > 0;
    }
    group.visit = step.visit;
    // 新的一段一律接在尾巴（`withExtraSlot()`、新的一筆照順序接）
    group.at[item.key] = step.visit.slots.length - 1;
    if (slot.status === 'cancelled') group.freed.push(group.at[item.key]);
    group.reopened = group.reopened || Boolean(step.merged?.reopened ?? step.reopened);
    group.items.push(item);
    groups.set(key, group);
  }

  return { groups: [...groups.values()], problems };
}

/**
 * **拍照之前還開著、被這一張照片結掉（改成已完成／未到／已取消）的那一天**，新的段照樣併進那一次（10/16 審查，她：「好，可以改」）。
 *
 * `photoDayPlan()` 先套照片要改的、再組新的段（要不要併、那一天結案了沒看改完之後的）—— 只看改完之後的話，
 * 「今天 10:00 照片寫課程完成、15:00 新約了一段」會另開一次來訪：客戶詳情、進度追蹤那一天兩列、待辦中心的確認／簽療程單分兩列、
 * 資料健檢「同一天有兩筆來訪」列出來。拍照之前那一天還開著，就照一天一次（ADR-0083）；拍照之前就結案了的照舊另開一次。
 *
 * `ctx.openBefore`：`客戶|日期` → 拍照之前那一天開著的那一筆（id、當時的整筆狀態），只有 `photoDayPlan()` 給。沒有、或那一筆改完還開著 → `null`（照 `visitWithSlot()`）。
 * 整天原本談定的（已確認）接一段待確認的，照 `withExtraSlot()` 的說法算 `reopened`（確認框講 `settledDayLine()`）；
 * 整天被照片取消、接了一段活著的之後不再是取消：整天身上取消的那幾格清掉。
 */
function intoDayClosedByPhoto(ctx, key, slot) {
  const was = ctx.openBefore?.get(key);
  if (!was) return null;
  const [customerId] = key.split('|');
  const day = (ctx.visitsBy?.[customerId] ?? []).find((v) => v?.id === was.id);
  if (!day || acceptsMoreSlots(day.status)) return null;
  // 整天被照片取消、接的這一段是活著的：**整天先不是取消**（`slotStatus()` 遇到整筆取消會把每一段都當成取消 ——
  // 新接的這一段也會被蓋掉），每一段落下自己的狀態、整天取消的那幾格清掉，再接上去照時段推
  const base = day.status === 'cancelled' && slot.status !== 'cancelled'
    ? { ...day, slots: (day.slots ?? []).map((x) => ({ ...x, status: slotStatus(day, x) })), status: INITIAL_STATUS,
      cancelledAt: null, cancelReason: null, released: null }
    : day;
  const { visit } = withExtraSlot(base, slot);
  return { merged: { visit, reopened: was.status === 'confirmed' && slot.status === INITIAL_STATUS }, visit };
}

/**
 * 組好的那幾組裡，照片寫課程完成、記成已完成的二返／n返，接的那一次健檢還沒做完（`cannotClose()`，ADR-0145）。
 * 那一次健檢拿**記完之後**的那一份找（`afterPhoto()`：連這一次別組要記的、照片要改的狀態一起）。
 *
 * @returns {Map<string, {examVisitId: string, examDate: string, status: string|null}>}
 */
function blockedInGroups(groups, items, ctx) {
  const out = new Map();
  for (const g of groups) {
    const entitlements = ctx.entitlementsBy?.[g.customerId] ?? [];
    let visits = null;
    for (const item of g.items) {
      const index = g.at[item.key];
      const slot = g.visit.slots[index];
      if (slot?.status !== 'done' || !slot.followupForVisitId) continue;
      // 記完之後的樣子（`afterPhoto()`）：接的那一次健檢可能這一次才從照片改成已完成（04）
      visits ??= afterPhoto(g.customerId, groups, items, ctx);
      const visit = visits.find((v) => v.id === plannedId(g)) ?? g.visit;
      const why = cannotClose(visit, index, [], { entitlements, visits, coursesById: chainCoursesOf(ctx) });
      if (why) out.set(item.key, why);
    }
  }
  return out;
}

// ---------- 一位一天一份計畫（abovee-status-follows-photo 06）----------
//
// 「拍完、記錄之後那一天長什麼樣」只算一次：確認層的驗證與提醒（`plan()`）、確認框（`aboveeConsequences()`）、
// 真的寫入（`record()` → `writePhotoPlan()`）**三邊都只讀 `photoDayPlan()`**。以前三邊各算一份 —— 照片上「舊時間已取消＋
// 新時間的二返」、合併扣課的後一半、同一天兩筆的那一天，三邊講三種結果（lessons 一、五）。

/** 這一列這一次會寫進去嗎：勾著的新的、按著的「改成 Abovee 的」、打著勾的改狀態（04）與改期（05）。 */
export const wantsWrite = (item) => Boolean(item?.customerId) && (
  (item.kind === 'new' && Boolean(item.checked))
  || (Boolean(item.adopt) && (item.diffs?.length ?? 0) > 0)
  || (Boolean(item.statusChange) && Boolean(item.adoptStatus))
  || (Boolean(item.chargeChange) && Boolean(item.adoptCharge))
  || (Boolean(item.move) && Boolean(item.adoptMove)));

/**
 * 確認框那一句「病歷號記成 …」（ADR-0160）：`items` 裡這一次會寫的那幾列（`wantsWrite()` —— 新的一段，也連「要改的」那幾行：
 * 改狀態、改期、扣法、治療師／診間）。寫入那一側記的是記好的那幾列（`savedKeys`），而會被記好的就是這幾列 ——
 * 以前確認框只數勾著的新列，改期那一列存下去照樣記上號碼、框上一句都沒講（段四審查）。
 */
export function photoChartNos(items, customers) {
  return chartNoWrites((items ?? []).filter(wantsWrite)
    .map((i) => ({ who: i.who, chartNo: i.row?.chartNo, customerId: i.customerId })), customers);
}

/**
 * 底下那一顆要數的（10/16 審查）：她勾著的那幾列（`wanted`，`wantsWrite()` 的）裡，**這一份計畫真的會寫的**記新的幾段、改既有的幾段；
 * 還差一步的（`problems`）與這一次改不成的（不在任何一筆 `writes` 裡，例：她看到的那一段剛在別的地方改過、二返簽不成）。
 * 以前那一顆數的是勾著的：每一件都改不成時照樣寫「改這 1 段」、按得下去，按了什麼都沒發生。
 */
export function recordBar(wanted = [], plan = {}) {
  const going = new Set((plan.writes ?? []).flatMap((w) => w.keys));
  const will = wanted.filter((i) => going.has(i.key));
  const fresh = will.filter((i) => i.kind === 'new').length;
  return {
    fresh,
    changed: will.length - fresh,
    stuck: wanted.filter((i) => plan.problems?.[i.key]).length,
    cannot: wanted.filter((i) => !going.has(i.key) && !plan.problems?.[i.key]).length,
  };
}

/** 那一顆上面那一句（還差一步、這一次改不成、還沒勾）。 */
export function recordBarSay({ fresh = 0, changed = 0, stuck = 0, cannot = 0 } = {}) {
  if (stuck) return `勾起來的有 ${stuck} 段還差一步，點開補上`;
  if (cannot) return `勾起來的有 ${cannot} 段這一次改不成（「發現問題」那一頁「要改的」那一塊寫著為什麼）`;
  return fresh + changed ? '' : '勾起要記的那幾段';
}

/** 那一段現在扣不扣著它的額度（1／0）。`counts()` 一段一段加起來就是它（`slotOutcome()`）。 */
const charge = (visit, index) => (visit && chargesEntitlement(visit, visit.slots?.[index]) ? 1 : 0);

/**
 * 這一批勾著的列記完之後，每一位每一天長什麼樣。**組法**：重讀的那一份 → 「改成 Abovee 的」（`adoptAbovee()`）→
 * 照片的狀態（`applyPhotoStatus()`）→ 改期（`applyPhotoMove()`）→ 新的段（`planAbovee()`，**拿改完之後的那一份組** ——
 * 要不要併進那一天、那一天結案了沒，看的是改完之後的）。閘門（二返簽不成已完成）拿記完之後的全部來訪問（`afterPhoto()`）。
 *
 * **驗證拿改完之後的那一天**：取消掉的那一段不再佔著那一次健檢、不再算進超用。新的段的錯誤照舊擋那一組（`problems`）；
 * 改期那一段的錯誤擋那一列（那一筆不寫）；改狀態與換治療師／診間只拿提醒（舊資料本來就可能驗不過，不可以因此改不了狀態）。
 *
 * @param {object[]} items 這一次還沒記的列（她看到的那一份）
 * @param {{customers, entitlementsBy, visitsBy, master, today, partial?}} ctx `visitsBy` 是讀回來的全部來訪
 * @param {{at?: string}} [o]
 * @returns {{
 *   groups: object[], problems: Record<string, string[]>, warningsBy: Record<string, string[]>, mustSeeBy: Record<string, string[]>,
 *   tagBy: Record<string, {source: string, kind?: string}[]>,
 *   writes: {id: string, customerId: string, customerName: string, date: string, visit: object, before: object|null,
 *            freed: number[], keys: string[], adds: object|null, touch: object|null, pressed: boolean}[],
 *   missed: object[], rows: {key: string, customerId: string, date: string, kind: 'new'|'status'|'move'|'adopt', to?: string,
 *                            charge: number, fields?: string[]}[],
 *   before: Record<string, object[]>, after: Record<string, object[]>, deltas: Record<string, object[]>,
 * }}
 *   `writes`：要存的每一筆，**照存的先後**（被接著的那幾筆先存，ADR-0145）；`id` 是 `plannedId()`（新的一筆是暫時的）、
 *   `freed` 給 `save()`（「取消 Abovee」一出生就勾好，02）、`keys` 是這一筆寫進去的那幾列、`pressed` 是那一天有沒有一段活著的新段（標壓完）。
 *   `rows`：每一列做了什麼、那一筆額度因此差幾次（`charge`：扣 +1、還 −1；跟 `counts()` 一段一段加起來同一個數）。
 *   `deltas`：每一位每一筆額度前後的差（`countDeltas()`）—— `rows` 的 `charge` 加起來就是它的 `remaining` 的負數
 *   `slotAfter`：這一次會寫進去的每一列（列的 key）→ 寫進去的那一筆與那一段（`{ visit, slot }`）—— 「要改的」勾著的那幾件已經套好
 *   `tagBy`：`mustSeeBy` 每一句從哪裡來（同一列、同樣多、同一個順序）—— 收著的列那個紅字短標記讀它（`rowTag()`，ADR-0170）。
 *   `mustSeeBy` 照舊只有字串（確認框與好幾支測試讀它）
 */
export function photoDayPlan(items, ctx, { at = new Date().toISOString() } = {}) {
  const list = items ?? [];
  const changes = list.filter((i) => i.kind !== 'new' && i.existing?.visitId && wantsWrite(i));
  const visitsBy = { ...(ctx.visitsBy ?? {}) };
  const touched = new Map();
  const missed = [];
  for (const customerId of new Set(changes.map((i) => i.customerId))) {
    const guard = { entitlements: ctx.entitlementsBy?.[customerId] ?? [], visits: afterPhoto(customerId, [], list, ctx), coursesById: chainCoursesOf(ctx) };
    visitsBy[customerId] = (ctx.visitsBy?.[customerId] ?? []).map((v) => {
      const mine = changes.filter((i) => i.customerId === customerId && i.existing.visitId === v?.id);
      if (!mine.length) return v;
      const adopts = mine.filter((i) => i.adopt && i.diffs?.length);
      const adopted = adoptAbovee(v, adopts);
      // 扣法（ADR-0154）排在狀態之前：狀態那一步核對的開始時間、課程、狀態它一格都不動
      const charged = applyPhotoCharge(adopted.visit, mine, ctx);
      const status = applyPhotoStatus(charged.visit, mine, { at, guard });
      const moved = applyPhotoMove(status.visit, mine, { at, guard });
      // 記著沒改成的是哪一格（`missedField`）：同一列一件改成了、一件沒改成時，存完只拿掉那一個勾（10/16 審查）
      const tag = (list, field) => list.map((m) => ({ ...m, missedField: field }));
      missed.push(...tag(adopted.missed.map((m) => ({ ...m, missedWhy: 'stale' })), 'adopt'),
        ...tag(charged.missed, 'adoptCharge'), ...tag(status.missed, 'adoptStatus'), ...tag(moved.missed, 'adoptMove'));
      const lost = (from, key) => from.some((m) => m.key === key);
      const done = {};
      for (const i of adopts) if (!lost(adopted.missed, i.key)) (done[i.key] ??= []).push('adopt');
      for (const i of mine.filter((x) => x.chargeChange && x.adoptCharge)) if (!lost(charged.missed, i.key)) (done[i.key] ??= []).push('charge');
      for (const i of mine.filter((x) => x.statusChange && x.adoptStatus)) if (!lost(status.missed, i.key)) (done[i.key] ??= []).push('status');
      for (const i of mine.filter((x) => x.move && x.adoptMove)) if (!lost(moved.missed, i.key)) (done[i.key] ??= []).push('move');
      if (!Object.keys(done).length) return v;
      const slotAt = Object.fromEntries(mine.map((i) => [i.key, moved.at[i.key] ?? i.existing.slotIndex]));
      touched.set(v.id, {
        customerId, before: v, charged: charged.visit, visit: moved.visit, done, at: slotAt,
        freed: [...status.freed, ...moved.freed], blocked: moved.blocked,
      });
      return moved.visit;
    });
  }

  // 拍照之前開著、被照片結掉的那一天：新的段照樣併進那一次（`intoDayClosedByPhoto()`）
  const openBefore = new Map([...touched.values()]
    .filter((t) => acceptsMoreSlots(t.before.status))
    .map((t) => [`${t.customerId}|${t.before.date}`, { id: t.before.id, status: t.before.status }]));
  const after = { ...ctx, visitsBy, openBefore };
  // 打開之後才在別的地方記了的那一段不再記一次（`alreadyInApp()`，問的是重讀的那一份、改之前的樣子）——
  // 先拿掉再組，同一天別的新列照記
  const already = list.filter((i) => i.checked && alreadyInApp(i, ctx));
  const { groups: composed, problems } = planAbovee(list.filter((i) => !already.includes(i)), after);
  for (const i of already) problems[i.key] = [ALREADY_IN_APP];
  const warningsBy = {};
  const mustSeeBy = {};
  const tagBy = {};
  const { courses = [], equipment = [] } = ctx.master ?? {};
  // 改過的那一筆裡，改了的那幾段身上的提醒；改期那一段有錯誤就擋那一列
  const onTouched = (t, details, errors) => {
    for (const key of Object.keys(t.done)) {
      const mine = details.filter((w) => (w.slots ?? []).includes(t.at[key]));
      warningsBy[key] = mine.map((w) => w.text);
      mustSeeBy[key] = mine.filter(mustSee).map((w) => w.text);
      tagBy[key] = mine.filter(mustSee).map(tagSource);
      if (errors.length && t.done[key].includes('move')) problems[key] = [...(problems[key] ?? []), ...errors];
    }
  };
  for (const g of composed) {
    const check = checkCtxFor(composed, g, after);
    const { errors } = validateVisit(g.visit, check);
    const details = warningDetails(g.visit, check);
    // 合併扣課第二台、體驗、照片的狀態那幾句（`warningsByRow()`）
    const byRow = warningsByRow(g, details, { customer: check.customer, equipment, courses });
    for (const item of g.items) {
      if (errors.length) problems[item.key] = [...(problems[item.key] ?? []), ...errors];
      warningsBy[item.key] = byRow[item.key].all;
      mustSeeBy[item.key] = byRow[item.key].mustSee;
      tagBy[item.key] = byRow[item.key].tags;
    }
    if (g.visit.id && touched.has(g.visit.id)) onTouched(touched.get(g.visit.id), details, errors);
  }
  const merged = new Set(composed.map((g) => g.visit.id).filter(Boolean));
  for (const [id, t] of touched) {
    if (merged.has(id)) continue;
    const check = checkCtxFor(composed, { customerId: t.customerId, date: t.visit.date, visit: t.visit }, after);
    onTouched(t, warningDetails(t.visit, check), validateVisit(t.visit, check).errors);
  }
  // 接的那一次健檢那一天記不進去的，這一列也先不記（`stuckLinks()`）—— 照樣存就是安靜地沒接上
  for (const [key, say] of Object.entries(stuckLinks(composed, problems, after))) problems[key] = [...(problems[key] ?? []), say];

  const groups = composed.filter((g) => g.items.every((i) => !problems[i.key]));
  const nameOf = (id) => (ctx.customers ?? []).find((c) => c.id === id)?.name ?? '';
  const storedOf = (customerId, id) => (ctx.visitsBy?.[customerId] ?? []).find((v) => v?.id === id) ?? null;
  const groupWrites = [];
  const usedTouch = new Set();
  for (const g of groups) {
    const t = g.visit.id ? touched.get(g.visit.id) : null;
    if (t && Object.keys(t.done).some((k) => problems[k])) continue;
    if (t) usedTouch.add(g.visit.id);
    groupWrites.push({
      id: plannedId(g), customerId: g.customerId, customerName: g.customerName, date: g.date, visit: g.visit,
      before: t?.before ?? (g.visit.id ? storedOf(g.customerId, g.visit.id) : null),
      freed: [...(t?.freed ?? []), ...g.freed], keys: [...Object.keys(t?.done ?? {}), ...g.items.map((i) => i.key)],
      adds: g, touch: t ?? null,
      // 標壓完：那一天有一段新的是活著的（整組都是照片上已取消的不算 —— 那不是壓好了）
      pressed: g.items.some((i) => g.visit.slots[g.at[i.key]]?.status !== 'cancelled'),
    });
  }
  // 只改既有那一筆的排前面（照片的順序），新的段接在後面
  const writes = [];
  for (const [id, t] of touched) {
    if (usedTouch.has(id) || Object.keys(t.done).some((k) => problems[k])) continue;
    writes.push({
      id, customerId: t.customerId, customerName: nameOf(t.customerId), date: t.visit.date, visit: t.visit, before: t.before,
      freed: t.freed, keys: Object.keys(t.done), adds: null, touch: t, pressed: false,
    });
  }
  writes.push(...groupWrites);
  // **被接著的那幾筆先存**（ADR-0145）：二返接的是那一天的暫時 id，要等它有真的 id；照片同一批改成已完成的健檢也先存 ——
  // 二返先存、健檢那一筆失敗的話，資料庫裡就是一場做完的二返接在一次還沒做完的健檢上
  const linked = new Set(writes.flatMap((w) => (w.visit.slots ?? []).map((s) => s.followupForVisitId)).filter(Boolean));
  writes.sort((a, b) => Number(linked.has(b.id)) - Number(linked.has(a.id)));

  // 每一列做了什麼、差幾次（拿寫進去的那一份一段一段算，`counts()` 同一個定義）
  const rows = [];
  const byKey = new Map(list.map((i) => [i.key, i]));
  for (const w of writes) {
    for (const [key, kinds] of Object.entries(w.touch?.done ?? {})) {
      const item = byKey.get(key);
      const old = item.existing.slotIndex;
      // 扣法那一步之後的樣子（ADR-0154）：狀態與改期的那幾列從它算起 —— 同一列兩件都改時，次數不重複算
      const mid = w.touch.charged ?? w.before;
      for (const kind of kinds) {
        const base = { key, customerId: w.customerId, date: w.date, kind };
        if (kind === 'adopt') rows.push({ ...base, charge: 0, fields: item.diffs.map((d) => d.field), filled: item.diffs.every((d) => !d.app) });
        // 換一包（點滴品項）：加起來是 0，要講的是哪一包還、哪一包扣（`swap`）—— 看總和會寫成「次數不變」
        if (kind === 'charge') {
          const [from, to] = [w.before, mid].map((v) => v?.slots?.[old]?.entitlementId ?? null);
          const labelOf = (id) => (ctx.entitlementsBy?.[w.customerId] ?? []).find((e) => e.id === id)?.label ?? '額度';
          const swap = from && to && from !== to && charge(mid, old) && charge(w.before, old) ? { from: labelOf(from), to: labelOf(to) } : null;
          rows.push({ ...base, to: item.chargeChange.to, charge: charge(mid, old) - charge(w.before, old), free: false, ...(swap ? { swap } : {}) });
        }
        // `free`：那一段本來就沒扣任何一筆額度（送的／體驗、n返）—— 括號寫「本來就不扣次數」不寫「次數不變」
        const free = !w.before?.slots?.[old]?.entitlementId && !kinds.includes('charge');
        if (kind === 'status') {
          rows.push({ ...base, to: item.statusChange.to, charge: charge(w.visit, old) - charge(mid, old), free });
        }
        if (kind === 'move') {
          const fresh = w.touch.at[key];
          rows.push({ ...base, to: slotStatus(w.visit, w.visit.slots[fresh]), charge: charge(w.visit, old) - charge(mid, old) + charge(w.visit, fresh), free });
        }
      }
    }
    for (const item of w.adds?.items ?? []) {
      const index = w.adds.at[item.key];
      rows.push({ key: item.key, customerId: w.customerId, date: w.date, kind: 'new', to: w.visit.slots[index]?.status, charge: charge(w.visit, index) });
    }
  }

  const before = {};
  const afterAll = {};
  const deltas = {};
  for (const customerId of new Set(writes.map((w) => w.customerId))) {
    const stored = ctx.visitsBy?.[customerId] ?? [];
    const mine = writes.filter((w) => w.customerId === customerId);
    const replaced = new Set(mine.map((w) => w.id));
    before[customerId] = stored;
    afterAll[customerId] = [...stored.filter((v) => !replaced.has(v?.id)), ...mine.map((w) => ({ ...w.visit, id: w.id }))];
    deltas[customerId] = countDeltas(ctx.entitlementsBy?.[customerId] ?? [], stored, afterAll[customerId]);
  }
  // 每一列存完之後那一段（`rowGlance()`，abovee-confirm-glance 02）：列上那一行印的就是會寫進去的那一份
  const slotAfter = {};
  for (const w of writes) {
    for (const key of Object.keys(w.touch?.done ?? {})) slotAfter[key] = { visit: w.visit, slot: w.visit.slots?.[w.touch.at[key]] ?? null };
    for (const item of w.adds?.items ?? []) slotAfter[item.key] = { visit: w.visit, slot: w.visit.slots?.[w.adds.at[item.key]] ?? null };
  }
  return { groups, problems, warningsBy, mustSeeBy, tagBy, writes, missed, rows, before, after: afterAll, deltas, slotAfter };
}

/**
 * 點開一列**沒勾的新的**：她勾起來的話，那一列會有哪幾句提醒、存不存得下去（before-golive-2026-10-19/09）。
 *
 * 她：「沒勾的列，點開看不到提醒。(好，修)」—— 提醒是拿勾著的那幾列組出來的來訪算的（`planAbovee()` 只收勾著的），
 * 沒勾的那一列不在任何一組裡。**把那一列當成勾起來、整張重跑同一支 `photoDayPlan()`，只讀那一列**：
 * 跨天的超用要靠別組（`visitsForCheck()`）、同一天撞診間要靠別人那一天 —— 只組這一位這一天會漏。
 * 勾起來那一下 UI 還會重算的兩個旗標（`refreshNoExam()`、`refreshCloseBlocks()`）也照套，兩條路才講同一件事。
 *
 * **不寫回她的勾**：回的是一份新的，`items` 一個字都不動 —— 所以確認框的「其中 N 段有提醒」、收著的那幾行不多一列。
 *
 * @param {object[]} items 這一次還沒記的列（同 `photoDayPlan()`）
 * @param {string} key 點開的那一列
 * @returns {{problems: string[], warnings: string[]}|null} 不是沒勾的新的（已經記了、對不上、認不得人、本來就勾著）→ `null`
 */
export function whatIfChecked(items, key, ctx, o = {}) {
  const list = items ?? [];
  const item = list.find((i) => i.key === key);
  if (!item || item.kind !== 'new' || !item.customerId || item.checked) return null;
  let next = list.map((i) => (i.key === key ? { ...i, checked: true } : i));
  next = refreshCloseBlocks(refreshNoExam(next, ctx), ctx);
  const p = photoDayPlan(next, ctx, o);
  return { problems: p.problems[key] ?? [], warnings: p.warningsBy[key] ?? [] };
}

/** 這一份計畫裡要標成壓完的每一位每一天（`queueMarksAfter()` 收的那一份）。 */
export const pressedDays = (plan) => (plan?.writes ?? []).filter((w) => w.pressed).map((w) => ({ customerId: w.customerId, date: w.date }));

// ---------- 列上那一行 ----------

/** 列上那一行的人／診間那幾格，缺的時候畫面印「醫師？」。 */
const GLANCE_LABELS = { therapistId: '治療師', roomId: '診間', doctorId: '醫師' };

/**
 * 一列收著時那一行要印的課程名＋人／診間（abovee-confirm-glance 02）。她 11/3：「能不能也看到診間和醫師
 * 不要我每個都要點開 像日曆那邊一樣」。印法照日曆那一列（`agendaFor()`）：簡寫（`nameOf(row, 'short')`）。
 *
 * **印的是按「記錄」之後的那一段**，照這個順序找：
 * 1. 這一次會寫進去的列：計畫裡寫進去的那一段（`photoDayPlan()` 的 `slotAfter`）—— 「要改的」那一塊勾著的治療師／診間、
 *    扣法、狀態、改期都已經套好了。**不在這裡再套一次**（以前的 `afterPhoto()` 沒套治療師／診間）
 * 2. 已經記了、對不上：app 上那一段（`recordedSlotOf()`）。`existing` 不一定有位置，每一種形狀各找一次
 * 3. 新的、組得出時段：交給存檔的同一份（`slotFromPicks(picksOf(item))`）—— 另組一份的話列上印的會跟存進去的不一樣
 * 4. 其餘（認不得人、對不上而 app 上找不到那一段、組不出來 —— 例：照片上三返、還沒按任何一顆）：照片上認出來的課程與人
 *
 * 要印哪幾格只看那門課：`assignsFor()` 是治療師或診間（擇一池還沒選器材退回課程上那一格，同 `staffRoleFor()`）、
 * `picksDoctor()` 是醫師。日曆那一列不印醫師，這裡印（她指名「診間和醫師」）。
 *
 * @param {object} item 一列
 * @param {{slotAfter?: object}|null} plan `photoDayPlan()` 的結果（記好的列不在裡面，傳 `null` 也可以）
 * @param {{entitlementsBy, visitsBy, master}} ctx
 * @returns {{what: string, cells: {field: 'therapistId'|'roomId'|'doctorId', label: string, name: string|null}[]}}
 *   `name` 是 `null` ＝ 還沒有那一格。認不出課程：只有原字、`cells` 是空的
 */
export function rowGlance(item, plan, ctx) {
  const master = ctx?.master ?? {};
  const found = glanceSlot(item, plan, ctx);
  if (found?.slot) return glanceOf(found.slot, master, ctx.entitlementsBy?.[item.customerId] ?? []);
  const seen = item?.course;
  const course = seen ? ((master.courses ?? []).find((c) => c.id === seen.courseId) ?? null) : null;
  if (!course) return { what: clean(item?.row?.course) || '？', cells: [] };
  // 照片上認出來的那一段（n返 的名字只在快照上：`slotName()` 讀 `followupNth` 那一條）
  return glanceOf({
    courseId: course.id, equipmentId: item.equipmentId ?? seen.equipmentId ?? null, ivProductId: item.ivProductId ?? seen.ivProductId ?? null,
    giftKind: null, ...(seen.nth ? { followupNth: seen.nth, courseName: nthLabel(seen.nth) } : {}),
    therapistId: item.therapistId ?? null, roomId: item.roomId ?? null, doctorId: item.doctorId ?? null,
    // 名字帶分鐘（`三返(30)`、`SIS(60)`）同日曆那一列：照片上的起訖
    startsAt: item.startsAt ?? null, endsAt: aboveeEnd(item.row?.time) ?? null,
  }, master, []);
}

function glanceSlot(item, plan, ctx) {
  const after = plan?.slotAfter?.[item?.key];
  if (after?.slot) return after;
  if (!item?.customerId) return null;
  // 對不上的列也印 app 上那一段（她 11/3 選的，審查 R2）：「要改的」勾著的已經在 `slotAfter`，拿掉勾就是 app 上原本的 ——
  // 同一列不因為那一格勾不勾換一種來源。app 上那一段找不到（課程不一樣、取消了）才退回照片上的
  if (item.kind === 'recorded' || item.kind === 'mismatch') return recordedSlotOf(item, ctx);
  if (item.kind !== 'new') return null;
  const { courses = [], equipment = [], ivProducts = [] } = ctx.master ?? {};
  const { slot } = slotFromPicks(picksOf(item), {
    courses, equipment, ivProducts,
    entitlements: ctx.entitlementsBy?.[item.customerId] ?? [], visits: ctx.visitsBy?.[item.customerId] ?? [],
  });
  return slot ? { slot } : null;
}

/**
 * 已經記了的那一列對到 app 上哪一段。`existing` 的形狀不只一種：
 * - 有 `slotIndex`：那一段。**改期存好之後**舊的那一段取消了，新的在照片那個時間（同一筆、剛好一段活著的）
 * - 合併扣課的後一半（`halfOf`）：前一半那個時間的那一段
 * - 沒有時間的舊段（`timeless`）：那一天同一門課、沒有時間、活著的，剛好一段才算
 * 都找不到 → `null`（退回照片上的）
 */
function recordedSlotOf(item, ctx) {
  const visit = (ctx.visitsBy?.[item.customerId] ?? []).find((v) => v?.id === item.existing?.visitId) ?? null;
  if (!visit) return null;
  const slots = visit.slots ?? [];
  const only = (fn) => {
    const hits = slots.filter((s) => isLiveSlot(s) && fn(s));
    return hits.length === 1 ? hits[0] : null;
  };
  const at = item.existing?.slotIndex;
  const old = Number.isInteger(at) ? (slots[at] ?? null) : null;
  const slot = (item.move && old && slotStatus(visit, old) === 'cancelled' ? only((s) => s.startsAt === item.startsAt) : null)
    ?? old
    ?? (item.halfOf ? only((s) => s.startsAt === item.halfOf) : null)
    ?? (item.timeless ? only((s) => !s.startsAt && s.courseId === item.course?.courseId) : null);
  return slot ? { visit, slot } : null;
}

/**
 * 拍 Abovee 照片上認出來的課程要畫治療師還是診間那一排（列上那一行與點開之後那幾排丸子共用，審查 R8）：
 * `assignsFor()`；擇一池還沒選器材時它沒有答案，退回課程上那一格（同 `staffRoleFor()`）—— 只拿來畫，不寫入。
 */
export function seenAssigns(entitlement, course, equipmentId) {
  return assignsFor(entitlement, course, equipmentId) ?? course?.assigns ?? 'none';
}

function glanceOf(slot, master, entitlements) {
  const course = (master.courses ?? []).find((c) => c.id === slot.courseId) ?? null;
  const what = slotName(slot, master, 'short') || '？';
  if (!course) return { what, cells: [] };
  const ent = slot.entitlementId ? ((entitlements ?? []).find((e) => e.id === slot.entitlementId) ?? null) : null;
  const assigns = seenAssigns(ent, course, slot.equipmentId);
  const fields = [
    assigns === 'therapist' ? 'therapistId' : assigns === 'room' ? 'roomId' : null,
    picksDoctor(course) ? 'doctorId' : null,
  ].filter(Boolean);
  return { what, cells: fields.map((field) => ({ field, label: GLANCE_LABELS[field], name: glanceName(field, slot[field], master) })) };
}

function glanceName(field, id, { rooms = [], staff = [] } = {}) {
  if (!id) return null;
  const row = (field === 'roomId' ? rooms : staff).find((x) => x.id === id) ?? null;
  return row ? (nameOf(row, 'short') || null) : null;
}

/**
 * 存的那一下要寫的那一份（`record()`：一位重讀之後叫它，再交給 `writePhotoPlan()`）。
 * 接著同一批別天那一次健檢的列：**那一次已經存好了**（上一次按「記錄」、`savedIds` 有它）才先換成真的 id（`resolveSaved()`）；
 * 還沒存的留著暫時 id —— 那一天在這一份計畫裡的話會先存（`writes` 的先後），`writePhotoPlan()` 存好就換；不在的話換不到、不接。
 * 以前每一列先 `resolveSaved()`：兩天都還沒存時二返的連結在算計畫之前就被清成空的（E2E `65` 的 L6）。
 */
export function planToWrite(items, ctx, savedIds = new Map()) {
  return photoDayPlan((items ?? []).map((i) => (savedIds.has(i.followupForVisitId) ? resolveSaved(i, savedIds) : i)), ctx);
}

/** 那一筆身上接著同一批還沒存的那一次健檢的段（暫時 id）→ 換成先存好的真的 id；換不到就不接（同 `resolveSaved()`）。 */
function withSavedLinks(visit, savedIds) {
  if (!(visit?.slots ?? []).some((s) => isPlannedId(s.followupForVisitId))) return visit;
  return {
    ...visit,
    slots: visit.slots.map((s) => (isPlannedId(s.followupForVisitId)
      ? { ...s, followupForVisitId: savedIds.get(s.followupForVisitId) ?? null } : s)),
  };
}

/**
 * 照計畫一筆一筆存（06）。`save(visit, customerVisits, { freed })` 是 `data/visits.js` 的 `save()`（測試換成假的）。
 *
 * - **每存一筆就換進手上那一份**：`save()` 重算額度快取（`doneCount`／`bookedCount`）用的是手上那一份換掉自己之後的樣子 ——
 *   同一天存兩筆時，第二筆以前看不到第一筆，快取寫錯
 * - 新的一筆存好之後記住真的 id（`savedIds`：暫時 id → 真的 id），後面接著它的二返換成真的（`withSavedLinks()`）
 * - `onWrite(write, id, hand)` 每存好一筆叫一次：呼叫端記住那幾列存過了（失敗重按不重複，lessons 三）
 *
 * 一次只交一位的計畫（手上那一份是那一位的全部來訪）。存到一半丟出來的錯照樣往外丟。
 *
 * @returns {Promise<object[]>} 存完之後手上那一份
 */
export async function writePhotoPlan(plan, { hand = [], save, savedIds = new Map(), onWrite = () => {} } = {}) {
  let mine = [...(hand ?? [])];
  for (const w of plan?.writes ?? []) {
    const visit = withSavedLinks(w.visit, savedIds);
    // eslint-disable-next-line no-await-in-loop
    const id = await save(visit, mine, { freed: w.freed });
    if (!w.visit.id) savedIds.set(w.id, id);
    mine = [...mine.filter((v) => v.id !== id), { ...visit, id }];
    onWrite(w, id, mine);
  }
  return mine;
}

/**
 * 寫的時候沒改成的那幾列，一句話講完（`record()` 的 toast）。以前寫死「治療師／診間剛在別的裝置上改過」——
 * 狀態、改期也會沒改成，理由也不只一種（lessons 五：一道擋有幾種原因，就要有幾句下一步）。
 */
export function missedSay(missed = []) {
  const of = (why) => (missed ?? []).filter((m) => m.missedWhy === why);
  const out = [];
  const stale = of('stale');
  if (stale.length) out.push(`${stale.length} 段剛在別的地方改過，這裡沒改 —— 去日曆看那一天`);
  for (const m of of('closeBlocked')) {
    out.push(`${m.existing?.date ? `${shortDate(m.existing.date)} ` : ''}沒改成已完成：${m.closeBlock ? closeBlockSay(m.closeBlock) : '接的那一次健檢還沒做完'}`);
  }
  const refused = of('refused');
  if (refused.length) out.push(`${refused.length} 段這裡改不了（那一段現在的狀態不准這樣改）—— 去日曆看那一天`);
  const invalid = of('invalid');
  if (invalid.length) out.push(`${invalid.length} 段存不下去：${invalid[0].errors?.[0] ?? '那一天驗證沒過'}`);
  return out.join('；');
}

// ---------- 驗證一組時拿哪些來訪（2026-10-09 審查）----------

/**
 * 驗證某一組（一位一天）時，`validateVisit()` 要的那兩份來訪：**資料庫裡已經有的，加上這一次別組要記的**。
 *
 * 每一組以前各自驗、只看資料庫裡的 —— 同一張照片上同一位客人別天的那幾段不在裡面。「一個月一個人」的拍法
 * 正好是這樣：只買 1 次、照片上三天各一段，三列都先按好同一筆、都打勾，沒有一句「會超過總次數」；
 * 同一張照片上兩位排同一間同一個時間也講不出來。這是 `CLAUDE.md`「算次數、驗證…要拿哪些來訪」那一列的同一件事：
 * 全部來訪**連這一次還沒存的**。
 *
 * - `customerVisits`：這位客戶的全部來訪，別天那幾組換成（或加上）組好的那一筆
 * - `sameDayVisits`：那一天全部客戶的來訪，別人那一天的那一組也是
 * - **還沒存的那幾筆給一個暫時的 id**：`validateVisit()` 每一圈都靠 `v.id !== visit.id` 把正在驗的這一筆濾掉，
 *   沒有 id 的會全部被當成「就是這一筆」
 *
 * @param {object[]} groups `planAbovee()` 的每一組（勾著的那幾列）
 * @param {object} group 正在驗的那一組
 * @param {{visitsBy: Record<string, object[]>}} ctx
 * @returns {{customerVisits: object[], sameDayVisits: object[]}}
 */
export function visitsForCheck(groups, group, ctx) {
  const planned = (groups ?? []).filter((g) => g !== group && g.visit)
    .map((g) => ({ ...g.visit, id: plannedId(g) }));
  const replaced = new Set(planned.map((v) => v.id));
  const stored = (list) => (list ?? []).filter((v) => v && !replaced.has(v.id));
  return {
    customerVisits: [
      ...stored(ctx.visitsBy?.[group.customerId]),
      ...planned.filter((v) => v.customerId === group.customerId),
    ],
    sameDayVisits: [
      ...stored(Object.values(ctx.visitsBy ?? {}).flat()),
      ...planned,
    ].filter((v) => v.date === group.date),
  };
}

/**
 * `validateVisit()` 要的那一份（這位客戶、那一天）。確認層每一組、改期那一天（`checkMoves()`）共用 —— 以前寫在畫面裡。
 *
 * **每一段用時間與名字叫**（`slotSay()`，issue 07）：這一層一列一段，沒有「第幾個時段」可以指。
 * **來訪那兩份連這一次別組要記的一起算**（`visitsForCheck()`，2026-10-09 審查）。
 *
 * @param {object[]} groups 這一次要記的每一組（`planAbovee()`）
 * @param {{customerId: string, date: string, visit: object}} group 正在驗的那一組（或改期那一天）
 */
export function checkCtxFor(groups, group, ctx) {
  const master = ctx.master ?? {};
  // 那一位整份（一次性客人那一格要帶得出來，ADR-0172 —— 以前只傳警示，那一道在這條路上永遠不會響）
  const who = (ctx.customers ?? []).find((c) => c.id === group.customerId) ?? null;
  return {
    slotLabel: (i) => slotSay(group.visit?.slots?.[i], master),
    customer: { ...(who ?? {}), flags: who?.flags ?? [] },
    entitlements: ctx.entitlementsBy?.[group.customerId] ?? [],
    courses: master.courses ?? [], equipment: master.equipment ?? [], rooms: master.rooms ?? [],
    staff: master.staff ?? [], ivProducts: master.ivProducts ?? [],
    ...visitsForCheck(groups, group, ctx),
  };
}

// ---------- 提醒歸到各列（prelaunch-fixes/12，ADR-0138）----------

/**
 * 一組（同一位同一天）的提醒歸到各列：**每一列只拿講到它那一段的那幾句**。
 *
 * 以前整組的提醒原樣掛到那一組每一列上 —— 同一天三列各印三遍。那時候只有點開才看得到，還過得去；
 * 現在收著的列也要畫、確認框還要數「幾段有提醒」，照搬的話三列都多一行、N 數成三倍。
 * 併進既有那一天時，那一天原本那幾段的提醒不屬於任何一列（那不是這一次的事）。
 *
 * - `all`：點開那一列看到的（每一種都在）
 * - `mustSee`：不點開也要看得到的（`visits.js` 的 `mustSee()`：器材對警示、重疊、超用、品項不一樣、撞到別人），
 *   是 `all` 的子集、同一句。合併扣課另一台的提醒（`mergedNotices()`）也算 —— 那是同一種「器材對警示要注意」；
 *   Abovee 寫體驗卻照扣的那一句（`trialSay()`）也算；照片上的預約狀態記成別的那幾句（`photoRowSays()`，03）也算 ——
 *   她勾了一列「還沒到就寫完成了」，存進去的是待確認，沒點開就不知道
 * - `tags`：`mustSee` 每一句從哪裡來（`{ source, kind? }`，同樣多、同一個順序）—— 短標記照它挑字（`warningTag()`，ADR-0170）。
 *   拍 Abovee 自己那幾種的來源是 `mergedNotice`、`trial`、`mergeMinutes`（合併扣課照額度的分鐘，`mergeMinutesSay()`）、`photoStatus`（`kind` 是 `photoRowReason()` 的那一種）
 *
 * @param {{items: object[], at: Record<string, number>}} group `planAbovee()` 的一組
 * @param {{text: string, source: string, slots: number[]}[]} details `warningDetails(group.visit, …)`
 * @param {{customer?: object, equipment?: object[], courses?: object[]}} [o] 合併扣課第二台要問的：這位客戶的警示、器材主檔；
 *   體驗那一句要問的：課程主檔
 * @returns {Record<string, {all: string[], mustSee: string[], tags: {source: string, kind?: string}[]}>}
 */
export function warningsByRow(group, details = [], { customer = null, equipment = [], courses = [] } = {}) {
  const out = {};
  for (const item of group?.items ?? []) {
    const at = group.at?.[item.key];
    const mine = (details ?? []).filter((w) => (w.slots ?? []).includes(at));
    // 勾著的列簽不簽得成已完成看這一組的（整批組過的），不看讀照片那一下記的（`photoRowSays()` 同一支）
    const reason = photoRowReason(item, group.blocked?.[item.key] ?? null);
    const second = [
      ...mergedNotices(item, customer, equipment).map((text) => ({ text, source: 'mergedNotice' })),
      ...trialSay(item, courses).map((text) => ({ text, source: 'trial' })),
      // 合併扣課的勾跟額度的分鐘對不起來、照分鐘記的（family-merge-round 05）：會改變扣幾次
      ...mergeMinutesSay(item).map((text) => ({ text, source: 'mergeMinutes' })),
      ...(reason ? [{ text: reason.text, source: 'photoStatus', kind: reason.code }] : []),
    ];
    const shown = [...mine.filter(mustSee), ...second];
    out[item.key] = {
      all: [...mine.map((w) => w.text), ...second.map((w) => w.text)],
      mustSee: shown.map((w) => w.text),
      tags: shown.map(tagSource),
    };
  }
  return out;
}

/**
 * Abovee 寫體驗、這一段卻扣了一次額度（06）：健檢與二返沒有體驗（`canBeGift()`），或她自己按了一筆額度。
 * **收著也看得到**（`warningsByRow()` 放進 `mustSee`）—— 她沒點開就扣了一次。
 */
function trialSay(item, courses = []) {
  if (!item?.entitlementId) return [];
  // 課程那一格寫的是體驗的分鐘（EECP20，ADR-0154）、她換成了扣額度
  if (!isTrialRow(item?.row)) {
    return photoSaysTrial(item, courses) ? [`Abovee 上是「${clean(item.row?.course)}」（體驗），這裡選了扣額度 —— 照扣一次`] : [];
  }
  const course = (courses ?? []).find((c) => c.id === item.course?.courseId);
  // 課程認不出來的那一列不知道是不是健檢：講她自己選了扣額度那一句
  return [course && !canBeGift(course, courses)
    ? 'Abovee 上寫體驗 —— 健檢、二返沒有體驗，這一段照扣一次'
    : 'Abovee 上寫體驗，這裡選了扣額度 —— 照扣一次'];
}

/** 「發現問題」那一頁每一列底下最多畫幾句：前兩句，其餘收成一句「還有 N 句」（一列多半只有一兩句；辨識結果只畫短標記，ADR-0170）。 */
export function briefWarnings(texts = [], max = 2) {
  const list = texts ?? [];
  return list.length > max ? [...list.slice(0, max), `還有 ${list.length - max} 句 —— 點開這一列看`] : [...list];
}

// ---------- 紅字短標記（ADR-0170）----------
//
// 她 11/3：「簡短的，像是⚠ 撞期 ⚠ 次數不夠⚠ 禁忌 +1⚠ 過期⚠ 品項⚠ 重疊⚠ 健檢等等，一列有好幾個提醒時，
// 只寫最要緊的那一個，後面接「+1」字是紅的、短的，掃過去一眼就看得到」。

/** 一句提醒的來源，只留短標記要的那兩格（`warningDetails()` 那一份還帶著句子與段落）。 */
function tagSource(w) {
  return w.kind ? { source: w.source, kind: w.kind } : { source: w.source };
}

/**
 * 短字與先後：**由上到下就是要緊的順序**（她接受的：禁忌 → 次數不夠 → 撞期 → 重疊 → 過期 → 品項 → 健檢，其餘排後面）。
 * 來源是 `warningDetails()` 的 `source`（ADR-0138 那幾種）＋拍 Abovee 自己的那幾種（`warningsByRow()`）。
 * **畫面不比來源** —— 只讀 `warningTag()` 回的字。
 */
const TAG_WORDS = [
  ['禁忌', (t) => t.source === 'notice' || t.source === 'mergedNotice'],
  ['次數不夠', (t) => t.source === 'entitlement' && t.kind === 'over'],
  ['撞期', (t) => t.source === 'conflict'],
  ['重疊', (t) => t.source === 'overlap'],
  ['過期', (t) => t.source === 'entitlement' && t.kind === 'expired'],
  ['品項', (t) => t.source === 'ivMismatch'],
  // 健檢不是我排的、其實扣得到或接得上（ADR-0169）；照片寫課程完成、二返接的健檢還沒做完（`closeBlock`）
  ['健檢', (t) => t.source === 'examNotMine' || (t.source === 'photoStatus' && t.kind === 'closeBlock')],
  // 合併扣課的勾跟額度的分鐘對不起來（`mergeMinutesSay()`，family-merge-round 05）
  ['合併', (t) => t.source === 'mergeMinutes'],
  ['體驗', (t) => t.source === 'trial'],
  ['狀態', (t) => t.source === 'photoStatus'],
];
/** 對照表沒有的：**不是不畫** —— `mustSee()` 多一種而這裡忘了給字時，她照樣看得到這一列有事 */
const TAG_OTHER = '提醒';
/** 勾著、存不下去（`problems`）：排在所有紅字後面 —— 列底下那一行「還差一步：…」只在「發現問題」那一頁畫 */
const TAG_STUCK = '還差一步';

/**
 * 收著的列那一個紅字短標記（ADR-0170）：最要緊的那一個＋「+N」。**N 算種不算句**：兩句撞期是一種、禁忌的兩個來源是一種。
 *
 * @param {{source: string, kind?: string}[]} tags 這一列的 `tagBy`（只有 `mustSee()` 那幾種 —— 不是的一個都不在裡面）
 * @param {{stuck?: boolean}} [o] 這一列勾著、存不下去
 * @returns {{text: string, more: number, all: string[]}|null} 什麼都沒有 → `null`（一個像素都不佔）
 */
export function warningTag(tags = [], { stuck = false } = {}) {
  const words = new Set();
  for (const t of tags ?? []) words.add(TAG_WORDS.find(([, is]) => is(t))?.[0] ?? TAG_OTHER);
  const all = [...TAG_WORDS.map(([w]) => w), TAG_OTHER].filter((w) => words.has(w));
  if (stuck) all.push(TAG_STUCK);
  return all.length ? { text: all[0], more: all.length - 1, all } : null;
}

/**
 * 這一列在「辨識結果」那一頁的短標記：**只有會寫進去的列**（`wantsWrite()`，同 ADR-0138 —— 沒勾的不會寫進去）。
 * 記好了的列不在計畫裡（`photoDayPlan()` 只收還沒記的），自然是 `null`。
 *
 * @param {object} item
 * @param {ReturnType<typeof photoDayPlan>|null} plan
 */
export function rowTag(item, plan) {
  if (!item || !wantsWrite(item)) return null;
  return warningTag(plan?.tagBy?.[item.key] ?? [], { stuck: (plan?.problems?.[item.key] ?? []).length > 0 });
}

// ---------- 直接標成壓完 ----------

/**
 * 存好的那幾位 → 那幾段落在哪個月、那個月有壓表清單、這位在清單裡 → 標成壓完。
 * **不在清單裡的人不加進去**；已經壓完的不再寫一次。
 *
 * 「壓完」只影響進度條、卡片牆上的小標、「下一位」跳不跳過他 —— 不擋任何事（她 9/17 問過）。
 *
 * @param {{customerId: string, date: string}[]} saved
 * @param {object[]} batches 還開著的壓表清單
 * @returns {{batchId: string, cursor: string|null, customerIds: string[], queue: object[]}[]}
 */
export function queueMarksAfter(saved = [], batches = []) {
  const out = [];
  for (const batch of batches ?? []) {
    const month = batch?.targetMonth;
    if (!month) continue;
    const wanted = [...new Set(saved.filter((s) => String(s.date).startsWith(`${month}-`)).map((s) => s.customerId))];
    const marked = wanted.filter((id) => (batch.queue ?? []).some((q) => q.customerId === id && q.state !== 'done'));
    if (!marked.length) continue;
    let queue = batch.queue;
    for (const id of marked) queue = markInQueue({ queue }, id, 'done');
    out.push({ batchId: batch.id, cursor: batch.cursor ?? null, customerIds: marked, queue });
  }
  return out;
}
