// Eingabe-Sheets: Tag eintragen (Status + Notiz), Verletzungen, Session-Details.
import { openSheet, toast, esc, $, $$ } from './dom.js';
import { CATEGORIES, DAY_STATUS, STATUS_KEYS, BODY_PARTS, SIDES, SEVERITY } from '../lib/sports.js';
import { addDays, dayLabel, fmtDuration, fmtKm, localDay, daysBetween, weekStart } from '../lib/dates.js';
import { exerciseOn, exerciseStats } from '../lib/injuries.js';
import { dotGrid } from './dotgrid.js';
import { setsSummary } from '../lib/strength.js';
import * as db from '../db.js';
import { holdToConfirm, withLoading, shake } from './buttons.js';

const statusDot = k => DAY_STATUS[k].color || 'var(--empty)';

/** Status-Chips; `current` ist vorausgewählt. Gibt einen Getter für die Auswahl zurück. */
function statusPicker(root, current) {
  let sel = current || null;
  root.innerHTML = `<div class="statusgrid">${STATUS_KEYS.map(k => `
    <button type="button" data-s="${k}" aria-pressed="${k === sel}">
      <span class="dot" style="background:${statusDot(k)}"></span><b>${DAY_STATUS[k].label}</b><small>${DAY_STATUS[k].hint}</small>
    </button>`).join('')}</div>`;
  $$('[data-s]', root).forEach(b => b.onclick = () => {
    sel = sel === b.dataset.s ? null : b.dataset.s;
    $$('[data-s]', root).forEach(x => x.setAttribute('aria-pressed', x.dataset.s === sel));
  });
  return () => sel;
}

/** Tag eintragen: Status (optional) + Notiz, dazu Abkürzung zu „Verletzung". */
export function dayEntrySheet(day, current, onDone) {
  openSheet(`${dayLabel(day, true)}`, (el, close) => {
    el.innerHTML = `
      <form>
        <p class="muted small" style="margin-top:0">Warum kein (oder kaum) Sport? Tippe nochmal, um abzuwählen.</p>
        <div class="picker"></div>
        <label class="field" style="margin-top:12px"><span>Notiz (optional)</span><input type="text" name="note" maxlength="300" value="${esc(current?.note || '')}" placeholder="z. B. Hochzeit, nur Liegestütze"></label>
        <button class="btn primary block">Speichern</button>
        <button type="button" class="btn ghost block" data-inj style="margin-top:8px">Verletzung eintragen</button>
        <p class="error small" role="alert"></p>
      </form>`;
    const get = statusPicker($('.picker', el), current?.status);
    const f = $('form', el);
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        await db.setDay(day, get(), f.note.value);
        close(); toast(get() ? `${DAY_STATUS[get()].label} eingetragen` : 'Gespeichert'); onDone?.();
      } catch (err) { $('.error', el).textContent = err.message; }
    };
    $('[data-inj]', el).onclick = () => { close(); injurySheet(null, onDone, day); };
  });
}

export const chips = (name, options, sel) => `<div class="chipset" data-name="${name}">${options.map(([v, l]) =>
  `<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="${String(v) === String(sel)}">${esc(l)}</button>`).join('')}</div>`;
export const bindChips = (root, vals) => $$('.chipset', root).forEach(set => set.onclick = e => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  vals[set.dataset.name] = b.dataset.v;
  $$('[data-v]', set).forEach(x => x.setAttribute('aria-pressed', x === b));
});

const TRENDS = ['besser', 'gleich', 'schlechter', 'abgeheilt'];
const TREND_ICON = { besser: '↗', gleich: '→', schlechter: '↘', abgeheilt: '✓' };

/** „Übungen dagegen“ im Stil der Verläufe: Kennzahlen, Punkte-Raster der letzten 6 Monate, Tag antippen zum Nachtragen. */
function exerciseHistory(root, injury, today, onChange) {
  const end = injury.end_day && injury.end_day < today ? injury.end_day : today;
  let sel = null;
  const draw = () => {
    const st = exerciseStats(injury, today), did = sel && exerciseOn(injury, sel) === true;
    const map = new Map(st.done.map(d => [d, { cats: new Set(['uebungen']) }]));
    const grid = dotGrid(map, { from: addDays(end, -182), to: addDays(weekStart(end), 6), today: end, cats: new Set(['uebungen']), color: '#A3C7AD', selected: sel, min: injury.start_day });
    $('summary', root).textContent = `Übungen dagegen (${st.done.length}×)`;
    $('[data-exbody]', root).innerHTML = `
      ${st.days ? `<div class="pstats" style="margin:8px 0 2px"><div><b>${st.done.length}</b><span>${st.done.length === 1 ? 'Tag' : 'Tage'} gemacht</span></div><div><b>${st.missed}</b><span>ohne</span></div><div><b>${st.pct} %</b><span>seit ${dayLabel(st.first)}</span></div></div>` : ''}
      <div class="dotwrap">${grid.svg}</div>
      ${sel ? `<div class="cdinfo"><span class="main"><div class="t">${dayLabel(sel, true)}</div><div class="m">${did ? 'Übungen gemacht' : 'Keine Übungen eingetragen'}</div></span><button type="button" class="btn ghost" data-extoggle>${did ? 'Entfernen' : 'Nachtragen'}</button></div>`
        : '<p class="muted small" style="margin:6px 0 0">Tag antippen, um Übungen nachzutragen.</p>'}`;
    $('svg.dots', root).onclick = e => {
      const d = e.target.dataset?.day;
      if (!d || d < injury.start_day || d > end) return;
      sel = d; draw();
    };
    const t = $('[data-extoggle]', root);
    if (t) t.onclick = async () => {
      t.disabled = true;
      try { await db.injuryExercises(injury, sel, !did); draw(); onChange(); } catch (e) { t.disabled = false; toast(e.message); }
    };
  };
  draw();
  return draw;
}

/** Neue Verletzung oder bestehende bearbeiten, mit Verlauf und Update. Vergangene Verletzungen: „Schon vorbei“ + „Bis“. */
export function injurySheet(injury, onDone, day = localDay(new Date())) {
  const today = localDay(new Date());
  openSheet(injury ? injuryName(injury) : 'Neue Verletzung', (el, close) => {
    const vals = { body_part: injury?.body_part || null, side: injury?.side || null, severity: String(injury?.severity || 1), past: injury?.end_day ? '1' : '0' };
    let trend = null;
    const ups = (injury?.injury_updates || []).filter(u => u.trend).sort((x, y) => y.day.localeCompare(x.day));
    const active = injury && !injury.end_day;
    el.innerHTML = `
      ${active ? `<section class="inj-up">
        <h3>Update für ${dayLabel(today)}</h3>
        <button type="button" class="btn ghost block exbtn" data-exnow></button>
        <div class="trend">${TRENDS.map(t => `<button type="button" data-t="${t}" aria-pressed="false">${TREND_ICON[t]} ${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
        <div class="row" style="margin-top:8px"><input type="text" name="upnote" maxlength="300" placeholder="Wie fühlt es sich an? (optional)" style="flex:1;min-width:0"><button type="button" class="btn primary" data-up>Eintragen</button></div>
      </section>` : ''}
      ${ups.length ? `<details class="inj-log" ${active ? 'open' : ''}><summary>Verlauf (${ups.length} ${ups.length === 1 ? 'Update' : 'Updates'})</summary><ul class="list">${ups.map(u => `<li><span class="main"><div class="t">${TREND_ICON[u.trend] || ''} ${esc(u.trend)}${u.severity ? ` · ${SEVERITY[u.severity]}` : ''}${u.exercises ? ' · Übungen ✓' : ''}</div><div class="m">${dayLabel(u.day)}${u.note ? ' · ' + esc(u.note) : ''}</div></span></li>`).join('')}</ul></details>` : ''}
      ${active || (injury && exerciseStats(injury, today).days) ? '<details class="inj-log" data-exlog><summary></summary><div data-exbody></div></details>' : ''}
      <form>
        <div class="field"><span class="muted small">Wo?</span>${chips('body_part', BODY_PARTS.map(p => [p, p]), vals.body_part)}</div>
        <div class="field"><span class="muted small">Seite</span>${chips('side', Object.entries(SIDES), vals.side)}</div>
        <div class="field"><span class="muted small">Wie schlimm?</span>${chips('severity', Object.entries(SEVERITY), vals.severity)}</div>
        <div class="field"><span class="muted small">Status</span>${chips('past', [['0', 'Noch aktiv'], ['1', 'Schon vorbei']], vals.past)}</div>
        <div class="row">
          <label class="field" style="flex:1"><span>Seit</span><input type="date" name="start" value="${injury?.start_day || day}" max="${today}" required></label>
          <label class="field" style="flex:1" data-endf ${vals.past === '1' ? '' : 'hidden'}><span>Bis</span><input type="date" name="end" value="${injury?.end_day || ''}" max="${today}"></label>
        </div>
        <label class="field"><span>Notiz</span><input type="text" name="note" maxlength="300" value="${esc(injury?.note || '')}" placeholder="z. B. zieht beim Antritt"></label>
        <button class="btn primary block" data-save>Speichern</button>
        ${injury ? `<div class="row" style="margin-top:8px">${injury.end_day ? '<button type="button" class="btn ghost" data-reopen>Wieder aktiv</button>' : ''}<button type="button" class="btn danger" data-del>Löschen</button></div>` : ''}
        <p class="error small" role="alert"></p>
      </form>`;
    bindChips(el, vals);
    const f = $('form', el);
    $('.chipset[data-name="past"]', el).addEventListener('click', () => {
      $('[data-endf]', el).hidden = vals.past !== '1';
      if (vals.past === '1' && !f.end.value) f.end.value = today;
    });
    const err = m => { $('form .error', el).textContent = m; };
    f.onsubmit = async e => {
      e.preventDefault();
      if (!vals.body_part) return err('Bitte eine Körperstelle wählen.');
      const end = vals.past === '1' ? (f.end.value || today) : null;
      if (end && end < f.start.value) return err('„Bis“ liegt vor „Seit“.');
      const data = { body_part: vals.body_part, side: vals.side, severity: +vals.severity, start_day: f.start.value, end_day: end, note: f.note.value.trim() || null };
      try {
        await withLoading($('[data-save]', f), () => injury ? db.updateInjury(injury.id, data) : db.addInjury(data));
        close(); toast(end ? 'Vergangene Verletzung gespeichert' : 'Verletzung gespeichert'); onDone?.();
      } catch (er) { err(er.message); }
    };
    const now = $('[data-exnow]', el), log = $('[data-exlog]', el);
    const markNow = () => {
      if (!now) return;
      const did = exerciseOn(injury, today) === true;
      now.setAttribute('aria-pressed', did);
      now.textContent = did ? '✓ Übungen heute gemacht' : 'Übungen heute gemacht?';
    };
    const redraw = log && exerciseHistory(log, injury, today, () => { markNow(); onDone?.(); });
    markNow();
    if (now) now.onclick = async () => {
      now.disabled = true;
      try { await db.injuryExercises(injury, today, exerciseOn(injury, today) !== true); markNow(); redraw(); onDone?.(); }
      catch (e) { toast(e.message); }
      now.disabled = false;
    };
    if (active) {
      const tb = $$('[data-t]', el);
      tb.forEach(b => b.onclick = () => { trend = b.dataset.t; tb.forEach(x => x.setAttribute('aria-pressed', x === b)); });
      $('[data-up]', el).onclick = async e => {
        if (!trend) { shake($('.trend', el)); return; }
        const sev = trend === 'besser' ? Math.max(1, injury.severity - 1) : trend === 'schlechter' ? Math.min(3, injury.severity + 1) : null;
        const t = trend;
        await withLoading(e.currentTarget, () => db.injuryCheckin(injury, today, t, sev, $('[name=upnote]', el).value.trim() || null));
        close(); toast(t === 'abgeheilt' ? 'Abgeheilt 💪' : 'Update notiert'); onDone?.();
      };
    }
    const reo = $('[data-reopen]', el);
    if (reo) reo.onclick = async () => { await db.updateInjury(injury.id, { end_day: null }); close(); toast('Wieder aktiv'); onDone?.(); };
    const idel = $('[data-del]', el);
    if (idel) holdToConfirm(idel, async () => { await db.deleteInjury(injury.id); close(); toast('Gelöscht'); onDone?.(); });
  });
}

export const injuryName = i => `${i.body_part}${i.side ? ' ' + i.side : ''}`;
export function injuryLine(i, today = localDay(new Date())) {
  const days = daysBetween(i.start_day, i.end_day || today) + 1;
  const last = (i.injury_updates || []).filter(u => u.trend).sort((a, b) => b.day.localeCompare(a.day))[0];
  return `<li><button class="link" data-injury="${esc(i.id)}">
    <span class="bar" style="background:${i.end_day ? 'var(--line)' : ['', '#E8C35A', '#E0975F', '#D9605F'][i.severity]}"></span>
    <span class="main"><div class="t">${esc(injuryName(i))}</div>
      <div class="m">${i.end_day ? `abgeheilt, ${days} Tage` : `seit ${dayLabel(i.start_day)} · Tag ${days} · ${SEVERITY[i.severity]}`}${last && !i.end_day ? ` · ${dayLabel(last.day)} ${last.trend}${last.note ? ': ' + esc(last.note) : ''}` : ''}${i.note ? ' · ' + esc(i.note) : ''}</div></span>
    <span class="r small">${i.end_day ? '✓' : '›'}</span></button></li>`;
}

const SRC = { strava: 'Strava', garmin: 'Garmin', whoop: 'WHOOP', manual: 'Manuell', rolle: 'Rolle', sheet: 'Sheet' };
export const srcTags = s => (s.sources || []).map(x => `<span class="src">${SRC[x] || x}</span>`).join('');

export function sessionLine(s) {
  const c = CATEGORIES[s.category];
  const time = new Date(s.start_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const right = s.distance_m ? `${fmtKm(s.distance_m)} km` : fmtDuration(s.duration_s);
  return `<li><button class="link" data-session="${esc(s.id)}">
    <span class="bar" style="background:${c.color}"></span>
    <span class="main"><div class="t">${esc(s.title || c.label)}</div>
      <div class="m">${dayLabel(s.day)}, ${time} · ${fmtDuration(s.duration_s)}${s.hr_avg ? ` · ${s.hr_avg} bpm` : ''}${srcTags(s)}</div></span>
    <span class="r">${right}</span></button></li>`;
}

const actValues = a => [
  a.distance_m ? `${fmtKm(a.distance_m)} km` : null,
  fmtDuration(a.moving_s || a.duration_s),
  a.hr_avg ? `${a.hr_avg} bpm` : null,
  a.strain ? `Strain ${String(a.strain).replace('.', ',')}` : null
].filter(Boolean).join(' · ');

/** Detail einer Einheit mit allen Quellen. `sameDay`: andere Einheiten des Tages (zum Zusammenführen). */
export function sessionSheet(s, onDone, sameDay = []) {
  const c = CATEGORIES[s.category];
  const others = sameDay.filter(o => o.id !== s.id);
  const acts = s.activities || [];
  openSheet(s.title || c.label, (el, close) => {
    const kv = [
      ['Sportart', c.label + (s.subtype ? ` (${s.subtype})` : '')],
      ['Datum', dayLabel(s.day, true)],
      ['Uhrzeit', `${new Date(s.start_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}–${new Date(s.end_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`],
      ['Dauer', fmtDuration(s.duration_s)],
      s.distance_m ? ['Distanz', `${fmtKm(s.distance_m)} km`] : null,
      s.hr_avg ? ['Puls Ø / max', `${s.hr_avg}${s.hr_max ? ' / ' + s.hr_max : ''} bpm`] : null,
      s.strain ? ['Strain', String(s.strain).replace('.', ',')] : null,
      s.calories ? ['Kalorien', `${s.calories} kcal`] : null
    ].filter(Boolean);
    const canSplit = acts.length > 1;
    el.innerHTML = `
      <ul class="list">${kv.map(([k, v]) => `<li><span class="main muted">${k}</span><span class="r">${esc(v)}</span></li>`).join('')}</ul>
      ${s.category === 'kraft' ? '<div data-sets></div>' : ''}
      <h3 class="muted small" style="margin:16px 0 4px">Quellen</h3>
      ${acts.length ? `<ul class="list small">${acts.map(a => `<li><span class="main"><div class="t">${esc(SRC[a.source] || a.source)}${a.name ? ': ' + esc(a.name) : a.sport_type ? ': ' + esc(a.sport_type) : ''}</div>
        <div class="m">${new Date(a.start_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${esc(actValues(a))}</div></span>
        ${canSplit ? `<button class="btn ghost" data-split="${esc(a.id)}">Abtrennen</button>` : ''}</li>`).join('')}</ul>` : `<p>${srcTags(s) || '<span class="muted">–</span>'}</p>`}
      ${others.length ? `<h3 class="muted small" style="margin:16px 0 4px">Zusammenführen mit</h3>
        <ul class="list small">${others.map(o => `<li><span class="main"><div class="t">${esc(o.title || CATEGORIES[o.category].label)}</div>
          <div class="m">${new Date(o.start_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${fmtDuration(o.duration_s)}${srcTags(o)}</div></span>
          <button class="btn ghost" data-join="${esc(o.id)}">Zusammenführen</button></li>`).join('')}</ul>` : ''}
      ${s.merge_locked ? `<p class="small muted" style="margin-top:12px">Manuell bearbeitet, der automatische Abgleich lässt diese Einheit in Ruhe.</p>
        <button class="btn ghost block" data-unlock>Wieder automatisch zusammenführen</button>` : ''}
      ${(s.sources || []).length && (s.sources || []).every(x => x === 'manual') ? '<button class="btn danger block" data-del style="margin-top:10px">Eintrag löschen</button>' : ''}
      <p class="error small"></p>`;
    const run = (btn, fn, msg) => async () => {
      try { await withLoading(btn, fn); close(); toast(msg); onDone?.(); }
      catch (e) { $('.error', el).textContent = e.message; }
    };
    $$('[data-split]', el).forEach(b => b.onclick = run(b, () => db.splitSession(s, b.dataset.split), 'Getrennt'));
    $$('[data-join]', el).forEach(b => b.onclick = run(b, () => db.joinSessions(s, [others.find(o => String(o.id) === b.dataset.join)]), 'Zusammengeführt'));
    const un = $('[data-unlock]', el);
    if (un) un.onclick = run(un, () => db.unlockSession(s.id), 'Wird beim nächsten Abgleich neu zusammengeführt');
    const del = $('[data-del]', el);
    if (del) holdToConfirm(del, run(del, () => db.deleteSession(s.id), 'Gelöscht'));
    const setsBox = $('[data-sets]', el);
    if (setsBox) Promise.all([db.setsForSession(s), db.exercises()]).then(([sets, exs]) => {
      if (!sets.length) { setsBox.innerHTML = ''; return; }
      const name = id => exs.find(e => e.id === id)?.name || '?';
      const byEx = new Map();
      sets.forEach(x => { if (!byEx.has(x.exercise_id)) byEx.set(x.exercise_id, []); byEx.get(x.exercise_id).push(x); });
      const logger = acts.find(a => a.subtype === 'logger');
      setsBox.innerHTML = `<h3 class="muted small" style="margin:16px 0 4px">Übungen</h3>
        <ul class="list small">${[...byEx].map(([id, l]) => `<li><span class="main">${esc(name(id))}</span><span class="r">${esc(setsSummary(l))}</span></li>`).join('')}</ul>
        ${logger || db.state.mode === 'demo' ? '<button class="btn ghost" data-delw style="margin-top:6px">Training löschen</button>' : ''}`;
      const dw = $('[data-delw]', setsBox);
      if (dw) dw.onclick = run(dw, () => db.deleteWorkout(logger ? logger.id : s.id, s.day), 'Training gelöscht');
    }).catch(() => {});
  });
}
