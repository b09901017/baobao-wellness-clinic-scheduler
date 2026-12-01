// 拍 Abovee：家人的扣課後來才在 Abovee 補上（abovee-mail-replay-2026-12-01/03，P6，ADR-0186）。
//
// 先拍到家人那一列（實際扣課還空著）→ 記在家人自己身上。之後 Abovee 補了實際扣課病歷號，再拍只有家人那一列的那一頁：
// 以前認成被扣那一位自己同一個時間的段（「已經記了」），還預設把她的診間改成家人那一床。
//
// 她 12/1 選的：**只提醒**，她去日曆取消再拍一次。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  absentFromPhoto, customersOnPhoto, mismatchSay, needsAttention, newRowSay, photoDayPlan, readAbovee, resolveItem,
} from '../public/js/domain/aboveeImport.js';
import { SEED } from '../public/js/domain/seed.js';

const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
const room = (name) => SEED.rooms.find((r) => r.name === name).id;
const chart = (no) => [{ text: `病歷號 ${no}`, color: 'grey' }];
// 客戶P：被扣的那一位；客戶K：來的那一位（自己也在名單上）
const PEOPLE = [{ id: 'c-p', name: '客戶P', marks: chart('5678') }, { id: 'c-k', name: '王小明', marks: chart('1234') }];
const ent = (id, o = {}) => ({ id, type: 'single', label: '護肝排毒', courseId: 'course-iv-drip', ivProductId: 'iv-liver', totalQty: 10, ...o });
const POOL = { id: 'k-pool', type: 'pool', label: '復能(60)', optionEquipmentIds: ['eq-sis', 'eq-indiba'], durationMin: 60, totalQty: 10 };
const DAY = '2026-11-25';
const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程', '合併扣課', '實際扣課病歷號', '關係', '預約來源', '診間'];
const fam = ({ status = '確認前往', time = '14:00 - 15:30', course = '護肝排毒', at = '點滴室8床B' } = {}) => [
  status, DAY, time, '王小明', '00001234', course, '', '00005678', '夫妻', '正式課', at];
const own = ({ status = '確認前往', time = '14:00 - 15:30', course = '護肝排毒' } = {}) => [
  status, DAY, time, '王小明', '00001234', course, '', '', '', '正式課', ''];
const visit = (customerId, slots, o = {}) => ({ id: `v-${customerId}`, customerId, customerName: '', date: DAY, status: 'confirmed', slots, ...o });
const drip = (entId, o = {}) => ({
  entitlementId: entId, courseId: 'course-iv-drip', ivProductId: 'iv-liver', startsAt: '14:00', endsAt: '15:30', roomId: null,
  status: 'confirmed', attended: null, giftKind: null, ...o,
});
const ctx = ({ p = [], k = [] } = {}) => ({
  customers: PEOPLE, entitlementsBy: { 'c-p': [ent('p-liver')], 'c-k': [ent('k-liver'), POOL] },
  visitsBy: { 'c-p': p.length ? [visit('c-p', p)] : [], 'c-k': k.length ? [visit('c-k', k)] : [] }, master: MASTER, today: '2026-11-20',
});
const photo = (rows) => [{ columns: COLS, rows, pageText: `${rows.length}筆第1/1頁` }];
const read = (rows, c) => readAbovee(photo(rows), c).items;

describe('家人自己名下已經有那一段，Abovee 改扣客戶P', () => {
  const c = ctx({ p: [drip('p-liver', { roomId: room('點滴8A') })], k: [drip('k-liver', { roomId: room('點滴8B') })] });
  const [item] = read([fam()], c);

  test('不認領客戶P 自己那一段、不改她的診間、也不當新的：要你看', () => {
    assert.equal(item.kind, 'mismatch');
    assert.equal(item.reason, 'payerChanged');
    assert.equal(item.diffs ?? null, null);
    assert.equal(item.adopt, false);
    assert.equal(needsAttention(item), true);
    assert.deepEqual(photoDayPlan([item], c).writes, []);
  });

  test('那一句講得出記在誰身上、改扣誰、去哪裡做', () => {
    const say = mismatchSay(item);
    assert.match(say, /王小明自己身上/);
    assert.match(say, /改扣客戶P/);
    assert.match(say, /日曆/);
    assert.match(say, /再拍一次/);
  });

  test('家人那一段不會又被列成「app 有、這次照片上沒有」', () => {
    const t = photo([own({ time: '09:00 - 09:30' }), fam(), own({ time: '18:00 - 18:30' })]);
    const items = readAbovee(t, c).items;
    const gone = absentFromPhoto(t, items, c, { everyone: true }).slots;
    assert.deepEqual(gone.map((x) => x.customerId), ['c-p'], '客戶P 自己那一段照片上真的沒有，列出來');
  });

  test('她在日曆取消家人那一段之後再拍：新的、記在客戶P 身上、誰來的有字（客戶P 自己那一段在別間 → 要她勾一下）', () => {
    const c2 = ctx({ p: [drip('p-liver', { roomId: room('點滴8A') })], k: [drip('k-liver', { status: 'cancelled' })] });
    const [again] = read([fam()], c2);
    assert.equal(again.kind, 'new');
    assert.equal(again.customerId, 'c-p');
    assert.equal(again.entitlementId, 'p-liver');
    assert.equal(again.attendee, '王小明（夫妻）');
    assert.equal(again.checked, false);
    assert.match(newRowSay(again), /點滴8A/);
    const alone = read([fam()], ctx({ k: [drip('k-liver', { status: 'cancelled' })] }))[0];
    assert.equal(alone.checked, true, '客戶P 自己沒有那一段就先勾好');
  });

  test('照片上家人那一列已取消：講的是取消', () => {
    const [x] = read([fam({ status: '已取消' })], c);
    assert.equal(x.reason, 'payerChanged');
    assert.match(mismatchSay(x), /已取消/);
  });

  test('家人那一段 app 上已完成：講要先解鎖', () => {
    const c3 = ctx({ k: [drip('k-liver', { status: 'done' })] });
    const [x] = read([fam()], c3);
    assert.equal(x.reason, 'payerChanged');
    assert.match(mismatchSay(x), /已完成/);
  });

  test('確認層打開時，來的那一位的來訪也要讀', () => {
    assert.deepEqual(customersOnPhoto(photo([fam()]), PEOPLE).sort(), ['c-k', 'c-p']);
  });

  test('換成來的那一位本人：就是他自己那一段，已經記了', () => {
    const himself = resolveItem(item, 'c-k', c, [item]);
    assert.equal(himself.kind, 'recorded');
    assert.equal(himself.reason, null);
  });
});

test('取消原列、同一格重約改扣客戶P（照片兩列）：取消那一列管取消，家人那一列記在客戶P 身上', () => {
  const c = ctx({ k: [drip('k-liver')] });
  const items = read([own({ status: '已取消' }), fam()], c);
  assert.deepEqual(items[0].statusChange, { from: 'confirmed', to: 'cancelled' });
  assert.deepEqual([items[1].kind, items[1].customerId, items[1].checked], ['new', 'c-p', true]);
});

test('家人那一段自己也在照片上（另一列）：家人那一列是另一段，照舊', () => {
  const c = ctx({ k: [drip('k-liver')] });
  const items = read([own(), fam()], c);
  assert.deepEqual(items.map((i) => [i.kind, i.checked]), [['recorded', false], ['new', true]]);
});

test('app 上客戶P 已經有「誰來的」那一段：照舊已經記了', () => {
  const c = ctx({ p: [drip('p-liver', { attendee: '王小明（夫妻）' })], k: [drip('k-liver')] });
  const [item] = read([fam()], c);
  assert.equal(item.kind, 'recorded');
});

test('合併扣課：家人自己 10:00–11:00 一段蓋著照片兩列（改扣客戶P、沒勾）→ 兩列都要你看，不會後一半又記一段', () => {
  const pool = (id) => ({ ...POOL, id });
  const c = {
    ...ctx({ k: [{ entitlementId: 'k-pool', courseId: 'course-recovery', equipmentId: 'eq-indiba', startsAt: '10:00', endsAt: '11:00', status: 'confirmed' }] }),
    entitlementsBy: { 'c-p': [pool('p-pool')], 'c-k': [pool('k-pool')] },
  };
  const items = read([fam({ time: '10:00 - 10:30', course: 'IN 30', at: '' }), fam({ time: '10:30 - 11:00', course: 'IN 30', at: '' })], c);
  assert.deepEqual(items.map((i) => i.reason), ['payerChanged', 'payerChanged']);
});

test('連時間也改了（家人自己 10:00、照片 10:30 改扣客戶P）：新的、不先勾、講是哪一段', () => {
  const c = ctx({ k: [drip('k-liver', { startsAt: '10:00', endsAt: '11:30' })] });
  const [item] = read([fam({ time: '10:30 - 12:00' })], c);
  assert.deepEqual([item.kind, item.customerId, item.checked], ['new', 'c-p', false]);
  assert.equal(needsAttention(item), true);
  assert.match(newRowSay(item), /10:00/);
  assert.match(newRowSay(item), /王小明/);
});

describe('來的人沒有自己的段：放寬認客戶P 身上沒寫誰來的那一段', () => {
  test('診間一樣、或有一邊空著（8/27 那種舊段）：照舊已經記了，但不拿它改診間與治療師、狀態不先勾', () => {
    for (const roomId of [room('點滴8B'), null]) {
      const c = ctx({ p: [drip('p-liver', { roomId })] });
      const [item] = read([fam()], c);
      assert.equal(item.kind, 'recorded');
      assert.equal(item.oldFamily, true);
      assert.equal(item.diffs ?? null, null);
    }
    const c = { ...ctx({ p: [drip('p-liver')] }), today: DAY };
    const [done] = read([fam({ status: '課程完成' })], c);
    assert.deepEqual(done.statusChange, { from: 'confirmed', to: 'done' });
    assert.equal(done.adoptStatus, false);
  });

  test('兩邊都寫了診間、不是同一間：不認領，新的、不先勾、講她那一段在哪一間', () => {
    const c = ctx({ p: [drip('p-liver', { roomId: room('點滴8A') })] });
    const [item] = read([fam()], c);
    assert.deepEqual([item.kind, item.checked], ['new', false]);
    assert.equal(needsAttention(item), true);
    assert.match(newRowSay(item), /點滴8A/);
    assert.deepEqual(photoDayPlan([item], c).writes, []);
  });

  test('客戶P 同一個時間做的是別門課：不是「做的不一樣」，家人那一列照樣記得進去', () => {
    const c = ctx({ p: [{ entitlementId: null, courseId: 'course-iv-laser', equipmentId: 'eq-ilib', startsAt: '14:00', endsAt: '15:00', status: 'confirmed', giftKind: 'gift' }] });
    const [item] = read([fam()], c);
    assert.deepEqual([item.kind, item.checked], ['new', true]);
  });
});
