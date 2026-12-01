// 一次取消好幾天：句子要講得出是哪一天的（`.scratch/staging-browser-test-2026-12-01/REPORT.md` Q2），
// 一次性那一串的「約二返」勾完成時不要叫人去壓表（同一份 Q1）。
//
// 以前逐天算完去重、排在一起：同一張框上同時寫「這一段會退回去」「這 2 段會退回去」
// 「那一天就整個取消了」「那一天剩下的 1 段不受影響」，看不出各是哪一天。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cancelManyConsequences, cancelConsequences, unbookedNextLine } from '../public/js/domain/consequences.js';

const COURSES = {
  drip: { id: 'drip', name: '營養點滴', category: 'A', systems: ['Abovee'] },
  exam: { id: 'exam', name: '健檢', category: 'B', systems: ['Examine'] },
  hrv: { id: 'hrv', name: 'HRV', uncounted: true, systems: ['Abovee'] },
};
const slot = (courseId, over = {}) => ({ courseId, entitlementId: `e-${courseId}`, startsAt: '10:00', endsAt: '11:00', status: 'confirmed', ...over });
const visit = (id, date, slots) => ({ id, customerId: 'c1', customerName: '客戶A', date, status: 'confirmed', slots });
const A = visit('a', '2026-12-22', [slot('drip')]);
const B = visit('b', '2026-12-24', [slot('drip'), slot('drip', { startsAt: '13:00' })]);
const C = visit('c', '2026-12-28', [slot('drip'), slot('drip', { startsAt: '13:00' })]);
const many = (cancels, over = {}) => cancelManyConsequences({ cancels, coursesById: COURSES, tasks: [], customerVisits: cancels.map((c) => c.visit), ...over });

describe('cancelManyConsequences()', () => {
  test('好幾天都整天取消：段數加總講一次、講幾天都整個取消', () => {
    const lines = many([{ visit: A, at: [0] }, { visit: B, at: [0, 1] }]);
    assert.equal(lines[0], '這 3 段會退回去，次數也會還回來');
    assert.equal(lines[1], '這 2 天都整個取消了 —— 沒有剩下的段');
    assert.ok(!lines.some((l) => /這一段會退回去|這 2 段會退回去|那一天/.test(l)), lines.join('\n'));
  });
  test('有的整天取消、有的還剩：各講是哪一天', () => {
    const lines = many([{ visit: A, at: [0] }, { visit: B, at: [0, 1] }, { visit: C, at: [1] }]);
    assert.equal(lines[0], '這 4 段會退回去，次數也會還回來');
    assert.ok(lines.includes('12/22(二)、12/24(四) 整天取消了 —— 沒有剩下的段'), lines.join('\n'));
    assert.ok(lines.includes('12/28(一) 剩下的 1 段不受影響'));
  });
  test('那一天已完成的另一筆也算剩下的（ADR-0083）', () => {
    const done = { ...visit('a2', '2026-12-22', [slot('drip', { status: 'done', attended: true })]), status: 'done' };
    const lines = cancelManyConsequences({ cancels: [{ visit: A, at: [0] }, { visit: B, at: [0, 1] }], coursesById: COURSES, tasks: [], customerVisits: [A, B, done] });
    assert.ok(lines.includes('12/22(二) 剩下的 1 段不受影響'), lines.join('\n'));
    assert.ok(lines.includes('12/24(四) 整天取消了 —— 沒有剩下的段'));
  });
  test('同一天的兩筆都在這一批裡：不會互相算成剩下的、那一天只講一次', () => {
    const A2 = visit('a2', '2026-12-22', [slot('drip', { startsAt: '15:00' })]);
    const lines = many([{ visit: A, at: [0] }, { visit: A2, at: [0] }, { visit: B, at: [0, 1] }]);
    assert.ok(lines.includes('這 2 天都整個取消了 —— 沒有剩下的段'), lines.join('\n'));
  });
  test('一段扣額度的都沒有就不講次數', () => {
    const x = visit('x', '2026-12-22', [slot('hrv', { entitlementId: null })]), y = visit('y', '2026-12-24', [slot('hrv', { entitlementId: null })]);
    assert.equal(many([{ visit: x, at: [0] }, { visit: y, at: [0] }])[0], '這 2 段會退回去 —— 本來就不扣次數');
  });
  test('每一天都一樣的句子講一次、不標日期；只有某幾天的標那幾天', () => {
    const e = visit('e', '2026-12-29', [slot('exam')]);
    const tasks = [{ id: 't', visitId: 'e', kind: 'Examine', done: true, customerId: 'c1' }];
    const lines = many([{ visit: A, at: [0] }, { visit: B, at: [0, 1] }, { visit: e, at: [0] }], { tasks });
    const drip = lines.filter((l) => l.includes('取消 Abovee'));
    assert.equal(drip.length, 1);
    assert.match(drip[0], /^12\/22\(二\)、12\/24\(四\)：/);
    assert.match(lines.find((l) => l.includes('取消 Examine')), /^12\/29\(二\)：/);
    const both = many([{ visit: A, at: [0] }, { visit: B, at: [0, 1] }]).filter((l) => l.includes('取消 Abovee'));
    assert.equal(both.length, 1);
    assert.match(both[0], /^待辦會多一張/);
  });
  test('「改期不是改日期」與試算表那一句只講一次、在最後', () => {
    const lines = many([{ visit: A, at: [0] }, { visit: B, at: [0, 1] }], { sheetSyncOn: true });
    assert.equal(lines.at(-2), '改期不是改日期，是取消後重新排一次');
    assert.match(lines.at(-1), /試算表/);
    assert.equal(new Set(lines).size, lines.length);
  });
  test('只有一天：跟 cancelConsequences() 一個字都不差', () => {
    for (const [v, at] of [[A, [0]], [B, [0]], [B, [0, 1]]]) {
      assert.deepEqual(many([{ visit: v, at }], { sheetSyncOn: true }),
        cancelConsequences({ visit: v, slotIndex: at, coursesById: COURSES, tasks: [], customerVisits: [v], sheetSyncOn: true }));
    }
  });
  test('一筆都沒有就沒有句子', () => assert.deepEqual(many([]), []));
});

describe('unbookedNextLine()：約二返還沒看到預約就勾完成', () => {
  const t = (id, customerName) => ({ id, customerName });
  test('一般客人照舊叫去壓表', () => {
    assert.equal(unbookedNextLine([t('1', '客戶A')], new Set()), '如果只是還沒回來記，先去壓表比較安全');
  });
  test('一次性那一串（不在壓表上）叫去日曆排 —— 跟那一列的按鈕同一句', () => {
    assert.equal(unbookedNextLine([t('1', '客戶A')], new Set(['1'])), '如果只是還沒回來記，先去日曆排比較安全');
  });
  test('混著：壓表，點名誰去日曆排', () => {
    assert.equal(unbookedNextLine([t('1', '客戶A'), t('2', '客戶B')], new Set(['2'])),
      '如果只是還沒回來記，先去壓表比較安全（客戶B 去日曆排）');
  });
});

describe('接線（原始碼）', () => {
  const read = (p) => readFileSync(new URL(`../public/js/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  test('一次取消好幾天的兩個入口都走 cancelManyConsequences()，不自己逐天算完去重', () => {
    for (const f of ['ui/views/bulkCancel.js', 'ui/views/home.js']) {
      assert.match(read(f), /cancelManyConsequences\(\{/, f);
      assert.doesNotMatch(read(f), /[^a-zA-Z]cancelConsequences\(\{/, f);
    }
  });
  test('勾完成那一句走 unbookedNextLine()，畫面不自己寫「先去壓表」', () => {
    assert.match(read('ui/views/home.js'), /unbookedNextLine\(unbooked, /);
    assert.doesNotMatch(read('ui/views/home.js'), /先去壓表比較安全/);
  });
});
