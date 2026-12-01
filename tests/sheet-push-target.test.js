// 模擬器不推真的試算表；備份還原到不是正式站的專案時，試算表的網址與密鑰不帶
//（`.scratch/abovee-mail-replay-2026-12-01/issues/07`）。
//
// 2026-12-01：正式站的快照與備份都帶著真的試算表網址與密鑰，載進模擬器之後 app 一打開 10 秒就推過去。
// 還會更糟：模擬器的稽核時間比較新，`.gs` 之後把正式站自己的推送當成舊的不畫（ADR-0174）。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pushableUrl, SHEET_BLOCKED_SAY } from '../public/js/domain/sheetPushTiming.js';
import { describeSync } from '../public/js/domain/sheetReport.js';
import { settingsFor } from '../scripts/restore-backup.mjs';

const REAL = 'https://script.google.com/macros/s/AKfycb-fake/exec';

describe('pushableUrl()：模擬器只推得到假的網址', () => {
  test('正式站與 staging：填什麼就推什麼，跟以前一樣', () => {
    for (const env of ['prod', 'staging']) {
      assert.equal(pushableUrl({ env, url: REAL }), true);
      assert.equal(pushableUrl({ env, url: 'https://script.example.test/exec' }), true);
    }
  });
  test('模擬器：真的 Google 網址不推，別的公開網址也不推', () => {
    for (const url of [REAL, 'https://script.googleusercontent.com/macros/echo', 'https://example.com/exec', 'https://nottest/exec']) {
      assert.equal(pushableUrl({ env: 'emulator', url }), false, url);
    }
  });
  test('模擬器：本機與保留給測試的網址照推（E2E 用的就是這幾種）', () => {
    for (const url of ['https://script.example.test/exec', 'https://example.invalid/exec', 'http://127.0.0.1:9000/exec',
      'http://localhost:9000/exec', 'http://[::1]:9000/exec', 'http://sheet.localhost/exec', 'HTTPS://Script.Example.TEST/exec']) {
      assert.equal(pushableUrl({ env: 'emulator', url }), true, url);
    }
  });
  test('模擬器：看起來像測試網址、其實不是的不推', () => {
    for (const url of ['https://script.google.com/exec?x=.test', 'https://script.google.com/a.test', 'https://example.test.google.com/exec',
      'https://user@script.google.com/exec', 'https://script.example.test@script.google.com/exec', 'http://127.0.0.1.google.com/']) {
      assert.equal(pushableUrl({ env: 'emulator', url }), false, url);
    }
  });
  test('空的、不是網址的不推', () => {
    for (const url of ['', null, undefined, '不是網址']) assert.equal(pushableUrl({ env: 'emulator', url }), false);
  });
});

describe('接線（原始碼）', () => {
  const read = (p) => readFileSync(new URL(`../public/js/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  test('「開著沒有」只有 isConfigured() 一支，而且它問 pushableUrl()', () => {
    const src = read('data/sheetSync.js');
    const fn = src.slice(src.indexOf('export function isConfigured('));
    assert.match(fn.slice(0, fn.indexOf('\n}\n')), /pushableUrl\(\{ env: ENV, url/);
    // 設定頁那一張卡以前自己寫一份「網址與密鑰都有」，會在模擬器上講「開著」
    assert.doesNotMatch(read('ui/views/report.js'), /Boolean\(sync\.url && sync\.token\);\n\s*const failure/);
    assert.match(read('ui/views/report.js'), /sheetSync\.isConfigured\(settings\)/);
  });
  test('送出去的那一步之前先問 isConfigured()', () => {
    const src = read('data/sheetSync.js');
    const run = src.slice(src.indexOf('async function run('));
    assert.ok(run.indexOf('isConfigured(settings)') < run.indexOf('await fetch('));
  });
});

describe('describeSync()：填了、但這個環境不推', () => {
  test('講是因為本機模擬器，不講「兩個欄位都填了才會開始推」', () => {
    const { tone, lines } = describeSync({ configured: false, blocked: true });
    assert.equal(tone, 'off');
    assert.deepEqual(lines, [SHEET_BLOCKED_SAY]);
  });
  test('沒填的照舊', () => {
    assert.match(describeSync({ configured: false }).lines[0], /兩個欄位都填了/);
  });
});

describe('settingsFor()：還原設定值的時候', () => {
  const settings = { sheetSync: { url: REAL, token: 'x' }, sortWeights: { a: 1 }, messageTemplates: [] };
  test('目標不是正式站（staging、模擬器）：試算表的網址與密鑰不帶，別的照帶', () => {
    for (const projectId of ['wellness-clinic-staging', 'demo-scheduler', 'demo-scheduler-w1']) {
      const out = settingsFor(settings, projectId);
      assert.ok(!('sheetSync' in out), projectId);
      assert.deepEqual(out.sortWeights, { a: 1 });
      assert.deepEqual(out.messageTemplates, []);
    }
  });
  test('正式站（災難還原）：整份帶', () => {
    assert.deepEqual(settingsFor(settings, 'wellness-clinic-scheduler'), settings);
  });
  test('不改傳進來的那一份；沒有設定值就是 null', () => {
    settingsFor(settings, 'demo-scheduler');
    assert.ok(settings.sheetSync);
    assert.equal(settingsFor(null, 'demo-scheduler'), null);
  });
  test('腳本真的用它寫 config/app', () => {
    const src = readFileSync(new URL('../scripts/restore-backup.mjs', import.meta.url), 'utf8');
    assert.match(src, /settingsFor\(backup\.settings, projectId\)/);
    assert.doesNotMatch(src, /reviveValue\(backup\.settings/);
  });
});
