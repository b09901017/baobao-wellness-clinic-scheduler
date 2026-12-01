// 拍 Abovee：點滴品項換了，照 Abovee 改（abovee-mail-replay-2026-12-01/01，P2）。
//
// 兩種點滴是同一門課，以前只比課程與器材 —— app 記腸道修復、Abovee 同一個時間改成護肝排毒，app 說「已經記了」、
// 一句都不講，簽單扣的是原本那一包。照片為準（ADR-0149），走扣法那一條路（ADR-0154 的 `chargeChange`）。
//
// 判準：**一筆一筆額度照 `counts()`**（換一包時加起來是 0，看總和看不出來）。例子一律假名。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  changeLines, needsAttention, newRowSay, photoDayPlan, readAbovee, recordedSay, resolveItem,
} from '../public/js/domain/aboveeImport.js';
import { aboveeConsequences } from '../public/js/domain/consequences.js';
import { counts } from '../public/js/domain/entitlements.js';
import { SEED } from '../public/js/domain/seed.js';

const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
const coursesById = Object.fromEntries(MASTER.courses.map((c) => [c.id, c]));
const PEOPLE = [{ id: 'c-wang', name: '王小明', marks: [{ text: '病歷號 1234', color: 'grey' }] }];
const drip = (id, iv, o = {}) => ({
  id, customerId: 'c-wang', type: 'single', label: iv ? MASTER.ivProducts.find((p) => p.id === iv).name : '營養點滴',
  courseId: 'course-iv-drip', ivProductId: iv, totalQty: 10, ...o,
});
const GUT = drip('e-gut', 'iv-gut');
const LIVER = drip('e-liver', 'iv-liver');
const ANY = drip('e-any', null);

const TODAY = '2026-10-18';
const DAY = '2026-10-20';
const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程'];
const prow = (time, course, status = '確認前往', date = DAY) => [status, date, time, '王小明', '00001234', course];
const ctx = (visits = [], { ents = [GUT, LIVER], today = TODAY } = {}) => ({
  customers: PEOPLE, entitlementsBy: { 'c-wang': ents }, visitsBy: { 'c-wang': visits }, master: MASTER, today,
});
const read = (rows, c) => readAbovee([{ columns: COLS, rows, pageText: `${rows.length}筆第1/1頁` }], c).items;
const slot = (iv, ent, o = {}) => ({
  entitlementId: ent, courseId: 'course-iv-drip', courseName: '營養點滴', ivProductId: iv, roomId: null, startsAt: '09:30', endsAt: '11:00',
  giftKind: null, status: 'confirmed', attended: null, ...o,
});
const visitOf = (slots, o = {}) => ({ id: 'v1', customerId: 'c-wang', customerName: '王小明', date: DAY, status: 'confirmed', slots, ...o });
const left = (ent, visits) => counts(ent, visits, ent.id).remaining;
const linesOf = (items, c) => changeLines(items, photoDayPlan(items, c), c).lines;

describe('app 09:30 腸道修復、照片同一個時間護肝排毒', () => {
  const v1 = visitOf([slot('iv-gut', 'e-gut')]);
  const c = ctx([v1]);
  const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);

  test('「已經記了」＋品項不一樣，預設勾，講得出來', () => {
    assert.equal(item.kind, 'recorded');
    assert.equal(item.chargeChange?.to, 'iv');
    assert.equal(item.chargeChange.ivProductId, 'iv-liver');
    assert.equal(item.chargeChange.entitlementId, 'e-liver');
    assert.equal(item.adoptCharge, true);
    assert.match(recordedSay(item), /品項/);
    assert.match(recordedSay(item), /護肝排毒/);
  });

  test('「要改的」一行：哪一包換哪一包、各差一次', () => {
    const lines = linesOf([item], c);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].field, 'adoptCharge');
    assert.match(lines[0].text, /腸道修復 → 護肝排毒/);
    assert.match(lines[0].text, /扣「護肝排毒」1 次、還「腸道修復」1 次/);
    assert.doesNotMatch(lines[0].text, /次數不變/);
  });

  test('套上去：同一段、品項與額度換掉，兩包各差 1；狀態與時間不動', () => {
    const p = photoDayPlan([item], c);
    assert.deepEqual(p.missed, []);
    const [w] = p.writes;
    assert.equal(w.visit.slots.length, 1);
    const [s] = w.visit.slots;
    assert.deepEqual([s.ivProductId, s.entitlementId, s.startsAt, s.status], ['iv-liver', 'e-liver', '09:30', 'confirmed']);
    assert.equal(left(GUT, [w.visit]) - left(GUT, [v1]), 1);
    assert.equal(left(LIVER, [w.visit]) - left(LIVER, [v1]), -1);
  });

  test('確認框也講是哪一包換哪一包', () => {
    const { lines } = aboveeConsequences({ plan: photoDayPlan([item], c), coursesById, today: TODAY });
    const line = lines.find((l) => /品項/.test(l));
    assert.ok(line, lines.join('\n'));
    assert.match(line, /扣「護肝排毒」1 次、還「腸道修復」1 次/);
  });

  test('拿掉勾就一格都不寫', () => {
    assert.deepEqual(photoDayPlan([{ ...item, adoptCharge: false }], c).writes, []);
  });

  test('打開之後那一段剛在別的地方換過品項 → 不蓋（stale）', () => {
    const now = ctx([visitOf([slot('iv-nac', 'e-gut')])]);
    const p = photoDayPlan([item], now);
    assert.deepEqual(p.writes, []);
    assert.equal(p.missed[0].missedWhy, 'stale');
  });
});

test('品項一樣照舊「已經記了」，照片或 app 有一邊沒有品項就不比', () => {
  for (const s of [slot('iv-liver', 'e-liver'), slot(null, 'e-liver')]) {
    const [item] = read([prow('09:30 - 11:00', '護肝排毒')], ctx([visitOf([s])]));
    assert.equal(item.kind, 'recorded');
    assert.equal(item.chargeChange, null);
  }
});

test('扣的那一筆沒寫品項（一般的營養點滴）→ 只換品項，額度照舊，不會變成沒扣', () => {
  const c = ctx([visitOf([slot('iv-gut', 'e-any')])], { ents: [ANY] });
  const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);
  assert.equal(item.adoptCharge, true);
  const [w] = photoDayPlan([item], c).writes;
  assert.deepEqual([w.visit.slots[0].ivProductId, w.visit.slots[0].entitlementId], ['iv-liver', 'e-any']);
  assert.match(linesOf([item], c)[0].text, /次數不變/);
});

test('額度本來就是照片上那一包、只有段上的品項記錯 → 只換品項，那一包用到最後一次也照換', () => {
  const last = { ...LIVER, totalQty: 1 };
  const c = ctx([visitOf([slot('iv-gut', 'e-liver')])], { ents: [GUT, last] });
  const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);
  assert.equal(item.chargeChange.entitlementId, 'e-liver');
  assert.equal(item.adoptCharge, true);
});

test('身上挑不出照片上那一包（沒買、用完了）→ 不先勾、講去日曆選，勾了也寫不進去', () => {
  for (const ents of [[GUT], [GUT, { ...LIVER, totalQty: 0 }]]) {
    const c = ctx([visitOf([slot('iv-gut', 'e-gut')])], { ents });
    const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);
    assert.equal(item.chargeChange.to, 'iv');
    assert.equal(item.adoptCharge, false);
    assert.match(linesOf([item], c)[0].text, /挑不出/);
    const p = photoDayPlan([{ ...item, adoptCharge: true }], c);
    assert.deepEqual(p.writes, []);
    assert.equal(p.missed[0].missedWhy, 'refused');
  }
});

test('體驗／送的那一段 → 只換品項，照舊不扣', () => {
  const c = ctx([visitOf([slot('iv-gut', null, { giftKind: 'gift' })])]);
  const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);
  assert.equal(item.adoptCharge, true);
  const [s] = photoDayPlan([item], c).writes[0].visit.slots;
  assert.deepEqual([s.ivProductId, s.entitlementId, s.giftKind], ['iv-liver', null, 'gift']);
});

test('已完成鎖著：講出來、要你看、不給勾', () => {
  const c = ctx([visitOf([slot('iv-gut', 'e-gut', { status: 'done' })], { status: 'done' })], { today: '2026-10-21' });
  const [item] = read([prow('09:30 - 11:00', '護肝排毒', '課程完成')], c);
  assert.equal(item.chargeLocked, true);
  assert.equal(item.adoptCharge, false);
  assert.equal(needsAttention(item), true);
  assert.match(recordedSay(item), /已完成的鎖著/);
  assert.deepEqual(photoDayPlan([item], c).writes, []);
});

test('品項換了、同一列也寫課程完成：先換品項再改成已完成，扣的是護肝那一包', () => {
  const v1 = visitOf([slot('iv-gut', 'e-gut')]);
  const c = ctx([v1], { today: '2026-10-20' });
  const [item] = read([prow('09:30 - 11:00', '護肝排毒', '課程完成')], c);
  const [w] = photoDayPlan([item], c).writes;
  assert.deepEqual([w.visit.slots[0].ivProductId, w.visit.slots[0].entitlementId, w.visit.slots[0].status], ['iv-liver', 'e-liver', 'done']);
  assert.equal(counts(LIVER, [w.visit], 'e-liver').done, 1);
  assert.equal(counts(GUT, [w.visit], 'e-gut').done, 0);
});

test('體驗＋品項也換：改成體驗、品項跟著換，一筆都不扣', () => {
  const v1 = visitOf([slot('iv-gut', 'e-gut')]);
  const c = ctx([v1]);
  const cols = [...COLS, '預約來源'];
  const [item] = readAbovee([{ columns: cols, rows: [[...prow('09:30 - 11:00', '護肝排毒'), '體驗']], pageText: '1筆第1/1頁' }], c).items;
  assert.equal(item.chargeChange.to, 'trial');
  const p = photoDayPlan([item], c);
  assert.deepEqual(p.missed, []);
  const [s] = p.writes[0].visit.slots;
  assert.deepEqual([s.ivProductId, s.entitlementId, s.giftKind], ['iv-liver', null, 'trial']);
});

test('改時間又換品項：搬過去、扣換過的那一包', () => {
  const v1 = visitOf([slot('iv-gut', 'e-gut')]);
  const c = ctx([v1]);
  const [item] = read([prow('10:30 - 12:00', '護肝排毒')], c);
  assert.equal(item.adoptMove, true);
  assert.equal(item.chargeChange?.to, 'iv');
  const [w] = photoDayPlan([item], c).writes;
  const [old, fresh] = w.visit.slots;
  assert.equal(old.status, 'cancelled');
  assert.deepEqual([fresh.startsAt, fresh.ivProductId, fresh.entitlementId], ['10:30', 'iv-liver', 'e-liver']);
  assert.equal(left(GUT, [w.visit]), 10);
  assert.equal(left(LIVER, [w.visit]), 9);
});

test('同一天兩種點滴都改時間：各搬各的品項，不互相搶', () => {
  const v1 = visitOf([slot('iv-gut', 'e-gut'), slot('iv-liver', 'e-liver', { startsAt: '13:00', endsAt: '14:30' })]);
  const c = ctx([v1]);
  const items = read([prow('10:30 - 12:00', '護肝排毒'), prow('15:00 - 16:30', '腸道修復')], c);
  assert.deepEqual(items.map((i) => i.existing?.startsAt), ['13:00', '09:30']);
  assert.ok(items.every((i) => i.move && !i.chargeChange));
});

describe('同一個時間兩種點滴', () => {
  test('app 兩種都有、照片順序相反：各認各的那一段', () => {
    const v1 = visitOf([slot('iv-gut', 'e-gut'), slot('iv-liver', 'e-liver')]);
    const items = read([prow('09:30 - 11:00', '護肝排毒'), prow('09:30 - 11:00', '腸道修復')], ctx([v1]));
    assert.deepEqual(items.map((i) => [i.kind, i.existing?.slotIndex, i.chargeChange]), [['recorded', 1, null], ['recorded', 0, null]]);
  });

  test('照片護肝完成、腸道那一段已經是已完成：改的是護肝那一段', () => {
    const v1 = visitOf([slot('iv-gut', 'e-gut', { status: 'done' }), slot('iv-liver', 'e-liver')]);
    const [item] = read([prow('09:30 - 11:00', '護肝排毒', '課程完成')], ctx([v1], { today: DAY }));
    assert.equal(item.existing.slotIndex, 1);
    assert.deepEqual(item.statusChange, { from: 'confirmed', to: 'done' });
  });

  test('app 只有腸道、照片腸道＋護肝：腸道已經記了，護肝是新的一段（不可以把腸道那一段改成護肝）', () => {
    const v1 = visitOf([slot('iv-gut', 'e-gut')]);
    const c = ctx([v1]);
    const items = read([prow('09:30 - 11:00', '護肝排毒'), prow('09:30 - 11:00', '腸道修復')], c);
    assert.deepEqual(items.map((i) => i.kind), ['new', 'recorded']);
    assert.equal(items[0].entitlementId, 'e-liver');
    const p = photoDayPlan(items.map((i) => (i.kind === 'new' ? { ...i, checked: true } : i)), c);
    assert.deepEqual(p.problems, {});
    const slots = p.writes[0].visit.slots;
    assert.deepEqual(slots.map((s) => [s.ivProductId, s.entitlementId]), [['iv-gut', 'e-gut'], ['iv-liver', 'e-liver']]);
  });

  test('app 只有腸道、照片護肝＋NAC（拿不準是哪一種換的）：都不改那一段、都不先勾、講出來', () => {
    const c = ctx([visitOf([slot('iv-gut', 'e-gut')])]);
    const items = read([prow('09:30 - 11:00', '護肝排毒'), prow('09:30 - 11:00', 'NAC 愛咳痰')], c);
    assert.deepEqual(items.map((i) => [i.kind, i.checked]), [['new', false], ['new', false]]);
    assert.ok(items.every((i) => needsAttention(i) && /腸道修復/.test(newRowSay(i))));
    assert.deepEqual(photoDayPlan(items, c).writes, []);
  });

  test('換成別位再換回來，照樣是新的一段；換成別位時旗標不留著', () => {
    const c = { ...ctx([visitOf([slot('iv-gut', 'e-gut')])]), customers: [...PEOPLE, { id: 'c-lin', name: '林某某', marks: [] }] };
    const [item] = read([prow('09:30 - 11:00', '護肝排毒'), prow('09:30 - 11:00', '腸道修復')], c);
    const other = resolveItem(item, 'c-lin', c);
    assert.equal(other.kind, 'new');
    assert.equal(other.ivBeside, null);
    assert.equal(resolveItem(other, 'c-wang', c).kind, 'new');
  });
});

describe('取消之後同一格重約別的品項', () => {
  test('app 只有腸道：取消的那一列不比，護肝那一列換品項（不會一列取消、一列改同一段）', () => {
    const c = ctx([visitOf([slot('iv-gut', 'e-gut')])]);
    const items = read([prow('09:30 - 11:00', '腸道修復', '已取消'), prow('09:30 - 11:00', '護肝排毒')], c);
    assert.equal(items[0].statusChange, null);
    assert.equal(items[1].chargeChange?.to, 'iv');
    const [w] = photoDayPlan(items, c).writes;
    assert.deepEqual(w.visit.slots.map((s) => [s.ivProductId, s.entitlementId, s.status]), [['iv-liver', 'e-liver', 'confirmed']]);
  });

  test('護肝在 app 上本來就另有一段：腸道那一段照 Abovee 取消、還一次', () => {
    const v1 = visitOf([slot('iv-gut', 'e-gut'), slot('iv-liver', 'e-liver')]);
    const c = ctx([v1]);
    const items = read([prow('09:30 - 11:00', '腸道修復', '已取消'), prow('09:30 - 11:00', '護肝排毒')], c);
    assert.deepEqual(items[0].statusChange, { from: 'confirmed', to: 'cancelled' });
    assert.equal(items[0].existing.slotIndex, 0);
    assert.equal(items[1].kind, 'recorded');
    const [w] = photoDayPlan(items, c).writes;
    assert.equal(left(GUT, [w.visit]) - left(GUT, [v1]), 1);
    assert.equal(left(LIVER, [w.visit]) - left(LIVER, [v1]), 0);
  });

  test('照片只有一列：護肝已取消，app 上是腸道 → 不替她取消腸道，要你看', () => {
    const c = ctx([visitOf([slot('iv-gut', 'e-gut')])]);
    const [item] = read([prow('09:30 - 11:00', '護肝排毒', '已取消')], c);
    assert.equal(item.kind, 'mismatch');
    assert.equal(item.statusChange, null);
    assert.equal(needsAttention(item), true);
    assert.deepEqual(photoDayPlan([item], c).writes, []);
  });
});

test('沒有開始時間的舊段品項不一樣：不當成「已經記了」，講出來（不自動改）', () => {
  const c = ctx([visitOf([slot('iv-gut', 'e-gut', { startsAt: null, endsAt: null })])]);
  const [item] = read([prow('09:30 - 11:00', '護肝排毒')], c);
  assert.equal(item.kind, 'mismatch');
  assert.equal(item.reason, 'timelessIv');
  assert.equal(needsAttention(item), true);
});

test('品項帶著時長的（護心抗老 180 分）：換過去那一段跟著變長', () => {
  const heart = drip('e-heart', 'iv-heart');
  const c = ctx([visitOf([slot('iv-gut', 'e-gut')])], { ents: [GUT, heart] });
  const [item] = read([prow('09:30 - 12:30', '護心抗老')], c);
  const [s] = photoDayPlan([item], c).writes[0].visit.slots;
  assert.equal(s.endsAt, '12:30');
});

test('品項那一格差一個字才認得的：講出來、不先勾（會換扣哪一包）', () => {
  const c = ctx([visitOf([slot('iv-gut', 'e-gut')])]);
  const [item] = read([prow('09:30 - 11:00', '護肚排毒')], c);
  assert.ok(item.course?.near);
  assert.equal(item.chargeChange?.to, 'iv');
  assert.equal(item.adoptCharge, false);
});
