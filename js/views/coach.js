// Coach-Chat mit Claude. Der Verlauf liegt in Supabase, der API-Key nur in der Edge Function.
import { esc, $, $$ } from '../ui/dom.js';
import * as db from '../db.js';

const SUGGEST = ['Wie war meine letzte Woche?', 'Was soll ich heute machen?', 'Wie entwickelt sich meine Kraft?', 'Wo stehe ich dieses Jahr bei den Ruhetagen?'];
let conv = null;

/** Minimal-Markdown: **fett**, Listen mit „-", Absätze. */
function md(t) {
  return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split(/\n{2,}/).map(p => {
    const lines = p.split('\n');
    if (lines.every(l => /^\s*[-•] /.test(l))) return `<ul>${lines.map(l => `<li>${l.replace(/^\s*[-•] /, '')}</li>`).join('')}</ul>`;
    return `<p>${lines.join('<br>')}</p>`;
  }).join('');
}

export async function render(el) {
  el.innerHTML = `<div class="chat"><div class="msgs" id="msgs"><p class="muted small">Lade …</p></div>
    <form class="composer" id="cf"><textarea id="ct" rows="1" placeholder="Frag deinen Coach …" aria-label="Nachricht"></textarea><button class="btn primary" id="cs">Senden</button></form>
    <button class="small muted" id="cn" style="margin-top:8px;background:none;border:0;padding:4px 0;text-decoration:underline">Neues Gespräch</button></div>`;
  const box = $('#msgs', el), ta = $('#ct', el), send = $('#cs', el);
  let msgs = [];
  const draw = (pending) => {
    box.innerHTML = msgs.length || pending ? msgs.map(m => `<div class="bubble ${m.role}">${m.role === 'assistant' ? md(m.content.text) : esc(m.content.text)}</div>`).join('')
      + (pending ? '<div class="bubble assistant typing"><span></span><span></span><span></span></div>' : '')
      : `<div class="card"><p>Ich kenne deine letzten Wochen, Verletzungen und Kraftwerte und schaue bei Bedarf weiter zurück.</p>
         <div class="chipset">${SUGGEST.map(s => `<button class="chip" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
    $$('[data-s]', box).forEach(b => b.onclick = () => { ta.value = b.dataset.s; submit(); });
    window.scrollTo(0, document.body.scrollHeight);
  };
  const submit = async () => {
    const text = ta.value.trim(); if (!text || send.disabled) return;
    ta.value = ''; ta.style.height = '';
    msgs.push({ role: 'user', content: { text } });
    send.disabled = true; draw(true);
    try {
      const r = await db.coachSend(text, conv);
      conv = r.conversation_id;
      msgs.push({ role: 'assistant', content: { text: r.reply } });
      if (r.warn) msgs.push({ role: 'assistant', content: { text: `Hinweis: Coach-Kosten diesen Monat **${r.month_usd.toFixed(2)} $** (Warnschwelle 100 $).` } });
    } catch (e) {
      msgs.push({ role: 'assistant', content: { text: `Fehler: ${e.message}` } });
    }
    send.disabled = false; draw(false); ta.focus();
  };
  $('#cf', el).onsubmit = e => { e.preventDefault(); submit(); };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); submit(); } };
  ta.oninput = () => { ta.style.height = '44px'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
  $('#cn', el).onclick = async () => { const r = await db.coachNew(); conv = r.conversation_id; msgs = []; draw(false); };
  try {
    const r = await db.coachHistory(conv);
    conv = r.conversation_id; msgs = r.messages || [];
  } catch (e) { msgs = []; }
  draw(false);
  // Vorlage aus dem Plan („Als Workout auf die Uhr"): ins Eingabefeld, abschicken macht er selbst
  const pre = new URLSearchParams(location.hash.split('?')[1] || '').get('f');
  if (pre) { ta.value = pre; ta.oninput(); ta.focus(); history.replaceState(null, '', '#/coach'); }
}
