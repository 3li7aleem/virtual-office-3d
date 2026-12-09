import * as S from './store.js';
import { STATUSES, KINDS, AVAIL, STAGES } from './store.js';
import { createOffice } from './office3d.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, r = document) => r.querySelector(sel);
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('ar-BH-u-nu-latn', { day: 'numeric', month: 'short' }) : 'بدون موعد');
const fmtTime = (iso) => new Date(iso).toLocaleString('ar-BH-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const statusLabel = (id) => STATUSES.find((s) => s.id === id)?.label || id;

S.load();
const ui = {
  tab: 'today', mode: window.innerWidth < 820 ? '2d' : '3d', entered: false, modal: null,
  filter: { person: '', project: '' }, toast: '', transfer: '',
};
const st = () => S.get();
let office = null, webglFailed = false;

// ---- shell (built once so the canvas survives re-renders)
$('#app').innerHTML = `
<div class="vo" id="vo">
  <header class="vo-top" id="top"></header>
  <div id="banner"></div>
  <main class="vo-main">
    <section class="vo-stage" id="stage"><div class="vo-view" id="view3d"></div><div class="vo-nav" id="nav"></div><div class="vo-intro" id="intro"></div></section>
    <aside class="vo-panel" id="panel"></aside>
  </main>
  <div id="modal"></div><div id="toast" class="vo-toast" role="status" aria-live="polite"></div>
</div>`;

function applyTheme() {
  const a = st().settings.accent || '#3b82c4';
  document.documentElement.style.setProperty('--accent', a);
  document.title = st().settings.company || 'المقر الافتراضي';
}

function renderTop() {
  const s = st().settings, v = st().view;
  const roleLabel = v.role === 'owner' ? 'المالك' : v.role === 'member' ? 'عضو فريق' : 'عميل';
  $('#top').innerHTML = `
    <div class="vo-brand"><span class="vo-logo">${esc((s.company || 'م').trim().charAt(0))}</span>
      <div><b>${esc(s.company)}</b><small>${esc(s.tagline)}</small></div></div>
    <div class="vo-actions">
      <button class="vo-chip ${v.role !== 'owner' ? 'is-warn' : ''}" data-act="open-viewas" title="محاكاة ما يراه كل دور">عرض كـ: ${roleLabel}</button>
      <div class="vo-seg" role="group" aria-label="طريقة العرض">
        <button data-act="mode" data-v="3d" class="${ui.mode === '3d' ? 'on' : ''}">3D</button>
        <button data-act="mode" data-v="2d" class="${ui.mode === '2d' ? 'on' : ''}">قائمة 2D</button>
      </div>
    </div>`;
}

function renderBanner() {
  const d = S.hasDemo();
  const v = st().view;
  let h = '';
  if (v.role !== 'owner') h += `<div class="vo-banner warn">وضع محاكاة: أنت تشاهد التطبيق كـ ${v.role === 'member' ? 'عضو فريق' : 'عميل'}. هذه معاينة للصلاحيات وليست تسجيل دخول حقيقي. <button data-act="viewas-owner">العودة لعرض المالك</button></div>`;
  if (d) h += `<div class="vo-banner">فيه بيانات تجريبية (موسومة «تجريبي»). عدّلها أو احذفها من الإعدادات. <button data-act="remove-demo">حذف التجريبي</button></div>`;
  if (!S.storageOk) h += `<div class="vo-banner warn">${esc(S.storageMsg)}</div>`;
  $('#banner').innerHTML = h;
}

// ---- helpers
const P = (id) => S.person(id);
const pname = (id) => P(id)?.name || 'بدون مسؤول';
const dcolor = (id) => S.dept(P(id)?.deptId)?.color || '#9aa3ad';
const demoTag = (x) => (x.demo ? '<span class="vo-tag demo">تجريبي</span>' : '');
const isOwner = () => st().view.role === 'owner';
const canEdit = () => st().view.role !== 'client';

function taskCard(t, { compact = false } = {}) {
  const td = S.today(); const overdue = t.due && t.due < td && t.status !== 'done';
  const last = t.handoffs[t.handoffs.length - 1];
  const client = st().view.role === 'client';
  const ed = canEdit();
  return `<article class="vo-task" data-id="${t.id}">
    <div class="vo-task-h"><b>${esc(t.title)}</b> ${demoTag(t)}</div>
    <div class="vo-meta">
      ${t.project ? `<span class="vo-tag">${esc(t.project)}</span>` : ''}
      ${client ? '' : `<span class="vo-who"><i style="background:${dcolor(t.ownerId)}"></i>${esc(pname(t.ownerId))}</span>`}
      <span class="${overdue ? 'late' : ''}">${overdue ? 'متأخرة · ' : ''}${fmtDate(t.due)}</span>
      <span class="vo-st st-${t.status}">${statusLabel(t.status)}</span>
      ${t.needsDecision ? '<span class="vo-tag warn">ينتظر قرار المالك</span>' : ''}
    </div>
    ${t.deliverable ? `<div class="vo-sub">المخرج المطلوب: ${esc(t.deliverable)}</div>` : ''}
    ${last && !client ? `<div class="vo-sub">آخر تسليم: ${esc(pname(last.fromId))} ← ${esc(pname(last.toId))} · ${esc(last.delivered)} · الخطوة التالية على ${esc(pname(last.nextId))}</div>` : ''}
    ${ed && !compact ? `<div class="vo-row">
      <select data-act="status" data-id="${t.id}" aria-label="الحالة">${STATUSES.map((s) => `<option value="${s.id}" ${s.id === t.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
      <button class="vo-btn sm" data-act="handoff" data-id="${t.id}">تسليم لقسم آخر</button>
      <button class="vo-btn sm ghost" data-act="edit-task" data-id="${t.id}">تعديل</button>
    </div>` : ''}
  </article>`;
}

function section(title, list, empty, opts) {
  return `<section class="vo-sec"><h3>${title} <span class="vo-n">${list.length}</span></h3>${list.length ? list.map((t) => taskCard(t, opts)).join('') : `<p class="vo-empty">${empty}</p>`}</section>`;
}

function tabsFor() {
  const r = st().view.role; const t = [['today', 'اليوم'], ['tasks', 'المهام']];
  if (r === 'owner') { t.push(['team', 'الفريق']); if (st().settings.salesEnabled) t.push(['leads', 'العملاء']); t.push(['settings', 'الإعدادات']); }
  if (r === 'member') t.push(['team', 'الفريق']);
  return t;
}

function renderPanel() {
  const tabs = tabsFor(); if (!tabs.find(([k]) => k === ui.tab)) ui.tab = 'today';
  let body = '';
  if (ui.tab === 'today') body = viewToday();
  else if (ui.tab === 'tasks') body = viewTasks();
  else if (ui.tab === 'team') body = viewTeam();
  else if (ui.tab === 'leads') body = viewLeads();
  else body = viewSettings();
  const scroll = $('#panel .vo-body')?.scrollTop || 0;
  $('#panel').innerHTML = `<nav class="vo-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${k === ui.tab}" class="${k === ui.tab ? 'on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</nav><div class="vo-body">${body}</div>`;
  const b = $('#panel .vo-body'); if (b) b.scrollTop = scroll;
}

function viewToday() {
  const tasks = S.visibleTasks(); const b = S.dayBoard(tasks); const open = tasks.filter((t) => t.status !== 'done');
  const recent = tasks.flatMap((t) => t.handoffs.map((h) => ({ ...h, title: t.title }))).sort((a, c) => (a.at < c.at ? 1 : -1)).slice(0, 4);
  const client = st().view.role === 'client';
  return `
    <div class="vo-stats">
      <div><b>${open.length}</b><span>مفتوحة</span></div>
      <div class="${b.overdue.length ? 'bad' : ''}"><b>${b.overdue.length}</b><span>متأخرة</span></div>
      <div><b>${b.dueToday.length}</b><span>اليوم</span></div>
      <div><b>${b.awaiting.length}</b><span>${client ? 'قيد المراجعة' : 'بانتظار القرار'}</span></div>
    </div>
    ${section('المتأخر', b.overdue, 'لا شيء متأخر.')}
    ${section('المطلوب اليوم', b.dueToday, 'لا مهام موعدها اليوم.')}
    ${section(client ? 'قيد المراجعة' : 'ينتظر قرار المالك', b.awaiting, 'لا شيء ينتظر قرارًا.')}
    ${client ? '' : `<section class="vo-sec"><h3>آخر التسليمات</h3>${recent.length ? recent.map((h) => `<div class="vo-ho"><b>${esc(h.title)}</b><span>${esc(pname(h.fromId))} ← ${esc(pname(h.toId))}: ${esc(h.delivered)} <small>${fmtTime(h.at)}</small></span></div>`).join('') : '<p class="vo-empty">لا توجد تسليمات بعد.</p>'}</section>`}`;
}

function viewTasks() {
  const all = S.visibleTasks();
  const f = ui.filter; const list = all.filter((t) => (!f.person || t.ownerId === f.person) && (!f.project || t.project === f.project));
  const client = st().view.role === 'client';
  const people = st().people; const projs = [...new Set(all.map((t) => t.project).filter(Boolean))];
  return `
    <div class="vo-bar">
      ${client ? '' : `<select data-act="f-person" aria-label="المسؤول"><option value="">كل المسؤولين</option>${people.map((p) => `<option value="${p.id}" ${f.person === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`}
      <select data-act="f-project" aria-label="المشروع"><option value="">كل المشاريع</option>${projs.map((p) => `<option ${f.project === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      ${canEdit() ? '<button class="vo-btn" data-act="new-task">+ مهمة</button>' : ''}
    </div>
    <div class="vo-cols">${STATUSES.map((s) => { const l = list.filter((t) => t.status === s.id); return `<section class="vo-sec col-${s.id}"><h3>${s.label} <span class="vo-n">${l.length}</span></h3>${l.length ? l.map((t) => taskCard(t)).join('') : '<p class="vo-empty">فارغ</p>'}</section>`; }).join('')}</div>`;
}

function viewTeam() {
  const own = isOwner();
  return `<div class="vo-bar">${own ? '<button class="vo-btn" data-act="new-person">+ عضو</button><button class="vo-btn ghost" data-act="new-dept">+ قسم</button>' : ''}</div>
  ${st().depts.map((d) => {
    const m = st().people.filter((p) => p.deptId === d.id);
    return `<section class="vo-sec"><h3><i class="vo-dot" style="background:${d.color}"></i>${esc(d.name)} ${demoTag(d)} <span class="vo-n">${m.length}</span>${own ? `<button class="vo-link" data-act="edit-dept" data-id="${d.id}">تعديل</button>` : ''}</h3>
      ${m.length ? m.map(personRow).join('') : '<p class="vo-empty">لا أعضاء في هذا القسم.</p>'}</section>`;
  }).join('') || '<p class="vo-empty">لا توجد أقسام. أضف قسمًا ثم أعضاء.</p>'}
  ${st().people.filter((p) => !S.dept(p.deptId)).map(personRow).join('')}`;
}
function personRow(p) {
  const n = st().tasks.filter((t) => t.ownerId === p.id && t.status !== 'done').length;
  return `<button class="vo-person" data-act="person" data-id="${p.id}"><span class="vo-av" style="background:${S.dept(p.deptId)?.color || '#9aa3ad'}">${esc(p.name.trim().charAt(0))}<i class="av-${p.avail}"></i></span>
    <span><b>${esc(p.name)}</b> ${demoTag(p)}<small>${esc(p.title)} · ${KINDS[p.kind]?.split(' (')[0] || ''}</small></span><em>${n} مهمة</em></button>`;
}

function viewLeads() {
  const td = S.today();
  return `<div class="vo-bar"><button class="vo-btn" data-act="new-lead">+ عميل محتمل</button></div>
  ${st().leads.length ? st().leads.map((l) => `<article class="vo-task"><div class="vo-task-h"><b>${esc(l.name)}</b> ${demoTag(l)}</div>
    <div class="vo-meta"><span class="vo-tag">${esc(l.stage)}</span><span>آخر تواصل: ${fmtDate(l.lastContact)}</span></div>
    <div class="vo-sub">الإجراء التالي: ${esc(l.nextAction || '-')} · <span class="${l.nextDate && l.nextDate < td ? 'late' : ''}">${fmtDate(l.nextDate)}</span></div>
    <div class="vo-row"><button class="vo-btn sm ghost" data-act="edit-lead" data-id="${l.id}">تعديل</button></div></article>`).join('') : '<p class="vo-empty">لا يوجد عملاء محتملون.</p>'}`;
}

function viewSettings() {
  const s = st().settings;
  const ints = ['تقويم Google', 'واتساب', 'البريد الإلكتروني', 'نظام CRM', 'تخزين الملفات', 'مساعد AI (مفتاح API)'];
  return `
  <section class="vo-sec"><h3>هوية المقر</h3>
    <form data-form="settings" class="vo-form">
      <label>اسم الشركة / المشروع<input name="company" value="${esc(s.company)}" maxlength="60"></label>
      <label>وصف قصير<input name="tagline" value="${esc(s.tagline)}" maxlength="90"></label>
      <label>اللون الأساسي<input type="color" name="accent" value="${esc(s.accent)}"></label>
      <label class="chk"><input type="checkbox" name="sales" ${s.salesEnabled ? 'checked' : ''}> إظهار قسم العملاء المحتملين (المبيعات)</label>
      <label>اللغة<input value="العربية (RTL). لغات أخرى غير متوفرة بعد" disabled></label>
      <button class="vo-btn">حفظ</button>
    </form></section>
  <section class="vo-sec"><h3>البيانات</h3>
    <p class="vo-sub">يُحفظ كل شيء في متصفح هذا الجهاز فقط (${S.storageOk ? 'التخزين يعمل' : 'التخزين معطّل'}). لا يوجد خادم ولا مزامنة تلقائية بين الأجهزة. للنقل لجهاز آخر استخدم الرابط أو ملف النسخة.</p>
    <div class="vo-row"><button class="vo-btn" data-act="copy-link">نسخ رابط نقل البيانات</button><button class="vo-btn ghost" data-act="export">تنزيل نسخة JSON</button><label class="vo-btn ghost file">استيراد ملف<input type="file" accept="application/json" data-act="import" hidden></label></div>
    ${ui.transfer ? `<textarea class="vo-ta" readonly rows="3" onclick="this.select()">${esc(ui.transfer)}</textarea><p class="vo-sub">الرابط يحتوي نسخة من بياناتك الحالية. من فتحه على جهاز آخر يستورد نسخة، والتعديلات بعدها لا تتزامن.</p>` : ''}
    <div class="vo-row"><button class="vo-btn ghost" data-act="remove-demo">حذف البيانات التجريبية</button><button class="vo-btn ghost" data-act="reset-demo">إعادة البيانات التجريبية</button><button class="vo-btn danger" data-act="clear-all">مسح كل شيء</button></div>
  </section>
  <section class="vo-sec"><h3>الصلاحيات</h3>
    <p class="vo-sub">«عرض كـ» في الأعلى يحاكي ما يراه عضو الفريق (مهامه فقط) والعميل (مشروعه فقط). لا يوجد تسجيل دخول حقيقي بعد، فأي شخص يفتح الرابط على جهازك يرى بياناتك. لا تضع بيانات حساسة قبل ربط حسابات حقيقية.</p>
    <button class="vo-btn ghost" data-act="open-viewas">تجربة عرض عضو / عميل</button></section>
  <section class="vo-sec"><h3>التكاملات (غير متصلة)</h3>
    ${ints.map((i) => `<label class="vo-int"><input type="checkbox" disabled> ${i} <span class="vo-tag">غير متصل</span></label>`).join('')}
    <p class="vo-sub">لا يرسل التطبيق رسائل ولا ينشر ولا يغيّر بيانات خارجية. أي ربط مستقبلي يحتاج موافقتك الصريحة.</p></section>`;
}

// ---- modals
function modal(html, cls = '') {
  ui.modal = true;
  $('#modal').innerHTML = `<div class="vo-ov" data-act="close-ov"><div class="vo-dlg ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = $('#modal input:not([type=hidden]),#modal select,#modal textarea'); if (f && !matchMedia('(pointer:coarse)').matches) f.focus();
}
const closeModal = () => { ui.modal = null; $('#modal').innerHTML = ''; };
const opts = (arr, sel, ph) => (ph ? `<option value="">${ph}</option>` : '') + arr.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
const peopleOpts = (sel, ph) => opts(st().people.map((p) => [p.id, `${p.name} (${S.dept(p.deptId)?.name || 'بدون قسم'})`]), sel, ph);

function personCard(id) {
  const p = P(id); if (!p) return;
  const tasks = st().tasks.filter((t) => t.ownerId === id && t.status !== 'done');
  const own = isOwner();
  if (office) office.focus('person', id);
  modal(`<button class="vo-x" data-act="close">✕</button>
    <div class="vo-pc"><span class="vo-av lg" style="background:${S.dept(p.deptId)?.color || '#9aa3ad'}">${esc(p.name.trim().charAt(0))}<i class="av-${p.avail}"></i></span>
    <div><h2>${esc(p.name)} ${demoTag(p)}</h2><p>${esc(p.title)} · ${esc(S.dept(p.deptId)?.name || 'بدون قسم')}</p></div></div>
    <div class="vo-kv"><b>النوع</b><span>${KINDS[p.kind]}${p.kind === 'ai' ? ' · غير مربوط بأي خدمة، لا ينفّذ شيئًا فعليًا' : ''}</span>
    <b>الحالة (تُضبط يدويًا)</b><span>${own ? `<select data-act="avail" data-id="${p.id}">${opts(Object.entries(AVAIL), p.avail)}</select>` : AVAIL[p.avail]}</span>
    <b>المسؤوليات</b><span>${esc(p.resp) || '-'}</span><b>آخر تحديث</b><span>${fmtTime(p.lastUpdate)}</span></div>
    <h3>مهامه الحالية (${tasks.length})</h3>${tasks.length ? tasks.map((t) => taskCard(t, { compact: true })).join('') : '<p class="vo-empty">لا مهام مفتوحة.</p>'}
    ${own ? `<div class="vo-row"><button class="vo-btn" data-act="new-task" data-owner="${p.id}">+ مهمة له</button><button class="vo-btn ghost" data-act="edit-person" data-id="${p.id}">تعديل</button><button class="vo-btn ghost danger" data-act="del-person" data-id="${p.id}">حذف</button></div>` : ''}`);
}
function deptCard(id) {
  const d = S.dept(id); if (!d) return; if (office) office.focus('dept', id);
  const m = st().people.filter((p) => p.deptId === id); const tasks = st().tasks.filter((t) => m.some((p) => p.id === t.ownerId) && t.status !== 'done');
  modal(`<button class="vo-x" data-act="close">✕</button><h2><i class="vo-dot" style="background:${d.color}"></i>${esc(d.name)} ${demoTag(d)}</h2>
    <h3>الأعضاء (${m.length})</h3>${m.map(personRow).join('') || '<p class="vo-empty">لا أعضاء.</p>'}
    <h3>مهام القسم المفتوحة (${tasks.length})</h3>${tasks.map((t) => taskCard(t, { compact: true })).join('') || '<p class="vo-empty">لا مهام.</p>'}
    ${isOwner() ? `<div class="vo-row"><button class="vo-btn" data-act="new-person" data-dept="${d.id}">+ عضو في القسم</button><button class="vo-btn ghost" data-act="edit-dept" data-id="${d.id}">تعديل القسم</button></div>` : ''}`);
}
function infoCard(kind) {
  const b = S.dayBoard(st().tasks);
  if (kind === 'meeting') return modal(`<button class="vo-x" data-act="close">✕</button><h2>غرفة الاجتماعات</h2><p class="vo-sub">مساحة للنقاش وقرارات المالك. لا توجد مكالمات أو اجتماعات فعلية في هذه النسخة. القائمة ما ينتظر قرارًا:</p>${b.awaiting.map((t) => taskCard(t, { compact: true })).join('') || '<p class="vo-empty">لا شيء ينتظر قرارًا.</p>'}`);
  if (kind === 'reception') return modal(`<button class="vo-x" data-act="close">✕</button><h2>${esc(st().settings.company)}</h2><p>${esc(st().settings.tagline)}</p><div class="vo-stats"><div><b>${st().people.length}</b><span>أعضاء</span></div><div><b>${st().depts.length}</b><span>أقسام</span></div><div><b>${st().tasks.filter((t) => t.status !== 'done').length}</b><span>مهام مفتوحة</span></div></div>${isOwner() ? '<div class="vo-row"><button class="vo-btn ghost" data-act="tab" data-v="settings" data-close="1">فتح الإعدادات</button></div>' : ''}`);
}

function personForm(id, deptId) {
  const p = id ? P(id) : { name: '', title: '', deptId: deptId || st().depts[0]?.id || '', resp: '', kind: 'virtual', avail: 'available' };
  if (!st().depts.length) return toast('أضف قسمًا أولًا.');
  modal(`<button class="vo-x" data-act="close">✕</button><h2>${id ? 'تعديل عضو' : 'عضو جديد'}</h2>
  <form data-form="person" class="vo-form"><input type="hidden" name="id" value="${esc(id || '')}">
    <label>الاسم<input name="name" required maxlength="60" value="${esc(p.name)}"></label>
    <label>المسمى<input name="title" maxlength="60" value="${esc(p.title)}"></label>
    <label>القسم<select name="deptId">${opts(st().depts.map((d) => [d.id, d.name]), p.deptId)}</select></label>
    <label>النوع<select name="kind">${opts(Object.entries(KINDS), p.kind)}</select></label>
    <label>المسؤوليات<textarea name="resp" rows="3" maxlength="400">${esc(p.resp)}</textarea></label>
    <p class="vo-sub">«موظف حقيقي» لا يعني وجود حساب دخول فعلي بعد. «مساعد AI» يبقى غير مربوط حتى تربطه بخدمة.</p>
    <div class="vo-row"><button class="vo-btn">حفظ</button><button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function deptForm(id) {
  const d = id ? S.dept(id) : { name: '', color: '#3b82c4' };
  modal(`<button class="vo-x" data-act="close">✕</button><h2>${id ? 'تعديل قسم' : 'قسم جديد'}</h2>
  <form data-form="dept" class="vo-form"><input type="hidden" name="id" value="${esc(id || '')}">
    <label>اسم القسم<input name="name" required maxlength="40" value="${esc(d.name)}"></label>
    <label>اللون<input type="color" name="color" value="${esc(d.color)}"></label>
    <div class="vo-row"><button class="vo-btn">حفظ</button>${id ? `<button type="button" class="vo-btn ghost danger" data-act="del-dept" data-id="${id}">حذف</button>` : ''}<button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function taskForm(id, owner) {
  if (!st().people.length) return toast('أضف عضوًا أولًا لإسناد المهمة له.');
  const t = id ? st().tasks.find((x) => x.id === id) : { title: '', project: '', ownerId: owner || '', due: S.today(), status: 'new', deliverable: '', needsDecision: false };
  modal(`<button class="vo-x" data-act="close">✕</button><h2>${id ? 'تعديل مهمة' : 'مهمة جديدة'}</h2>
  <form data-form="task" class="vo-form"><input type="hidden" name="id" value="${esc(id || '')}">
    <label>العنوان<input name="title" required maxlength="120" value="${esc(t.title)}"></label>
    <label>المشروع<input name="project" list="projlist" maxlength="60" value="${esc(t.project)}"><datalist id="projlist">${S.projects().map((p) => `<option value="${esc(p)}">`).join('')}</datalist></label>
    <label>المسؤول عن التسليم (واحد)<select name="ownerId" required>${peopleOpts(t.ownerId, 'اختر...')}</select></label>
    <label>الموعد<input type="date" name="due" value="${esc(t.due)}"></label>
    <label>الحالة<select name="status">${opts(STATUSES.map((s) => [s.id, s.label]), t.status)}</select></label>
    <label>المخرج المطلوب<input name="deliverable" maxlength="160" value="${esc(t.deliverable)}"></label>
    <label class="chk"><input type="checkbox" name="needsDecision" ${t.needsDecision ? 'checked' : ''}> ينتظر قرار المالك</label>
    <div class="vo-row"><button class="vo-btn">حفظ</button>${id ? `<button type="button" class="vo-btn ghost danger" data-act="del-task" data-id="${id}">حذف</button>` : ''}<button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function handoffForm(id) {
  const t = st().tasks.find((x) => x.id === id); const from = P(t.ownerId);
  modal(`<button class="vo-x" data-act="close">✕</button><h2>تسليم المهمة لقسم آخر</h2><p class="vo-sub">${esc(t.title)} · الحالي: ${esc(from?.name || 'بدون مسؤول')}</p>
  <form data-form="handoff" class="vo-form"><input type="hidden" name="id" value="${id}">
    <label>يستلمها (وعليه الخطوة التالية)<select name="toId" required>${peopleOpts('', 'اختر...')}</select></label>
    <label>ما الذي تم تسليمه<input name="delivered" required maxlength="160" placeholder="مثال: ملف التصميم النهائي"></label>
    <div class="vo-row"><button class="vo-btn">تسليم</button><button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function leadForm(id) {
  const l = id ? st().leads.find((x) => x.id === id) : { name: '', stage: STAGES[0], lastContact: S.today(), nextAction: '', nextDate: '' };
  modal(`<button class="vo-x" data-act="close">✕</button><h2>${id ? 'تعديل عميل محتمل' : 'عميل محتمل جديد'}</h2>
  <form data-form="lead" class="vo-form"><input type="hidden" name="id" value="${esc(id || '')}">
    <label>الاسم<input name="name" required maxlength="80" value="${esc(l.name)}"></label>
    <label>المرحلة<select name="stage">${opts(STAGES.map((s) => [s, s]), l.stage)}</select></label>
    <label>آخر تواصل<input type="date" name="lastContact" value="${esc(l.lastContact)}"></label>
    <label>الإجراء التالي<input name="nextAction" maxlength="120" value="${esc(l.nextAction)}"></label>
    <label>موعد الإجراء<input type="date" name="nextDate" value="${esc(l.nextDate)}"></label>
    <div class="vo-row"><button class="vo-btn">حفظ</button>${id ? `<button type="button" class="vo-btn ghost danger" data-act="del-lead" data-id="${id}">حذف</button>` : ''}<button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function viewAsForm() {
  const v = st().view;
  modal(`<button class="vo-x" data-act="close">✕</button><h2>عرض كـ</h2><p class="vo-sub">محاكاة للصلاحيات فقط، وليست تسجيل دخول.</p>
  <form data-form="viewas" class="vo-form">
    <label>الدور<select name="role">${opts([['owner', 'المالك (كل شيء)'], ['member', 'عضو فريق (مهامه فقط)'], ['client', 'عميل (مشروعه فقط)']], v.role)}</select></label>
    <label>العضو<select name="personId">${peopleOpts(v.personId, 'اختر...')}</select></label>
    <label>المشروع (للعميل)<select name="project">${opts(S.projects().map((p) => [p, p]), v.project, 'اختر...')}</select></label>
    <div class="vo-row"><button class="vo-btn">تطبيق</button><button type="button" class="vo-btn ghost" data-act="close">إلغاء</button></div></form>`);
}
function confirmBox(msg, act, id) {
  modal(`<h2>تأكيد</h2><p>${esc(msg)}</p><div class="vo-row"><button class="vo-btn danger" data-act="${act}" data-id="${esc(id || '')}" data-ok="1">نعم، متأكد</button><button class="vo-btn ghost" data-act="close">إلغاء</button></div>`);
}

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500); }

// ---- 3D wiring
function renderNav() {
  const nav = $('#nav');
  const items = [['all', 'نظرة عامة', 'all'], ['reception', 'الاستقبال', 'reception'], ...st().depts.map((d) => [d.id, d.name, 'dept']), ['meeting', 'الاجتماعات', 'meeting'], ['board', 'لوحة المهام', 'board']];
  nav.innerHTML = items.map(([id, l, k]) => `<button data-act="nav" data-k="${k}" data-id="${id}">${esc(l)}</button>`).join('');
}
function renderIntro() {
  const it = $('#intro');
  if (ui.mode !== '3d' || ui.entered || webglFailed) { it.innerHTML = ''; it.style.display = 'none'; return; }
  it.style.display = '';
  it.innerHTML = `<div><h1>${esc(st().settings.company)}</h1><p>${esc(st().settings.tagline)}</p><button class="vo-btn big" data-act="enter">ادخل المكتب</button></div>`;
}
function ensureOffice() {
  if (ui.mode !== '3d' || office || webglFailed) return;
  office = createOffice($('#view3d'), { onPick: (h) => {
    if (h.type === 'person') personCard(h.id);
    else if (h.type === 'dept') deptCard(h.id);
    else if (h.type === 'board') { ui.tab = 'tasks'; renderPanel(); office.focus('board'); scrollPanel(); }
    else infoCard(h.type);
  } });
  if (!office) { webglFailed = true; ui.mode = '2d'; toast('المتصفح لا يدعم WebGL. تم التحويل لعرض القائمة 2D.'); return; }
  office.update(st());
}
const scrollPanel = () => { if (window.innerWidth < 820) $('#panel').scrollIntoView({ behavior: 'smooth' }); };

function renderMode() {
  const root = $('#vo'); root.dataset.mode = ui.mode;
  ensureOffice(); renderIntro(); renderNav();
  if (office) { office.resize(); }
}
function renderAll() { applyTheme(); renderTop(); renderBanner(); renderPanel(); renderMode(); if (office) office.update(st()); }

S.subscribe(() => { renderAll(); });

// ---- events
document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act, id = a.dataset.id;
  if (act === 'close-ov') { if (e.target === a) closeModal(); return; }
  if (['status', 'avail', 'f-person', 'f-project'].includes(act)) return; // handled on change
  switch (act) {
    case 'close': closeModal(); break;
    case 'tab': ui.tab = a.dataset.v; if (a.dataset.close) closeModal(); renderPanel(); break;
    case 'mode': ui.mode = a.dataset.v; renderMode(); renderTop(); if (ui.mode === '3d' && office) setTimeout(() => office.resize(), 50); break;
    case 'enter': ui.entered = true; renderIntro(); office && office.focus('all'); break;
    case 'nav': if (!office) break; ui.entered = true; renderIntro(); office.focus(a.dataset.k === 'all' ? 'all' : a.dataset.k, id); break;
    case 'person': closeModal(); personCard(id); break;
    case 'new-person': personForm('', a.dataset.dept); break;
    case 'edit-person': personForm(id); break;
    case 'del-person': confirmBox('حذف هذا العضو؟', 'do-del-person', id); break;
    case 'do-del-person': { const m = S.deletePerson(id); closeModal(); if (m) toast(m); break; }
    case 'new-dept': deptForm(''); break;
    case 'edit-dept': closeModal(); deptForm(id); break;
    case 'del-dept': { const m = S.deleteDept(id); if (m) toast(m); else closeModal(); break; }
    case 'new-task': closeModal(); taskForm('', a.dataset.owner); break;
    case 'edit-task': closeModal(); taskForm(id); break;
    case 'del-task': confirmBox('حذف هذه المهمة؟', 'do-del-task', id); break;
    case 'do-del-task': S.deleteTask(id); closeModal(); break;
    case 'handoff': handoffForm(id); break;
    case 'new-lead': leadForm(''); break;
    case 'edit-lead': leadForm(id); break;
    case 'del-lead': S.deleteLead(id); closeModal(); break;
    case 'open-viewas': viewAsForm(); break;
    case 'viewas-owner': S.setView({ role: 'owner', personId: '', project: '' }); break;
    case 'remove-demo': confirmBox('حذف كل البيانات التجريبية؟ بياناتك الحقيقية تبقى.', 'do-remove-demo'); break;
    case 'do-remove-demo': S.removeDemo(); closeModal(); toast('تم حذف البيانات التجريبية.'); break;
    case 'reset-demo': confirmBox('استبدال كل البيانات الحالية بالبيانات التجريبية؟', 'do-reset-demo'); break;
    case 'do-reset-demo': S.resetDemo(); closeModal(); break;
    case 'clear-all': confirmBox('مسح كل البيانات (الأقسام والأعضاء والمهام)؟ لا يمكن التراجع إلا من نسخة محفوظة.', 'do-clear-all'); break;
    case 'do-clear-all': S.clearAll(); closeModal(); break;
    case 'export': {
      const url = URL.createObjectURL(new Blob([S.exportJSON()], { type: 'application/json' }));
      const l = document.createElement('a'); l.href = url; l.download = `virtual-office-${S.today()}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); break;
    }
    case 'copy-link': {
      ui.transfer = `${location.origin}${location.pathname}#import=${await S.encodeState()}`; renderPanel();
      try { await navigator.clipboard.writeText(ui.transfer); toast('تم نسخ الرابط.'); } catch { toast('حدّد الرابط في المربع وانسخه يدويًا.'); }
      break;
    }
    default: break;
  }
});
document.addEventListener('change', (e) => {
  const a = e.target.closest('[data-act]'); if (!a) return; const act = a.dataset.act;
  if (act === 'status') { S.setStatus(a.dataset.id, a.value); if (ui.modal) closeModal(); toast(`تم النقل إلى «${statusLabel(a.value)}»`); }
  else if (act === 'avail') { S.upsertPerson({ id: a.dataset.id, avail: a.value }); personCard(a.dataset.id); }
  else if (act === 'f-person') { ui.filter.person = a.value; renderPanel(); }
  else if (act === 'f-project') { ui.filter.project = a.value; renderPanel(); }
  else if (act === 'import') {
    const f = a.files[0]; if (!f) return;
    f.text().then((txt) => { S.replaceAll(S.parseImport(txt)); toast('تم الاستيراد.'); }).catch((er) => toast(er.message));
  }
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
  const d = Object.fromEntries(new FormData(f)); const kind = f.dataset.form;
  if (kind === 'settings') { S.setSettings({ company: d.company.trim() || 'مقرّ افتراضي', tagline: d.tagline.trim(), accent: d.accent, salesEnabled: !!d.sales }); toast('تم حفظ الإعدادات.'); }
  else if (kind === 'person') { if (!d.name.trim()) return toast('الاسم مطلوب.'); const pid = S.upsertPerson({ ...d, id: d.id || undefined, name: d.name.trim() }); closeModal(); toast('تم الحفظ.'); if (office && !d.id) setTimeout(() => office.focus('person', pid), 100); }
  else if (kind === 'dept') { if (!d.name.trim()) return toast('اسم القسم مطلوب.'); S.upsertDept({ ...d, id: d.id || undefined, name: d.name.trim() }); closeModal(); }
  else if (kind === 'task') { if (!d.title.trim() || !d.ownerId) return toast('العنوان والمسؤول مطلوبان.'); S.upsertTask({ ...d, id: d.id || undefined, title: d.title.trim(), needsDecision: !!d.needsDecision }); closeModal(); toast('تم حفظ المهمة.'); }
  else if (kind === 'handoff') { if (!d.toId) return toast('اختر من يستلم.'); S.handoff(d.id, d); closeModal(); toast('تم تسجيل التسليم.'); }
  else if (kind === 'lead') { S.upsertLead({ ...d, id: d.id || undefined }); closeModal(); }
  else if (kind === 'viewas') {
    if (d.role === 'member' && !d.personId) return toast('اختر العضو.');
    if (d.role === 'client' && !d.project) return toast('اختر المشروع.');
    ui.tab = 'today'; S.setView({ role: d.role, personId: d.personId, project: d.project }); closeModal();
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.modal) closeModal(); });

// ---- import from transfer link
async function checkHash() {
  const m = location.hash.match(/^#import=(.+)$/); if (!m) return;
  try {
    const s = await S.decodeState(m[1]);
    history.replaceState(null, '', location.pathname + location.search);
    modal(`<h2>استيراد بيانات من رابط</h2><p>الرابط يحمل نسخة بيانات: ${s.people.length} أعضاء، ${s.tasks.length} مهام. استيرادها يستبدل البيانات الحالية على هذا الجهاز.</p><div class="vo-row"><button class="vo-btn" id="imp-ok">استيراد</button><button class="vo-btn ghost" data-act="close">إلغاء</button></div>`);
    $('#imp-ok').onclick = () => { S.replaceAll(s); closeModal(); toast('تم الاستيراد.'); };
  } catch (er) { history.replaceState(null, '', location.pathname); toast('رابط النقل غير صالح.'); }
}

renderAll(); checkHash();
window.__vo = { S, ui, get office() { return office; } };
