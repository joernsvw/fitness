// Eingabe-Sheets: Einheit eintragen, Tagesstatus, Journal, Session-Details.
import { openSheet, toast, esc, $, $$ } from './dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS } from '../lib/sports.js';
import { dayLabel, fmtDuration, fmtKm } from '../lib/dates.js';
import * as db from '../db.js';

const catOptions = sel => CATEGORY_KEYS.map(c => `<option value="${c}"${c === sel ? ' selected' : ''}>${CATEGORIES[c].label}</option>`).join('');

export function manualEntrySheet(day, onDone, category = 'laufen') {
  openSheet('Einheit eintragen', (el, close) => {
    el.innerHTML = `
      <form>
        <div class="grid2">
          <label class="field"><span>Datum</span><input type="date" name="day" value="${day}" required></label>
          <label class="field"><span>Uhrzeit</span><input type="time" name="time" value="12:00"></label>
        </div>
        <label class="field"><span>Sportart</span><select name="category">${catOptions(category)}</select></label>
        <div class="grid2">
          <label class="field"><span>Dauer (min)</span><input type="number" name="minutes" min="1" max="1440" inputmode="numeric" required></label>
          <label class="field km"><span>Distanz (km)</span><input type="number" name="km" min="0" step="0.01" inputmode="decimal"></label>
        </div>
        <label class="field"><span>Titel (optional)</span><input type="text" name="title" maxlength="120" placeholder="z. B. Z2, Training, Push"></label>
        <p class="small muted">Strava und WHOOP kommen später automatisch. Doppelte Einheiten führt die App zusammen.</p>
        <button class="btn primary block">Speichern</button>
        <p class="error small" role="alert"></p>
      </form>`;
    const f = $('form', el);
    const toggleKm = () => { $('.km', el).hidden = f.category.value === 'kraft'; };
    f.category.onchange = toggleKm; toggleKm();
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        await db.addManual({ day: f.day.value, time: f.time.value || '12:00', category: f.category.value, minutes: +f.minutes.value, km: f.km.value ? +f.km.value : null, title: f.title.value.trim() });
        close(); toast('Gespeichert'); onDone?.();
      } catch (err) { $('.error', el).textContent = err.message; }
    };
  });
}

export function statusSheet(day, current, onDone) {
  openSheet(`Tagesstatus, ${dayLabel(day)}`, (el, close) => {
    el.innerHTML = `
      <p class="muted small">Für Tage ohne Sport. Zählt als Ruhetag, wird aber getrennt ausgewertet.</p>
      <div class="seg" style="margin-bottom:14px">${Object.entries(DAY_STATUS).map(([k, v]) => `<button data-s="${k}" aria-pressed="${k === current}">${v.label}</button>`).join('')}</div>
      ${current ? '<button class="btn ghost block" data-s="">Status entfernen</button>' : ''}`;
    $$('[data-s]', el).forEach(b => b.onclick = async () => {
      await db.setStatus(day, b.dataset.s || null);
      close(); toast(b.dataset.s ? `${DAY_STATUS[b.dataset.s].label} eingetragen` : 'Status entfernt'); onDone?.();
    });
  });
}

const scale = (name, label) => `<div class="field"><span class="muted small">${label}</span>
  <div class="scale" data-name="${name}">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-v="${n}" aria-pressed="false">${n}</button>`).join('')}</div></div>`;

export function journalSheet(day, onDone) {
  openSheet('Journal', (el, close) => {
    el.innerHTML = `
      <form>
        <label class="field"><span>Datum</span><input type="date" name="day" value="${day}" required></label>
        <label class="field"><span>Wie war der Tag?</span><textarea name="text" placeholder="Training, Körpergefühl, Stress, Essen …"></textarea></label>
        ${scale('mood', 'Stimmung')}${scale('energy', 'Energie')}${scale('sleep_feel', 'Schlafgefühl')}
        <label class="field" style="margin-top:12px"><span>Tags (mit Komma getrennt)</span><input type="text" name="tags" placeholder="krank, Stress, Party"></label>
        <label class="field"><span>Ernährung (optional)</span><input type="text" name="nutrition" placeholder="z. B. viel Eiweiß, wenig getrunken"></label>
        <button class="btn primary block">Speichern</button>
        <p class="error small" role="alert"></p>
      </form>`;
    const vals = {};
    $$('.scale', el).forEach(s => s.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      vals[s.dataset.name] = +b.dataset.v;
      $$('button', s).forEach(x => x.setAttribute('aria-pressed', x === b));
    });
    const f = $('form', el);
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        await db.addJournal({
          day: f.day.value, text: f.text.value.trim() || null, ...vals,
          tags: f.tags.value.split(',').map(t => t.trim()).filter(Boolean),
          nutrition_note: f.nutrition.value.trim() || null
        });
        close(); toast('Journal gespeichert'); onDone?.();
      } catch (err) { $('.error', el).textContent = err.message; }
    };
  });
}

const SRC = { strava: 'Strava', whoop: 'WHOOP', manual: 'Manuell', rolle: 'Rolle', sheet: 'Sheet' };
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

export function sessionSheet(s, onDone) {
  const c = CATEGORIES[s.category];
  openSheet(s.title || c.label, (el, close) => {
    const kv = [
      ['Sportart', c.label + (s.subtype ? ` (${s.subtype})` : '')],
      ['Datum', dayLabel(s.day, true)],
      ['Dauer', fmtDuration(s.duration_s)],
      s.distance_m ? ['Distanz', `${fmtKm(s.distance_m)} km`] : null,
      s.hr_avg ? ['Puls Ø / max', `${s.hr_avg}${s.hr_max ? ' / ' + s.hr_max : ''} bpm`] : null,
      s.strain ? ['Strain', String(s.strain).replace('.', ',')] : null,
      s.calories ? ['Kalorien', `${s.calories} kcal`] : null
    ].filter(Boolean);
    el.innerHTML = `
      <ul class="list">${kv.map(([k, v]) => `<li><span class="main muted">${k}</span><span class="r">${esc(v)}</span></li>`).join('')}</ul>
      <h3 class="muted small" style="margin:16px 0 4px">Quellen</h3>
      <p>${srcTags(s) || '<span class="muted">–</span>'}</p>
      ${(s.activities || []).length ? `<ul class="list small">${s.activities.map(a => `<li><span class="main">${esc(SRC[a.source] || a.source)}: ${esc(a.name || a.sport_type || '')}</span><span class="r">${a.distance_m ? fmtKm(a.distance_m) + ' km' : fmtDuration(a.moving_s || a.duration_s)}</span></li>`).join('')}</ul>` : ''}
      <p class="small muted">Trennen und Zusammenführen kommt in Etappe 3.</p>
      ${(s.sources || []).every(x => x === 'manual') ? '<button class="btn danger block" data-del>Eintrag löschen</button>' : ''}`;
    const del = $('[data-del]', el);
    if (del) del.onclick = async () => { await db.deleteSession(s.id); close(); toast('Gelöscht'); onDone?.(); };
  });
}
