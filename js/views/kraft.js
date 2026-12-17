// Kraft-Logger: Vorlage oder frei starten, Sätze abhaken (mit Vorwerten), Pausentimer, speichern.
// Das laufende Training liegt in localStorage, damit ein Neuladen nichts verliert.
import { esc, $, $$, toast, openSheet } from '../ui/dom.js';
import { pulse } from '../ui/motion.js';
import { MUSCLES, suggestSets, setsSummary, newRecords, exerciseHistory } from '../lib/strength.js';
import { dayLabel } from '../lib/dates.js';
import * as db from '../db.js';
import { shake } from '../ui/buttons.js';

const KEY = 'fitness.kraft';
const REST_S = 90;
const load = () => JSON.parse(localStorage.getItem(KEY) || 'null');
const save = w => w ? localStorage.setItem(KEY, JSON.stringify(w)) : localStorage.removeItem(KEY);
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const num = v => (v === '' || v == null ? '' : String(v).replace('.', ','));
const parseNum = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };

let timer = null;

export async function render(el, rerender) {
  clearInterval(timer);
  const [exercises, templates, allSets] = await Promise.all([db.exercises(), db.templates(), db.strengthSets()]);
  const exById = new Map(exercises.map(e => [e.id, e]));
  // letzte Sätze je Übung (letztes Training)
  const lastFor = id => {
    const h = exerciseHistory(allSets.filter(s => s.exercise_id === id));
    return h.at(-1) || null;
  };
  const newItem = id => ({ exercise_id: id, sets: suggestSets(lastFor(id)?.sets).map(s => ({ ...s, done_at: null })) });

  let w = load();
  if (!w) return renderStart();
  renderWorkout();

  function renderStart() {
    el.innerHTML = `
      <section class="card">
        <h2>Krafttraining starten</h2>
        <ul class="list">${templates.map(t => `<li><button class="link" data-t="${esc(t.id)}"><span class="main"><div class="t">${esc(t.name)}</div>
          <div class="m">${(t.template_exercises || []).sort((a, b) => a.position - b.position).map(x => esc(exById.get(x.exercise_id)?.name || '?')).join(' · ')}</div></span><span class="r">›</span></button></li>`).join('')
          || '<li class="muted small">Noch keine Vorlagen. Starte frei und speichere das Training am Ende als Vorlage.</li>'}</ul>
        <button class="btn primary block" data-free style="margin-top:10px">Freies Training</button>
      </section>
      <p class="small muted" style="text-align:center"><a href="#/fortschritt">Kraft-Fortschritt ansehen</a></p>`;
    const start = (name, ids, template_id = null) => {
      w = { name, template_id, started_at: new Date().toISOString(), items: ids.map(newItem) };
      save(w); renderWorkout();
    };
    $$('[data-t]', el).forEach(b => b.onclick = () => {
      const t = templates.find(x => String(x.id) === b.dataset.t);
      start(t.name, (t.template_exercises || []).sort((a, c) => a.position - c.position).map(x => x.exercise_id).filter(id => exById.has(id)), t.id);
    });
    $('[data-free]', el).onclick = () => start('Krafttraining', []);
  }

  function renderWorkout() {
    el.innerHTML = `
      <div class="restbar" id="rest" hidden><span>Pause <b id="restT"></b></span><span class="row"><button class="chip" data-rest="30">+30 s</button><button class="chip" data-rest="0">Weiter</button></span></div>
      <section class="card">
        <div class="row" style="justify-content:space-between"><input class="title-input" id="wname" value="${esc(w.name)}" aria-label="Name des Trainings"><span class="muted" id="elapsed"></span></div>
      </section>
      ${w.items.map((it, i) => itemCard(it, i)).join('')}
      <button class="btn block" data-add>+ Übung</button>
      <div class="row" style="gap:8px;margin-top:14px"><button class="btn ghost" data-discard style="flex:1">Verwerfen</button><button class="btn primary" data-finish style="flex:2">Training beenden</button></div>`;

    $('#wname', el).onchange = e => { w.name = e.target.value.trim() || 'Krafttraining'; save(w); };
    $('[data-add]', el).onclick = () => exercisePicker(id => { w.items.push(newItem(id)); save(w); renderWorkout(); });
    $('[data-discard]', el).onclick = () => openSheet('Training verwerfen?', (b, close) => {
      b.innerHTML = `<p>Alle Sätze dieses Trainings gehen verloren.</p><button class="btn danger block" data-yes>Verwerfen</button>`;
      $('[data-yes]', b).onclick = () => { save(null); w = null; close(); renderStart(); };
    });
    $('[data-finish]', el).onclick = finish;

    $$('[data-set]', el).forEach(row => {
      const [i, k] = row.dataset.set.split(':').map(Number);
      const s = w.items[i].sets[k];
      $('[data-kg]', row).oninput = e => { s.weight_kg = parseNum(e.target.value); save(w); };
      $('[data-reps]', row).oninput = e => { s.reps = parseNum(e.target.value); save(w); };
      $('[data-done]', row).onclick = () => {
        if (s.done_at) s.done_at = null;
        else {
          if (!s.reps) { toast('Erst Wiederholungen eintragen'); shake($('[data-reps]', row)); $('[data-reps]', row).focus(); return; }
          s.done_at = new Date().toISOString();
          w.rest_until = Date.now() + REST_S * 1000;
          navigator.vibrate?.(30);
        }
        save(w); renderWorkout();
        if (s.done_at) pulse($(`[data-set="${i}:${k}"] .check`, el));
      };
    });
    $$('[data-addset]', el).forEach(b => b.onclick = () => {
      const it = w.items[+b.dataset.addset];
      const last = it.sets.at(-1) || {};
      it.sets.push({ weight_kg: last.weight_kg ?? null, reps: last.reps ?? null, done_at: null });
      save(w); renderWorkout();
    });
    $$('[data-rmset]', el).forEach(b => b.onclick = () => {
      const [i, k] = b.dataset.rmset.split(':').map(Number);
      w.items[i].sets.splice(k, 1); save(w); renderWorkout();
    });
    $$('[data-rmex]', el).forEach(b => b.onclick = () => { w.items.splice(+b.dataset.rmex, 1); save(w); renderWorkout(); });
    $$('[data-up]', el).forEach(b => b.onclick = () => {
      const i = +b.dataset.up; if (i < 1) return;
      [w.items[i - 1], w.items[i]] = [w.items[i], w.items[i - 1]]; save(w); renderWorkout();
    });
    $$('[data-rest]', el).forEach(b => b.onclick = () => {
      w.rest_until = +b.dataset.rest ? Math.max(Date.now(), w.rest_until || 0) + 30000 : 0; save(w); tick();
    });

    const tick = () => {
      if (!document.body.contains(el) || !load()) { clearInterval(timer); return; }
      const e = $('#elapsed', el); if (!e) { clearInterval(timer); return; }
      e.textContent = fmtClock((Date.now() - Date.parse(w.started_at)) / 1000);
      const left = Math.ceil(((w.rest_until || 0) - Date.now()) / 1000);
      const bar = $('#rest', el);
      bar.hidden = left <= 0;
      if (left > 0) $('#restT', el).textContent = fmtClock(left);
      if (left === 0 && w.rest_until) { w.rest_until = 0; save(w); navigator.vibrate?.([120, 80, 120]); toast('Pause vorbei'); }
    };
    clearInterval(timer);
    timer = setInterval(tick, 1000);
    tick();
  }

  /** Pause zwischen zwei erledigten Sätzen (wie lange zwischen den Haken lag) */
  function restGap(sets, k) {
    const a = sets[k - 1]?.done_at, b = sets[k]?.done_at;
    if (!a || !b) return '';
    const s = (Date.parse(b) - Date.parse(a)) / 1000;
    return s > 0 && s < 3600 ? `<div class="restgap"><span>Pause ${fmtClock(s)}</span></div>` : '';
  }

  function itemCard(it, i) {
    const ex = exById.get(it.exercise_id) || { name: 'Unbekannte Übung' };
    const last = lastFor(it.exercise_id);
    return `<section class="card">
      <div class="row" style="justify-content:space-between">
        <h3 style="margin:0">${esc(ex.name)} <span class="exprog${it.sets.length && it.sets.every(x => x.done_at) ? ' full' : ''}">${it.sets.filter(x => x.done_at).length}/${it.sets.length}</span></h3>
        <span class="row">${i ? `<button class="chip" data-up="${i}" aria-label="Nach oben">↑</button>` : ''}<button class="chip" data-rmex="${i}" aria-label="Übung entfernen">✕</button></span>
      </div>
      <p class="small muted" style="margin:2px 0 8px">${last ? `Letztes Mal ${dayLabel(last.day)}: ${esc(setsSummary(last.sets))}` : 'Zum ersten Mal'}${ex.muscle_groups?.length ? ' · ' + esc(ex.muscle_groups.join(', ')) : ''}</p>
      <div class="sets">
        <div class="sethead"><span>#</span><span>${ex.is_bodyweight ? '+kg' : 'kg'}</span><span>Wdh.</span><span></span></div>
        ${it.sets.map((s, k) => `${restGap(it.sets, k)}<div class="setrow${s.done_at ? ' done' : ''}" data-set="${i}:${k}">
          <span class="muted">${k + 1}</span>
          <input data-kg inputmode="decimal" placeholder="${ex.is_bodyweight ? '–' : 'kg'}" value="${num(s.weight_kg)}" aria-label="Gewicht Satz ${k + 1}">
          <input data-reps inputmode="numeric" placeholder="Wdh." value="${num(s.reps)}" aria-label="Wiederholungen Satz ${k + 1}">
          <span class="row"><button class="check" data-done aria-label="Satz erledigt">✓</button>${!s.done_at && it.sets.length > 1 ? `<button class="x small" data-rmset="${i}:${k}" aria-label="Satz löschen">×</button>` : ''}</span>
        </div>`).join('')}
      </div>
      <button class="btn ghost" data-addset="${i}" style="margin-top:6px">+ Satz</button>
    </section>`;
  }

  function exercisePicker(onPick) {
    openSheet('Übung hinzufügen', (b, close) => {
      let q = '', muscle = '';
      const draw = () => {
        const list = exercises.filter(e => (!q || e.name.toLowerCase().includes(q)) && (!muscle || (e.muscle_groups || []).includes(muscle)));
        $('[data-list]', b).innerHTML = list.map(e => `<li><button class="link" data-pick="${esc(e.id)}"><span class="main"><div class="t">${esc(e.name)}</div>
          <div class="m">${esc((e.muscle_groups || []).join(', '))}</div></span><span class="r">+</span></button></li>`).join('')
          || `<li class="muted small">Nichts gefunden.</li>`;
        $$('[data-pick]', b).forEach(x => x.onclick = () => { close(); onPick(x.dataset.pick); });
      };
      b.innerHTML = `
        <input type="search" placeholder="Suchen" data-q style="width:100%;margin-bottom:8px">
        <div class="chips" style="margin-bottom:8px">${MUSCLES.map(m => `<button class="chip" data-m="${m}" aria-pressed="false">${m}</button>`).join('')}</div>
        <ul class="list" data-list></ul>
        <details style="margin-top:12px"><summary>Neue Übung anlegen</summary>
          <input data-name placeholder="Name" style="width:100%;margin:8px 0">
          <div class="chips" data-newm>${MUSCLES.map(m => `<button class="chip" data-nm="${m}" aria-pressed="false">${m}</button>`).join('')}</div>
          <label class="small" style="display:block;margin:8px 0"><input type="checkbox" data-bw> Körpergewicht</label>
          <button class="btn primary block" data-create>Anlegen und hinzufügen</button><p class="error small"></p>
        </details>`;
      $('[data-q]', b).oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
      $$('[data-m]', b).forEach(c => c.onclick = () => {
        muscle = muscle === c.dataset.m ? '' : c.dataset.m;
        $$('[data-m]', b).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.m === muscle)));
        draw();
      });
      $$('[data-nm]', b).forEach(c => c.onclick = () => c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true')));
      $('[data-create]', b).onclick = async () => {
        const name = $('[data-name]', b).value.trim();
        if (!name) { $('.error', b).textContent = 'Name fehlt.'; return; }
        const groups = $$('[data-nm][aria-pressed="true"]', b).map(c => c.dataset.nm);
        try {
          const e = await db.addExercise({ name, muscle_groups: groups, is_bodyweight: $('[data-bw]', b).checked });
          exercises.push(e); exById.set(e.id, e); close(); onPick(e.id);
        } catch (err) { $('.error', b).textContent = err.message.includes('duplicate') ? 'Gibt es schon.' : err.message; }
      };
      draw();
    });
  }

  function finish() {
    const done = w.items.reduce((n, it) => n + it.sets.filter(s => s.done_at).length, 0);
    if (!done) { toast('Noch kein Satz abgehakt.'); return; }
    openSheet('Training beenden', (b, close) => {
      b.innerHTML = `
        <p>${done} Sätze in ${fmtClock((Date.now() - Date.parse(w.started_at)) / 1000)} min. Nicht abgehakte Sätze werden nicht gespeichert.</p>
        ${w.template_id ? '' : `<label class="small" style="display:block;margin:8px 0"><input type="checkbox" data-tpl> Als Vorlage speichern</label>`}
        <button class="btn primary block" data-save>Speichern</button><p class="error small"></p>`;
      $('[data-save]', b).onclick = async e => {
        e.target.disabled = true;
        try {
          const prs = w.items.flatMap(it => {
            const cur = it.sets.filter(s => s.done_at && s.reps).map((s, k) => ({ ...s, set_no: k + 1, activity_id: 'neu', is_warmup: false }));
            const r = newRecords(allSets.filter(s => s.exercise_id === it.exercise_id), cur);
            return r.length ? [`${exById.get(it.exercise_id)?.name}: ${r.join(', ')}`] : [];
          });
          await db.saveWorkout(w);
          if ($('[data-tpl]', b)?.checked) await db.saveTemplate(w.name, w.items.map(it => it.exercise_id));
          save(null); clearInterval(timer); close();
          toast(prs.length ? `Neuer Bestwert! ${prs.join(' · ')}` : 'Training gespeichert 💪');
          location.hash = '#/heute';
        } catch (err) { e.target.disabled = false; $('.error', b).textContent = err.message; }
      };
    });
  }
}
