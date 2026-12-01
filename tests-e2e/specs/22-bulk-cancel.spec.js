// 批次取消專區（ADR-0082）。
//
// 她 2026-09-08：「因應出國、突發請假情境」—— 一次十幾段，走日曆要點三十幾下。
//
// 這一支走完整條路：從壓表右上角進來 → 搜尋一位 → 挑那幾段 → 確認 → 存。
// 盯的是四件事：
//
//   1. 搜尋列得出人，點一位就看得到他那個月的預約
//   2. 清單模式逐段勾、「整天選起來」一次勾一天
//   3. 確認框**列出每一段**（跨多個 commit 給不出復原，那一道就是煞車）
//   4. 存完那幾段真的暗掉，**沒被選到的那一段一個字都不動**
//   5. 確認框上的**數字要對**（同一天挑兩段時，「剩下的」不算那兩段）
//   6. 多選模式吃返回鍵（畫面上多出來一層東西，就多一筆退得掉的紀錄）

import { test, expect } from '../fixtures/app.js';
import { masterDocs, customer, entitlement, visit, slot, TODAY } from '../fixtures/data.js';

const MONTH = TODAY.slice(0, 7);
const D1 = `${MONTH}-11`;
const D2 = `${MONTH}-18`;

/** 一位客戶、兩天：11 號兩段、18 號一段。 */
function seed() {
  return [
    ...masterDocs(),
    customer({ id: 'cust-b', name: '王小明' }),
    customer({ id: 'cust-c', name: '林大同' }),
    entitlement('cust-b', {
      id: 'ent-pool', label: '復能-三選一(30)', type: 'pool',
      optionEquipmentIds: ['eq-indiba', 'eq-sis', 'eq-laser'],
      totalQty: 20, bookedCount: 3, durationMin: 30,
    }),
    visit({
      id: 'v-a', customerId: 'cust-b', customerName: '王小明',
      date: D1, status: 'confirmed',
      slots: [
        slot({
          courseId: 'course-recovery', entitlementId: 'ent-pool',
          startsAt: '09:00', endsAt: '09:30', equipmentId: 'eq-indiba', therapistId: 'staff-tw',
        }),
        slot({
          courseId: 'course-recovery', entitlementId: 'ent-pool',
          startsAt: '10:00', endsAt: '10:30', equipmentId: 'eq-sis', therapistId: 'staff-zn',
        }),
      ],
    }),
    visit({
      id: 'v-b', customerId: 'cust-b', customerName: '王小明',
      date: D2, status: 'confirmed',
      slots: [
        slot({
          courseId: 'course-recovery', entitlementId: 'ent-pool',
          startsAt: '14:00', endsAt: '14:30', equipmentId: 'eq-laser', therapistId: 'staff-tw',
        }),
      ],
    }),
  ];
}

async function open(app, page) {
  await app.seed(seed());
  await app.signIn('/schedule');
  await app.go('/schedule');
  // 入口跟待辦那一頁的「備忘錄」同一顆、同一個位置（她指名的）
  await page.locator('a[href="#/schedule/cancel"]').click();
  await page.waitForTimeout(700);
}

async function pickCustomer(page) {
  await page.locator('[data-q]').fill('王小明');
  await page.waitForTimeout(400);
  await page.locator('[data-pick]').first().click();
  await page.waitForTimeout(700);
}

test('搜尋一位客戶，看得到他那個月的預約', async ({ app, page }) => {
  await open(app, page);

  // 還沒打字：不列任何人
  await expect(page.locator('[data-pick]')).toHaveCount(0);

  await page.locator('[data-q]').fill('王小');
  await page.waitForTimeout(400);
  await expect(page.locator('[data-pick]')).toHaveCount(1);
  await expect(page.locator('[data-pick]')).toContainText('王小明');

  await page.locator('[data-pick]').first().click();
  await page.waitForTimeout(700);

  // 三段都列得出來（11 號兩段、18 號一段）
  await expect(page.locator('[data-slot]')).toHaveCount(3);
});

test('沒選東西時底下那一條不出現', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
});

test('「整天選起來」一次勾一天，數字跟著走', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  // 11 號那一天有兩段
  await page.locator(`[data-day-all="${D1}"]`).click();
  await page.waitForTimeout(400);

  await expect(page.locator('.bulkbar__count')).toContainText('選了 2 段');
  await expect(page.locator('.bulkbar__count')).toContainText('1 天');

  // 再按一次就放掉
  await page.locator(`[data-day-all="${D1}"]`).click();
  await page.waitForTimeout(400);
  await expect(page.locator('.bulkbar')).toHaveCount(0);
});

test('挑兩段取消：確認框列出每一段，存完那兩段暗掉、第三段不動', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  // 9:00 那一段與 18 號那一段（跨兩筆來訪）
  await page.locator('[data-slot]').nth(0).click();
  await page.locator('[data-slot]').nth(2).click();
  await page.waitForTimeout(400);
  await expect(page.locator('.bulkbar__count')).toContainText('選了 2 段');

  await page.locator('[data-go]').click();
  await expect(app.dialog()).toBeVisible();

  const said = await app.dialogText();
  expect(said, '要列出每一段 —— 跨多個 commit 給不出復原，這一道就是煞車')
    .toContain('09:00');
  expect(said).toContain('14:00');
  expect(said, '後果那幾句走 cancelConsequences()').toMatch(/次數也會還回來/);
  // 2026-10-07（verified-bugs issues/10）：以前中間有一列只有「——」，被畫成清單的一項
  await expect(app.dialog().locator('li', { hasText: /^[—\-\s]+$/ }), '沒有只有破折號的一列').toHaveCount(0);
  await expect(app.dialog().locator('[data-cancel]'), '不要了的那一顆不叫「取消」').toHaveText('先不要，回去');

  await app.ok();
  await page.waitForTimeout(1800);

  // 剩下一段可以選（10:00 那一段），另外兩段已經取消了
  await expect(page.locator('[data-slot]'), '取消掉的那幾段不再列在可以取消的清單裡')
    .toHaveCount(1);
  await expect(page.locator('[data-slot]')).toContainText('10:00');
});

// 2026-12-02 staging 代點 Q2：以前逐天算完去重、排在一起，同一張框上「這一段」「這 2 段」「那一天就整個取消了」看不出各是哪一天
test('跨兩天取消：段數加總講一次、整天取消與還剩幾段都講是哪一天', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  // 11 號的 9:00（還剩一段）與 18 號那一段（整天）
  await page.locator('[data-slot]').nth(0).click();
  await page.locator('[data-slot]').nth(2).click();
  await expect(page.locator('.bulkbar__count')).toContainText('選了 2 段');
  await page.locator('[data-go]').click();
  await expect(app.dialog()).toBeVisible();
  let said = await app.dialogText();
  expect(said).toContain('這 2 段會退回去，次數也會還回來');
  expect(said).toMatch(/\/11\(.\) 剩下的 1 段不受影響/);
  expect(said).toMatch(/\/18\(.\) 整天取消了 —— 沒有剩下的段/);
  expect(said).not.toContain('這一段會退回去');
  expect(said).not.toContain('那一天');
  await app.cancelDialog();

  // 兩天三段全部
  await page.locator(`[data-day-all="${D1}"]`).click();
  await expect(page.locator('.bulkbar__count')).toContainText('選了 3 段');
  await page.locator('[data-go]').click();
  await expect(app.dialog()).toBeVisible();
  said = await app.dialogText();
  expect(said).toContain('這 3 段會退回去，次數也會還回來');
  expect(said).toContain('這 2 天都整個取消了 —— 沒有剩下的段');
  await app.cancelDialog();
});

test('同一天挑兩段：確認框講的剩餘段數要對', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  // 11 號那一天有兩段，兩段都挑起來
  await page.locator(`[data-day-all="${D1}"]`).click();
  await page.waitForTimeout(400);
  await expect(page.locator('.bulkbar__count')).toContainText('選了 2 段');

  await page.locator('[data-go]').click();
  await expect(app.dialog()).toBeVisible();

  const said = await app.dialogText();
  // 那一天只有這兩段，兩段都挑了 = 整天沒了。以前這裡會說「剩下的 1 段
  // 不受影響」—— 它把同一批要取消的另一段也算成了剩下的。
  expect(said, '整天挑滿了就要講整天那種話').toContain('那一天就整個取消了');
  expect(said, '沒有東西「不受影響」').not.toContain('不受影響');
  expect(said, '兩段就說兩段').toContain('這 2 段會退回去');

  await app.cancelDialog();
});

test('多選模式吃返回鍵，而且不會整個跳出這一頁', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  await page.locator('[data-mode="month"]').click();
  await page.waitForTimeout(500);

  // 長按進多選
  const cell = page.locator(`[data-day="${D1}"]`);
  const box = await cell.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(page.locator('.bulkhint')).toContainText('多選中');

  // 返回鍵 = 退出多選，**不是**離開這一頁
  await page.goBack();
  await page.waitForTimeout(600);

  await expect(page.locator('.bulkhint'), '多選那一層要被返回鍵收掉').toHaveCount(0);
  expect(page.url(), '人還在這一頁').toContain('#/schedule/cancel');
  await expect(page.locator('[data-day]'), '月曆還在').not.toHaveCount(0);
});

test('月曆模式：點一天攤開那一天，長按進多選', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  await page.locator('[data-mode="month"]').click();
  await page.waitForTimeout(500);

  // 有預約的那兩天按得下去，其餘按不下去
  await expect(page.locator('[data-day]')).toHaveCount(2);

  // 點一天 → 攤開那一天的兩段
  await page.locator(`[data-day="${D1}"]`).click();
  await page.waitForTimeout(500);
  await expect(page.locator('.bulkday--open [data-slot]')).toHaveCount(2);

  // 長按 → 進多選，而且那一天整天先選起來
  const cell = page.locator(`[data-day="${D2}"]`);
  const box = await cell.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.waitForTimeout(500);

  await expect(page.locator('.bulkhint'), '模式變了要看得出來').toContainText('多選中');
  await expect(page.locator('.bulkbar__count')).toContainText('選了 1 段');

  // 多選中點另一天 = 整天選起來
  await page.locator(`[data-day="${D1}"]`).click();
  await page.waitForTimeout(400);
  await expect(page.locator('.bulkbar__count')).toContainText('選了 3 段');
});

// ---------------------------------------------------------------------------
// 底下那一條貼在導覽列上（`.scratch/asks-2026-09-13/issues/01`）。
//
// 她 2026-09-13：「他還是有懸空感，視覺上看起來好像壞掉了……他好像也會遮到最下面的勾選」。
//
// 9/10 那一次的修正是用**掃 CSS 原始碼**盯的（有沒有 `margin-top: auto`），所以它綠著，
// 畫面照樣懸空：那一條停在離導覽列 44px 的地方，清單從那個縫裡繼續往下捲。
// **這幾條一律量畫出來的位置**，不看 CSS 寫了什麼。

/** 十天、一天兩段 —— 撐得滿好幾個螢幕。 */
function seedLong() {
  const out = [
    ...masterDocs(),
    customer({ id: 'cust-b', name: '王小明' }),
    entitlement('cust-b', {
      id: 'ent-pool', label: '復能-三選一(30)', type: 'pool',
      optionEquipmentIds: ['eq-indiba', 'eq-sis', 'eq-laser'],
      totalQty: 40, bookedCount: 20, durationMin: 30,
    }),
  ];
  for (let i = 0; i < 10; i += 1) {
    out.push(visit({
      id: `v-long-${i}`, customerId: 'cust-b', customerName: '王小明',
      date: `${MONTH}-${String(2 + i * 2).padStart(2, '0')}`, status: 'confirmed',
      slots: [
        slot({ courseId: 'course-recovery', entitlementId: 'ent-pool', startsAt: '09:00', endsAt: '09:30', equipmentId: 'eq-indiba' }),
        slot({ courseId: 'course-recovery', entitlementId: 'ent-pool', startsAt: '10:00', endsAt: '10:30', equipmentId: 'eq-sis' }),
      ],
    }));
  }
  return out;
}

async function openWith(app, page, docs) {
  await app.seed(docs);
  await app.signIn('/schedule');
  await app.go('/schedule/cancel');
  await page.locator('[data-q]').fill('王小明');
  await page.locator('[data-pick]').first().click();
  await app.settled();
}

/** 那一條、導覽列、捲動區、最後一列，四樣東西在畫面上的位置。 */
function measure(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const view = document.querySelector('#view');
    const bar = document.querySelector('.bulkbar');
    const rows = [...document.querySelectorAll('[data-slot]')];
    return {
      bar: box(bar),
      barInPage: Boolean(bar?.closest('.bulkpage')),
      nav: box(document.querySelector('.app__nav')),
      view: { ...box(view), scrollH: view.scrollHeight, clientH: view.clientHeight },
      lastRow: box(rows.at(-1)),
      innerHeight: window.innerHeight,
    };
  });
}

const scrollView = (page, to) => page.evaluate((where) => {
  const v = document.querySelector('#view');
  v.scrollTop = where === 'end' ? v.scrollHeight : where;
}, to);

test('勾一段：那一條貼在導覽列上，短清單也不會多出可以捲的空白', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  await page.locator('[data-slot]').first().click();
  await expect(page.locator('.bulkbar')).toBeVisible();

  const m = await measure(page);
  expect(m.barInPage, '勾一段走的那條路也要插在 .bulkpage 裡 —— 兩條路兩種 DOM 是這個 bug 的一半')
    .toBe(true);
  expect(Math.abs(m.bar.bottom - m.nav.top), `那一條的底 ${m.bar.bottom} 要貼在導覽列的頂 ${m.nav.top}`)
    .toBeLessThanOrEqual(1);
  expect(m.view.scrollH, '兩天三段撐不滿一個螢幕 —— 不該捲得動')
    .toBeLessThanOrEqual(m.view.clientH + 1);
});

test('整天選起來：同一個位置（兩條路長一樣）', async ({ app, page }) => {
  await open(app, page);
  await pickCustomer(page);

  await page.locator(`[data-day-all="${D1}"]`).click();
  await expect(page.locator('.bulkbar')).toBeVisible();

  const m = await measure(page);
  expect(m.barInPage).toBe(true);
  expect(Math.abs(m.bar.bottom - m.nav.top)).toBeLessThanOrEqual(1);
});

test('長清單：捲到一半沒有縫，捲到底最後一列完整露出來', async ({ app, page }) => {
  await openWith(app, page, seedLong());
  await page.locator('[data-slot]').first().click();
  await expect(page.locator('.bulkbar')).toBeVisible();

  await scrollView(page, 300);
  const mid = await measure(page);
  expect(Math.abs(mid.bar.bottom - mid.nav.top),
    '捲到一半時那一條跟導覽列之間有縫，清單就會從縫裡露出來（她說的「遮到最下面的勾選」）')
    .toBeLessThanOrEqual(1);

  await scrollView(page, 'end');
  const end = await measure(page);
  expect(end.lastRow.bottom, '捲到底時最後一列要在那一條上面，不是被它蓋住')
    .toBeLessThanOrEqual(end.bar.top + 1);
  expect(Math.abs(end.bar.bottom - end.nav.top)).toBeLessThanOrEqual(1);
});

test('iPad 寬（導覽列在左邊）：那一條貼在畫面底', async ({ app, page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openWith(app, page, seedLong());
  await page.locator('[data-slot]').first().click();
  await expect(page.locator('.bulkbar')).toBeVisible();

  await scrollView(page, 200);
  const m = await measure(page);
  expect(Math.abs(m.bar.bottom - m.view.bottom), `那一條的底 ${m.bar.bottom} 要貼在捲動區的底 ${m.view.bottom}`)
    .toBeLessThanOrEqual(1);
});

// 找人只有一種比法（issue 17，2026-10-05，`domain/customers.js` 的 `nameHas()`）。
// 名字中間有空白的那一位、打全形的英數字：這一頁與日曆新增的「要幫誰排？」以前都找不到，
// 而拍 Abovee 的「換一位」找得到 —— 同一位客戶在一個框找得到、另一個框找不到。
test('找人：名字中間有空白、打全形英文，這一頁與日曆「要幫誰排？」都找得到；各自「列誰」照舊', async ({ app, page }) => {
  await app.seed([
    ...seed(),
    customer({ id: 'cust-sp', name: '陳 小美A' }),
    customer({ id: 'cust-off', name: '陳小強', active: false }),
  ]);
  await app.signIn('/schedule');
  await page.locator('a[href="#/schedule/cancel"]').click();
  const q = page.locator('[data-q]');
  await expect(q).toBeVisible();

  await q.fill('陳小美');
  await expect(page.locator('[data-pick]')).toHaveCount(1);
  await expect(page.locator('[data-pick]')).toContainText('陳 小美A');
  await page.locator('[data-q]').fill('小美ａ');
  await expect(page.locator('[data-pick]')).toContainText('陳 小美A');
  // 停用的照舊找得到 —— 他身上可能還有要取消的來訪
  await page.locator('[data-q]').fill('陳小強');
  await expect(page.locator('[data-pick]')).toHaveCount(1);

  // 日曆 → 那一天 → ＋ → 來訪 →「要幫誰排？」
  await app.go('/calendar');
  await page.locator(`[data-day="${D2}"]`).first().click();
  await app.layer('[data-addmenu-toggle]');
  await page.locator('[data-addmenu-toggle]').click();
  await page.locator('[data-add="visit"]').click();
  await app.layer('[data-pick]');
  await expect(page.locator('[data-pick="cust-b"]'), '沒打字照舊列出來').toBeVisible();
  await expect(page.locator('[data-pick="cust-off"]'), '日曆新增照舊不列停用的').toHaveCount(0);

  await page.locator('[data-search]').fill('陳小美');
  await expect(page.locator('[data-pick]')).toHaveCount(1);
  await expect(page.locator('[data-pick="cust-sp"]')).toBeVisible();
});

// 壓表牆上的搜尋也是同一種比法（她 2026-10-06：「好」）。以前打的字中間多一個空白就「沒有這個名字」。
test('找人：壓表牆上的搜尋，中間多打一個空白、打全形也找得到', async ({ app, page }) => {
  await app.seed([...seed(), customer({ id: 'cust-en', name: '客戶A' }), entitlement('cust-en', {
    id: 'ent-en', label: 'EECP', courseId: 'course-eecp', totalQty: 10,
  })]);
  await app.signIn('/schedule');
  await app.go('/schedule');
  await page.locator(`[data-month="${MONTH}"]`).click();
  await app.settled();
  const wall = page.locator('[data-wall]');
  await expect(wall.locator('[data-pick="cust-b"]')).toBeVisible();
  await expect(wall.locator('[data-pick="cust-en"]')).toBeVisible();

  await page.locator('[data-search]').fill('王 小明');
  await expect(wall.locator('[data-pick="cust-b"]')).toBeVisible();
  await expect(wall.locator('[data-pick="cust-en"]')).toHaveCount(0);

  await page.locator('[data-search]').fill('客戶ａ');
  await expect(wall.locator('[data-pick="cust-en"]')).toBeVisible();
  await expect(wall.locator('[data-pick="cust-b"]')).toHaveCount(0);
});
