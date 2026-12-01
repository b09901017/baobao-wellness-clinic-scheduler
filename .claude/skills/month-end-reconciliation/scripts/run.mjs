#!/usr/bin/env node
// 抄完字之後的整條流程，一個指令：快照 → 合成 → 候選字 → 逐像素 → 再合成 → 比對 → 那一頁。
//
//   node run.mjs --month 2026-10 [--project prod|staging|<id>] [--today YYYY-MM-DD] [--root <月底對帳資料夾>]
//                [--from YYYY-MM-DD --to YYYY-MM-DD]   只截了月中一段、截圖上又沒拍到「預約日期(起)／(訖)」時給
//                [--complete yes]   截圖上沒拍到「共 N 筆」、但她說第一張是第一頁、最後一張是最後一頁
//                                   （沒給的話只信第一列到最後一列之間，頭尾那兩天不算次數）
//                [--xlsx <檔>|none] [--ics <檔>|none]   舊表與 TimeTree（預設 .local/references/xlsx/all_client.xlsx、ics/timetree.ics，
//                                   有那個檔才對；none＝這個月不對）
//                [--library yes]    比例庫（2026-12-01）：`校正/` 底下每一格都試，每一張挑日期吻合最多的那一格；
//                                   都不合的那幾張重新校正、成功存成新的一格（見 SKILL.md「一頁 25 筆的縮小截圖」）
//                [--more-vocab yes] 以前驗證過的抄錄（每個月的 abovee.json、病歷號對照、人員檔）也當候選字
//                [--shots <資料夾>] [--work <資料夾>]   截圖與中間檔換地方（預設 `<月>/截圖`、`<月>/過程`）
//                [--snapshot <快照.json>]   用現成的快照、不重拍
//                [--until verify]   做到「套上逐像素的結果」就停（不比對、不出那一頁）
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node run.mjs --month 2026-10 --project demo-scheduler-w5   # 對模擬器
//
// 前提：`<root>/<月>/過程/抄字/*.tsv` 已經抄好（SKILL.md 第 2 步，subagent 做）。每一步的結果都是一個檔，
// 哪一步斷了修好再跑一次就好（快照每次重拍 —— 要的是現在的 app）。逐像素的校正存在 `<root>/校正/`，
// 對不上這一批截圖（縮放換了）會自己重新校正一次。
// 終端機只印數字與檔名；有真名的東西只寫在 `<root>`（.local/ 底下）。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../..');

const opt = { project: 'prod', root: join(REPO, '.local', 'references', '月底對帳') };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
if (!/^\d{4}-\d{2}$/.test(opt.month ?? '')) {
  console.error('用法：node run.mjs --month YYYY-MM [--project prod|staging|<id>] [--today YYYY-MM-DD]');
  process.exit(2);
}

opt.root = resolve(REPO, opt.root);
const M = opt.month;
const D = join(opt.root, M);
const P = opt.work ? resolve(REPO, opt.work) : join(D, '過程');
const shots = opt.shots ? resolve(REPO, opt.shots) : join(D, '截圖');
const tsv = join(P, '抄字');
const shared = join(opt.root, '校正');
const tidy = join(P, '整理過的截圖');
const refs = join(REPO, '.local', 'references');
const pickFile = (given, fallback) => (given === 'none' ? null : given ? resolve(REPO, given) : existsSync(fallback) ? fallback : null);
const xlsx = pickFile(opt.xlsx, join(refs, 'xlsx', 'all_client.xlsx'));
const ics = pickFile(opt.ics, join(refs, 'ics', 'timetree.ics'));
if (!existsSync(tsv) || !readdirSync(tsv).some((f) => f.endsWith('.tsv'))) {
  console.error(`${tsv} 裡沒有抄本 —— 先照 SKILL.md 第 2 步抄字`);
  process.exit(2);
}

// 開始之前確定整個資料夾不進版控（擋沒擋住從畫面上看不出來）
try {
  execFileSync('git', ['check-ignore', '-q', join(D, '過程', 'x.json')], { cwd: REPO });
  execFileSync('git', ['check-ignore', '-q', join(P, 'x.json')], { cwd: REPO });
} catch {
  console.error(`${D} 沒有被 .gitignore 擋住 —— 截圖與結果有真名，不能放這裡`);
  process.exit(2);
}

const node = (script, args) => execFileSync(process.execPath, [join(HERE, script), ...args], { cwd: REPO, stdio: 'inherit' });
const py = (args) => {
  try {
    execFileSync('python', [join(HERE, 'pixel_verify.py'), ...args], { cwd: REPO, stdio: 'inherit' });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
};
const step = (s) => console.log(`\n== ${s}`);

step('1/6 拍 app 的快照（只讀）');
if (opt.snapshot) {
  if (resolve(REPO, opt.snapshot) !== join(P, 'app-快照.json')) copyFileSync(resolve(REPO, opt.snapshot), join(P, 'app-快照.json'));
  console.log(`用現成的快照：${opt.snapshot}`);
} else node('snapshot.mjs', ['--project', opt.project, '--out', join(P, 'app-快照.json')]);

step('2/6 合成抄本');
const range = [
  ...(opt.from ? ['--from', opt.from] : []), ...(opt.to ? ['--to', opt.to] : []), ...(opt.complete === 'yes' ? ['--complete', 'yes'] : []),
];
node('assemble.mjs', [tsv, '--month', M, '--out', join(P, 'abovee-抄的.json'), ...range]);
node('vocab.mjs', [join(P, 'app-快照.json'), join(P, '候選字.json'), ...(opt['more-vocab'] === 'yes' ? ['--refs', refs] : [])]);

step('3/6 逐像素驗證每一格');
// 先整理圖（裁掉鉛筆與捲軸、塗掉名字後面的按鈕，`tidy.mjs`）—— 原始截圖不動，驗證讀整理過的那一份。
// pxx 的圖片快取只認檔名（換了一批同名的圖會讀到舊的），所以每次先清掉
node('tidy.mjs', [shots, tidy]);
/** 驗證一組截圖；校正不合就重新校正一次（成功才存回 `sharedDir`）。回傳 pixel_verify 的結束碼 */
const verifyGroup = (aboveeJson, workDir, sharedDir, outJson, label) => {
  rmSync(join(workDir, 'raw'), { recursive: true, force: true });
  const pv = ['--shots', tidy, '--abovee', aboveeJson, '--work', workDir, '--shared', sharedDir];
  let rc = py(['verify', ...pv, '--vocab', join(P, '候選字.json'), '--out', outJson]);
  if (rc === 3) {
    step(`3/6 校正不合${label} → 重新校正一次`);
    if (py(['calibrate', ...pv]) !== 0) return 1;
    rc = py(['verify', ...pv, '--vocab', join(P, '候選字.json'), '--out', outJson]);
  }
  return rc;
};
/**
 * 比例庫（`--library yes`，2026-12-01）：`校正/` 本身與底下每一個有 profile.json 的資料夾都是一格（一種縮放）。
 * 每一張先挑日期吻合最多的那一格（`pixel_verify.py pick`），同一格的那幾張一起驗證、每一組自己一個工作資料夾
 * （pxx 的圖片快取只認檔名，兩個月的 01.png 共用一個資料夾就會讀到別張）；都不合的那幾張重新校正，
 * 成功存成新的一格（`--save-cell`，已經有的格子一個都不蓋）。結果合成一份 `逐像素.json`（`meta.groups`），
 * 每一格的 README.md 多記一行：哪一批、一頁幾筆、吻合幾格。
 */
function verifyByLibrary() {
  const ab = join(P, 'abovee-抄的.json');
  const all = JSON.parse(readFileSync(ab, 'utf8'));
  const pickJson = join(P, '挑校正.json');
  rmSync(join(P, 'pxx-挑校正', 'raw'), { recursive: true, force: true });
  if (py(['pick', '--shots', tidy, '--abovee', ab, '--work', join(P, 'pxx-挑校正'), '--library', shared, '--out', pickJson]) !== 0) return 1;
  const pick = JSON.parse(readFileSync(pickJson, 'utf8')).pick;
  const groups = [];
  let todo = Object.keys(pick);
  for (let round = 1; round <= 3 && todo.length; round += 1) {
    const byCell = new Map();
    for (const s of todo) byCell.set(pick[s] ?? '', [...(byCell.get(pick[s] ?? '') ?? []), s]);
    const next = [];
    for (const [cell, list] of byCell) {
      const tag = cell ? (relPath(shared, cell) || '校正') : `新${round}`;
      const sub = join(P, `abovee-抄的-${tag.replace(/[\\/]/g, '_')}.json`);
      writeFileSync(sub, JSON.stringify({ ...all, meta: { ...all.meta, rowsPerShot: Object.fromEntries(list.map((s) => [s, all.meta.rowsPerShot[s]])) },
        rows: all.rows.filter((r) => list.includes(r.src)) }, null, 1));
      const work = join(P, `pxx-${tag.replace(/[\\/]/g, '_')}`);
      rmSync(join(work, 'raw'), { recursive: true, force: true });
      let cellDir = cell;
      if (!cell) {
        step(`3/6 ${list.length} 張比例庫裡沒有合的 → 重新校正（${list[0]}）`);
        const cellOut = join(work, '新的一格.txt');
        if (py(['calibrate', '--shots', tidy, '--abovee', sub, '--work', work, '--save-cell', shared, '--cell-out', cellOut]) !== 0) {
          console.error('重新校正失敗 —— 比例庫沒有合的、從頭校也校不起來。照 pixel-exact-screenshot-extraction 的第 2 步手動校。');
          return 1;
        }
        cellDir = readFileSync(cellOut, 'utf8').trim();
      } else {
        for (const f of ['profile.json', 'lut.npy']) copyFileSync(join(cellDir, f), join(mkdirp(work), f));
      }
      const out = join(P, `逐像素-${tag.replace(/[\\/]/g, '_')}.json`);
      const rc = py(['verify', '--shots', tidy, '--abovee', sub, '--work', work, '--vocab', join(P, '候選字.json'), '--out', out]);
      if (rc === 3 && cell) { for (const s of list) { pick[s] = null; next.push(s); } continue; }
      if (rc !== 0) return rc;
      const r = JSON.parse(readFileSync(out, 'utf8'));
      // 日期不到一半吻合的那幾張：這一格其實不合，下一輪重新校正
      const off = list.filter((s) => {
        const ds = r.rows.filter((x) => x.src === s && x.cells?.date).map((x) => x.cells.date);
        return ds.length && ds.filter((d) => d.ok).length < 0.5 * ds.length;
      });
      if (off.length && cell) for (const s of off) { pick[s] = null; next.push(s); }
      r.rows = r.rows.filter((x) => !(off.includes(x.src) && cell));
      groups.push({ cell: cellDir, shots: list.filter((s) => !(off.includes(s) && cell)), result: r });
    }
    todo = next;
  }
  if (todo.length) { console.error(`${todo.length} 張校正了三輪還是不合：${todo.join('、')}`); return 1; }
  const rows = groups.flatMap((g) => g.result.rows);
  const cells = rows.flatMap((x) => Object.values(x.cells ?? {}));
  const meta = { ...groups[0].result.meta, cells: cells.length, ok: cells.filter((c) => c.ok).length,
    fixed: cells.filter((c) => c.fixedFrom != null).length,
    badgeColors: Object.assign({}, ...groups.map((g) => g.result.meta?.badgeColors ?? {})),
    groups: groups.map((g) => {
      const cs = g.result.rows.flatMap((x) => Object.values(x.cells ?? {}));
      return { cell: relPath(shared, g.cell) || '校正', shots: g.shots, profile: g.result.meta?.profile ?? null, ok: cs.filter((c) => c.ok).length, cells: cs.length };
    }) };
  writeFileSync(join(P, '逐像素.json'), JSON.stringify({ meta, rows }, null, 1));
  // 每一格的 README 多記一行（這一批用了它）
  const perPage = Math.max(...Object.values(all.meta.rowsPerShot));
  const today = new Date().toISOString().slice(0, 10);
  for (const g of meta.groups) {
    const readme = join(shared, g.cell === '校正' ? '' : g.cell, 'README.md');
    const line = `${today} ${M}（${relPath(D, shots) || shots}）：${g.shots.length} 張、一頁 ${perPage} 筆、逐像素 ${g.ok}/${g.cells} 格吻合`;
    const old = existsSync(readme) ? readFileSync(readme, 'utf8') : '';
    if (!old.includes(line)) writeFileSync(readme, `${old}${old && !old.endsWith('\n') ? '\n' : ''}${line}\n`);
  }
  console.log(`合起來：逐像素 ${meta.ok}/${meta.cells} 格吻合（${meta.groups.map((g) => `${g.cell} ${g.shots.length} 張`).join('、')}）`);
  return 0;
}
function relPath(from, to) { return relative(from, to).replace(/\\/g, '/'); }
function mkdirp(d) { mkdirSync(d, { recursive: true }); return d; }

if (opt.library === 'yes') {
  const rcl = verifyByLibrary();
  if (rcl !== 0) process.exit(rcl);
} else {
const rc = verifyGroup(join(P, 'abovee-抄的.json'), join(P, 'pxx'), shared, join(P, '逐像素.json'), '這一批截圖');
if (rc !== 0) process.exit(rc);

// 同一批裡混了另一種字型（2026-11-09：10 月補截的那幾張跟 11/4 那一批字型不一樣）：校正只照第一張，
// 所以那幾張的日期一格都對不上。日期那一欄不到一半吻合的那幾張拆成第二組，另外校正（存在 `校正/第二組/`，
// 不蓋掉共用的那一份）、另外驗證，結果合回 `逐像素.json`。
{
  const result = JSON.parse(readFileSync(join(P, '逐像素.json'), 'utf8'));
  const byShot = new Map();
  for (const r of result.rows) {
    const d = r.cells?.date;
    if (!d) continue;
    const s = byShot.get(r.src) ?? { n: 0, ok: 0 };
    s.n += 1;
    if (d.ok) s.ok += 1;
    byShot.set(r.src, s);
  }
  const off = [...byShot].filter(([, s]) => s.ok < 0.5 * s.n).map(([src]) => src);
  if (off.length && off.length < byShot.size) {
    step(`3/6 有 ${off.length} 張的字型跟其他張不一樣 → 那幾張另外校正、驗證`);
    const all = JSON.parse(readFileSync(join(P, 'abovee-抄的.json'), 'utf8'));
    const sub = { ...all, meta: { ...all.meta, rowsPerShot: Object.fromEntries(off.map((s) => [s, all.meta.rowsPerShot[s]])) },
      rows: all.rows.filter((r) => off.includes(r.src)) };
    const subJson = join(P, 'abovee-抄的-第二組.json');
    writeFileSync(subJson, JSON.stringify(sub, null, 1));
    const out2 = join(P, '逐像素-第二組.json');
    const rc2 = verifyGroup(subJson, join(P, 'pxx-第二組'), join(shared, '第二組'), out2, '那幾張');
    if (rc2 !== 0) process.exit(rc2);
    const second = JSON.parse(readFileSync(out2, 'utf8'));
    result.rows = [...result.rows.filter((r) => !off.includes(r.src)), ...second.rows];
    const cells = result.rows.flatMap((r) => Object.values(r.cells ?? {}));
    Object.assign(result.meta, { cells: cells.length, ok: cells.filter((c) => c.ok).length,
      fixed: cells.filter((c) => c.fixedFrom != null).length, secondGroup: { shots: off, profile: second.meta?.profile ?? null } });
    writeFileSync(join(P, '逐像素.json'), JSON.stringify(result, null, 1));
    console.log(`合起來：逐像素 ${result.meta.ok}/${result.meta.cells} 格吻合`);
  }
}
}

step('4/6 套上逐像素的結果');
node('assemble.mjs', [tsv, '--month', M, '--out', join(P, 'abovee.json'), '--verify', join(P, '逐像素.json'), ...range]);
if (opt.until === 'verify') {
  console.log(`\n做到逐像素就停（--until verify）：${join(P, 'abovee.json')}`);
  process.exit(0);
}

step('5/6 比對（舊表與 TimeTree 一起）');
node('legacy.mjs', ['--snapshot', join(P, 'app-快照.json'), '--month', M, '--out', join(P, '舊表與行事曆.json'),
  ...(xlsx ? ['--xlsx', xlsx] : []), ...(ics ? ['--ics', ics] : []), '--aliases', join(refs, 'aliases.json')]);
node('reconcile.mjs', ['--abovee', join(P, 'abovee.json'), '--snapshot', join(P, 'app-快照.json'), '--month', M,
  '--legacy', join(P, '舊表與行事曆.json'), '--out', join(P, '比對.json'), ...(opt.today ? ['--today', opt.today] : []),
  // 她答過的（family-merge-round 06）：對到的那幾件標「答過了」、不算進要看的
  ...(existsSync(join(opt.root, '她答過的.md')) ? ['--answered', join(opt.root, '她答過的.md')] : [])]);

step('6/6 那一頁');
// `--work` 換了地方的話結果也放那裡（不蓋掉這個月原本的 `結果/`）
const out = join(opt.work ? P : D, '結果', `對帳結果-${M}.html`);
mkdirp(dirname(out));
node('report.mjs', [join(P, '比對.json'), out]);
node('look.mjs', [out, join(P, '看一眼')]);
// 她看的說明：資料夾裡還沒有就放一份範本
if (!existsSync(join(opt.root, 'README.md'))) copyFileSync(join(HERE, '..', 'references', 'her-readme.md'), join(opt.root, 'README.md'));
console.log(`\n打開這個檔：${resolve(out)}`);
