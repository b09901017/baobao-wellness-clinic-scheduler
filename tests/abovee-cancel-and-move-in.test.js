// 拍 Abovee：一段取消了、另一段從別的時間搬進同一格（abovee-mail-replay-2026-12-01/06 第 4 條，ADR-0187）。
// 以前腸道那一列被當成「取消之後同格重約」跳過 —— 護肝其實是從 11:30 搬來的，腸道沒有取消、也沒講。
// 改期驗撞時間時也沒先把這張照片上要取消的拿掉，喊「時間重疊」不先勾。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { mismatchSay, needsAttention, photoDayPlan } from '../public/js/domain/aboveeImport.js';
import { ctx, gone, read, row, slot, usedAfter, visit } from './helpers/aboveeFamily.js';

const edges = (rows) => [row('客戶P', 'nut', '08:00'), ...rows, row('客戶P', 'nut', '20:00')];
const mine = (items) => items.filter((i) => i.row.name === '王小明');
const gut = (o = {}) => row('王小明', 'gut', '10:00', { status: '已取消', ...o });
const liver = (o = {}) => row('王小明', 'liver', '10:00', o);
const live = (items, c) => (photoDayPlan(items, c).after['c-w'] ?? c.visitsBy['c-w']).flatMap((v) => v.slots).filter((s) => s.status !== 'cancelled')
  .map((s) => `${s.startsAt} ${s.ivProductId ?? s.courseId}`).sort();

describe('腸道 10:00、護肝 11:30；Abovee 腸道取消、護肝搬到 10:00', () => {
  for (const [name, rows] of [['取消那一列在前', [gut(), liver()]], ['護肝那一列在前', [liver(), gut()]]]) {
    test(`${name}：腸道取消、護肝改期，兩件都先勾、沒有重疊那一句`, () => {
      const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '11:30')] });
      const items = read(edges(rows), c);
      const [cancel, move] = [mine(items).find((i) => i.cancelled), mine(items).find((i) => !i.cancelled)];
      assert.deepEqual([cancel.statusChange?.to, cancel.adoptStatus], ['cancelled', true]);
      assert.deepEqual([move.movedFrom?.startsAt, move.adoptMove, move.moveWarnings], ['11:30', true, null]);
      const plan = photoDayPlan(items, c);
      assert.deepEqual(live(items, c), ['10:00 iv-liver']);
      assert.equal(usedAfter(items, c)['w-liver'], 1);
      assert.equal(usedAfter(items, c)['w-gut'] ?? 0, 0);
      assert.deepEqual(plan.mustSeeBy[move.key] ?? [], []);
      assert.deepEqual(gone(edges(rows), c), []);
    });
  }

  test('那天過了、護肝失約：一樣', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '11:30')], today: '2026-11-26' });
    const items = read(edges([gut(), liver({ status: '客戶失約' })]), c);
    const plan = photoDayPlan(items, c);
    const v = plan.after['c-w'][0];
    assert.deepEqual(v.slots.map((s) => s.status), ['cancelled', 'cancelled', 'no_show']);
  });

  test('本來就疊著（護肝 10:30）：一樣', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '10:30')] });
    const items = read(edges([gut(), liver()]), c);
    assert.deepEqual(live(items, c), ['10:00 iv-liver']);
  });

  test('腸道 app 上已完成：改不回來，講出來；護肝改期不先勾（跟腸道疊著）', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00', { status: 'done' }), slot('w', 'liver', '11:30')] });
    const items = mine(read(edges([gut(), liver()]), c));
    assert.deepEqual([items[0].kind, items[0].reason, needsAttention(items[0])], ['mismatch', 'appDoneStays', true]);
    assert.match(mismatchSay(items[0]), /改不回來/);
    assert.deepEqual([Boolean(items[1].move), items[1].adoptMove], [true, false]);
  });

  test('日子過了兩邊都還沒結案：一樣（以前停在「都還沒結案」那一句）', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '11:30')], today: '2026-11-26' });
    const items = mine(read(edges([gut(), liver()]), c));
    assert.deepEqual([items[0].adoptStatus, Boolean(items[1].move)], [true, true]);
  });

  test('護肝搬不準（app 上兩段護肝）：腸道照樣取消，護肝不先勾', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '13:00'), slot('w', 'liver', '15:00')] });
    const items = mine(read(edges([gut(), liver()]), c));
    assert.deepEqual([items[0].statusChange?.to, items[0].adoptStatus], ['cancelled', true]);
    assert.deepEqual([items[1].adoptMove, items[1].checked], [false, false]);
  });

  test('同一天分兩筆來訪：一樣', () => {
    const c = ctx();
    c.visitsBy['c-w'] = [visit('c-w', [slot('w', 'gut', '10:00')]), visit('c-w', [slot('w', 'liver', '11:30')], { id: 'v-2' })];
    const items = read(edges([gut(), liver()]), c);
    assert.deepEqual(live(items, c), ['10:00 iv-liver']);
    assert.equal(mine(items)[1].adoptMove, true);
  });
});

test('腸道取消、護肝排進那一格、腸道另約 12:00：腸道 1、護肝 1', () => {
  const c = ctx({ w: [slot('w', 'gut', '10:00')] });
  const items = read(edges([gut(), liver(), row('王小明', 'gut', '12:00')]), c);
  assert.deepEqual(live(items, c), ['10:00 iv-liver', '12:00 iv-gut']);
});

test('取消 ILIB、SIS 從 12:00 搬進那一格：ILIB 取消、SIS 改期先勾', () => {
  const c = ctx({ w: [slot('w', 'ilib', '10:00'), slot('w', 'sis', '12:00')] });
  const items = read(edges([row('王小明', 'ilib', '10:00', { status: '已取消' }), row('王小明', 'sis', '10:00')]), c);
  const [cancel, move] = mine(items);
  assert.deepEqual([cancel.adoptStatus, move.adoptMove, move.moveWarnings], [true, true, null]);
  assert.deepEqual(live(items, c), ['10:00 course-recovery']);
});

test('別人那一段取消、空出診間：搬進去不喊撞', () => {
  const c = ctx({ w: [slot('w', 'gut', '10:00', { status: 'cancelled' }), slot('w', 'liver', '13:00', { roomId: 'room-iv2' })], l: [slot('l', 'gut', '10:00', { roomId: 'room-iv2' })] });
  c.visitsBy['c-w'][0].slots.shift();
  const items = read(edges([row('李大同', 'gut', '10:00', { status: '已取消' }), liver()]), c);
  assert.equal(items.find((i) => i.move).adoptMove, true);
});

describe('同一格兩種點滴、都有動（獨立審查 1、5）', () => {
  for (const [name, w] of [['護肝在前', ['liver', 'gut']], ['腸道在前', ['gut', 'liver']]]) {
    test(`12:00 護肝＋腸道、16:00 NAC；腸道取消、NAC 搬到 12:00、護肝搬到 14:00（app ${name}）`, () => {
      const c = ctx({ w: [...w.map((k) => slot('w', k, '12:00')), slot('w', 'nac', '16:00')] });
      const items = read(edges([row('王小明', 'gut', '12:00', { status: '已取消' }), row('王小明', 'nac', '12:00'), row('王小明', 'liver', '14:00')]), c);
      assert.deepEqual(live(items, c), ['12:00 iv-nac', '14:00 iv-liver']);
    });
  }

  test('NAC 12:00 取消另約 16:00、腸道 10:00 搬進 12:00：三件都對，不指著腸道叫她改期', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'nac', '12:00')] });
    const items = read(edges([row('王小明', 'nac', '12:00', { status: '已取消' }), row('王小明', 'gut', '12:00'), row('王小明', 'nac', '16:00')]), c);
    assert.deepEqual(live(items, c), ['12:00 iv-gut', '16:00 iv-nac']);
    assert.equal(mine(items)[2].movedFrom ?? null, null);
  });

  test('腸道取消、同格另外兩種：腸道取消，兩種都是新的先勾（以前還說「是換品項的話去日曆改」）', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00')] });
    const items = read(edges([gut(), liver(), row('王小明', 'nac', '10:00')]), c);
    assert.deepEqual(live(items, c), ['10:00 iv-liver', '10:00 iv-nac']);
    assert.deepEqual(mine(items).map((i) => i.ivBeside ?? null), [null, null, null]);
  });
});

describe('不可以改壞的', () => {
  test('只有腸道：護肝換品項，取消那一列不動它（腸道 0、護肝 1）', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00')] });
    const items = read(edges([gut(), liver()]), c);
    assert.deepEqual(live(items, c), ['10:00 iv-liver']);
    assert.equal(mine(items)[1].chargeChange.to, 'iv');
  });

  test('10:00 兩種都有：腸道取消', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '10:00')] });
    assert.deepEqual(live(read(edges([gut(), liver()]), c), c), ['10:00 iv-liver']);
  });

  test('同一種取消又重約：一段照舊，取消那一列不動它', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00')] });
    assert.deepEqual(live(read(edges([gut(), row('王小明', 'gut', '10:00')]), c), c), ['10:00 iv-gut']);
    const c2 = ctx({ w: [slot('w', 'ilib', '10:00')] });
    const items = read(edges([row('王小明', 'ilib', '10:00', { status: '已取消' }), row('王小明', 'ilib', '10:00')]), c2);
    assert.deepEqual(live(items, c2), ['10:00 course-iv-laser']);
  });

  test('新的時間真的撞到別人（診間）：照舊不先勾、講出來', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00'), slot('w', 'liver', '11:30', { roomId: 'room-iv2' })], l: [slot('l', 'gut', '10:00', { roomId: 'room-iv2' })] });
    const items = mine(read(edges([gut(), liver()]), c));
    assert.equal(items[1].adoptMove, false);
    assert.ok(items[1].moveWarnings.length);
  });

  test('重約那一列換不了（挑不出額度）：取消那一列照舊不動它，要她看一件就好', () => {
    const c = ctx({ w: [slot('w', 'gut', '10:00')] });
    c.entitlementsBy['c-w'] = c.entitlementsBy['c-w'].filter((e) => e.id !== 'w-liver');
    const items = mine(read(edges([gut(), liver()]), c));
    assert.equal(items[0].statusChange, null);
    assert.equal(items[1].chargeChange.stuck, true);
  });
});
