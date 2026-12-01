// 把報表推給 Google 試算表的 Apps Script。
//
// 方向很重要：**app 推出去，Apps Script 不進來拿。** ADR-0010 擋掉的是
// 「Apps Script 拿一把 Firestore 服務帳號金鑰去讀整個資料庫」，因為那把鑰匙
// 外洩等於全部客戶的資料外洩。這條路上 Apps Script 什麼都不需要知道，
// 它只是一個收件口 —— 沒有 Google 憑證、沒有排程、沒有第二份業務邏輯。
// 見 docs/adr/0013-sheet-sync-is-a-push-not-a-pull.md。
//
// 排版與次數在 domain/sheetReport.js 的 syncBundle()，這一層只負責送。

import * as config from './config.js';
import * as customersData from './customers.js';
import * as visitsData from './visits.js';
import * as tasksData from './tasks.js';
import * as repo from './repo.js';
import * as auditData from './audit.js';
import { syncBundle } from '../domain/sheetReport.js';
import { todayISO } from '../domain/dates.js';
import { ENV } from '../firebase-config.js';
import { IncompleteReadError, readsIncomplete, readSource } from '../domain/incompleteRead.js';
import {
  retryDelay, wantsRetry, keepsPending, dataAtOf, pushBody, pushableUrl, SHEET_BLOCKED_SAY,
} from '../domain/sheetPushTiming.js';

/**
 * 寫入之後等多久才推。
 *
 * 不是每次寫入都推：她一次壓表會連續存十幾筆，那樣就是十幾次往外打。
 * 等安靜下來再推一次整包 —— 整包是冪等的，所以「少推幾次」不會少資料。
 */
const QUIET_MS = 10_000;

/** 上次成功推出去的時間。存在這台裝置上，換裝置看到的可能不一樣，無所謂。 */
const LAST_KEY = 'sheetSync.lastAt';
/** 有資料變了但還沒推成功。離線時會一直是 true，連上網之後補推。 */
const DIRTY_KEY = 'sheetSync.dirty';
/**
 * 上次推送**被拒絕**的原因。跟 DIRTY_KEY 是兩件事：
 * 那個說「還沒推」，這個說「推了，對面不收」——處理方式完全不同。
 */
const ERROR_KEY = 'sheetSync.lastError';
/** `.gs` 認不出來、所以沒有更新的那幾張分頁。那幾位的次數是舊的，要講出來。 */
const SKIPPED_KEY = 'sheetSync.lastSkipped';

let timer = null;
/** 排著的那一次什麼時候到（`setTimeout` 問不出還剩多久）。沒有排就是 null。 */
let dueAt = null;
/** 這一輪連續失敗幾次。成功或有新的寫入就歸零（`domain/sheetPushTiming.js` 的 `retryDelay()`）。 */
let failures = 0;
/** 打開 app 時離線：開機那一次推等網路回來再推（不然它讀到快取、留下一句「上次沒推」，而她什麼都沒寫）。 */
let bootPending = false;
/** 路上那一份：`{ at, promise }`，`at` 是它開始打包時的 `version`。 */
let inFlight = null;
/**
 * 寫入的號碼，`schedule()` 每一次加一。路上那一份是**哪幾筆寫入之後**打包的，
 * 靠它分得出來（prelaunch-audit-2026-09-23/issues/05）。
 */
let version = 0;

const read = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 無痕模式之類的，同步照樣可以動，只是狀態顯示不出來
  }
};

const readJson = (key) => {
  try {
    return JSON.parse(read(key) ?? 'null');
  } catch {
    return null;
  }
};

export const lastSyncedAt = () => read(LAST_KEY);
export const isDirty = () => read(DIRTY_KEY) === '1';

/** 上次失敗的原因，{ at, error }。沒失敗過或上次成功了就是 null。 */
export const lastError = () => readJson(ERROR_KEY);
/** 上次推送有幾張沒更新，{ at, names }。一張都沒有就是 null。 */
export const lastSkipped = () => readJson(SKIPPED_KEY);

/**
 * 推失敗了。**留下來的是痕跡，不是彈窗** —— 自動推送是每次存檔後十秒觸發的，
 * 網路差的時候跳 toast 會把她洗版，然後她就學會忽略它，那比不說還糟。
 * 待推標記照舊留著，下次寫入或下次開 app 會補推（ADR-0013）。
 */
function noteFailure(error, { partial = false } = {}) {
  write(DIRTY_KEY, '1');
  // `partial`：不是被拒絕，是讀到的不是全部、這一趟沒推（設定頁那張卡照它換一種講法）
  write(ERROR_KEY, JSON.stringify({ at: new Date().toISOString(), error, ...(partial ? { partial: true } : {}) }));
  return { ok: false, error };
}

/**
 * 設定齊了才算開著。網址或密鑰少一個都推不出去。
 * **本機模擬器填的是真的網址也算沒開**（`pushableUrl()`）：確認框不會講「十秒後自動同步」，也真的不會推。
 */
export function isConfigured(settings) {
  const { url, token } = settings?.sheetSync ?? {};
  return Boolean(url && token) && pushableUrl({ env: ENV, url });
}

/** 兩格都填了、但這個環境不推（本機模擬器填著真的網址）。設定頁那一張卡講清楚用的。 */
export function isBlocked(settings) {
  const { url, token } = settings?.sheetSync ?? {};
  return Boolean(url && token) && !isConfigured(settings);
}

/** 讀到的不是全部時那一句（設定頁那張卡印它）。不是「失敗」：資料好好的在 app 裡，這一趟只是先不推。 */
export const PARTIAL_READ_SAY = '網路不穩，讀到的不是全部的資料 —— 這一趟先不推，下一次存檔或下一次打開 app 再推';

/**
 * 整包資料。**整包**是刻意的：漏推一次下一次會補回來，
 * 不需要在兩邊維護「哪些變了」—— 那種帳一定會對不起來。
 *
 * **讀到快取（或確定離線）就丟 `IncompleteReadError`**（before-golive-2026-10-19 中途發現 2，ADR-0158 同一個形狀）：
 * Firestore 開著本機快取，網路不穩時讀回來的是快取裡剛好有的那幾筆 —— 拿它推上去，試算表上的次數少算，
 * 而畫面上看起來推好了。`run()` 接住它、這一趟不推、留著待推標記。
 *
 * **回 `{ bundle, dataAt }`**（ADR-0174）：`dataAt` 是稽核紀錄最新那一則的伺服器時間，**先讀它、再讀資料** ——
 * 資料只會比那個時間新、不會舊，所以「這一包至少包含了 `dataAt` 以前的每一次寫入」成立。`.gs` 拿它比新舊，
 * 兩台同時推時比較舊的那一包不畫。那一讀也算進上面那一套（讀到快取就不推）。
 */
export async function buildBundle() {
  const today = todayISO();
  const since = repo.cacheReads();
  const [latest] = await auditData.listRecent(1);
  const [customers, entitlementsBy, visits, tasks, master] = await Promise.all([
    customersData.list(),
    customersData.entitlementsByCustomer(),
    // 過去的全部（次數是拿讀到的來訪現算的，少讀一筆就少算一次）。跟 #/settings/report 同一支
    visitsData.listForSheet(today),
    tasksData.listForReport(),
    // 連已刪除的一起讀，跟 #/settings/report 一樣 —— 少帶的話刪掉治療師之後只有自動這一份的名字與二返註記消失
    config.loadAll({ includeDeleted: true }),
  ]);

  if (readsIncomplete({
    offline: globalThis.navigator?.onLine === false,
    sources: [readSource(repo.cacheReads() !== since)],
  })) throw new IncompleteReadError('', PARTIAL_READ_SAY);

  const visitsBy = {};
  for (const v of visits) (visitsBy[v.customerId] ??= []).push(v);

  const tasksBy = {};
  for (const t of tasks) (tasksBy[t.customerId] ??= []).push(t);

  const bundle = syncBundle({
    customers,
    entitlementsBy,
    visitsBy,
    tasksBy,
    today,
    master,
    generatedAt: new Date().toLocaleString('zh-TW'),
  });
  return { bundle, dataAt: dataAtOf(latest) };
}

/**
 * 推一次。同時只會有一份在路上 —— 兩份整包互相覆蓋，後到的不一定比較新。
 *
 * **不 throw。** 失敗是回傳值，而且一定會被 noteFailure() 記下來 ——
 * 自動推送那條路沒有人在看回傳值，只有痕跡留得住。
 *
 * `force`（設定頁「整份重畫」，ADR-0161）：試算表忽略指紋、每一頁都重畫。**它不被一般推送的去重併掉** ——
 * 路上那一份是一般的推送時，等它回來再推一份整份重畫的；反過來，一般的推送可以搭整份重畫那一份的便車。
 *
 * @param {{force?: boolean}} [o]
 * @returns {Promise<{ok: boolean, off?: boolean, partial?: boolean, error?: string, stale?: boolean,
 *                    at?: string, sheets?: number|null, kept?: number|null, skipped?: string[]}>}
 */
export function push({ force = false } = {}) {
  if (inFlight?.at === version && (inFlight.force || !force)) return inFlight.promise;
  // **路上那一份是這幾筆寫入之前打包的**（或它不是整份重畫）：等它回來再推一次，不要拿它的結果當這一次的。
  // 以前直接回 inFlight，而它成功之後還把待推標記清掉 —— 後來那筆要等下一次寫入才上得去。
  if (inFlight) return inFlight.promise.then(() => push({ force }));
  const at = version;
  // **每一趟跑完都問要不要重試**（`afterRun()`）—— 設定頁「立刻推一次」失敗也算，不是只有計時器那一條路
  const promise = run(at, { force }).then(afterRun, (err) => {
    afterRun(undefined);
    throw err;
  }).finally(() => { inFlight = null; });
  inFlight = { at, force, promise };
  return promise;
}

async function run(packedAt, { force = false } = {}) {
  const settings = await config.getSettings();
  // 「沒有開」不是失敗，不留失敗痕跡 —— 那張卡本來就會說它沒開。
  if (!isConfigured(settings)) return { ok: false, off: true, error: isBlocked(settings) ? SHEET_BLOCKED_SAY : '還沒設定試算表的網址與密鑰' };

  const { url, token } = settings.sheetSync;
  let built;
  try {
    built = await buildBundle();
  } catch (err) {
    // 讀到的不是全部（中途發現 2）：這一趟不推。待推標記與那一句照留 —— 下一次寫入或下一次開 app 再推
    if (err?.name === 'IncompleteReadError') return { ...noteFailure(err.message, { partial: true }), partial: true };
    throw err;
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      // 刻意用 text/plain：換成 application/json 會觸發 CORS 預檢，
      // 而 Apps Script 的網頁應用程式不回應 OPTIONS，預檢一送就整個失敗。
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(pushBody({ token, bundle: built.bundle, dataAt: built.dataAt, force })),
      redirect: 'follow',
    });
  } catch (err) {
    // 離線就是這一條。留著待推標記，下次寫入或下次開 app 再補。
    return noteFailure(`連不上試算表：${err.message}`);
  }

  const text = (await res.text()).trim();
  if (!res.ok) return noteFailure(`試算表回了 ${res.status}：${text.slice(0, 200)}`);

  let reply;
  try {
    reply = JSON.parse(text);
  } catch {
    // Apps Script 出錯時回的是一整頁 HTML，直接印出來只會嚇到人
    return noteFailure('試算表回了看不懂的東西，請確認網頁應用程式的部署還在');
  }

  if (!reply.ok) return noteFailure(reply.error ?? '試算表說失敗，但沒說為什麼');

  const at = new Date().toISOString();
  if (reply.stale) {
    // 另一台剛推了比較新的（ADR-0174）：試算表上已經是更新的那一份，這一包沒畫 —— 算成功。
    // 「有幾張沒更新」不動：那是畫的那一次說的，這一次沒有畫
    write(LAST_KEY, at);
    if (version === packedAt) write(DIRTY_KEY, null);
    write(ERROR_KEY, null);
    return { ok: true, at, stale: true, sheets: 0, kept: null, skipped: [] };
  }
  // `.gs` 的 resetSheet() 認不出來、所以沒有清空重畫的那幾張。那條守衛做出來
  // 就是為了講話的：那幾位的次數還是上一次的，而畫面上看起來跟推好了一模一樣。
  const skipped = Array.isArray(reply.skipped) ? reply.skipped : [];
  write(LAST_KEY, at);
  // 打包之後又有寫入的話待推標記留著 —— `push()` 會再推一次，萬一沒推成，下次開 app 補
  if (version === packedAt) write(DIRTY_KEY, null);
  write(ERROR_KEY, null);
  write(SKIPPED_KEY, skipped.length ? JSON.stringify({ at, names: skipped }) : null);
  // `kept`：沒變、只改了產生時間的幾頁（格式 8，ADR-0161）
  return { ok: true, at, sheets: reply.sheets ?? null, kept: reply.kept ?? null, skipped };
}

/**
 * 推失敗了就排下一次（1 分、5 分、15 分，之後停 —— `.scratch/sheet-push-gaps/issues/01`）。
 * 以前失敗只留痕跡，要等她下一次存檔或冷開機才再推。**不加 `version`**：它只記寫入。
 */
function afterRun(result) {
  if (!wantsRetry(result)) {
    if (result?.ok) failures = 0;
    return result;
  }
  const ms = retryDelay(failures);
  failures += 1;
  if (ms !== null) kick(ms);
  return result;
}

/** 計時器一律從這裡排：記下什麼時候到，`kick()` 才問得出排著的那一次早不早。 */
function arm(ms) {
  clearTimeout(timer);
  dueAt = Date.now() + ms;
  timer = setTimeout(() => {
    timer = null;
    dueAt = null;
    // push() 失敗時回的是 `{ ok: false, error }`，不是 throw —— 以前這裡
    // 只有一個 `.catch(() => {})`，所以那個回傳值從頭到尾沒有人讀，
    // 密鑰錯了、格式版本不對、`.gs` 丟例外，畫面上全都長得一模一樣。
    // 現在痕跡由 run() 自己留，這裡只要接住真的意外。
    push().catch((err) => noteFailure(`推送時出了意外：${err.message}`));
  }, ms);
}

/**
 * 在 `ms` 之內推一次（重試、回到 app、網路回來、打開 app）。**已經排了更早的就不動**，
 * 不然回到 app 切來切去會把排好的那一次一直往後延。不加 `version`、不立待推標記 —— 那兩樣只有寫入會動。
 */
function kick(ms = QUIET_MS) {
  if (keepsPending({ dueAt, now: Date.now(), ms })) return;
  arm(ms);
}

/** 安靜 QUIET_MS 之後推一次。連續存十幾筆只會換來一次推送（每次寫入都重設，不走 `kick()`）。 */
export function schedule() {
  version += 1;
  write(DIRTY_KEY, '1');
  failures = 0;
  arm(QUIET_MS);
}

/**
 * 開機時掛上去：以後每次寫入成功就排一次推送。
 *
 * **打開 app 不管有沒有待推標記都推一次**（10 秒後，`.scratch/sheet-push-gaps/issues/01`）：
 * 兩種寫入不會留下待推標記 —— 確認身分之前那一兩秒的寫入（這一支還沒掛上），與離線時存了、還沒連上網就關掉 app 的那一筆
 *（`repo.commit()` 的 promise 永遠沒回來）。推的那一刻讀的是全部，那兩筆一定在裡面；另一台推失敗的也一起補上。
 * 打開時離線就等網路回來再推（`bootPending`）。回到 app、網路回來時有待推的也推（手機鎖屏時計時器被暫停、推到一半被打斷）。
 *
 * **同步失敗永遠不會讓寫入看起來失敗** —— 資料在 Firestore 裡是安全的，
 * 試算表只是報表（SPEC 第 4.8 節）。推不出去就留著待推標記，安靜地下次再試。
 *
 * 只會被叫一次（`app.js` 的 `sheetSyncWired`），所以底下兩個監聽不會掛兩次。
 */
export function wire() {
  repo.onCommitted(schedule);
  if (globalThis.navigator?.onLine === false) bootPending = true;
  else kick();
  globalThis.addEventListener?.('online', () => {
    if (!bootPending && !isDirty()) return;
    bootPending = false;
    kick();
  });
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isDirty()) kick();
  });
}
