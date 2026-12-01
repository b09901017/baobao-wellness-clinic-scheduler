// 拍 Abovee 的家人那幾支測試共用的假資料（abovee-mail-replay-2026-12-01/06）。例子一律假名。
//
// 客戶P：被扣的那一位（太太）；王小明、李大同：兩位家人，自己也在名單上；號碼 9999／8888 是不在名單上的人。

import { readAbovee, photoDayPlan, absentFromPhoto } from '../../public/js/domain/aboveeImport.js';
import { counts } from '../../public/js/domain/entitlements.js';
import { SEED } from '../../public/js/domain/seed.js';

export const DAY = '2026-11-25';
export const MASTER = {
  courses: SEED.courses.map((c) => ({ ...c, active: true })), equipment: SEED.equipment, rooms: SEED.rooms, staff: SEED.staff,
  ivProducts: SEED.ivProducts,
};
export const room = (name) => SEED.rooms.find((r) => r.name === name).id;
const chart = (no) => [{ text: `病歷號 ${no}`, color: 'grey' }];
export const PEOPLE = [
  { id: 'c-p', name: '客戶P', marks: chart('5678') },
  { id: 'c-w', name: '王小明', marks: chart('1234') },
  { id: 'c-l', name: '李大同', marks: chart('2222') },
];
const NO = { 客戶P: '00005678', 王小明: '00001234', 李大同: '00002222' };
const entsOf = (pre) => [
  { id: `${pre}-pool`, type: 'pool', label: '復能(60)', optionEquipmentIds: ['eq-sis', 'eq-indiba'], durationMin: 60, totalQty: 10 },
  { id: `${pre}-ilib`, type: 'single', label: 'ILIB', courseId: 'course-iv-laser', durationMin: 60, totalQty: 10 },
  { id: `${pre}-nut`, type: 'single', label: '營養師諮詢', courseId: 'course-nutrition-consult', totalQty: 10 },
  { id: `${pre}-gut`, type: 'single', label: '腸道修復', courseId: 'course-iv-drip', ivProductId: 'iv-gut', totalQty: 10 },
  { id: `${pre}-nac`, type: 'single', label: 'NAC', courseId: 'course-iv-drip', ivProductId: 'iv-nac', totalQty: 10 },
  { id: `${pre}-liver`, type: 'single', label: '護肝排毒', courseId: 'course-iv-drip', ivProductId: 'iv-liver', totalQty: 10 },
];
const KIND = {
  ilib: { text: 'ILIB 60', mins: 60, slot: { courseId: 'course-iv-laser', equipmentId: 'eq-ilib' } },
  sis: { text: 'SIS 60', mins: 60, slot: { courseId: 'course-recovery', equipmentId: 'eq-sis' }, ent: 'pool' },
  nut: { text: '營養師諮詢', mins: 20, slot: { courseId: 'course-nutrition-consult' } },
  gut: { text: '腸道修復', mins: 90, slot: { courseId: 'course-iv-drip', ivProductId: 'iv-gut' } },
  nac: { text: 'NAC 愛咳痰', mins: 90, slot: { courseId: 'course-iv-drip', ivProductId: 'iv-nac' } },
  liver: { text: '護肝排毒', mins: 90, slot: { courseId: 'course-iv-drip', ivProductId: 'iv-liver' } },
};
const plus = (t, m) => {
  const n = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + m;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
};

/** app 上的一段。`pre`：記在誰身上（`p`／`w`／`l`）。 */
export const slot = (pre, kind, startsAt, o = {}) => ({
  entitlementId: `${pre}-${KIND[kind].ent ?? kind}`, ...KIND[kind].slot, startsAt, endsAt: plus(startsAt, KIND[kind].mins),
  roomId: null, status: 'confirmed', attended: null, giftKind: null, ...o,
});
export const visit = (customerId, slots, o = {}) => ({ id: `v-${customerId}`, customerId, customerName: '', date: DAY, status: 'confirmed', slots, ...o });

export const COLS = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程', '合併扣課', '實際扣課病歷號', '關係', '預約來源', '診間'];
/** 照片上的一列。`who` 可以是名單上的名字，或 `['名字', '病歷號']`（不在名單上的人）。 */
export const row = (who, kind, startsAt, { status = '確認前往', fam = null, at = '', merged = '', text = KIND[kind].text, mins = KIND[kind].mins } = {}) => {
  const [name, no] = Array.isArray(who) ? who : [who, NO[who]];
  return [status, DAY, `${startsAt} - ${plus(startsAt, mins)}`, name, no, text, merged, fam ? NO.客戶P : '', fam ?? '', '正式課', at];
};
export const photo = (rows) => [{ columns: COLS, rows, pageText: `${rows.length}筆第1/1頁` }];
export const ctx = ({ p = [], w = [], l = [], today = '2026-11-20' } = {}) => ({
  customers: PEOPLE, master: MASTER, today,
  entitlementsBy: { 'c-p': entsOf('p'), 'c-w': entsOf('w'), 'c-l': entsOf('l') },
  visitsBy: {
    'c-p': p.length ? [visit('c-p', p)] : [], 'c-w': w.length ? [visit('c-w', w)] : [], 'c-l': l.length ? [visit('c-l', l)] : [],
  },
});
export const read = (rows, c) => readAbovee(photo(rows), c).items;

/** 照預設的勾存完之後，每一位用掉哪幾筆各幾次：`{ 'p-ilib': 1, 'w-nut': 1 }`。 */
export const usedAfter = (items, c) => {
  const plan = photoDayPlan(items, c);
  return Object.fromEntries(Object.entries(c.entitlementsBy).flatMap(([who, ents]) => ents
    .map((e) => [e.id, e.totalQty - counts(e, plan.after[who] ?? c.visitsBy[who] ?? [], e.id).remaining])).filter(([, n]) => n));
};
/** app 有、照片上沒有的那幾段（對每一位）。 */
export const gone = (rows, c, items = read(rows, c)) => absentFromPhoto(photo(rows), items, c, { everyone: true }).slots
  .map((s) => `${s.customerId}:${s.slotIndex}`);
