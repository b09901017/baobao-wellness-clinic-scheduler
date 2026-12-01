// 拍 Abovee：課程那一格後面黏了備註的字（abovee-mail-replay-2026-12-01/04，P7、P8、P13，ADR-0186）。
//
// Abovee 有一種版面，課程右邊是一欄長長的備註，抄字會黏進課程那一格 —— 以前後面多一個字就認不出課程：每一列都要自己選，
// 已取消的那一列更糟（app 上那一段照樣活著、一句都沒有）。例子一律假的（備註的字也是編的）。

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { courseFrom } from '../public/js/domain/abovee.js';
import { mergeAboveePhotos, mismatchSay, nearSay, needsAttention, newRowSay, photoDayPlan, readAbovee, resolveItem } from '../public/js/domain/aboveeImport.js';
import { SEED } from '../public/js/domain/seed.js';
import { problemsPage } from '../public/js/domain/aboveeImport.js';
import { aboveeList } from '../functions/transcripts/aboveeList.js';

const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
const at = (text) => courseFrom(text, MASTER);

describe('courseFrom()：開頭剛好是主檔上的名字', () => {
  test('名字＋分鐘，後面接什麼都可以', () => {
    for (const text of ['ILIB 60 這裡是備註', 'ILIB 60這裡是備註']) {
      const c = at(text);
      assert.deepEqual([c?.courseId, c?.equipmentId, c?.durationMin], ['course-iv-laser', 'eq-ilib', 60], text);
      assert.equal(c.near.how, 'tail');
      assert.equal(c.near.as, 'ILIB 60');
    }
    assert.equal(at('ILIB60 這裡是備註').equipmentId, 'eq-ilib');
    assert.equal(at('SIS 60 改成別台').equipmentId, 'eq-sis');
    assert.equal(at('IN 30 備註').equipmentId, 'eq-indiba');
    assert.equal(at('二返60 追蹤').courseId, 'course-followup');
    assert.equal(at('SIS 60分鐘 備註').durationMin, 60);
  });

  test('名字、空白、備註', () => {
    const c = at('護心抗老 第一次打');
    assert.deepEqual([c.ivProductId, c.near.how], ['iv-heart', 'space']);
  });

  test('品項後面直接黏中文：認得，記著是黏的（不先勾）', () => {
    for (const text of ['腸道修復組', '腸道修復組 備註一串', '護肝排毒組']) {
      assert.equal(at(text)?.near?.how, 'glued', text);
    }
    assert.equal(at('腸道修復組').ivProductId, 'iv-gut');
  });

  test('不可以認錯的：英文名後面還是英文、兩個字的課、器材名後面接中文', () => {
    assert.equal(at('INDIBA 30').equipmentId, 'eq-indiba');
    assert.equal(at('INDIBA 30').near, undefined);
    assert.equal(at('復能換靜脈雷射'), null);
    assert.equal(at('高能量磁場 30'), null);
    assert.equal(at('ILIBX 60 備註'), null);
    assert.equal(at('任意的字'), null);
  });

  test('差一個字有兩筆以上（不猜）就停，不往開頭那一步猜', () => {
    const ivProducts = [{ id: 'iv-1', name: '甲乙丙丁' }, { id: 'iv-2', name: '甲乙丙戊' }, { id: 'iv-3', name: '甲乙丙' }];
    assert.equal(courseFrom('甲乙丙己', { ...MASTER, ivProducts }), null);
  });

  test('「三反」「二版」這種返字讀錯的：認成三返／二返，不先勾；主檔上有這個名字的照主檔', () => {
    assert.deepEqual([at('三反 30')?.nth, at('三反 30')?.near.how, at('三反 30')?.durationMin], [3, 'numeral', 30]);
    assert.deepEqual([at('二版 60')?.courseId, at('二版 60')?.nth, at('二版 60')?.near.as], ['course-followup', null, '二返']);
    assert.equal(at('一反 30'), null);
    assert.equal(at('三反應 30'), null);
    const courses = [...MASTER.courses, { id: 'course-x', name: '三伏', active: true }];
    assert.equal(courseFrom('三伏 30', { ...MASTER, courses }).courseId, 'course-x');
  });
});

const PEOPLE = [{ id: 'c-wang', name: '王小明', marks: [{ text: '病歷號 1234', color: 'grey' }] }];
const ENTS = [
  { id: 'e-ilib', type: 'single', label: 'ILIB', courseId: 'course-iv-laser', durationMin: 60, totalQty: 10 },
  { id: 'e-gut', type: 'single', label: '腸道修復', courseId: 'course-iv-drip', ivProductId: 'iv-gut', totalQty: 10 },
];
const DAY = '2026-11-20';
const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程'];
const prow = (course, { status = '確認前往', time = '10:00 - 11:00', name = '王小明', no = '00001234' } = {}) => [status, DAY, time, name, no, course];
const ilib = { courseId: 'course-iv-laser', entitlementId: 'e-ilib', equipmentId: 'eq-ilib', startsAt: '10:00', endsAt: '11:00', status: 'confirmed' };
const ctx = (slots = []) => ({
  customers: PEOPLE, entitlementsBy: { 'c-wang': ENTS }, master: MASTER, today: '2026-11-10',
  visitsBy: { 'c-wang': slots.length ? [{ id: 'v1', customerId: 'c-wang', customerName: '王小明', date: DAY, status: 'confirmed', slots }] : [] },
});
const read = (rows, c) => readAbovee([{ columns: COLS, rows }], c).items;

describe('拍 Abovee 的那一列', () => {
  test('後面有備註：照常先勾，講認成什麼（不寫「差一個字」）', () => {
    const [item] = read([prow('ILIB 60 這裡是很長很長的一串備註字')], ctx());
    assert.deepEqual([item.kind, item.checked, item.entitlementId], ['new', true, 'e-ilib']);
    assert.match(nearSay(item), /後面多了字，認成「ILIB 60」/);
    assert.doesNotMatch(nearSay(item), /差一個字/);
    assert.ok(nearSay(item).length < 60, '一長串備註不整段印出來');
  });

  test('黏在一起、返字讀錯的：不先勾、要你看、講得出來', () => {
    for (const text of ['腸道修復組', '二版 30']) {
      const [item] = read([prow(text)], ctx());
      assert.equal(item.checked, false, text);
      assert.equal(needsAttention(item), true, text);
      assert.match(nearSay(item), /認成/, text);
    }
  });

  test('後面有備註的已取消列：照樣把 app 那一段改成已取消', () => {
    const [item] = read([prow('ILIB 60 這裡是備註', { status: '已取消' })], ctx([ilib]));
    assert.deepEqual(item.statusChange, { from: 'confirmed', to: 'cancelled' });
    assert.equal(item.adoptStatus, true);
  });

  test('課程認不出來的已取消列、app 那一格有段：要你看，不替她取消', () => {
    const c = ctx([ilib]);
    const [item] = read([prow('看不懂的字', { status: '已取消' })], c);
    assert.deepEqual([item.kind, item.reason], ['mismatch', 'cancelledUnread']);
    assert.equal(needsAttention(item), true);
    assert.match(mismatchSay(item), /10:00 有 IL\(60\)/);
    assert.match(mismatchSay(item), /看不懂的字/);
    assert.deepEqual(photoDayPlan([item], c).writes, []);
  });

  test('app 那一格沒有段、或那一段已經是照片別列的：不多喊', () => {
    const [none] = read([prow('看不懂的字', { status: '已取消' })], ctx());
    assert.equal(needsAttention(none), false);
    const items = read([prow('ILIB 60'), prow('看不懂的字', { status: '已取消' })], ctx([ilib]));
    assert.deepEqual(items.map((i) => [i.kind, needsAttention(i)]), [['recorded', false], ['new', false]]);
  });

  test('換一位換到有那一段的人，也講', () => {
    const c = ctx([ilib]);
    const items = read([prow('看不懂的字', { status: '已取消', name: '陳不明', no: '' })], c);
    assert.equal(items[0].kind, 'unknown');
    assert.equal(resolveItem(items[0], 'c-wang', c, items).reason, 'cancelledUnread');
  });
});

describe('病歷號對得上、名字讀錯的已取消列（P8）', () => {
  test('app 上那一位同一格有同一門課還在：要你看、講是誰哪一段', () => {
    const c = ctx([ilib]);
    const [item] = read([prow('ILIB 60', { status: '已取消', name: '王大華' })], c);
    assert.equal(item.kind, 'unknown');
    assert.equal(needsAttention(item), true);
    assert.match(newRowSay(item), /王小明/);
    assert.match(newRowSay(item), /10:00/);
    // 她換成那一位：照片要把那一段改成已取消，人是她選的不先勾
    const picked = resolveItem(item, 'c-wang', c, [item]);
    assert.deepEqual([picked.statusChange?.to, picked.adoptStatus], ['cancelled', false]);
    assert.equal(newRowSay(picked), '');
  });

  test('app 上沒有那一段、已經取消、或連號碼都沒對上：照舊不喊', () => {
    assert.equal(needsAttention(read([prow('ILIB 60', { status: '已取消', name: '王大華' })], ctx())[0]), false);
    assert.equal(needsAttention(read([prow('ILIB 60', { status: '已取消', name: '王大華' })], ctx([{ ...ilib, status: 'cancelled' }]))[0]), false);
    assert.equal(needsAttention(read([prow('ILIB 60', { status: '已取消', name: '陳不明', no: '' })], ctx([ilib]))[0]), false);
  });
});

describe('沒拍到表頭（05，P1）', () => {
  test('提示詞：沒有表頭照內容認欄、課程只抄課程名與分鐘、備註不抄；切掉一半的欄照舊不抄', () => {
    assert.match(aboveeList.prompt, /沒拍到表頭/);
    assert.match(aboveeList.prompt, /只有課程名稱與分鐘/);
    assert.match(aboveeList.prompt, /中心紀錄/);
    assert.match(aboveeList.prompt, /切掉/);
    assert.doesNotMatch(aboveeList.schema.properties.columns.description, /看得到欄位名稱/);
  });

  test('一列都沒讀到跟「沒有姓名那一欄」是兩件事：前一種不叫她去拍姓名那一半', () => {
    assert.equal(mergeAboveePhotos([{ columns: [], rows: [] }]).pairing, 'noRows');
    assert.equal(mergeAboveePhotos([{ columns: ['診間', '服務資源'], rows: [['點滴室5', '']] }]).pairing, 'noNames');
    assert.deepEqual(problemsPage([], null, { pairing: 'noRows' }).notes, ['noRows']);
  });
});
