// 拍 Abovee：太太那一格已經有家人的段時，照樣先看來的那一位自己名下（abovee-mail-replay-2026-12-01/06 第 1 條，ADR-0187）。
// 以前太太那一格只要有任何一段家人的就跳過 —— 先生還記在自己身上的另一門課被當成新的、先勾，同一堂扣兩次。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { mismatchSay, needsAttention, newRowSay, photoDayPlan, resolveItem } from '../public/js/domain/aboveeImport.js';
import { ctx, read, room, row, slot, usedAfter } from './helpers/aboveeFamily.js';

const W = '王小明（夫妻）';
const L = '李大同（母子）';
const kinds = (items) => items.map((i) => [i.kind, i.reason ?? null, Boolean(i.checked)]);

describe('先生兩門課，Abovee 後來都改扣太太：取消一門、再拍、記好，另一門還沒取消又拍一次', () => {
  const rows = [row('王小明', 'ilib', '10:00', { fam: '夫妻' }), row('王小明', 'nut', '10:00', { fam: '夫妻' })];

  test('第一次拍：兩門都提醒', () => {
    const c = ctx({ w: [slot('w', 'ilib', '10:00'), slot('w', 'nut', '10:00')] });
    assert.deepEqual(kinds(read(rows, c)), [['mismatch', 'payerChanged', false], ['mismatch', 'payerChanged', false]]);
  });

  for (const said of [W, '先生', '阿德']) {
    test(`ILIB 記在太太身上了（誰來的寫「${said}」）：營養師諮詢照樣提醒，存完一堂都沒多扣`, () => {
      const c = ctx({ w: [slot('w', 'ilib', '10:00', { status: 'cancelled' }), slot('w', 'nut', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: said })] });
      const items = read(rows, c);
      assert.deepEqual(kinds(items), [['recorded', null, false], ['mismatch', 'payerChanged', false]]);
      assert.equal(needsAttention(items[1]), true);
      assert.match(mismatchSay(items[1]), /再拍一次/);
      assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'w-nut': 1 });
    });
  }

  test('那一列已取消：提醒去取消先生那一段，不是「新的、已取消」', () => {
    const c = ctx({ w: [slot('w', 'nut', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const items = read([rows[0], row('王小明', 'nut', '10:00', { fam: '夫妻', status: '已取消' })], c);
    assert.equal(items[1].reason, 'payerChanged');
  });

  test('兩種點滴也是：腸道記好了，護肝還在自己身上', () => {
    const c = ctx({ w: [slot('w', 'liver', '10:00')], p: [slot('p', 'gut', '10:00', { attendee: W })] });
    const items = read([row('王小明', 'gut', '10:00', { fam: '夫妻' }), row('王小明', 'liver', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(kinds(items), [['recorded', null, false], ['mismatch', 'payerChanged', false]]);
    assert.deepEqual(usedAfter(items, c), { 'p-gut': 1, 'w-liver': 1 });
  });

  test('只拍到護肝那一列：一樣提醒，不拿它去換太太身上的腸道', () => {
    const c = ctx({ w: [slot('w', 'liver', '10:00')], p: [slot('p', 'gut', '10:00', { attendee: W })] });
    const items = read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(kinds(items), [['mismatch', 'payerChanged', false]]);
    assert.deepEqual(usedAfter(items, c), { 'p-gut': 1, 'w-liver': 1 });
  });
});

describe('另一位家人同一個時間也用太太的', () => {
  for (const said of [L, '兒子', '阿德']) {
    test(`兒子那一段寫「${said}」：先生的 SIS 還在自己身上 → 提醒`, () => {
      const c = ctx({ w: [slot('w', 'sis', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: said })] });
      const items = read([row('王小明', 'sis', '10:00', { fam: '夫妻' }), row('李大同', 'ilib', '10:00', { fam: '母子' })], c);
      assert.deepEqual(kinds(items), [['mismatch', 'payerChanged', false], ['recorded', null, false]]);
      assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'w-pool': 1 });
    });
  }

  test('同一門課：太太身上那一段看不出是誰的（阿德）、先生自己名下同一個時間真的有 → 提醒先生那一段', () => {
    const c = ctx({ w: [slot('w', 'ilib', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: '阿德' })] });
    assert.deepEqual(kinds(read([row('王小明', 'ilib', '10:00', { fam: '夫妻' })], c)), [['mismatch', 'payerChanged', false]]);
  });

  test('先生那一段在自己身上別的時間：新的、不先勾、講一句', () => {
    const c = ctx({ w: [slot('w', 'sis', '13:00')], p: [slot('p', 'ilib', '10:00', { attendee: L })] });
    const [his] = read([row('王小明', 'sis', '10:00', { fam: '夫妻' }), row('李大同', 'ilib', '10:00', { fam: '母子' })], c);
    assert.deepEqual([his.kind, his.checked], ['new', false]);
    assert.match(newRowSay(his), /13:00/);
  });

  test('「換一位」選太太：一樣先看先生自己名下', () => {
    const c = ctx({ w: [slot('w', 'nut', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const items = read([row('王小明', 'ilib', '10:00', { fam: '夫妻' }), row('王小明', 'nut', '10:00', { fam: '夫妻' })], c);
    const there = resolveItem(resolveItem(items[1], 'c-l', c, items), 'c-p', c, items);
    assert.equal(there.reason, 'payerChanged');
  });

  test('太太自己同一個時間另有一段同一門課、照片沒拍到：新的、不先勾、講一句（跟沒有兒子那一段時一樣要她看）', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: L }), slot('p', 'sis', '10:00')] });
    const [, his] = read([row('李大同', 'ilib', '10:00', { fam: '母子' }), row('王小明', 'sis', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual([his.kind, his.checked], ['new', false]);
    assert.match(newRowSay(his), /客戶P自己 10:00 另有一段/);
  });
});

describe('不可以改壞的', () => {
  test('真的第二門課（先生自己身上沒有）：新的、先勾', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const items = read([row('王小明', 'ilib', '10:00', { fam: '夫妻' }), row('王小明', 'nut', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(kinds(items), [['recorded', null, false], ['new', null, true]]);
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'p-nut': 1 });
  });

  test('先生用自己的一堂、用太太的一堂，兩列都在照片上：兩堂都算', () => {
    const c = ctx({ w: [slot('w', 'nut', '10:00')], p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const items = read([row('王小明', 'ilib', '10:00', { fam: '夫妻' }), row('王小明', 'nut', '10:00'), row('王小明', 'nut', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'w-nut': 1, 'p-nut': 1 });
  });

  test('先生那一段記好在太太身上（寫著他）：已經記了，不再看他自己名下', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    assert.deepEqual(kinds(read([row('王小明', 'ilib', '10:00', { fam: '夫妻' })], c)), [['recorded', null, false]]);
  });

  test('先生換品項（太太身上寫著他、他自己名下沒有）：照樣換', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: W })], w: [slot('w', 'ilib', '10:00')] });
    const items = read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c);
    assert.equal(items[0].adoptCharge, true);
  });

  test('兩位家人各來一次同一門課、都還沒記：兩堂', () => {
    const c = ctx();
    const items = read([row('王小明', 'ilib', '10:00', { fam: '夫妻' }), row('李大同', 'ilib', '10:00', { fam: '母子' })], c);
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 2 });
    assert.deepEqual(photoDayPlan(items, c).after['c-p'][0].slots.map((s) => s.attendee), [W, L]);
  });

  test('取消之後再拍：記在太太身上、先勾（診間不一樣也是）', () => {
    const c = ctx({ w: [slot('w', 'nut', '10:00', { status: 'cancelled' })], p: [slot('p', 'ilib', '10:00', { attendee: W, roomId: room('點滴2') })] });
    const items = read([row('王小明', 'ilib', '10:00', { fam: '夫妻', at: '點滴室2' }), row('王小明', 'nut', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(kinds(items), [['recorded', null, false], ['new', null, true]]);
  });
});
