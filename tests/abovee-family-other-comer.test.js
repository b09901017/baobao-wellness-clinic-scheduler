// 拍 Abovee：兩位家人用同一個人的額度 —— 「誰來的」要看是不是同一位，不是只看有沒有字（abovee-mail-replay-2026-12-01/06 第 2 條，ADR-0187）。
// 以前照片只拍到兒子的護肝，先生記好的腸道被改成護肝、診間也跟著改。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { changeLines, needsAttention, newRowSay, photoDayPlan } from '../public/js/domain/aboveeImport.js';
import { ctx, gone, read, room, row, slot, usedAfter } from './helpers/aboveeFamily.js';

const W = '王小明（夫妻）';

describe('兩位都在名單上：那一段是先生的，兒子那一列是另一段', () => {
  const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: W, roomId: room('點滴2') })] });
  const items = read([row('李大同', 'liver', '10:00', { fam: '母子', at: '點滴室9' })], c);

  test('兒子那一列是新的、先勾；先生那一段一格不動', () => {
    assert.deepEqual([items[0].kind, items[0].checked, items[0].chargeChange, items[0].diffs], ['new', true, null, null]);
    assert.deepEqual(usedAfter(items, c), { 'p-gut': 1, 'p-liver': 1 });
    const [kept, added] = photoDayPlan(items, c).after['c-p'][0].slots;
    assert.deepEqual([kept.ivProductId, kept.roomId, kept.attendee], ['iv-gut', room('點滴2'), W]);
    assert.equal(added.attendee, '李大同（母子）');
  });

  test('兩列都拍到：先生已經記了、兒子新的', () => {
    const both = read([row('王小明', 'gut', '10:00', { fam: '夫妻', at: '點滴室2' }), row('李大同', 'liver', '10:00', { fam: '母子', at: '點滴室9' })], c);
    assert.deepEqual(both.map((i) => [i.kind, i.checked]), [['recorded', false], ['new', true]]);
    assert.deepEqual(usedAfter(both, c), { 'p-gut': 1, 'p-liver': 1 });
  });

  test('同一門課也是：只拍到兒子的 ILIB，先生那一段不算兒子的，而且列成「照片上沒有」', () => {
    const c2 = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const rows = [row('客戶P', 'nut', '09:00'), row('李大同', 'ilib', '10:00', { fam: '母子' }), row('客戶P', 'nut', '18:00')];
    const [, son] = read(rows, c2);
    assert.deepEqual([son.kind, son.checked], ['new', true]);
    assert.deepEqual(gone(rows, c2), ['c-p:0']);
  });

  test('先生 10:00 那一段不是兒子 11:00 改了時間', () => {
    const c2 = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const [, son] = read([row('客戶P', 'nut', '09:00'), row('李大同', 'ilib', '11:00', { fam: '母子' }), row('客戶P', 'nut', '18:00')], c2);
    assert.deepEqual([son.kind, son.move, son.checked], ['new', null, true]);
  });

  test('兒子取消過的那一段不是先生的：先生那一列照常先勾', () => {
    const c2 = ctx({ p: [slot('p', 'nut', '10:00', { attendee: '李大同（母子）', status: 'cancelled' }), slot('p', 'ilib', '12:00')] });
    const [his] = read([row('王小明', 'nut', '10:00', { fam: '夫妻' })], c2);
    assert.deepEqual([his.kind, his.appCancelledHere, his.checked], ['new', false, true]);
  });

  test('沒有時間的舊段寫著先生：兒子那一列不認它', () => {
    const c2 = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W, startsAt: null, endsAt: null })] });
    const [son] = read([row('李大同', 'ilib', '10:00', { fam: '母子' })], c2);
    assert.equal(son.kind, 'new');
  });
});

describe('她改寫過「誰來的」：認得是同一位（不多記一段、品項照樣換）', () => {
  for (const said of ['王小明', '小明', '王小明（先生）', '王小朋（夫妻）', '先生', '老公', '先生（夫妻）']) {
    test(`寫「${said}」`, () => {
      const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: said })] });
      const [his] = read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c);
      assert.deepEqual([his.kind, his.chargeChange?.to, his.adoptCharge], ['recorded', 'iv', true]);
      assert.deepEqual(usedAfter([his], c), { 'p-liver': 1 });
      const same = read([row('王小明', 'gut', '10:00', { fam: '夫妻', status: '已取消' })], c);
      assert.equal(same[0].adoptStatus, true, '狀態照照片');
    });
  }

  test('寫「王小明先生」', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '王小明先生' })] });
    assert.equal(read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c)[0].adoptCharge, true);
  });
});

describe('看不出是不是同一位（寫「阿德」、名單上沒有的人）：不改、不先勾、講一句，也不多記', () => {
  test('點滴不一樣：不換，新的不先勾，講得出那一段寫誰', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '阿德', roomId: room('點滴2') })] });
    const [his] = read([row('王小明', 'liver', '10:00', { fam: '夫妻', at: '點滴室9' })], c);
    assert.deepEqual([his.kind, his.checked, his.chargeChange, his.diffs], ['new', false, null, null]);
    assert.equal(needsAttention(his), true);
    assert.match(newRowSay(his), /阿德/);
    assert.match(newRowSay(his), /王小明/);
    assert.deepEqual(photoDayPlan([his], c).writes, []);
    assert.deepEqual(gone([row('客戶P', 'nut', '09:00'), row('王小明', 'liver', '10:00', { fam: '夫妻' }), row('客戶P', 'nut', '18:00')], c), [], '那一列已經在講這一段');
  });

  test('兩位都不在名單上：一樣（全名不同也不猜）', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '張三豐（夫妻）' })] });
    const [his] = read([row(['趙一平', '00009999'], 'liver', '10:00', { fam: '母子' })], c);
    assert.deepEqual([his.kind, his.checked], ['new', false]);
    assert.match(newRowSay(his), /張三豐/);
  });

  test('同一門課：照舊已經記了（不多記）；狀態、診間不先勾，那一行講為什麼', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: '阿德', roomId: room('點滴2') })] });
    const [his] = read([row('王小明', 'ilib', '10:00', { fam: '夫妻', status: '已取消' })], c);
    assert.deepEqual([his.kind, his.adoptStatus], ['recorded', false]);
    const [line] = changeLines([his], photoDayPlan([his], c), c).lines;
    assert.match(line.text, /阿德/);
    const drip = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '阿德', roomId: room('點滴2') })] });
    const [moved] = read([row('王小明', 'gut', '10:00', { fam: '夫妻', at: '點滴室9' })], drip);
    assert.deepEqual([moved.kind, Boolean(moved.diffs), moved.adopt], ['recorded', true, false]);
    assert.match(changeLines([moved], photoDayPlan([moved], drip), drip).lines[0].text, /阿德/);
  });

  test('別的時間那一段寫「阿德」：不拿來改期，新的不先勾、講一句', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: '阿德' })] });
    const [, his] = read([row('客戶P', 'nut', '09:00'), row('王小明', 'ilib', '11:00', { fam: '夫妻' }), row('客戶P', 'nut', '18:00')], c);
    assert.deepEqual([his.kind, his.move, his.checked, his.movedFrom?.startsAt], ['new', null, false, '10:00']);
  });
});

describe('小孩不只一位、名字只差一個字的兄弟姊妹：不當成同一位（獨立審查 3、4）', () => {
  for (const [said, fam] of [['兒子', '母子'], ['女兒', '母子'], ['兒子', '母女']]) {
    test(`寫「${said}」、照片是${fam}：點滴不換、不先勾、講一句`, () => {
      const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: said })] });
      const [kid] = read([row('李大同', 'liver', '10:00', { fam })], c);
      assert.deepEqual([kid.kind, kid.checked, Boolean(kid.ivBeside)], ['new', false, true]);
    });
  }

  const A = ['趙一平', '00009999'];
  const B = ['趙二平', '00007776'];
  const a = '趙一平（母子）';
  test('兩列各一堂、app 只有哥哥那一段：弟弟是新的', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: a })] });
    for (const rows of [[row(A, 'ilib', '10:00', { fam: '母子' }), row(B, 'ilib', '10:00', { fam: '母子' })],
      [row(B, 'ilib', '10:00', { fam: '母子' }), row(A, 'ilib', '10:00', { fam: '母子' })]]) {
      const items = read(rows, c);
      assert.equal(items.find((i) => i.kind === 'recorded').row.name, '趙一平');
      assert.equal(usedAfter(items, c)['p-ilib'], 2);
    }
  });

  test('一位取消、一位還在：取消的那一位取消', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: a }), slot('p', 'ilib', '10:00', { attendee: '趙二平（母子）' })] });
    const items = read([row(A, 'ilib', '10:00', { fam: '母子' }), row(B, 'ilib', '10:00', { fam: '母子', status: '已取消' })], c);
    assert.deepEqual(items.filter((i) => i.statusChange).map((i) => [i.existing.slotIndex, i.adoptStatus]), [[1, true]]);
  });

  test('只拍到弟弟、點滴不一樣：不換哥哥的', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: a })] });
    const [kid] = read([row(B, 'liver', '10:00', { fam: '母子' })], c);
    assert.deepEqual([kid.kind, kid.checked], ['new', false]);
  });

  test('名單上的李大同與不在名單上、差一個字的弟弟：弟弟失約不動李大同那一段', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: '李大同（母子）' })], today: '2026-11-26' });
    const items = read([row(['李小同', '00007777'], 'ilib', '10:00', { fam: '母子', status: '客戶失約' }), row('李大同', 'ilib', '10:00', { fam: '母子', status: '課程完成' })], c);
    assert.deepEqual(items.filter((i) => i.statusChange).map((i) => [i.row.name, i.statusChange.to]), [['李大同', 'done']]);
  });

  test('名單上真有一位叫「小明」：寫「小明」就看不出來，不換品項', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '小明' })] });
    c.customers = [...c.customers, { id: 'c-s', name: '小明', marks: [] }];
    const [his] = read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual([his.kind, his.checked], ['new', false]);
  });

  test('寫「王小明的兒子」：不當成王小明', () => {
    const c = ctx({ p: [slot('p', 'gut', '10:00', { attendee: '王小明的兒子' })] });
    assert.deepEqual([read([row('王小明', 'liver', '10:00', { fam: '夫妻' })], c)[0].chargeChange], [null]);
  });
});

describe('不可以改壞的', () => {
  test('太太自己來一次、先生來一次：兩堂，扣兩次', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00')] });
    const items = read([row('客戶P', 'ilib', '10:00'), row('王小明', 'ilib', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(usedAfter(items, c), { 'p-ilib': 2 });
  });

  test('先生那一段誰來的寫著、太太自己也有一段：各認各的，什麼都不用做', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00'), slot('p', 'ilib', '10:00', { attendee: W })] });
    const items = read([row('客戶P', 'ilib', '10:00'), row('王小明', 'ilib', '10:00', { fam: '夫妻' })], c);
    assert.deepEqual(items.map((i) => [i.kind, i.existing.slotIndex]), [['recorded', 0], ['recorded', 1]]);
  });

  test('先生改時間（誰來的寫著他）：照樣改期', () => {
    const c = ctx({ p: [slot('p', 'ilib', '10:00', { attendee: W })] });
    const [, his] = read([row('客戶P', 'nut', '09:00'), row('王小明', 'ilib', '11:00', { fam: '夫妻' }), row('客戶P', 'nut', '18:00')], c);
    assert.deepEqual([his.kind, his.adoptMove, his.movedFrom.startsAt], ['recorded', true, '10:00']);
  });

  test('合併扣課兩位家人同時：各自合成一段', () => {
    const c = ctx();
    const merged = { fam: '夫妻', merged: '是', mins: 30 };
    const items = read([
      row('王小明', 'sis', '09:00', { ...merged, text: 'SIS 30' }), row('李大同', 'sis', '09:00', { ...merged, fam: '母子', text: 'SIS 30' }),
      row('王小明', 'sis', '09:30', { ...merged, text: 'INDIBA 30' }), row('李大同', 'sis', '09:30', { ...merged, fam: '母子', text: 'INDIBA 30' }),
    ], c);
    assert.deepEqual(items.map((i) => [i.attendee, Boolean(i.merged)]), [[W, true], ['李大同（母子）', true]]);
    assert.deepEqual(usedAfter(items, c), { 'p-pool': 2 });
  });

});
