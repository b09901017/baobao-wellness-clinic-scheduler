// 拍 Abovee：兩位家人同一個時間同一門課都用太太的 —— app 上一段只給一位（abovee-mail-replay-2026-12-01/06 第 3 條，ADR-0187）。
// 以前兩列都認到第一段：第二段被說「照片上沒有」、狀態改錯段；app 只有一段時第二位被當成已經記了、少一堂。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { photoDayPlan, readAbovee, resolveItem } from '../public/js/domain/aboveeImport.js';
import { slotStatus } from '../public/js/domain/visits.js';
import { ctx, gone, photo, read, room, row, slot, usedAfter } from './helpers/aboveeFamily.js';

const W = '王小明（夫妻）';
const L = '李大同（母子）';
const edges = (rows) => [row('客戶P', 'nut', '09:00'), ...rows, row('客戶P', 'nut', '18:00')];
const his = (o = {}) => row('王小明', 'ilib', '11:00', { fam: '夫妻', ...o });
const son = (o = {}) => row('李大同', 'ilib', '11:00', { fam: '母子', ...o });
const claims = (items) => items.filter((i) => i.attendee).map((i) => [i.kind, i.existing?.slotIndex ?? null]);
const two = (a, b, o = {}) => ctx({ p: [slot('p', 'ilib', '11:00', { attendee: a }), slot('p', 'ilib', '11:00', { attendee: b })], ...o });

for (const [a, b] of [[W, L], ['先生', '兒子'], ['阿德', '阿仁'], [W, '阿仁'], ['阿德', L]]) {
  describe(`app 兩段（寫「${a}」「${b}」）、照片兩列都在`, () => {
    for (const [name, rows] of [['先生在前', [his(), son()]], ['兒子在前', [son(), his()]]]) {
      test(`${name}：各認一段，什麼都不用做，也不說「照片上沒有」`, () => {
        const c = two(a, b);
        const items = read(edges(rows), c);
        assert.deepEqual(claims(items).map((x) => x[0]), ['recorded', 'recorded']);
        assert.deepEqual(claims(items).map((x) => x[1]).sort(), [0, 1]);
        assert.deepEqual(gone(edges(rows), c), []);
        assert.equal(usedAfter(items, c)['p-ilib'], 2);
      });
    }
  });
}

test('一列完成、一列失約：各改各的那一段', () => {
  const c = two(W, L, { today: '2026-11-26' });
  const items = read(edges([his({ status: '課程完成' }), son({ status: '客戶失約' })]), c);
  const [v] = photoDayPlan(items, c).after['c-p'];
  assert.deepEqual(v.slots.slice(0, 2).map((s) => slotStatus(v, s)), ['done', 'no_show']);
});

test('兒子取消、先生沒取消：兒子那一段取消（不是先生「取消之後重約」）', () => {
  const c = two(W, L);
  const items = read(edges([his(), son({ status: '已取消' })]), c);
  assert.deepEqual(items.filter((i) => i.statusChange).map((i) => [i.existing.slotIndex, i.statusChange.to, i.adoptStatus]), [[1, 'cancelled', true]]);
  assert.equal(usedAfter(items, c)['p-ilib'], 1);
});

describe('app 只有一段', () => {
  for (const said of [W, '先生', '阿德']) {
    test(`寫「${said}」，兩列都在：先生已經記了、兒子新的先勾，一共兩堂`, () => {
      const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: said })] });
      for (const rows of [[his(), son()], [son(), his()]]) {
        const items = read(edges(rows), c);
        assert.deepEqual(items.filter((i) => i.attendee).map((i) => i.kind).sort(), ['new', 'recorded']);
        if (said !== '阿德') assert.equal(items.find((i) => i.kind === 'recorded' && i.attendee).row.name, '王小明');
        assert.equal(usedAfter(items, c)['p-ilib'], 2);
        assert.deepEqual(photoDayPlan(items, c).problems, {}, '存得下去（不會說 app 上已經有了）');
        assert.deepEqual(gone(edges(rows), c), []);
      }
    });
  }

  test('寫著兒子，不管照片順序：兒子認它', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '兒子' })] });
    const items = read(edges([his(), son()]), c);
    assert.equal(items.find((i) => i.kind === 'recorded').row.name, '李大同');
  });

  test('兩位都不在名單上：一樣是兩堂', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '張某（夫妻）' })] });
    const items = read(edges([row(['張某', '00009999'], 'ilib', '11:00', { fam: '夫妻' }), row(['趙某', '00008888'], 'ilib', '11:00', { fam: '母子' })]), c);
    assert.equal(usedAfter(items, c)['p-ilib'], 2);
  });

  test('讓給別位之後，自己名下有那一段的照樣提醒', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '阿德' })], l: [slot('l', 'ilib', '11:00')] });
    const items = read(edges([his(), son()]), c);
    assert.equal(items.find((i) => i.row.name === '李大同').reason, 'payerChanged');
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'l-ilib': 1, 'p-nut': 2 });
  });

  test('點滴：那一段看不出誰的、品項跟兒子一樣 → 兒子認它，先生是另一段', () => {
    const c = ctx({ p: [slot('p', 'liver', '11:00', { attendee: '阿德', roomId: room('點滴2') })] });
    const items = read(edges([row('王小明', 'gut', '11:00', { fam: '夫妻' }), row('李大同', 'liver', '11:00', { fam: '母子' })]), c);
    assert.deepEqual(items.filter((i) => i.attendee).map((i) => [i.row.name, i.kind]), [['王小明', 'new'], ['李大同', 'recorded']]);
    assert.deepEqual([usedAfter(items, c)['p-gut'], usedAfter(items, c)['p-liver']], [1, 1]);
  });

  test('「換一位」：先選別人再選回太太，兒子那一列還是另一段', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '先生' })] });
    const items = read(edges([his(), son()]), c);
    const mine = items.find((i) => i.row.name === '李大同');
    const back = resolveItem(resolveItem(mine, 'c-l', c, items), 'c-p', c, items);
    assert.equal(back.kind, 'new');
  });

  test('合併扣課：先生那一段（60 分）記好了，兒子兩列合成一段新的，不會又認回先生那一段', () => {
    const c = ctx({ p: [slot('p', 'sis', '11:00', { attendee: '先生' })] });
    const m = { merged: '是', mins: 30 };
    const items = read(edges([
      row('王小明', 'sis', '11:00', { ...m, fam: '夫妻', text: 'SIS 30' }), row('李大同', 'sis', '11:00', { ...m, fam: '母子', text: 'SIS 30' }),
      row('王小明', 'sis', '11:30', { ...m, fam: '夫妻', text: 'INDIBA 30' }), row('李大同', 'sis', '11:30', { ...m, fam: '母子', text: 'INDIBA 30' }),
    ]), c);
    assert.deepEqual(items.filter((i) => i.attendee).map((i) => [i.row.name, i.kind, Boolean(i.merged)]),
      [['王小明', 'recorded', false], ['李大同', 'new', true], ['王小明', 'recorded', false]]);
    assert.equal(usedAfter(items, c)['p-pool'], 2);
  });
});

describe('不可以改壞的', () => {
  test('同一位家人在 Abovee 上真的兩列（同一張照片）、app 一段：照舊兩列都是已經記了', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: W })] });
    assert.deepEqual(claims(read(edges([his(), his()]), c)), [['recorded', 0], ['recorded', 0]]);
  });

  test('拍了兩張、第二張名字抄錯一個字：還是同一位，不多記', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: W })] });
    const wrong = [...his()];
    wrong[3] = '王小朋';
    const { items } = readAbovee([...photo(edges([his()])), ...photo([wrong])], c);
    assert.equal(usedAfter(items, c)['p-ilib'], 1);
  });

  test('app 兩段、照片只有先生一列：兒子那一段列成「照片上沒有」', () => {
    const c = two(W, L);
    assert.deepEqual(gone(edges([his()]), c), ['c-p:1']);
  });

  test('本人兩段、照片一列：另一段照樣列出來', () => {
    const c = ctx({ p: [slot('p', 'ilib', '11:00'), slot('p', 'ilib', '11:00')] });
    assert.deepEqual(gone(edges([row('客戶P', 'ilib', '11:00')]), c), ['c-p:1']);
  });
});

test('看不出是誰的那一段、先生自己名下也有：先生那一列提醒，那一段給兒子 —— 照片哪一列在前都一樣（獨立審查 2）', () => {
  const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '阿弟' })], w: [slot('w', 'ilib', '11:00')] });
  for (const rows of [[his(), son()], [son(), his()]]) {
    const items = read(edges(rows), c);
    assert.equal(items.find((i) => i.row.name === '王小明').reason, 'payerChanged');
    assert.equal(items.find((i) => i.row.name === '李大同').kind, 'recorded');
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 1, 'w-ilib': 1, 'p-nut': 2 });
  }
});

test('看不出是誰的腸道、照片兩位打的都不是腸道：兩列都不先勾、都講（誰換的看不出來）', () => {
  const c = ctx({ p: [slot('p', 'gut', '11:00', { attendee: '阿德' })] });
  const items = read(edges([row('王小明', 'liver', '11:00', { fam: '夫妻' }), row('李大同', 'nac', '11:00', { fam: '母子' })]), c);
  assert.deepEqual(items.filter((i) => i.attendee).map((i) => [i.kind, i.checked, Boolean(i.ivBeside?.comer)]), [['new', false, true], ['new', false, true]]);
});

test('「換一位」：兩列都是她自己選太太的，選的順序不同也不會認同一段（獨立審查）', () => {
  const c = ctx({ p: [slot('p', 'ilib', '11:00', { attendee: '先生' })] });
  const strange = (r) => r.map((x) => (x === '00005678' ? '00004444' : x));
  for (const order of [['王小明', '李大同'], ['李大同', '王小明']]) {
    let items = read(edges([strange(his()), strange(son())]), c);
    for (const name of order) {
      items = items.map((i) => (i.row.name === name ? resolveItem(i, 'c-p', c, items) : i));
    }
    assert.deepEqual(items.filter((i) => i.attendee).map((i) => i.kind).sort(), ['new', 'recorded']);
  }
});

test('舊段空著、那一格另有兒子的段，先生那一列已取消：講出來（那一行不先勾）', () => {
  const c = ctx({ p: [slot('p', 'ilib', '11:00'), slot('p', 'sis', '11:00', { attendee: L })] });
  const items = read(edges([his({ status: '已取消' }), row('李大同', 'sis', '11:00', { fam: '母子' })]), c);
  const mine = items.find((i) => i.row.name === '王小明');
  assert.deepEqual([mine.statusChange?.to, mine.adoptStatus], ['cancelled', false]);
});

test('舊段（誰來的空著）只有一段、先生那一列已取消、兒子那一列還在：兒子認它，不取消、不多記', () => {
  const c = ctx({ p: [slot('p', 'ilib', '11:00')] });
  for (const rows of [[his({ status: '已取消' }), son()], [son(), his({ status: '已取消' })]]) {
    const items = read(edges(rows), c);
    assert.deepEqual(items.filter((i) => i.attendee).map((i) => [i.row.name, i.kind]).sort(), [['李大同', 'recorded'], ['王小明', 'new']].sort());
    assert.equal(usedAfter(items, c)['p-ilib'], 1);
  }
});
