// Wochenplan: feste Fußballtermine (Priorität 1) + flexible Einheiten, Plan vs. Ist, Regel-Hinweise, „Woche neu planen".
import { esc, $, $$, toast, openSheet } from '../ui/dom.js';
import { chips, bindChips } from '../ui/forms.js';
import { CATEGORIES } from '../lib/sports.js';
import { addDays, dayLabel, localDay, parseDay, weekday, weekStart } from '../lib/dates.js';
import { buildWeek, replacementFor, INTENSITY } from '../lib/plan.js';
import * as db from '../db.js';
import { holdToConfirm, withLoading } from '../ui/buttons.js';

let from = null;
const WD = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const short = d => { const x = parseDay(d); return `${x.getUTCDate()}.${x.getUTCMonth() + 1}.`; };
const PLAN_CATS = ['laufen', 'kraft', 'rad', 'schwimmen', 'sonstiges'];
const WATCH_CATS = ['laufen', 'rad', 'schwimmen'];

/** Vorlage für den Coach: geplante Einheit als strukturiertes Workout auf die Garmin-Uhr */
export function watchPrompt(it) {
  const what = [it.title, it.intensity, it.details].filter(Boolean).join(', ');
  return `Leg mir für ${dayLabel(it.day, true)} (${it.day}) ein Workout auf die Uhr: ${what}.`;
}

/** Woche laden (auch für „Heute geplant") */
export async function loadWeek(start) {
  const to = addDays(start, 6);
  const [{ recurring, planned }, sessions] = await Promise.all([db.planData(start, to), db.sessions(start, to)]);
  return buildWeek({ from: start, recurring, planned, sessions });
}

/** Eine Zeile eines geplanten Termins */
export function itemLine(it) {
  const off = it.status === 'abgesagt' || it.status === 'verschoben';
  const meta = [it.start_time, it.kind === 'fixed' ? (it.virtual ? 'jede Woche' : 'fest') : null, it.intensity, it.details].filter(Boolean).join(' · ');
  return `<li><button class="link" data-item="${esc(it.key)}">
    <span class="bar" style="background:${CATEGORIES[it.category]?.color || 'var(--line)'}${off ? ';opacity:.35' : ''}"></span>
    <span class="main"><div class="t"${off ? ' style="text-decoration:line-through;color:var(--muted)"' : ''}>${esc(it.title)}</div>${meta ? `<div class="m">${esc(meta)}</div>` : ''}</span>
    <span class="r small">${it.done ? '<span style="color:var(--accent)">✓</span>' : off ? `<span class="badge">${it.status}</span>` : ''}</span></button></li>`;
}

export async function render(el, rerender) {
  const today = localDay(new Date());
  from ||= weekStart(today);
  const days = await loadWeek(from);
  const items = days.flatMap(d => d.items);
  const open = items.filter(i => i.status === 'geplant');
  const done = open.filter(i => i.done).length;

  el.innerHTML = `
    <section class="card">
      <div class="row" style="justify-content:space-between">
        <button class="btn ghost" data-a="prev" aria-label="Vorige Woche">‹</button>
        <div style="text-align:center"><b>${short(from)} – ${short(addDays(from, 6))}</b><div class="muted small">${open.length ? `${done} von ${open.length} erledigt` : 'Noch nichts geplant'}</div>${open.length ? `<div class="wkprog" role="progressbar" aria-valuemin="0" aria-valuemax="${open.length}" aria-valuenow="${done}"><i style="--p:${Math.round(done / open.length * 100)}%"></i></div>` : ''}</div>
        <button class="btn ghost" data-a="next" aria-label="Nächste Woche">›</button>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" data-a="ai" style="flex:1">Woche neu planen</button>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="btn ghost" data-a="fixed" style="flex:1">+ Fußball</button>
        <button class="btn ghost" data-a="flex" style="flex:1">+ Einheit</button>
      </div>
      ${from !== weekStart(today) ? '<p class="small" style="text-align:center;margin:10px 0 0"><button class="link" data-a="now" style="background:none;border:0;color:var(--accent-2)">Zur aktuellen Woche</button></p>' : ''}
    </section>
    <section class="card" data-watch hidden></section>
    ${days.map(d => `
      <section class="card pday${d.day === today ? ' is-today' : d.day < today ? ' is-past' : ''}">
        <div class="row" style="justify-content:space-between"><h2 style="margin:0">${WD[weekday(d.day)]}<span class="muted small" style="font-weight:400"> ${short(d.day)}</span></h2>
          <button class="btn ghost" data-add="${d.day}" style="padding:6px 12px" aria-label="Einheit am ${WD[weekday(d.day)]} planen">+</button></div>
        ${d.warnings.map(w => `<p class="small" style="color:var(--warn);margin:6px 0 0">⚠ ${esc(w)}</p>`).join('')}
        ${d.items.length ? `<ul class="list">${d.items.map(itemLine).join('')}</ul>` : `<p class="muted small" style="margin:8px 0 0">${d.day < today ? (d.extra.length ? '' : 'Nichts geplant') : 'Frei'}</p>`}
        ${d.extra.length ? `<p class="muted small" style="margin:6px 0 0">Zusätzlich gemacht: ${esc(d.extra.map(s => s.title || CATEGORIES[s.category].label).join(', '))} ✓</p>` : ''}
      </section>`).join('')}`;

  const reload = () => rerender();
  const act = {
    prev: () => { from = addDays(from, -7); reload(); },
    next: () => { from = addDays(from, 7); reload(); },
    now: () => { from = weekStart(today); reload(); },
    fixed: () => fixedSheet(from < today && addDays(from, 6) >= today ? today : from, reload),
    flex: () => flexSheet(null, from < today && addDays(from, 6) >= today ? today : from, reload),
    ai: () => aiSheet(from, days, reload)
  };
  $$('[data-a]', el).forEach(b => b.onclick = act[b.dataset.a]);
  $$('[data-add]', el).forEach(b => b.onclick = () => flexSheet(null, b.dataset.add, reload));
  $$('[data-item]', el).forEach(b => b.onclick = () => itemSheet(items.find(i => i.key === b.dataset.item), reload));
  watchCard($('[data-watch]', el), from, reload);
}

/** Workouts, die über Intervals.icu auf der Uhr liegen (nur wenn eingerichtet) */
async function watchCard(box, start, reload) {
  if (!box || db.state.mode === 'demo') return;
  let list;
  try { list = await db.watchWorkouts(start, addDays(start, 6)); } catch { return; }
  box.hidden = false;
  box.innerHTML = `<h2>Auf der Uhr</h2>
    ${list.length ? `<ul class="list">${list.map(w => `<li><span class="main"><div class="t">${esc(w.name || 'Workout')}</div>
      <div class="m">${dayLabel(w.tag)}${w.dauer_min ? ` · ${w.dauer_min} min` : ''}${w.km ? ` · ${String(w.km).replace('.', ',')} km` : ''}</div>
      ${w.beschreibung ? `<details><summary class="small muted">Schritte</summary><pre class="small" style="white-space:pre-wrap;margin:4px 0 0">${esc(w.beschreibung)}</pre></details>` : ''}</span>
      <button class="btn ghost" data-wdel="${esc(String(w.id))}" aria-label="Workout löschen">✕</button></li>`).join('')}</ul>`
    : '<p class="muted small">Diese Woche keine Workouts auf der Uhr. Tipp auf eine geplante Einheit und dann „Als Workout auf die Uhr", oder frag den Coach.</p>'}`;
  $$('[data-wdel]', box).forEach(b => b.onclick = async () => {
    try { await withLoading(b, () => db.deleteWatchWorkout(b.dataset.wdel)); toast('Workout gelöscht'); reload(); } catch (e) { toast(e.message); }
  });
}

/** Aktionen für einen geplanten Termin */
export function itemSheet(it, onDone) {
  openSheet(it.title, (el, close) => {
    const off = it.status === 'abgesagt' || it.status === 'verschoben';
    const done = async (fn, msg) => { try { await fn(); close(); if (msg) toast(msg); onDone?.(); } catch (e) { $('.error', el).textContent = e.message; } };
    el.innerHTML = `
      <p class="muted small" style="margin-top:0">${dayLabel(it.day, true)}${it.start_time ? `, ${it.start_time} Uhr` : ''}${it.virtual ? ' · wöchentlicher Termin' : ''}${it.done ? ' · erledigt ✓' : ''}</p>
      ${it.details ? `<p class="small">${esc(it.details)}</p>` : ''}
      ${off ? `<button class="btn primary block" data-x="restore">Wieder einplanen</button>` : `
        <label class="field"><span>Verschieben auf</span><input type="date" name="day" value="${it.day}"></label>
        <button class="btn ghost block" data-x="move">Verschieben</button>
        <button class="btn ghost block" data-x="cancel" style="margin-top:8px">${it.category === 'fussball' ? 'Fällt aus' : 'Absagen'}</button>`}
      ${!off && WATCH_CATS.includes(it.category) && it.day >= localDay(new Date()) ? '<button class="btn ghost block" data-x="watch" style="margin-top:8px">⌚ Als Workout auf die Uhr</button>' : ''}
      ${!it.virtual && it.kind === 'flexible' && !off ? '<button class="btn ghost block" data-x="edit" style="margin-top:8px">Bearbeiten</button>' : ''}
      ${it.virtual ? '<button class="btn danger block" data-x="end" style="margin-top:8px">Serie ab hier beenden</button>' : ''}
      ${!it.virtual && !it.recurring_event_id ? '<button class="btn danger block" data-x="del" style="margin-top:8px">Löschen</button>' : ''}
      <p class="error small" role="alert"></p>`;
    const base = { day: it.day, category: it.category, kind: it.kind, title: it.title, start_time: it.start_time, intensity: it.intensity || null, details: it.details || null };
    const x = {
      restore: () => done(() => it.recurring_event_id ? db.deletePlanned(it.id) : db.updatePlanned(it.id, { status: 'geplant' }), 'Wieder eingeplant'),
      move: () => {
        const day = $('[name=day]', el).value;
        if (!day || day === it.day) return;
        return done(async () => {
          if (it.virtual) {
            await db.addPlanned([{ ...base, recurring_event_id: it.recurring_event_id, status: 'verschoben' }, { ...base, day }]);
          } else if (it.recurring_event_id) {
            await db.updatePlanned(it.id, { status: 'verschoben' }); await db.addPlanned({ ...base, day });
          } else await db.updatePlanned(it.id, { day });
        }, `Auf ${dayLabel(day)} verschoben`);
      },
      cancel: () => done(async () => {
        if (it.virtual) await db.addPlanned({ ...base, recurring_event_id: it.recurring_event_id, status: 'abgesagt' });
        else await db.updatePlanned(it.id, { status: 'abgesagt' });
        if (it.category === 'fussball' && it.day >= localDay(new Date())) setTimeout(() => offerReplacement(it, onDone), 50);
      }, it.category === 'fussball' ? null : 'Abgesagt'),
      edit: () => { close(); flexSheet(it, it.day, onDone); },
      watch: () => { close(); location.hash = '#/coach?f=' + encodeURIComponent(watchPrompt(it)); },
      end: () => done(() => db.endRecurring(it.recurring_event_id, addDays(it.day, -1)), 'Serie beendet'),
      del: () => done(() => db.deletePlanned(it.id), 'Gelöscht')
    };
    $$('[data-x]', el).forEach(b => {
      if (b.dataset.x === 'del' || b.dataset.x === 'end') holdToConfirm(b, x[b.dataset.x]);
      else b.onclick = x[b.dataset.x];
    });
  });
}

function offerReplacement(it, onDone) {
  const r = replacementFor(it);
  openSheet('Fußball fällt aus', (el, close) => {
    el.innerHTML = `<p style="margin-top:0">Abgesagt. Willst du stattdessen etwas machen?</p>
      <ul class="list"><li><span class="bar" style="background:${CATEGORIES[r.category].color}"></span><span class="main"><div class="t">${esc(r.title)}</div><div class="m">${esc(`${r.intensity} · ${r.details}`)}</div></span></li></ul>
      <button class="btn primary block" data-y>Ersatz einplanen</button>
      <button class="btn ghost block" data-n style="margin-top:8px">Nein, frei</button>`;
    $('[data-y]', el).onclick = async () => { await db.addPlanned({ day: it.day, ...r }); close(); toast('Ersatz eingeplant'); onDone?.(); };
    $('[data-n]', el).onclick = () => { close(); onDone?.(); };
  });
}

/** Fußballtermin: einmalig oder jede Woche */
function fixedSheet(day, onDone) {
  openSheet('Fußballtermin', (el, close) => {
    const vals = { kind: 'training', repeat: 'weekly' };
    el.innerHTML = `<form>
      <div class="field"><span class="muted small">Art</span>${chips('kind', [['training', 'Training'], ['spiel', 'Spiel']], vals.kind)}</div>
      <div class="field"><span class="muted small">Wiederholung</span>${chips('repeat', [['weekly', 'Jede Woche'], ['once', 'Einmalig']], vals.repeat)}</div>
      <label class="field"><span>Tag (bei „jede Woche" der erste)</span><input type="date" name="day" value="${day}" required></label>
      <label class="field"><span>Uhrzeit</span><input type="time" name="time" value="19:00" required></label>
      <label class="field"><span>Titel (optional)</span><input type="text" name="title" maxlength="80" placeholder="z. B. Spiel gegen …"></label>
      <button class="btn primary block">Speichern</button>
      <p class="error small" role="alert"></p></form>`;
    bindChips(el, vals);
    const f = $('form', el);
    f.onsubmit = async e => {
      e.preventDefault();
      const title = f.title.value.trim() || (vals.kind === 'spiel' ? 'Fußball-Spiel' : 'Fußball-Training');
      try {
        if (vals.repeat === 'weekly') {
          await db.addRecurring({ category: 'fussball', kind: vals.kind, title, weekday: weekday(f.day.value), start_time: f.time.value, duration_min: vals.kind === 'spiel' ? 120 : 90, valid_from: f.day.value });
        } else {
          await db.addPlanned({ day: f.day.value, category: 'fussball', kind: 'fixed', title, start_time: f.time.value, intensity: vals.kind === 'spiel' ? 'hart' : 'mittel' });
        }
        close(); toast('Termin gespeichert'); onDone?.();
      } catch (err) { $('.error', el).textContent = err.message; }
    };
  });
}

/** Flexible Einheit anlegen oder bearbeiten */
function flexSheet(it, day, onDone) {
  openSheet(it ? 'Einheit bearbeiten' : 'Einheit planen', (el, close) => {
    const vals = { category: it?.category || 'laufen', intensity: it?.intensity || 'locker' };
    el.innerHTML = `<form>
      <div class="field"><span class="muted small">Sportart</span>${chips('category', PLAN_CATS.map(c => [c, CATEGORIES[c].label]), vals.category)}</div>
      <label class="field"><span>Was?</span><input type="text" name="title" maxlength="80" value="${esc(it?.title || '')}" placeholder="z. B. Lauf - Zone 2, Kraft Oberkörper" required></label>
      <div class="field"><span class="muted small">Intensität</span>${chips('intensity', Object.entries(INTENSITY), vals.intensity)}</div>
      <label class="field"><span>Tag</span><input type="date" name="day" value="${it?.day || day}" required></label>
      <label class="field"><span>Details (optional)</span><input type="text" name="details" maxlength="200" value="${esc(it?.details || '')}" placeholder="z. B. 50 min, 6×800 m"></label>
      <button class="btn primary block">Speichern</button>
      <p class="error small" role="alert"></p></form>`;
    bindChips(el, vals);
    const f = $('form', el);
    f.onsubmit = async e => {
      e.preventDefault();
      const row = { day: f.day.value, category: vals.category, title: f.title.value.trim(), intensity: vals.intensity, details: f.details.value.trim() || null };
      try {
        if (it) await db.updatePlanned(it.id, row); else await db.addPlanned(row);
        close(); toast('Gespeichert'); onDone?.();
      } catch (err) { $('.error', el).textContent = err.message; }
    };
  });
}

/** „Woche neu planen": Claude schlägt vor, ich wähle aus */
function aiSheet(start, days, onDone) {
  openSheet('Woche neu planen', (el, close) => {
    const replaceable = days.flatMap(d => d.items).filter(i => i.kind === 'flexible' && !i.done && i.status === 'geplant' && i.day >= localDay(new Date()));
    el.innerHTML = `
      <p class="muted small" style="margin-top:0">Claude plant um deine Fußballtermine herum, mit Blick auf die letzten 14 Tage, Recovery und Verletzungen.</p>
      <label class="field"><span>Wünsche (optional)</span><input type="text" name="wishes" maxlength="300" placeholder="z. B. Mi keine Zeit, 2× Kraft, langer Lauf am So"></label>
      <button class="btn primary block" data-go>Vorschlag holen</button>
      <div class="out"></div>
      <p class="error small" role="alert"></p>`;
    $('[data-go]', el).onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Claude plant …';
      $('.error', el).textContent = '';
      try {
        const res = await db.proposeWeek(start, $('[name=wishes]', el).value.trim());
        const list = (res.einheiten || []).filter(u => u.tag >= start && u.tag <= addDays(start, 6) && u.tag >= localDay(new Date())).sort((a, b) => a.tag.localeCompare(b.tag));
        $('.out', el).innerHTML = `
          ${res.begruendung ? `<p class="small">${esc(res.begruendung)}</p>` : ''}
          <ul class="list">${list.map((u, i) => `<li><label class="row" style="flex:1;gap:12px;flex-wrap:nowrap">
            <input type="checkbox" data-i="${i}" checked>
            <span class="bar" style="background:${CATEGORIES[u.sportart]?.color || 'var(--line)'}"></span>
            <span class="main"><div class="t">${WD[weekday(u.tag)].slice(0, 2)} · ${esc(u.titel)}</div><div class="m">${esc([u.intensitaet, u.details].filter(Boolean).join(' · '))}</div></span></label></li>`).join('')}</ul>
          ${replaceable.length ? `<label class="row small" style="margin:10px 0"><input type="checkbox" name="replace" checked> Bisher geplante flexible Einheiten (${replaceable.length}) ersetzen</label>` : ''}
          <button class="btn primary block" data-take>Übernehmen</button>`;
        btn.textContent = 'Neuer Vorschlag'; btn.className = 'btn ghost block'; btn.disabled = false;
        $('[data-take]', el).onclick = async () => {
          try {
            const chosen = list.filter((_, i) => $(`[data-i="${i}"]`, el).checked);
            if ($('[name=replace]', el)?.checked) for (const r of replaceable) await db.deletePlanned(r.id);
            await db.addPlanned(chosen.map(u => ({ day: u.tag, category: u.sportart, title: u.titel, intensity: u.intensitaet, details: u.details || null })));
            close(); toast(`${chosen.length} Einheiten eingeplant`); onDone?.();
          } catch (err) { $('.error', el).textContent = err.message; }
        };
      } catch (err) { $('.error', el).textContent = err.message; btn.disabled = false; btn.textContent = 'Vorschlag holen'; }
    };
  });
}
