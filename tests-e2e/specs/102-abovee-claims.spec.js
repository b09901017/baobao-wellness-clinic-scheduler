// 拍 Abovee 跟 app 那一格比的是同一門課、同一種點滴、同一個人（abovee-mail-replay-2026-12-01，ADR-0186）。
//
// 規則在 domain（`tests/abovee-iv-changed`、`-slot-taken`、`-family-payer-later`、`-course-tail`、`-claims-review`）。這一支從畫面走
// node 裡走不到的那一段：發現問題那一頁講得出來、勾著就按記錄、確認框講哪一包換哪一包、讀回來的額度真的各差一次。例子一律假名。

import { test, expect } from '../fixtures/app.js';
import { customer, entitlement, masterDocs, slot, visit } from '../fixtures/data.js';
import { fakePhoto, queueAi } from '../fixtures/ai/index.js';

const MONTH = '2026-09';
const DRIP = { type: 'single', courseId: 'course-iv-drip' };
const ILIB = { type: 'single', label: 'ILIB', courseId: 'course-iv-laser', durationMin: 60 };

const oneDay = (id, customerId, date, slots) => visit({ id, customerId, customerName: '', date, status: 'confirmed', slots: slots.map((s) => ({ status: 'confirmed', ...s })) });

async function photograph(app, page, name) {
  await app.go('/schedule');
  await page.locator(`[data-month="${MONTH}"]`).click();
  await app.settled();
  await queueAi([name]);
  await page.locator('[data-abovee]').click();
  await expect(page.locator('.cam')).toBeVisible();
  await page.locator('[data-cam-album-input]').setInputFiles([await fakePhoto(`${name}.jpg`, { width: 1600, height: 900 })]);
  await expect(page.locator('.cam__thumb')).toHaveCount(1);
  await page.locator('[data-cam-send]').click();
  await expect(page.locator('.cam')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator('[data-abl-row]').first()).toBeVisible();
}

const seedAll = () => [
  ...masterDocs(),
  customer({ id: 'cust-w', name: '王小明', chartNo: '1234' }),
  customer({ id: 'cust-p', name: '客戶P', chartNo: '5678' }),
  entitlement('cust-w', { id: 'w-gut', label: '腸道修復', ...DRIP, ivProductId: 'iv-gut', totalQty: 10, bookedCount: 1 }),
  entitlement('cust-w', { id: 'w-liver', label: '護肝排毒', ...DRIP, ivProductId: 'iv-liver', totalQty: 10, bookedCount: 1 }),
  entitlement('cust-w', { id: 'w-ilib', ...ILIB, totalQty: 10, bookedCount: 2 }),
  entitlement('cust-w', { id: 'w-nut', label: '營養師諮詢', courseId: 'course-nutrition-consult', totalQty: 5 }),
  entitlement('cust-p', { id: 'p-liver', label: '護肝排毒', ...DRIP, ivProductId: 'iv-liver', totalQty: 10 }),
  {
    path: 'batches', id: 'b-sep',
    data: {
      targetMonth: MONTH, status: 'active', cursor: null, lastDeviceHint: null,
      queue: [{ customerId: 'cust-w', customerName: '王小明', state: 'pending', skippedReason: null }],
    },
  },
  oneDay('v-iv', 'cust-w', '2026-09-02', [
    { ...slot({ courseId: 'course-iv-drip', entitlementId: 'w-gut', startsAt: '09:30', endsAt: '11:00' }), ivProductId: 'iv-gut' }]),
  oneDay('v-cancel', 'cust-w', '2026-09-03', [slot({ courseId: 'course-iv-laser', entitlementId: 'w-ilib', equipmentId: 'eq-ilib', startsAt: '10:00', endsAt: '11:00' })]),
  oneDay('v-two', 'cust-w', '2026-09-04', [slot({ courseId: 'course-iv-laser', entitlementId: 'w-ilib', equipmentId: 'eq-ilib', startsAt: '10:30', endsAt: '11:30' })]),
  oneDay('v-own', 'cust-w', '2026-09-05', [
    { ...slot({ courseId: 'course-iv-drip', entitlementId: 'w-liver', startsAt: '14:00', endsAt: '15:30' }), ivProductId: 'iv-liver' }]),
];

test('C1 點滴品項換了、備註黏進課程的已取消、第二門課、家人的扣課後來才補：發現問題講得出來，記錄之後額度各對', async ({ app, page }) => {
  await app.seed(seedAll());
  await app.signIn('/');
  await photograph(app, page, 'aboveeList-claims');

  await page.locator('[data-abl-view="problems"]').click();
  const changes = page.locator('[data-abl-changes]');
  await expect(changes, '品項換了：講哪一包換哪一包').toContainText('品項 腸道修復 → 護肝排毒');
  await expect(changes).toContainText('扣「護肝排毒」1 次、還「腸道修復」1 次');
  await expect(changes, '備註黏進課程的已取消列照樣取消').toContainText('已確認 → 已取消（還 1 次）');
  // 對不上的那幾種整句點開才看得到（跟別的對不上一樣）
  const family = page.locator('.abl__group--look [data-abl-row="a4"]');
  await family.locator('[data-abl-open]').click();
  await expect(family, '家人的扣課後來才補：只提醒').toContainText('改扣客戶P的');
  await expect(family).toContainText('再拍一次');
  await expect(family.locator('[data-abl-check]'), '勾不起來').toBeDisabled();
  await family.locator('[data-abl-open]').click();

  await page.locator('[data-abl-view="result"]').click();
  await expect(page.locator('[data-abl-row="a3"] [data-abl-check]'), '同一個時間的第二門課：新的、先勾好').toHaveAttribute('aria-checked', 'true');

  await page.locator('[data-abl-save]').click();
  await expect(app.dialog()).toBeVisible();
  const told = await app.dialogText();
  expect(told).toContain('照 Abovee 換點滴品項 1 段（扣「護肝排毒」1 次、還「腸道修復」1 次）');
  await app.ok();
  await app.saved();

  const read = (id) => app.readDoc('visits', id);
  await expect(async () => {
    expect((await read('v-iv')).slots[0]).toMatchObject({ ivProductId: 'iv-liver', entitlementId: 'w-liver', startsAt: '09:30' });
  }).toPass({ timeout: 20_000 });
  expect((await read('v-cancel')).slots[0].status).toBe('cancelled');
  expect((await read('v-two')).slots.map((s) => s.courseId)).toEqual(['course-iv-laser', 'course-nutrition-consult']);
  expect((await read('v-own')).slots[0], '家人那一段一格都沒動').toMatchObject({ entitlementId: 'w-liver', status: 'confirmed' });
  const booked = async (who, id) => (await app.readDoc(`customers/${who}/entitlements`, id)).bookedCount;
  await expect(async () => {
    expect([await booked('cust-w', 'w-gut'), await booked('cust-w', 'w-liver'), await booked('cust-w', 'w-ilib'), await booked('cust-w', 'w-nut'), await booked('cust-p', 'p-liver')])
      .toEqual([0, 2, 1, 1, 0]);
  }).toPass({ timeout: 20_000 });
});

test('C2 一列都沒讀到：不叫她拍含姓名的那一半', async ({ app, page }) => {
  await app.seed(seedAll());
  await app.signIn('/');
  await app.go('/schedule');
  await page.locator(`[data-month="${MONTH}"]`).click();
  await app.settled();
  await queueAi(['aboveeList-empty']);
  await page.locator('[data-abovee]').click();
  await page.locator('[data-cam-album-input]').setInputFiles([await fakePhoto('empty.jpg', { width: 1600, height: 900 })]);
  await expect(page.locator('.cam__thumb')).toHaveCount(1);
  await page.locator('[data-cam-send]').click();
  await expect(page.locator('.abl__empty')).toContainText('再送一次試試', { timeout: 60_000 });
  await expect(page.locator('.abl__empty')).not.toContainText('姓名');
});
