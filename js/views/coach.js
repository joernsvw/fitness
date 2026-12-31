// Coach-Chat mit Claude. Der Verlauf liegt in Supabase, der API-Key nur in der Edge Function.
// Der Chat füllt den Bildschirm: nur die Nachrichten scrollen, die Eingabe bleibt unten stehen.
import { esc, $, $$, toast, openSheet } from '../ui/dom.js';
import { copied, shake } from '../ui/buttons.js';
import { reduced } from '../ui/motion.js';
import { markdown } from '../lib/markdown.js';
import { joinText } from '../lib/speech.js';
import { dictationSupported, startDictation } from '../ui/dictation.js';
import { localDay, addDays } from '../lib/dates.js';
import * as db from '../db.js';

const SUGGEST = ['Wie war meine letzte Woche?', 'Was soll ich heute machen?', 'Bin ich gut erholt für harte Intervalle?', 'Wo stehe ich dieses Jahr bei den Ruhetagen?'];
const STATUS = {
  tage_abfragen: 'Schaut deine Tage an', kraft_abfragen: 'Schaut deine Kraftwerte an', jahresstatistik: 'Rechnet dein Jahr zusammen',
  bestzeiten: 'Sucht deine Bestzeiten', prognose: 'Rechnet deine Prognose', strava_suchen: 'Sucht bei Strava', strava_details: 'Liest die Strava-Einheit',
  garmin_suchen: 'Sucht bei Garmin', garmin_details: 'Liest die Garmin-Einheit',
  strava_verlauf: 'Schaut sich Tempo und Puls an', strava_statistik: 'Holt deine Strava-Summen', plan_abfragen: 'Schaut in deinen Plan', workout_erstellen: 'Legt das Workout an',
  workouts_abfragen: 'Schaut auf deine Uhr', workout_loeschen: 'Löscht das Workout', verletzungen: 'Schaut deine Verletzungen an'
};
const DRAFT = 'fitness.coachDraft';
const ICON = {
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/></svg>',
  mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5.5 12.5L12 19l6.5-6.5"/></svg>',
  fresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  past: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v4h4M12 8v4.5l3 1.8"/></svg>'
};

// Bleibt beim Tab-Wechsel erhalten, damit eine laufende Antwort weiterläuft und der Entwurf nicht verloren geht.
const S = { conv: null, msgs: [], loaded: false, busy: false, version: 0, ui: null };
const wait = ms => new Promise(r => setTimeout(r, ms));
const readDraft = () => { try { return sessionStorage.getItem(DRAFT) || ''; } catch { return ''; } };
const saveDraft = t => { try { sessionStorage.setItem(DRAFT, t); } catch { /* privater Modus */ } };

function dayLabel(iso) {
  const day = localDay(new Date(iso)), today = localDay(new Date());
  if (day === today) return 'Heute';
  if (day === addDays(today, -1)) return 'Gestern';
  return new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' });
}

/** Nachricht schicken; schreibt laufend in die letzte Antwort, egal ob der Chat gerade sichtbar ist. */
async function send(text) {
  const cid = crypto.randomUUID(), now = new Date().toISOString();
  const question = { role: 'user', content: { text, cid }, created_at: now };
  const answer = { role: 'assistant', content: { text: '' }, created_at: now, pending: true, status: '' };
  S.busy = true; S.version++;
  S.msgs.push(question, answer);
  S.ui?.sent(question);
  const done = r => {
    S.conv = r.conversation_id || S.conv;
    answer.content.text = r.reply;
    if (r.warn) answer.note = `Coach-Kosten diesen Monat: ${r.month_usd.toFixed(2)} $ (Warnschwelle 100 $)`;
  };
  try {
    if (!navigator.onLine) throw Object.assign(new Error('Du bist gerade offline.'), { final: true });
    try {
      done(await db.coachStream(text, S.conv, cid, ev => {
        if (ev.type === 'start') S.conv = ev.conversation_id;
        if (ev.type === 'text') { answer.content.text += ev.text; answer.status = ''; }
        if (ev.type === 'tool') { answer.content.text = ''; answer.status = STATUS[ev.name] || 'Schaut nach'; }
        S.ui?.update(answer);
      }));
    } catch (e) {
      if (e.final) throw e;
      // Verbindung weg (z. B. Handy gesperrt): der Server schreibt trotzdem zu Ende, also Antwort dort abholen.
      answer.content.text = ''; answer.status = 'Verbindung unterbrochen, hole die Antwort';
      S.ui?.update(answer);
      done(await recover(cid, e.started ? 25 : 4));
    }
  } catch (e) {
    answer.content.text = '';
    answer.failed = e.message || 'Keine Verbindung';
    answer.retry = text;
  }
  answer.pending = false; answer.status = '';
  S.busy = false;
  S.ui?.update(answer); S.ui?.state();
}

async function recover(cid, tries) {
  for (let i = 0; i < tries; i++) {
    await wait(4000);
    try {
      const r = await db.coachHistory(S.conv);
      const at = r.messages.findIndex(m => m.role === 'user' && m.content.cid === cid);
      if (at >= 0 && r.messages[at + 1]) return { reply: r.messages[at + 1].content.text, conversation_id: r.conversation_id };
    } catch { /* noch kein Netz */ }
  }
  throw new Error('Die Verbindung ist abgebrochen.');
}

export async function render(el) {
  S.ui?.dispose();
  const canTalk = dictationSupported();
  el.innerHTML = `<div class="chat">
    <header class="chat-top"><h1>Coach</h1>
      <button class="icbtn" data-past aria-label="Frühere Gespräche">${ICON.past}</button>
      <button class="icbtn" data-new aria-label="Neues Gespräch">${ICON.fresh}</button></header>
    <div class="msgs" role="log" aria-label="Gespräch"><div class="thread"></div></div>
    <div class="chat-foot">
      <button class="jump" data-jump aria-label="Zur neuesten Nachricht" hidden>${ICON.down}</button>
      <form class="composer">
        <div class="recbar" hidden><span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="rechint" role="status">Ich höre zu …</span><span class="num rectime">0:00</span></div>
        <textarea rows="1" placeholder="Frag deinen Coach …" aria-label="Nachricht" maxlength="4000" autocapitalize="sentences"></textarea>
        <div class="tools">
          <button type="button" class="icbtn" data-cancel aria-label="Aufnahme verwerfen" hidden>${ICON.close}</button>
          <button type="button" class="icbtn" data-mic aria-label="Sprechen">${ICON.mic}</button>
          <button type="submit" class="icbtn send" aria-label="Senden">${ICON.send}</button>
        </div>
      </form></div></div>`;
  const box = $('.msgs', el), thread = $('.thread', el), form = $('.composer', el), ta = $('textarea', el);
  const sendBtn = $('.send', el), micBtn = $('[data-mic]', el), cancelBtn = $('[data-cancel]', el), jump = $('[data-jump]', el);
  const touch = matchMedia('(pointer: coarse)').matches;
  const nodes = new Map();

  // ---------- Scrollen ----------
  // Unten bleiben, solange man selbst unten ist. Eine lange Antwort läuft nur so weit hoch, bis die Frage oben steht.
  let stick = true, anchor = null, placed = 0;
  const gap = () => box.scrollHeight - box.clientHeight - box.scrollTop;
  const follow = () => {
    if (stick) {
      let y = box.scrollHeight - box.clientHeight;
      if (anchor) y = Math.min(y, anchor.offsetTop - 10);
      if (Math.abs(y - box.scrollTop) > 1) box.scrollTop = y;
      placed = box.scrollTop;
    }
    jump.hidden = gap() < 90;
  };
  box.addEventListener('scroll', () => {
    if (Math.abs(box.scrollTop - placed) > 2) { stick = gap() < 40; if (stick) anchor = null; placed = box.scrollTop; }
    jump.hidden = gap() < 90;
  }, { passive: true });
  const ro = new ResizeObserver(follow);
  ro.observe(box); ro.observe(thread);
  jump.onclick = () => {
    anchor = null;
    box.scrollTo({ top: box.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' });
  };

  // ---------- Nachrichten ----------
  const fill = (m, node) => {
    if (m.role === 'user') { node.className = 'bubble user'; node.textContent = m.content.text; return; }
    node.className = 'answer';
    const text = m.content.text;
    node.innerHTML = (text ? `<div class="md">${markdown(text)}</div>` : '')
      + (m.pending && !text ? `<div class="thinking"><span class="typing"><span></span><span></span><span></span></span>${m.status ? `<span>${esc(m.status)} …</span>` : ''}</div>` : '')
      + (m.failed ? `<div class="failed" role="alert"><span>${esc(m.failed)}</span><button class="chip" data-retry>Noch mal versuchen</button></div>` : '')
      + (m.note ? `<p class="muted small">${esc(m.note)}</p>` : '')
      + (text && !m.pending ? '<button class="copy" data-copy>Kopieren</button>' : '');
    node.setAttribute('aria-busy', String(!!m.pending));
    const c = $('[data-copy]', node), r = $('[data-retry]', node);
    if (c) c.onclick = () => navigator.clipboard.writeText(text).then(() => copied(c), () => toast('Kopieren ging nicht'));
    if (r) r.onclick = () => { if (S.busy) return; S.msgs.splice(S.msgs.indexOf(m) - 1, 2); draw(); send(m.retry); };
  };
  const add = m => {
    const prev = S.msgs[S.msgs.indexOf(m) - 1];
    if (m.created_at && (!prev?.created_at || localDay(new Date(prev.created_at)) !== localDay(new Date(m.created_at)))) {
      thread.insertAdjacentHTML('beforeend', `<div class="daysep">${esc(dayLabel(m.created_at))}</div>`);
    }
    const node = document.createElement('div');
    fill(m, node); nodes.set(m, node); thread.append(node);
    return node;
  };
  const draw = () => {
    nodes.clear(); thread.innerHTML = '';
    if (S.msgs.length) S.msgs.forEach(add);
    else if (!S.loaded) thread.innerHTML = '<div class="thinking"><span class="typing"><span></span><span></span><span></span></span></div>';
    else {
      thread.innerHTML = `<div class="hello"><h2>Was steht an?</h2><p class="muted">Ich kenne deine letzten Wochen, Verletzungen und Kraftwerte und schaue bei Bedarf weiter zurück.</p>
        <div class="asks">${SUGGEST.map(s => `<button class="chip" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
      $$('[data-s]', thread).forEach(b => b.onclick = () => { if (!S.busy) send(b.dataset.s); });
    }
    stick = true; anchor = null; follow();
  };

  let frame = 0; const dirty = new Set();
  const update = m => {
    dirty.add(m);
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      dirty.forEach(x => { const n = nodes.get(x); if (n) fill(x, n); });
      dirty.clear();
    });
  };

  // ---------- Eingabe ----------
  let talk = null, before = '', timer = 0;
  const grow = () => {
    if (CSS.supports('field-sizing', 'content')) return; // macht der Browser selbst, ohne Springen
    const y = box.scrollTop; ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; box.scrollTop = y;
  };
  const setText = t => { ta.value = t; saveDraft(t); grow(); ta.scrollTop = ta.scrollHeight; };
  const state = () => {
    const empty = !ta.value.trim();
    sendBtn.disabled = S.busy || empty;
    form.classList.toggle('rec', !!talk);
    $('.recbar', el).hidden = !talk; cancelBtn.hidden = !talk; ta.readOnly = !!talk;
    micBtn.innerHTML = talk ? ICON.check : ICON.mic;
    micBtn.setAttribute('aria-label', talk ? 'Aufnahme fertig' : 'Sprechen');
  };
  const endTalk = () => { talk = null; clearInterval(timer); state(); };
  const startTalk = () => {
    if (!canTalk) { shake(micBtn); toast('Dieser Browser kann das nicht. Nimm das Mikrofon auf deiner Tastatur.'); return; }
    ta.blur();
    before = ta.value;
    const t0 = Date.now(), clock = $('.rectime', el);
    clock.textContent = '0:00';
    try {
      talk = startDictation({
        onText: t => { setText(joinText(before, t)); sendBtn.disabled = S.busy || !ta.value.trim(); },
        onEnd: (t, error) => { setText(joinText(before, t)); endTalk(); if (error) toast(error); }
      });
    } catch { toast('Die Spracheingabe ließ sich nicht starten.'); return; }
    timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 500);
    navigator.vibrate?.(15);
    state();
  };
  const submit = async () => {
    if (talk) await talk.stop();
    const text = ta.value.trim();
    if (!text || S.busy) return;
    setText('');
    if (touch) ta.blur(); // Tastatur zu, damit die Antwort Platz hat
    send(text);
  };

  form.onsubmit = e => { e.preventDefault(); submit(); };
  sendBtn.onpointerdown = e => e.preventDefault(); // sonst klappt erst die Tastatur zu und der Tipp geht daneben
  micBtn.onclick = () => { if (talk) talk.stop(); else startTalk(); };
  cancelBtn.onclick = () => { talk?.cancel(); setText(before); endTalk(); };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); submit(); } };
  ta.onfocus = () => { if (gap() < 90) { stick = true; anchor = null; follow(); } }; // beim Tippen bleibt das Ende der Antwort sichtbar
  ta.oninput = () => { saveDraft(ta.value); grow(); state(); };

  const locked = () => { if (S.busy) toast('Der Coach antwortet noch.'); return S.busy; };
  const open = async conv => {
    S.version++; S.conv = conv; S.msgs = []; S.loaded = false; draw();
    await load();
  };
  $('[data-new]', el).onclick = async () => {
    if (locked()) return;
    talk?.cancel(); if (talk) endTalk();
    try { const r = await db.coachNew(); S.version++; S.conv = r.conversation_id; S.msgs = []; S.loaded = true; draw(); if (!touch) ta.focus(); }
    catch (e) { toast(e.message); }
  };
  $('[data-past]', el).onclick = () => {
    if (locked()) return;
    openSheet('Frühere Gespräche', async (body, close) => {
      body.innerHTML = '<p class="muted">Lade …</p>';
      try {
        const list = await db.coachList();
        body.innerHTML = list.length ? `<ul class="list">${list.map((c, i) => `<li><button class="link" data-i="${i}"><span class="main"><div class="t">${esc(c.title)}</div>
          <div class="m">${esc(dayLabel(c.last_at))} · ${c.count} ${c.count === 1 ? 'Frage' : 'Fragen'}${c.conversation_id === S.conv ? ' · offen' : ''}</div></span></button></li>`).join('')}</ul>`
          : '<p class="muted">Noch keine Gespräche.</p>';
        $$('[data-i]', body).forEach(b => b.onclick = () => { close(); open(list[b.dataset.i].conversation_id); });
      } catch (e) { body.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    });
  };

  async function load() {
    if (S.busy) return;
    const v = S.version;
    try {
      const r = await db.coachHistory(S.conv);
      if (v !== S.version) return; // inzwischen geschrieben oder gewechselt
      const same = S.loaded && S.conv === r.conversation_id && S.msgs.length === r.messages.length;
      S.conv = r.conversation_id; S.loaded = true;
      if (!same) { S.msgs = r.messages; S.ui?.draw(); }
    } catch (e) {
      if (v !== S.version || S.msgs.length) return;
      thread.innerHTML = `<div class="failed" role="alert"><span>Verlauf nicht geladen: ${esc(e.message)}</span><button class="chip" data-again>Noch mal laden</button></div>`;
      $('[data-again]', thread).onclick = () => { draw(); load(); };
    }
  }

  const onHide = () => { if (document.hidden) talk?.stop(); };
  const onLeave = () => { if (!/^#\/coach/.test(location.hash)) ui.dispose(); };
  const ui = {
    update, state, draw,
    sent(q) {
      if (S.msgs.length === 2) thread.innerHTML = '';
      const n = add(q); add(S.msgs.at(-1));
      stick = true; anchor = n; follow(); state();
    },
    dispose() {
      if (S.ui === ui) S.ui = null;
      talk?.cancel(); clearInterval(timer); ro.disconnect(); cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onHide); window.removeEventListener('hashchange', onLeave);
    }
  };
  S.ui = ui;
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('hashchange', onLeave);

  // Vorlage aus Plan oder Heute („Als Workout auf die Uhr"): ins Eingabefeld, abschicken macht er selbst
  const pre = new URLSearchParams(location.hash.split('?')[1] || '').get('f');
  setText(pre || readDraft());
  if (pre) history.replaceState(null, '', '#/coach');
  draw(); state();
  load(); // nicht darauf warten, der Chat steht sofort
  requestAnimationFrame(() => { grow(); follow(); if (pre && !touch) ta.focus(); });
}
