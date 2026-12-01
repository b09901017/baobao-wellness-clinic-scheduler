// 拍 Abovee：abovee-mail-replay-2026-12-01 審查抓到的（ADR-0186 那一輪）。
//
// 形狀都一樣：**一段 app 上的段被兩列各認一次**（換品項與改期、同一天兩筆來訪、換一位）、或**整張一起看的判斷在重算那一下弄丟**
//（合併扣課、換走再換回來）。判準一律照 `counts()`。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  absentFromPhoto, changeLines, mismatchSay, needsAttention, newRowSay, photoDayPlan, readAbovee, resolveItem,
} from '../public/js/domain/aboveeImport.js';
import { courseFrom } from '../public/js/domain/abovee.js';
import { counts } from '../public/js/domain/entitlements.js';
import { SEED } from '../public/js/domain/seed.js';

const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
const chart = (no) => [{ text: `病歷號 ${no}`, color: 'grey' }];
const PEOPLE = [
  { id: 'c-wang', name: '王小明', marks: chart('1234') }, { id: 'c-a', name: '客戶甲', marks: chart('2222') }, { id: 'c-p', name: '客戶P', marks: chart('5678') },
];
const pool = (id) => ({ id, type: 'pool', label: '復能(60)', optionEquipmentIds: ['eq-sis', 'eq-indiba'], durationMin: 60, totalQty: 10 });
const iv = (id, product) => ({ id, type: 'single', label: product, courseId: 'course-iv-drip', ivProductId: product, totalQty: 10 });
const ENTS = [
  pool('e-pool'), iv('e-gut', 'iv-gut'), iv('e-liver', 'iv-liver'), iv('e-nac', 'iv-nac'),
  { id: 'e-ilib', type: 'single', label: 'ILIB', courseId: 'course-iv-laser', durationMin: 60, totalQty: 10 },
  { id: 'e-nut', type: 'single', label: '營養師諮詢', courseId: 'course-nutrition-consult', totalQty: 10 },
];
const DAY = '2026-11-20';
const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程', '合併扣課', '實際扣課病歷號', '關係', '服務資源', '診間'];
const prow = (time, course, { status = '確認前往', name = '王小明', no = '00001234', merged = '', actual = '', relation = '', who = '', room = '' } = {}) => [
  status, DAY, time, name, no, course, merged, actual, relation, who, room];
const other = (time) => prow(time, 'ILIB 60', { name: '客戶甲', no: '00002222' });
const visit = (id, customerId, slots, o = {}) => ({ id, customerId, customerName: '', date: DAY, status: 'confirmed', slots, ...o });
const ctx = (slots, { visits = null, more = {}, today = '2026-11-10', ents = {} } = {}) => ({
  customers: PEOPLE, master: MASTER, today,
  entitlementsBy: { 'c-wang': ENTS, 'c-a': [{ ...ENTS[4], id: 'a-ilib' }], 'c-p': [pool('p-pool'), iv('p-liver', 'iv-liver')], ...ents },
  visitsBy: { 'c-wang': visits ?? (slots.length ? [visit('v1', 'c-wang', slots)] : []), ...more },
});
const photo = (rows) => [{ columns: COLS, rows, pageText: `${rows.length}筆第1/1頁` }];
const read = (rows, c) => readAbovee(photo(rows), c).items;
/** 前後各放一列別人的（頭尾那一個時間不算在照片的範圍裡） */
const day = (rows, c) => read([other('08:00 - 09:00'), ...rows, other('20:00 - 21:00')], c).filter((i) => i.customerId !== 'c-a');
const s = (courseId, ent, startsAt, endsAt, o = {}) => ({ courseId, entitlementId: ent, startsAt, endsAt, status: 'confirmed', attended: null, giftKind: null, ...o });
const sis = (a, b, o = {}) => s('course-recovery', 'e-pool', a, b, { equipmentId: 'eq-sis', ...o });
const ilib = (a, b, o = {}) => s('course-iv-laser', 'e-ilib', a, b, { equipmentId: 'eq-ilib', ...o });
const nut = (a, b, o = {}) => s('course-nutrition-consult', 'e-nut', a, b, o);
const drip = (product, a, b, o = {}) => s('course-iv-drip', `e-${product}`, a, b, { ivProductId: `iv-${product}`, ...o });
const used = (items, c) => {
  const p = photoDayPlan(items, c);
  const visits = p.after['c-wang'] ?? c.visitsBy['c-wang'];
  return Object.fromEntries(ENTS.map((e) => [e.id, e.totalQty - counts(e, visits, e.id).remaining]).filter(([, n]) => n));
};
const tickAll = (items) => items.map((i) => (i.kind === 'new' && !i.cancelled ? { ...i, checked: true } : i));

describe('1. 同一天兩筆來訪：每一筆都看', () => {
  test('v1 ILIB、v2 營養師諮詢（同一個時間）：照片兩列都是已經記了，不會再記一段', () => {
    const c = ctx([], { visits: [visit('v1', 'c-wang', [ilib('10:30', '11:30', { status: 'done' })], { status: 'done' }), visit('v2', 'c-wang', [nut('10:30', '10:50')])] });
    const items = day([prow('10:30 - 11:30', 'ILIB 60', { status: '課程完成' }), prow('10:30 - 10:50', '營養師諮詢')], { ...c, today: DAY });
    assert.deepEqual(items.map((i) => [i.kind, i.existing?.visitId]), [['recorded', 'v1'], ['recorded', 'v2']]);
  });

  test('v1 腸道、v2 護肝：只拍到護肝那一列 → 認 v2，不會把 v1 換成護肝', () => {
    const c = ctx([], { visits: [visit('v1', 'c-wang', [drip('gut', '09:30', '11:00')]), visit('v2', 'c-wang', [drip('liver', '09:30', '11:00')])] });
    const [item] = day([prow('09:30 - 11:00', '護肝排毒')], c);
    assert.deepEqual([item.kind, item.existing.visitId, item.chargeChange], ['recorded', 'v2', null]);
  });

  test('換品項、改狀態寫到對的那一筆', () => {
    const c = ctx([], { visits: [visit('v1', 'c-wang', [ilib('09:30', '10:30')]), visit('v2', 'c-wang', [drip('gut', '09:30', '11:00')])] });
    const items = day([prow('09:30 - 11:00', '護肝排毒', { status: '課程完成' })], { ...c, today: DAY });
    const p = photoDayPlan(items, { ...c, today: DAY });
    assert.deepEqual(p.writes.map((w) => w.id), ['v2']);
    assert.deepEqual([p.writes[0].visit.slots[0].ivProductId, p.writes[0].visit.slots[0].status], ['iv-liver', 'done']);
  });
});

describe('2、3. 一段只給一列：換品項認走的不再被改期搬走、不抓不同品項的段', () => {
  test('app 09:30 腸道；照片 09:30 護肝＋11:30 腸道 → 腸道是改期、護肝是新的（不先勾）；勾了兩包各 1', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const items = day([prow('09:30 - 11:00', '護肝排毒'), prow('11:30 - 13:00', '腸道修復')], c);
    assert.deepEqual(items.map((i) => [i.kind, Boolean(i.adoptMove), Boolean(i.checked)]), [['new', false, false], ['recorded', true, false]]);
    assert.deepEqual(used(items, c), { 'e-gut': 1 });
    assert.deepEqual(used(tickAll(items), c), { 'e-gut': 1, 'e-liver': 1 });
  });

  test('app 10:30 腸道＋12:00 護肝；照片 09:00 腸道＋10:30 護肝（都往前改）→ 兩段改期，不是換品項', () => {
    const c = ctx([drip('gut', '10:30', '12:00'), drip('liver', '12:00', '13:30')]);
    const items = day([prow('09:00 - 10:30', '腸道修復'), prow('10:30 - 12:00', '護肝排毒')], c);
    assert.deepEqual(items.map((i) => [i.existing?.startsAt, i.adoptMove, i.chargeChange]), [['10:30', true, null], ['12:00', true, null]]);
    assert.deepEqual(used(items, c), { 'e-gut': 1, 'e-liver': 1 });
  });

  test('app 09:00 腸道＋護肝；照片 09:00 NAC、12:00 腸道、13:30 護肝 → 兩段改期、NAC 新的不先勾', () => {
    const c = ctx([drip('gut', '09:00', '10:30'), drip('liver', '09:00', '10:30')]);
    const items = day([prow('09:00 - 10:30', 'NAC 愛咳痰'), prow('12:00 - 13:30', '腸道修復'), prow('13:30 - 15:00', '護肝排毒')], c);
    assert.deepEqual(items.map((i) => [i.kind, Boolean(i.adoptMove), Boolean(i.checked)]), [['new', false, false], ['recorded', true, false], ['recorded', true, false]]);
    assert.deepEqual(used(tickAll(items), c), { 'e-gut': 1, 'e-liver': 1, 'e-nac': 1 });
  });

  test('照片上腸道那一列另有自己的一段可以配 → 換品項照舊', () => {
    const c = ctx([drip('gut', '09:30', '11:00'), drip('gut', '15:00', '16:30')]);
    const items = day([prow('09:30 - 11:00', '護肝排毒'), prow('16:00 - 17:30', '腸道修復')], c);
    assert.equal(items[0].adoptCharge, true);
    assert.equal(items[1].adoptMove, true);
    assert.deepEqual(used(items, c), { 'e-gut': 1, 'e-liver': 1 });
  });

  test('app 09:30 腸道；照片 09:30、14:00 都護肝 → 護肝 2、腸道 0（不會只剩一段）', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const items = day([prow('09:30 - 11:00', '護肝排毒'), prow('14:00 - 15:30', '護肝排毒')], c);
    assert.deepEqual(used(tickAll(items), c), { 'e-liver': 2 });
  });

  test('app 09:00 腸道＋NAC；照片 09:00 NAC 已取消、13:30 NAC → 腸道不會被改期＋換成 NAC', () => {
    const c = ctx([drip('gut', '09:00', '10:30'), drip('nac', '09:00', '10:30')]);
    const items = day([prow('09:00 - 10:30', 'NAC 愛咳痰', { status: '已取消' }), prow('13:30 - 15:00', 'NAC 愛咳痰')], c);
    assert.ok(items.every((i) => !i.move));
    assert.equal(used(items, c)['e-gut'], 1);
    assert.deepEqual(used(tickAll(items), c), { 'e-gut': 1, 'e-nac': 1 });
  });

  test('同一個開始時間不叫改期：app 腸道，照片護肝＋NAC → 講「不只一種點滴」，不講改時間', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const items = day([prow('09:30 - 11:00', '護肝排毒'), prow('09:30 - 11:00', 'NAC 愛咳痰')], c);
    assert.ok(items.every((i) => !i.move && !i.movedFrom && /不只一種點滴/.test(newRowSay(i))), items.map(newRowSay).join('\n'));
  });
});

describe('4、5. 家人那一列', () => {
  const fam = (time, course, o = {}) => prow(time, course, { actual: '00005678', relation: '夫妻', who: '某治療師', ...o });
  test('合併扣課合起來之後，「來的那一位自己身上另有一段」照樣不先勾、講出來', () => {
    const c = ctx([sis('10:00', '11:00', { equipmentId: 'eq-indiba' })]);
    const items = day([fam('14:00 - 14:30', 'IN 30', { merged: '是' }), fam('14:30 - 15:00', 'SIS 30', { merged: '是' })], c);
    const [one] = items.filter((i) => i.merged);
    assert.ok(one, items.map((i) => `${i.startsAt} ${i.kind}`).join('、'));
    assert.equal(one.checked, false);
    assert.equal(needsAttention(one), true);
    assert.match(newRowSay(one), /10:00/);
  });

  test('來的那一位的來訪沒讀到全部 → 不先勾（他自己身上可能有那一段）', () => {
    const c = { ...ctx([]), partial: ['c-wang'] };
    const [item] = day([fam('14:00 - 15:00', 'SIS 60')], c);
    assert.deepEqual([item.kind, item.customerId, item.checked], ['new', 'c-p', false]);
  });
});

describe('6、10. 佔著那一格的那一列這一次不一定放得掉', () => {
  test('app SIS 已完成；照片 SIS 已取消＋IN 完成 → IN 是新的、不先勾、講為什麼', () => {
    const c = ctx([sis('10:00', '11:00', { status: 'done' })], { today: DAY });
    const items = day([prow('10:00 - 11:00', 'SIS 60', { status: '已取消' }), prow('10:00 - 11:00', 'IN 60', { status: '課程完成' })], c);
    assert.deepEqual([items[1].kind, items[1].checked], ['new', false]);
    assert.equal(needsAttention(items[1]), true);
    assert.match(newRowSay(items[1]), /已完成/);
    assert.equal(used(items, c)['e-pool'], 1);
  });

  test('對調的一列換走再換回來：不會變成「新的、先勾」', () => {
    const c = ctx([sis('10:00', '11:00'), nut('12:00', '12:20')]);
    const items = day([prow('10:00 - 10:20', '營養師諮詢'), prow('12:00 - 13:00', 'SIS 60')], c);
    assert.ok(items.every((i) => i.adoptMove), items.map((i) => `${i.kind} ${i.reason}`).join('、'));
    const away = resolveItem(items[0], 'c-a', c, items);
    const back = resolveItem(away, 'c-wang', c, items);
    assert.notEqual(back.checked, true);
    assert.equal(needsAttention(back), true);
  });
});

describe('7. 課程那一格有空白：不要猜過頭', () => {
  const at = (text) => courseFrom(text, MASTER);
  test('後段還有別的課程、品項、體驗 → 整格不認', () => {
    for (const t of ['護肝排毒 腸道修復', 'SIS 60 IN 30', 'EECP 體驗 20', 'EECP 60 體驗', '功醫門診 二返', '健檢 報告', '復能 換靜脈雷射', '高能量 磁場 30']) {
      assert.equal(at(t), null, t);
    }
  });
  test('只有空白、沒有分鐘的：只認品項，不先勾', () => {
    assert.equal(at('護心抗老 第一次打').near.how, 'space');
    const [item] = day([prow('10:00 - 13:00', '護肝排毒 第一次打')], ctx([]));
    assert.equal(item.checked, false);
    assert.equal(needsAttention(item), true);
  });
  test('名字＋分鐘後面的備註照常勾', () => {
    const [item] = day([prow('10:00 - 11:00', 'ILIB 60 第一次打')], ctx([]));
    assert.equal(item.checked, true);
  });
});

describe('8、9. 換一位要看別列認走了哪幾段', () => {
  test('名字讀錯的已取消列，app 那一段是照片上另一列的 → 不叫她換成他', () => {
    const c = ctx([sis('10:00', '11:00')]);
    const items = day([prow('10:00 - 11:00', 'SIS 60', { status: '已取消', name: '王大華' }), prow('10:00 - 11:00', 'SIS 60')], c);
    const unknown = items.find((i) => i.kind === 'unknown');
    assert.equal(unknown.stillThere, null);
    assert.equal(needsAttention(unknown), false);
  });

  test('認不得的護肝那一列換成王小明、腸道那一段已經是別列的 → 是新的一段，不是把腸道換掉', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const items = day([prow('09:30 - 11:00', '腸道修復'), prow('09:30 - 11:00', '護肝排毒', { name: '陳不明', no: '' })], c);
    const picked = resolveItem(items[1], 'c-wang', c, items);
    assert.deepEqual([picked.kind, picked.chargeChange], ['new', null]);
  });
});

describe('11. 「照片上沒有」', () => {
  test('app 12:00 腸道＋護肝，照片只有 13:30 護肝：護肝搬走、12:00 腸道列出來', () => {
    const c = ctx([drip('gut', '12:00', '13:30'), drip('liver', '12:00', '13:30')]);
    const rows = [other('08:00 - 09:00'), prow('13:30 - 15:00', '護肝排毒'), other('20:00 - 21:00')];
    const items = read(rows, c);
    assert.ok(items[1].move);
    assert.deepEqual(absentFromPhoto(photo(rows), items, c).slots.map((x) => x.slotIndex), [0]);
  });
});

describe('13. 猜的課程不替她改狀態、改期', () => {
  test('腸道修復組 已取消 → 要改的列出來、不先勾、講為什麼', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const [item] = day([prow('09:30 - 11:00', '腸道修復組', { status: '已取消' })], c);
    assert.equal(item.statusChange?.to, 'cancelled');
    assert.equal(item.adoptStatus, false);
    const { lines } = changeLines([item], photoDayPlan([item], c), c);
    assert.match(lines[0].text, /腸道修復組/);
  });
  test('腸道修復組 改到 13:30 → 改期不先勾', () => {
    const c = ctx([drip('gut', '09:30', '11:00')]);
    const [item] = day([prow('13:30 - 15:00', '腸道修復組')], c);
    assert.ok(item.move);
    assert.equal(item.adoptMove, false);
  });
});

describe('對不上的列同時品項不一樣（E2E 102 抓到：畫面讀空的 diffs 會當掉）', () => {
  test('兩邊都還沒結案＋品項換了：對不上照舊、品項那一件照樣列在要改的；那一句也講品項', () => {
    const c = ctx([drip('gut', '09:30', '11:00')], { today: '2026-11-25' });
    const [item] = day([prow('09:30 - 11:00', '護肝排毒')], c);
    assert.deepEqual([item.kind, item.reason, item.chargeChange?.to, item.diffs ?? null], ['mismatch', 'bothOpen', 'iv', null]);
    assert.equal(changeLines([item], photoDayPlan([item], c), c).lines.length, 1);
    assert.match(mismatchSay(item), /護肝排毒/);
  });
  test('app 已完成、照片還沒：品項那一件鎖著，那一句講得到', () => {
    const c = ctx([drip('gut', '09:30', '11:00', { status: 'done' })], { today: '2026-11-25' });
    const [item] = day([prow('09:30 - 11:00', '護肝排毒')], c);
    assert.equal(item.chargeLocked, true);
    assert.match(mismatchSay(item), /已完成的鎖著/);
  });
  test('畫面那一行先確定有 diffs 才讀', async () => {
    const { readFileSync } = await import('node:fs');
    const ui = readFileSync(new URL('../public/js/ui/components/aboveeConfirm.js', import.meta.url), 'utf8');
    assert.match(ui, /item\.kind === 'mismatch' && offersChange\(item\) && item\.diffs\?\.length/);
  });
});

describe('小的', () => {
  test('沒時間的舊段：整張先配同品項；護肝先、腸道後 → 腸道認腸道，護肝是新的', () => {
    const c = ctx([drip('gut', null, null)]);
    const items = day([prow('09:30 - 11:00', '護肝排毒'), prow('12:00 - 13:30', '腸道修復')], c);
    assert.deepEqual(items.map((i) => [i.kind, i.reason ?? null]), [['new', null], ['recorded', null]]);
  });
  test('護肝已取消、app 只有沒時間的腸道：不喊「品項不一樣」', () => {
    const c = ctx([drip('gut', null, null)]);
    const [item] = day([prow('09:30 - 11:00', '護肝排毒', { status: '已取消' })], c);
    assert.notEqual(item.reason, 'timelessIv');
  });
  test('二返與三返不是同一段：app 10:00 二返，照片 10:00 三返 → 要她看，不是「已經記了」', () => {
    const fu = { id: 'e-fu', type: 'single', label: '二返', courseId: 'course-followup', durationMin: 30, totalQty: 2 };
    const c = ctx([s('course-followup', 'e-fu', '10:00', '10:30', { courseName: '二返' })], { ents: { 'c-wang': [...ENTS, fu] } });
    const [item] = day([prow('10:00 - 10:30', '三返30')], c);
    assert.deepEqual([item.kind, item.reason], ['mismatch', 'course']);
    const same = ctx([s('course-followup', null, '10:00', '10:30', { courseName: '三返', followupNth: 3 })]);
    assert.equal(day([prow('10:00 - 10:30', '三返30')], same)[0].kind, 'recorded');
    assert.equal(mismatchSay(item), 'app 裡已經有一段，但做的不一樣。');
  });
});
