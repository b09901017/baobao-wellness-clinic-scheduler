// 試算表自動推送「什麼時候再推」「推不推得到那個網址」的規則（`.scratch/sheet-push-gaps/issues/01`）。
//
// 純的：`data/sheetSync.js` 一路 import 到 firebase 的 CDN 網址，node 裡跑不起來，規則放這裡才測得到。
// 那一支只管計時器與事件，這裡只回答「要不要排、排多久」與「這個環境推不推得到」。

/** 保留給測試、外面永遠連不到的網域（RFC 2606／6761）。E2E 用的就是這幾種。 */
const TEST_HOST = /(?:^|\.)(?:localhost|test|invalid|example)$/;

/**
 * 這個環境推不推得到這個網址。**本機模擬器只推得到假的**（本機、保留給測試的網域）。
 *
 * 正式站的快照與備份帶著真的試算表網址與密鑰，載進模擬器之後 app 一打開就推過去 ——
 * 2026-12-01 很可能推過她正式的那一份，而且模擬器的稽核比較新，`.gs` 之後把正式站自己的推送當成舊的不畫（ADR-0174）。
 * 只看 hostname，不看整串字：路徑、參數、`user@` 裡寫什麼都不算。
 *
 * @param {{env: 'emulator'|'staging'|'prod', url: string|null|undefined}} o
 */
export function pushableUrl({ env, url }) {
  if (env !== 'emulator') return true;
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === '127.0.0.1' || host === '[::1]' || TEST_HOST.test(host);
}

/** 網址與密鑰都填了、但這個環境不推的時候，設定頁那一張卡講的那一句。 */
export const SHEET_BLOCKED_SAY = '本機模擬器不推真的試算表（只推得到本機與測試用的網址）。';

/**
 * 推失敗之後隔多久再試：1 分、5 分、15 分，之後停 —— 等下一次寫入、回到 app、網路回來或打開 app。
 * 三次就停是為了一直失敗的那幾種（密鑰不對、試算表那一側的指令碼太舊）不要無限重試、洗 Apps Script 的執行紀錄。
 */
export const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000];

/**
 * 第 `failures` 次失敗之後（從 0 數）隔多久再試；試夠了回 `null`。
 * @param {number} failures 這一輪已經連續失敗幾次（成功或有新的寫入就歸零）
 * @returns {number|null}
 */
export function retryDelay(failures) {
  return RETRY_MS[failures] ?? null;
}

/**
 * 這一次推送的結果要不要排重試。**沒設定（`off`）不算失敗**：那張卡本來就說它沒開。
 * @param {{ok?: boolean, off?: boolean}|null|undefined} result
 */
export function wantsRetry(result) {
  return !result?.ok && !result?.off;
}

/**
 * 想在 `ms` 之內推一次時，已經排著的那一次要不要留著。
 * **已經排了更早的就不動** —— 不然回到 app 切來切去，會把排好的那一次一直往後延。
 * 「每次寫入都重設 10 秒」（安靜下來才推）是另一條路，不走這一支。
 *
 * @param {{dueAt: number|null, now: number, ms: number}} o `dueAt` 是排著的那一次什麼時候到（沒有排就是 null）
 */
export function keepsPending({ dueAt, now, ms }) {
  return dueAt != null && dueAt <= now + ms;
}

/**
 * 這一包的資料時間（ADR-0174）：**稽核紀錄最新那一則的 `at`**（伺服器時間，毫秒）。`.gs` 拿它比新舊，比較舊的那一包不畫。
 *
 * **不可以拿資料本身的 `updatedAt` 取最大**：刪掉的那一筆不會被讀進來 —— 刪除之後推的那一包會被當成比較舊的。
 * 每一次寫入（軟刪除也算）都經過 `repo.commit()`、跟著一則稽核；稽核刪不掉也改不掉。
 * 還沒送上雲端的那一則 `at` 是 null（伺服器時間還沒回來）→ null：`.gs` 照畫、不記。
 *
 * @param {{at?: *}|null|undefined} latest `audit.listRecent(1)` 的第一則（沒有任何稽核就是 undefined）
 * @returns {number|null}
 */
export function dataAtOf(latest) {
  const at = latest?.at;
  if (at == null) return null;
  const ms = typeof at.toMillis === 'function' ? at.toMillis() : (at instanceof Date ? at.getTime() : NaN);
  return Number.isFinite(ms) ? ms : null;
}

/** 送給 `.gs` 的那一包。`dataAt` 放最外層（不進 `syncBundle()`、不升 `SYNC_FORMAT`）；沒有就不帶那個鍵。 */
export function pushBody({ token, bundle, dataAt = null, force = false }) {
  return {
    token,
    bundle,
    ...(dataAt != null ? { dataAt } : {}),
    ...(force ? { force: true } : {}),
  };
}
