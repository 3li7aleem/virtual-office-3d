// Data layer: one JSON document saved in localStorage. Every change goes through an action.
const KEY = 'vo.state.v1';
export const STATUSES = [
  { id: 'new', label: 'جديدة' },
  { id: 'doing', label: 'قيد التنفيذ' },
  { id: 'review', label: 'بانتظار المراجعة' },
  { id: 'done', label: 'مكتملة' },
];
export const KINDS = {
  real: 'موظف حقيقي (له حساب)',
  virtual: 'شخصية افتراضية للعرض',
  ai: 'مساعد AI',
};
export const AVAIL = { available: 'متاح', busy: 'مشغول', away: 'غير متواجد' };
export const STAGES = ['جديد', 'تواصل أول', 'عرض سعر', 'تفاوض', 'تم الإغلاق', 'خسارة'];

export const uid = (p) => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
const plus = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return ymd(d); };

export function demoState() {
  const now = new Date().toISOString();
  const D = (id, name, color) => ({ id, name, color, demo: true });
  const depts = [
    D('d_mgmt', 'الإدارة', '#8e6bd8'),
    D('d_ops', 'التشغيل', '#2f9e8f'),
    D('d_prod', 'الإنتاج / التنفيذ', '#e08a2c'),
    D('d_mkt', 'التسويق والمبيعات', '#d9534f'),
    D('d_cs', 'خدمة العملاء', '#3b82c4'),
  ];
  const P = (id, name, title, dept, resp, kind, avail) => ({
    id, name, title, deptId: dept, resp, kind, avail, lastUpdate: now, demo: true,
  });
  const people = [
    P('p_owner', 'المالك (أنت)', 'مالك المقر', 'd_mgmt', 'القرارات النهائية، مراجعة المخرجات، إدارة الصلاحيات', 'real', 'available'),
    P('p_ops', 'دور تشغيل 1', 'مسؤول تشغيل', 'd_ops', 'جدولة العمل، متابعة التسليم، التنسيق بين الأقسام', 'virtual', 'available'),
    P('p_prod', 'دور تنفيذ 1', 'مسؤول إنتاج', 'd_prod', 'تنفيذ المطلوب وتسليم المخرجات للمراجعة', 'virtual', 'busy'),
    P('p_mkt', 'دور تسويق 1', 'مسؤول تسويق ومبيعات', 'd_mkt', 'العملاء المحتملون، الحملات، عروض الأسعار', 'virtual', 'available'),
    P('p_cs', 'دور خدمة 1', 'مسؤول خدمة العملاء', 'd_cs', 'الرد على العملاء ومتابعة الشكاوى', 'virtual', 'away'),
    P('p_ai', 'مساعد AI تجريبي', 'مساعد (غير مربوط)', 'd_ops', 'لا يعمل فعليًا حتى يتم ربطه بخدمة خارجية', 'ai', 'away'),
  ];
  const T = (title, project, ownerId, due, status, deliverable, extra = {}) => ({
    id: uid('t_'), title, project, ownerId, due, status, deliverable, needsDecision: false,
    handoffs: [], createdAt: now, updatedAt: now, demo: true, ...extra,
  });
  const tasks = [
    T('إعداد خطة الأسبوع', 'مشروع تجريبي أ', 'p_ops', plus(-1), 'doing', 'ملف خطة من صفحة واحدة'),
    T('تجهيز المخرج الأول', 'مشروع تجريبي أ', 'p_prod', today(), 'doing', 'نسخة أولى للمراجعة'),
    T('عرض سعر لعميل محتمل', 'مشروع تجريبي ب', 'p_mkt', plus(2), 'new', 'عرض سعر PDF'),
    T('الرد على استفسارات اليوم', 'خدمة العملاء', 'p_cs', today(), 'new', 'ردود مكتوبة'),
    T('مراجعة التصميم النهائي', 'مشروع تجريبي ب', 'p_owner', plus(1), 'review', 'موافقة المالك', {
      needsDecision: true,
      handoffs: [{ at: now, fromId: 'p_prod', toId: 'p_owner', delivered: 'ملف التصميم النهائي', nextId: 'p_owner' }],
    }),
    T('أرشفة مشروع منتهي', 'مشروع تجريبي ج', 'p_ops', plus(-3), 'done', 'ملف مؤرشف'),
  ];
  const leads = [
    { id: uid('l_'), name: 'عميل محتمل تجريبي 1', stage: 'عرض سعر', lastContact: plus(-2), nextAction: 'متابعة العرض بمكالمة', nextDate: today(), demo: true },
    { id: uid('l_'), name: 'عميل محتمل تجريبي 2', stage: 'تواصل أول', lastContact: plus(-5), nextAction: 'إرسال نبذة عن الخدمات', nextDate: plus(-1), demo: true },
  ];
  return {
    v: 1,
    settings: { company: 'مقرّ افتراضي', tagline: 'غيّر الاسم والألوان من الإعدادات', accent: '#3b82c4', salesEnabled: true },
    depts, people, tasks, leads,
    view: { role: 'owner', personId: '', project: '' },
  };
}

let state;
let listeners = [];
export let storageOk = true;
export let storageMsg = '';

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); if (s && s.v === 1) return s; }
  } catch (e) { storageOk = false; storageMsg = 'تعذّر الوصول لتخزين المتصفح: ' + e.message; }
  return null;
}
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); storageMsg = ''; storageOk = true; }
  catch (e) { storageOk = false; storageMsg = 'تعذّر الحفظ: ' + e.message; }
}
export function load() { state = read() || demoState(); if (!localStorage.getItem(KEY)) save(); return state; }
export const get = () => state;
export function subscribe(fn) { listeners.push(fn); }
function commit() { save(); listeners.forEach((f) => f(state)); }
export function replaceAll(s) { state = s; commit(); }

// ---- actions
export const person = (id) => state.people.find((p) => p.id === id);
export const dept = (id) => state.depts.find((d) => d.id === id);

export function upsertDept(d) {
  const i = state.depts.findIndex((x) => x.id === d.id);
  if (i >= 0) { state.depts[i] = { ...state.depts[i], ...d, }; }
  else state.depts.push({ demo: false, ...d, id: d.id || uid('d_') });
  commit();
}
export function deleteDept(id) {
  if (state.people.some((p) => p.deptId === id)) return 'لا يمكن حذف قسم فيه أعضاء. انقل الأعضاء أو احذفهم أولًا.';
  state.depts = state.depts.filter((d) => d.id !== id); commit(); return '';
}
export function upsertPerson(p) {
  const now = new Date().toISOString();
  const i = state.people.findIndex((x) => x.id === p.id);
  if (i >= 0) state.people[i] = { ...state.people[i], ...p, lastUpdate: now };
  else state.people.push({ demo: false, avail: 'available', ...p, id: p.id || uid('p_'), lastUpdate: now });
  commit();
  return i >= 0 ? p.id : state.people[state.people.length - 1].id;
}
export function deletePerson(id) {
  const open = state.tasks.filter((t) => t.ownerId === id && t.status !== 'done').length;
  if (open) return `عليه ${open} مهمة غير مكتملة. أعد إسنادها أولًا.`;
  state.people = state.people.filter((p) => p.id !== id);
  state.tasks.forEach((t) => { if (t.ownerId === id) t.ownerId = ''; });
  commit(); return '';
}
export function upsertTask(t) {
  const now = new Date().toISOString();
  const i = state.tasks.findIndex((x) => x.id === t.id);
  if (i >= 0) state.tasks[i] = { ...state.tasks[i], ...t, updatedAt: now };
  else state.tasks.push({ demo: false, needsDecision: false, handoffs: [], createdAt: now, updatedAt: now, ...t, id: t.id || uid('t_') });
  commit();
}
export function setStatus(id, status) {
  const t = state.tasks.find((x) => x.id === id); if (!t) return;
  t.status = status; t.updatedAt = new Date().toISOString();
  if (status === 'done') t.needsDecision = false;
  commit();
}
export function handoff(id, { toId, delivered }) {
  const t = state.tasks.find((x) => x.id === id); if (!t) return;
  t.handoffs.push({ at: new Date().toISOString(), fromId: t.ownerId, toId, delivered, nextId: toId });
  t.ownerId = toId; t.updatedAt = new Date().toISOString();
  if (t.status === 'new') t.status = 'doing';
  commit();
}
export function deleteTask(id) { state.tasks = state.tasks.filter((t) => t.id !== id); commit(); }
export function upsertLead(l) {
  const i = state.leads.findIndex((x) => x.id === l.id);
  if (i >= 0) state.leads[i] = { ...state.leads[i], ...l };
  else state.leads.push({ demo: false, ...l, id: l.id || uid('l_') });
  commit();
}
export function deleteLead(id) { state.leads = state.leads.filter((l) => l.id !== id); commit(); }
export function setSettings(s) { state.settings = { ...state.settings, ...s }; commit(); }
export function setView(v) { state.view = { ...state.view, ...v }; commit(); }
export function removeDemo() {
  state.people.filter((p) => p.demo).forEach((p) => { state.tasks.forEach((t) => { if (t.ownerId === p.id) t.ownerId = ''; }); });
  state.tasks = state.tasks.filter((t) => !t.demo);
  state.leads = state.leads.filter((l) => !l.demo);
  state.people = state.people.filter((p) => !p.demo);
  state.depts = state.depts.filter((d) => !d.demo || state.people.some((p) => p.deptId === d.id));
  commit();
}
export function resetDemo() { state = demoState(); commit(); }
export function clearAll() { state = { ...demoState(), depts: [], people: [], tasks: [], leads: [] }; commit(); }
export const hasDemo = () => [...state.people, ...state.tasks, ...state.leads, ...state.depts].some((x) => x.demo);

// ---- derived
export function visibleTasks() {
  const v = state.view;
  if (v.role === 'member' && v.personId) {
    return state.tasks.filter((t) => t.ownerId === v.personId || t.handoffs.some((h) => h.fromId === v.personId || h.toId === v.personId));
  }
  if (v.role === 'client') return state.tasks.filter((t) => v.project && t.project === v.project);
  return state.tasks;
}
export function dayBoard(tasks) {
  const td = today();
  const open = tasks.filter((t) => t.status !== 'done');
  return {
    overdue: open.filter((t) => t.due && t.due < td),
    dueToday: open.filter((t) => t.due === td),
    awaiting: open.filter((t) => t.needsDecision || t.status === 'review'),
  };
}
export const projects = () => [...new Set(state.tasks.map((t) => t.project).filter(Boolean))];

// ---- transfer link (snapshot, not live sync)
async function pipe(data, stream) {
  const r = new Response(new Blob([data]).stream().pipeThrough(stream));
  return new Uint8Array(await r.arrayBuffer());
}
const b64 = (u8) => { let s = ''; u8.forEach((b) => (s += String.fromCharCode(b))); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
export async function encodeState() { return b64(await pipe(JSON.stringify(state), new CompressionStream('gzip'))); }
export async function decodeState(str) {
  const u8 = await pipe(unb64(str), new DecompressionStream('gzip'));
  const s = JSON.parse(new TextDecoder().decode(u8));
  if (!s || s.v !== 1 || !Array.isArray(s.people)) throw new Error('بيانات غير صالحة');
  return s;
}
export const exportJSON = () => JSON.stringify(state, null, 2);
export function parseImport(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 1 || !Array.isArray(s.people) || !Array.isArray(s.tasks) || !Array.isArray(s.depts)) throw new Error('الملف ليس نسخة صالحة من هذا التطبيق');
  s.leads = s.leads || []; s.view = s.view || { role: 'owner', personId: '', project: '' };
  return s;
}
