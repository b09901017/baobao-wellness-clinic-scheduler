#!/usr/bin/env node
// 逐像素驗證的「候選字」：app 裡的名字、病歷號（Abovee 的寫法：補滿 8 位）、主檔上 Abovee 的寫法。
//
//   node vocab.mjs <快照.json> <候選字.json>
//
// 候選只拿來省時間：抄的字對不上時拿它們去比，**吻合與否照樣由像素決定**（pixel_verify.py）。
// 所以從 app 拿名字不是「拿 app 的答案去填 Abovee」—— 截圖上真的寫別的字，這些候選一個都不會吻合。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const { chartNosOf } = await import(pathToFileURL(resolve(REPO, 'public/js/domain/identify.js')).href);

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('用法：node vocab.mjs <快照.json> <候選字.json>');
  process.exit(2);
}
const snap = JSON.parse(readFileSync(src, 'utf8'));
const alive = (x) => x && !x.deletedAt;
const uniq = (xs) => [...new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean))];

const customers = snap.customers.filter(alive);
const name = uniq(customers.map((c) => c.name));
const chartNo = uniq(customers.flatMap((c) => chartNosOf(c)).map((n) => String(n).padStart(8, '0')));
const aliases = (rows) => (rows ?? []).filter(alive).flatMap((r) => [r.name, ...(r.aboveeNames ?? [])]);
const course = uniq([...aliases(snap.master.courses), ...aliases(snap.master.ivProducts), ...aliases(snap.master.equipment)]);
const resource = uniq([...aliases(snap.master.staff), ...(snap.master.staff ?? []).filter(alive).map((s) => s.shortName)]);
const room = uniq(aliases(snap.master.rooms));

const v = { name, chartNo, course, resource, room };

// --refs <.local/references>：再加以前驗證過的抄錄裡出現過的字（2026-12-01：app 裡沒有的人 —— 體驗、別人的客人 ——
// 只有這樣才有候選）。來源：每個月的 `月底對帳/<月>/過程*/abovee.json`、`abovee-*/擷取/*.json`、
// `chart-numbers.json`（名字 → 病歷號）、`staff-names.json`（人員）。照樣只是候選，吻合與否看像素。
const refs = process.argv.indexOf('--refs') > 0 ? resolve(process.argv[process.argv.indexOf('--refs') + 1]) : null;
if (refs) {
  const { existsSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const add = (k, x) => {
    const s = String(x ?? '').replace(/\?\?/g, '').trim();
    if (s && s !== '-' && !v[k].includes(s)) v[k].push(s);
  };
  for (const k of ['source', 'relation', 'actualChartNo']) v[k] = [];
  const KEY = { name: 'name', chartNo: 'chartNo', course: 'course', resource: 'resource', room: 'room', source: 'source',
    relation: 'relation', actualChartNo: 'actualChartNo', 姓名: 'name', 病歷號: 'chartNo', 課程: 'course', 服務資源: 'resource',
    診間: 'room', 預約來源: 'source', 關係: 'relation', 實際扣課病歷號: 'actualChartNo' };
  const walk = (x) => {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!x || typeof x !== 'object') return;
    for (const [k, val] of Object.entries(x)) {
      if (KEY[k] && (typeof val === 'string' || typeof val === 'number')) add(KEY[k], val);
      else walk(val);
    }
  };
  const files = [];
  const month = join(refs, '月底對帳');
  if (existsSync(month)) {
    for (const m of readdirSync(month)) {
      if (!existsSync(join(month, m)) || !/^\d{4}-\d{2}$/.test(m)) continue;
      for (const sub of readdirSync(join(month, m)).filter((d) => d.startsWith('過程'))) files.push(join(month, m, sub, 'abovee.json'));
    }
  }
  for (const d of readdirSync(refs).filter((x) => x.startsWith('abovee-'))) {
    const dir = join(refs, d, '擷取');
    if (existsSync(dir)) files.push(...readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)));
  }
  let n = 0;
  for (const f of files.filter((x) => existsSync(x))) { walk(JSON.parse(readFileSync(f, 'utf8'))); n += 1; }
  const cn = join(refs, 'chart-numbers.json');
  if (existsSync(cn)) for (const [nm, no] of Object.entries(JSON.parse(readFileSync(cn, 'utf8')))) { add('name', nm); add('chartNo', String(no).padStart(8, '0')); }
  const st = join(refs, 'staff-names.json');
  const walkStaff = (x, keys) => {
    if (typeof x === 'string') add('resource', x);
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) { if (keys) add('resource', k); walkStaff(y, !Array.isArray(y)); }
  };
  if (existsSync(st)) walkStaff(JSON.parse(readFileSync(st, 'utf8')), true);
  for (const no of v.chartNo) add('actualChartNo', no);
  console.log(`以前的抄錄 ${n} 份也當候選`);
}
writeFileSync(out, JSON.stringify(v, null, 1));
console.log(JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, a]) => [k, a.length]))));
