// 拍 Abovee：改了時間、原本那一格又排了別的；同一個人同一個時間的第二門課（abovee-mail-replay-2026-12-01/02，P5、P3，ADR-0186）。
//
// 以前三個地方都只看「同一位、同一個時間」，不看是不是同一門課：`flagMoved()` 以為那一段有人對到了、`crossCheck()` 判對不上、
// `absentFromPhoto()` 當成照片上有 —— 舊的沒取消、新的又記一段，多扣一次。
//
// 判準：套完之後 `counts()` 一筆都不多扣；拿不準的不先勾。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  absentFromPhoto, mismatchSay, needsAttention, newRowSay, photoDayPlan, readAbovee, resolveItem,
} from '../public/js/domain/aboveeImport.js';
import { counts } from '../public/js/domain/entitlements.js';
import { SEED } from '../public/js/domain/seed.js';

const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
const PEOPLE = [
  { id: 'c-wang', name: '王小明', marks: [{ text: '病歷號 1234', color: 'grey' }] },
  { id: 'c-a', name: '客戶甲', marks: [{ text: '病歷號 2222', color: 'grey' }] },
];
const ENTS = [
  { id: 'e-pool', type: 'pool', label: '復能(60)', optionEquipmentIds: ['eq-sis', 'eq-indiba'], durationMin: 60, totalQty: 10 },
  { id: 'e-ilib', type: 'single', label: 'ILIB', courseId: 'course-iv-laser', durationMin: 60, totalQty: 10 },
  { id: 'e-nut', type: 'single', label: '營養師諮詢', courseId: 'course-nutrition-consult', totalQty: 10 },
  { id: 'e-fit', type: 'single', label: '體適能', courseId: 'course-fitness', totalQty: 10 },
  { id: 'e-liver', type: 'single', label: '護肝排毒', courseId: 'course-iv-drip', ivProductId: 'iv-liver', totalQty: 10 },
  { id: 'e-fm', type: 'single', label: '功醫門診', courseId: 'course-fm', totalQty: 10 },
];
const DAY = '2026-11-20';
const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程'];
const prow = (time, course, { status = '確認前往', name = '王小明', no = '00001234' } = {}) => [status, DAY, time, name, no, course];
const other = (time) => prow(time, 'ILIB 60', { name: '客戶甲', no: '00002222' });
const ctx = (slots, extra = {}) => ({
  customers: PEOPLE,
  entitlementsBy: { 'c-wang': ENTS, 'c-a': [{ ...ENTS[1], id: 'a-ilib' }] },
  visitsBy: { 'c-wang': slots.length ? [{ id: 'v1', customerId: 'c-wang', customerName: '王小明', date: DAY, status: 'confirmed', slots }] : [], ...extra },
  master: MASTER, today: '2026-11-10',
});
const photo = (rows, cols = COLS) => [{ columns: cols, rows, pageText: `${rows.length}筆第1/1頁` }];
const read = (rows, c, cols) => readAbovee(photo(rows, cols), c).items;
const mine = (items) => items.filter((i) => i.customerId === 'c-wang');
const s = (courseId, ent, startsAt, endsAt, o = {}) => ({
  courseId, entitlementId: ent, startsAt, endsAt, status: 'confirmed', attended: null, giftKind: null, ...o,
});
const sis = (a, b, o = {}) => s('course-recovery', 'e-pool', a, b, { equipmentId: 'eq-sis', ...o });
const ilib = (a, b, o = {}) => s('course-iv-laser', 'e-ilib', a, b, { equipmentId: 'eq-ilib', ...o });
const liver = (a, b, o = {}) => s('course-iv-drip', 'e-liver', a, b, { ivProductId: 'iv-liver', ...o });
/** 存完之後這一位每一筆額度剩幾次 */
const leftAfter = (items, c) => {
  const p = photoDayPlan(items, c);
  assert.deepEqual(p.missed, []);
  assert.deepEqual(p.problems, {});
  const visits = p.after['c-wang'] ?? c.visitsBy['c-wang'];
  return Object.fromEntries(ENTS.map((e) => [e.id, counts(e, visits, e.id).remaining]));
};
const liveAt = (items, c) => {
  const p = photoDayPlan(items, c);
  return (p.after['c-wang'] ?? c.visitsBy['c-wang']).flatMap((v) => v.slots).filter((x) => x.status !== 'cancelled')
    .map((x) => `${x.startsAt} ${x.courseId}`).sort();
};

describe('兩個時段對調：14:15 SIS ↔ 15:30 兩樣', () => {
  const c = ctx([sis('14:15', '15:15'), s('course-nutrition-consult', 'e-nut', '15:30', '15:50'), s('course-fitness', 'e-fit', '15:30', '15:50')]);
  const rows = [other('09:00 - 10:00'), prow('14:45 - 15:05', '營養師諮詢'), prow('14:45 - 15:05', '體適能檢查分析'), prow('15:30 - 16:30', 'SIS 60'), other('18:00 - 19:00')];
  const items = read(rows, c);

  test('三列都是改期、都預設勾（兩段對調不算互撞）', () => {
    assert.deepEqual(mine(items).map((i) => [i.kind, i.existing?.startsAt, i.adoptMove]),
      [['recorded', '15:30', true], ['recorded', '15:30', true], ['recorded', '14:15', true]]);
    assert.ok(mine(items).every((i) => i.reason == null), '轉成改期之後「對不上」的理由要清掉');
  });

  test('套完：一筆都不多扣、沒有多的段', () => {
    const only = mine(items);
    assert.deepEqual(liveAt(only, c), ['14:45 course-fitness', '14:45 course-nutrition-consult', '15:30 course-recovery']);
    assert.deepEqual(leftAfter(only, c), { 'e-pool': 9, 'e-ilib': 10, 'e-nut': 9, 'e-fit': 9, 'e-liver': 10, 'e-fm': 10 });
  });

  test('「app 有、這次照片上沒有」一段都不列（都認出來了）', () => {
    assert.deepEqual(absentFromPhoto(photo(rows), items, c).slots, []);
  });
});

describe('10:00 護肝改到 10:30、10:00 另外排了功醫門診', () => {
  const c = ctx([liver('10:00', '12:00')]);
  const rows = [other('09:00 - 10:00'), prow('10:00 - 10:30', '功醫門診'), prow('10:30 - 12:30', '護肝排毒'), other('18:00 - 19:00')];
  const items = mine(read(rows, c));

  test('護肝是改期；功醫門診是新的一段，**不先勾**、要你看、講那一格是怎麼空的', () => {
    const [fm, iv] = items;
    assert.equal(iv.adoptMove, true);
    assert.equal(fm.kind, 'new');
    assert.equal(fm.checked, false);
    assert.equal(fm.entitlementId, 'e-fm', '要做什麼照樣先按好');
    assert.equal(needsAttention(fm), true);
    assert.match(newRowSay(fm), /10:00 .*改到 10:30/);
  });

  test('照預設存：護肝搬過去、不多扣；她勾了功醫門診：各一段', () => {
    assert.deepEqual(liveAt(items, c), ['10:30 course-iv-drip']);
    assert.equal(leftAfter(items, c)['e-liver'], 9);
    const ticked = items.map((i) => (i.kind === 'new' ? { ...i, checked: true } : i));
    assert.deepEqual(liveAt(ticked, c), ['10:00 course-fm', '10:30 course-iv-drip']);
    const left = leftAfter(ticked, c);
    assert.deepEqual([left['e-liver'], left['e-fm']], [9, 9]);
  });

  test('換成別位再換回來，照樣是新的、不先勾', () => {
    const away = resolveItem(items[0], 'c-a', c);
    assert.equal(away.freedBy, null);
    const back = resolveItem(away, 'c-wang', c);
    assert.deepEqual([back.kind, back.checked], ['new', false]);
  });
});

describe('同一個人同一個時間的第二門課（P3）', () => {
  test('app 已有 10:30 ILIB，照片 ILIB＋營養師諮詢：ILIB 已經記了、諮詢是新的、先勾好', () => {
    const c = ctx([ilib('10:30', '11:30')]);
    const items = read([prow('10:30 - 11:30', 'ILIB 60'), prow('10:30 - 10:50', '營養師諮詢')], c);
    assert.deepEqual(items.map((i) => [i.kind, i.checked]), [['recorded', false], ['new', true]]);
    assert.deepEqual(liveAt(items, c), ['10:30 course-iv-laser', '10:30 course-nutrition-consult']);
  });

  test('ILIB 那一列只是狀態對不上（還沒到就寫失約）：諮詢照樣記得進去', () => {
    const c = ctx([ilib('10:30', '11:30')]);
    const items = read([prow('10:30 - 11:30', 'ILIB 60', { status: '客戶失約' }), prow('10:30 - 10:50', '營養師諮詢')], c);
    assert.deepEqual(items.map((i) => i.kind), ['mismatch', 'new']);
  });

  test('照片上 ILIB 已取消、同一格另外排了諮詢：ILIB 取消、諮詢記進去', () => {
    const c = ctx([ilib('10:30', '11:30')]);
    const items = read([prow('10:30 - 11:30', 'ILIB 60', { status: '已取消' }), prow('10:30 - 10:50', '營養師諮詢')], c);
    assert.deepEqual(items[0].statusChange, { from: 'confirmed', to: 'cancelled' });
    assert.deepEqual([items[1].kind, items[1].checked], ['new', true]);
    assert.deepEqual(liveAt(items, c), ['10:30 course-nutrition-consult']);
  });

  test('Abovee 上同一格只是換了課（app SIS、照片 IN）：照舊對不上一件，不會又喊一件照片上沒有', () => {
    const c = ctx([sis('10:00', '11:00')]);
    const rows = [other('09:00 - 10:00'), prow('10:00 - 11:00', 'IN 60'), other('18:00 - 19:00')];
    const items = read(rows, c);
    assert.equal(items[1].kind, 'mismatch');
    assert.equal(items[1].reason, 'course');
    assert.deepEqual(absentFromPhoto(photo(rows), items, c).slots, []);
  });

  test('app 那一格有兩段、照片只認走一段，另一列做的不一樣：照舊對不上', () => {
    const c = ctx([ilib('10:30', '11:30'), s('course-fitness', 'e-fit', '10:30', '10:50')]);
    const items = read([prow('10:30 - 11:30', 'ILIB 60'), prow('10:30 - 10:50', '營養師諮詢')], c);
    assert.deepEqual(items.map((i) => i.kind), ['recorded', 'mismatch']);
  });

  test('換一位：換成那一格已經被照片別列認走的那一位 → 也是新的', () => {
    const c = ctx([ilib('10:30', '11:30')]);
    const items = read([prow('10:30 - 11:30', 'ILIB 60'), prow('10:30 - 10:50', '營養師諮詢', { name: '王不明', no: '' })], c);
    assert.equal(items[1].kind, 'unknown');
    assert.equal(resolveItem(items[1], 'c-wang', c, items).kind, 'new');
  });

  test('第二門課其實可能是改期（11:00 那一段照片沒拍到）→ 不先勾、講是哪一段', () => {
    const c = ctx([ilib('10:00', '11:00'), sis('11:00', '12:00')]);
    const items = read([prow('10:00 - 11:00', 'ILIB 60'), prow('10:00 - 11:00', 'SIS 60')], c);
    assert.equal(items[0].kind, 'recorded');
    assert.equal(items[1].checked, false);
    assert.equal(items[1].movedFrom?.startsAt, '11:00');
    assert.equal(leftAfter(items, c)['e-pool'], 9);
  });
});

describe('照舊不動的', () => {
  test('同一天上午、下午各一段 SIS：不會互相搶', () => {
    const c = ctx([sis('10:00', '11:00'), sis('15:00', '16:00')]);
    const items = read([other('09:00 - 10:00'), prow('10:00 - 11:00', 'SIS 60'), prow('15:00 - 16:00', 'SIS 60'), other('18:00 - 19:00')], c);
    assert.deepEqual(mine(items).map((i) => [i.kind, Boolean(i.move)]), [['recorded', false], ['recorded', false]]);
  });

  test('課程認不出來的那一列擋整個時間：不拿那個時間的段去改期', () => {
    const c = ctx([sis('10:00', '11:00')]);
    const items = read([other('09:00 - 10:00'), prow('10:00 - 11:00', '看不懂的課'), prow('11:00 - 12:00', 'SIS 60'), other('18:00 - 19:00')], c);
    assert.ok(mine(items).every((i) => !i.move));
  });

  test('改期那一段 app 上已完成：不搬、對不上照舊', () => {
    const c = ctx([liver('10:00', '12:00', { status: 'done' })]);
    const items = mine(read([other('09:00 - 10:00'), prow('10:00 - 10:30', '功醫門診'), prow('10:30 - 12:30', '護肝排毒'), other('18:00 - 19:00')], c));
    assert.deepEqual(items.map((i) => [i.kind, i.checked, Boolean(i.move)]), [['mismatch', false, false], ['new', false, false]]);
  });

  test('照片上已取消的別門課不擋改期', () => {
    const c = ctx([sis('10:00', '11:00')]);
    const items = mine(read([other('09:00 - 10:00'), prow('10:00 - 11:00', 'ILIB 60', { status: '已取消' }), prow('11:00 - 12:00', 'SIS 60'), other('18:00 - 19:00')], c));
    assert.equal(items[1].adoptMove, true);
    assert.deepEqual(liveAt(items, c), ['11:00 course-recovery']);
  });

  test('同一列已取消、另排一列同一門課：是取消＋新的，不是改期', () => {
    const c = ctx([sis('10:00', '11:00')]);
    const items = mine(read([other('09:00 - 10:00'), prow('10:00 - 11:00', 'SIS 60', { status: '已取消' }), prow('11:00 - 12:00', 'SIS 60'), other('18:00 - 19:00')], c));
    assert.deepEqual(items.map((i) => [i.kind, Boolean(i.move)]), [['recorded', false], ['new', false]]);
    assert.equal(leftAfter(items, c)['e-pool'], 9);
  });
});

test('合併扣課：搬走之後空出來的那一列是合併扣課的前一半 → 合成一段、不先勾，不會前一半後一半各扣一次', () => {
  const c = ctx([ilib('10:00', '11:00')]);
  // 合併扣課要同一位治療師（`looksMerged()`）—— 照片多一欄服務資源
  const withStaff = (r, who = '') => [...r, who];
  const items = mine(read([
    withStaff(other('09:00 - 10:00')), withStaff(prow('10:00 - 10:30', 'IN 30'), '某治療師'), withStaff(prow('10:30 - 11:00', 'SIS 30'), '某治療師'),
    withStaff(prow('14:00 - 15:00', 'ILIB 60')), withStaff(other('18:00 - 19:00')),
  ], c, [...COLS, '服務資源']));
  const fresh = items.filter((i) => i.kind === 'new');
  assert.equal(fresh.length, 1, items.map((i) => `${i.startsAt} ${i.kind}`).join('、'));
  assert.ok(fresh[0].merged);
  assert.equal(fresh[0].checked, false);
  const ticked = items.map((i) => (i.kind === 'new' ? { ...i, checked: true } : i));
  assert.equal(leftAfter(ticked, c)['e-pool'], 9);
});

describe('「app 有、這次照片上沒有」要同一門課', () => {
  test('同一個時間照片上是別人的列、認不出是誰、課程也不一樣：照樣列出來', () => {
    const c = ctx([liver('10:00', '12:00')]);
    const rows = [prow('09:00 - 10:00', 'ILIB 60'), prow('10:00 - 11:00', 'ILIB 60', { name: '陳不明', no: '00009999' }), prow('18:00 - 19:00', 'ILIB 60')];
    const items = read(rows, c);
    assert.deepEqual(absentFromPhoto(photo(rows), items, c).slots.map((x) => x.startsAt), ['10:00']);
  });

  test('認不出是誰、課程一樣（可能就是他）：先不列', () => {
    const c = ctx([liver('10:00', '12:00')]);
    const rows = [prow('09:00 - 10:00', 'ILIB 60'), prow('10:00 - 11:00', '護肝排毒', { name: '陳不明', no: '00009999' }), prow('18:00 - 19:00', 'ILIB 60')];
    assert.deepEqual(absentFromPhoto(photo(rows), read(rows, c), c).slots, []);
  });

  test('同一個時間兩種點滴、照片只有一種：另一種列出來', () => {
    const c = ctx([liver('10:00', '12:00'), s('course-iv-drip', null, '10:00', '12:00', { ivProductId: 'iv-gut', giftKind: 'gift' })]);
    const rows = [other('09:00 - 10:00'), prow('10:00 - 12:00', '護肝排毒'), other('18:00 - 19:00')];
    assert.deepEqual(absentFromPhoto(photo(rows), read(rows, c), c).slots.map((x) => x.slotIndex), [1]);
  });
});

test('對不上（做的不一樣）而且同一天別的時間有同一門課：那一句講出來', () => {
  const c = ctx([ilib('10:00', '11:00'), sis('11:00', '12:00')]);
  // 10:00 那一列做的是 SIS；11:00 那一段照片沒拍到（範圍外），ILIB 也沒有列 —— 拿不準，照舊對不上
  const [item] = readAbovee([{ columns: COLS, rows: [prow('10:00 - 11:00', 'SIS 60')] }], c).items;
  assert.equal(item.kind, 'mismatch');
  assert.match(mismatchSay(item), /11:00/);
});
