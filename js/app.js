// Einstieg: Login prüfen, Tabs routen, Service Worker registrieren.
import * as db from './db.js';
import { $, $$, esc } from './ui/dom.js';
import { enterView, moveTabIndicator } from './ui/motion.js';
import { watchViewport } from './ui/viewport.js';

const VIEWS = {
  heute: { title: 'Heute', load: () => import('./views/today.js') },
  verlauf: { title: 'Verlauf', load: () => import('./views/history.js') },
  plan: { title: 'Plan', load: () => import('./views/plan.js') },
  coach: { title: 'Coach', load: () => import('./views/coach.js') },
  mehr: { title: 'Mehr', load: () => import('./views/more.js') },
  fortschritt: { title: 'Leistung', tab: 'mehr', load: () => import('./views/fortschritt.js') },
  rolle: { title: 'Rolle', tab: 'heute', load: () => import('./views/rolle.js') },
  trends: { title: 'Trends', tab: 'mehr', load: () => import('./views/trends.js') },
  einstellungen: { title: 'Einstellungen', tab: 'mehr', load: () => import('./views/settings.js') }
};

let lastView = null;
let routeId = 0;

/** Platzhalter, solange eine neue Ansicht lädt (statt die alte stehen zu lassen) */
const SKELETON = '<div class="skel"><i></i><i></i><i class="short"></i></div>'.repeat(3);

async function route() {
  const id = ++routeId;
  const old = $('#view');
  if (db.state.mode === 'live' && !db.state.user) {
    $('#tabbar').hidden = true;
    document.body.dataset.view = 'login';
    $('#title').textContent = '';
    (await import('./views/login.js')).render(old);
    return;
  }
  $('#tabbar').hidden = false;
  const key = (location.hash.match(/^#\/(\w+)/) || [])[1];
  const name = VIEWS[key] ? key : 'heute';
  $('#title').textContent = VIEWS[name].title;
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === (VIEWS[name].tab || name)));
  moveTabIndicator($('#tabbar'));
  const switching = name !== lastView;
  // Beim Wechsel die alte Ansicht sofort stilllegen; Platzhalter nur zeigen, wenn das Laden spürbar dauert.
  if (switching) {
    old.dataset.gone = '1';
    setTimeout(() => { if (id === routeId && old.isConnected && old.dataset.gone) { old.innerHTML = SKELETON; old.classList.remove('enter'); } }, 120);
  }
  // Neue Ansicht in ein eigenes Element zeichnen und erst einsetzen, wenn sie fertig ist und noch gewünscht wird.
  // So kann eine langsame, ältere Ansicht beim schnellen Tab-Wechsel die neue nicht mehr überschreiben.
  const el = document.createElement('main');
  el.id = 'view';
  el.tabIndex = -1;
  el.className = old.className.replace(/\benter\b/, '').trim();
  try {
    const mod = await VIEWS[name].load();
    await mod.render(el, route);
    if (id !== routeId) { el.dataset.gone = '1'; return; }
    old.dataset.gone = '1';
    document.body.dataset.view = name; // der Coach-Chat belegt den ganzen Bildschirm
    $('#view').replaceWith(el);
    // Nur beim Wechsel der Ansicht einblenden, nicht bei jedem Neuzeichnen nach dem Speichern.
    if (switching) enterView(el);
    lastView = name;
  } catch (err) {
    console.error(err);
    if (id !== routeId) return;
    document.body.dataset.view = 'fehler';
    old.innerHTML = `<section class="card"><h2>Fehler</h2><p class="error">${esc(err.message)}</p><button class="btn" onclick="location.reload()">Neu laden</button></section>`;
  }
}

(async () => {
  watchViewport();
  await db.init();
  $('#modeBadge').hidden = db.state.mode !== 'demo';
  window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
  new ResizeObserver(() => moveTabIndicator($('#tabbar'))).observe($('#tabbar'));
  await route();
  const done = location.hash.match(/(strava|whoop)=(verbunden|abgebrochen)/);
  if (done) {
    const { toast } = await import('./ui/dom.js');
    toast(done[2] === 'verbunden' ? `${done[1] === 'strava' ? 'Strava' : 'WHOOP'} verbunden. Import läuft im Hintergrund.` : 'Verbinden abgebrochen');
    history.replaceState(null, '', location.pathname + '#/mehr');
  }
  if (db.state.user) import('./ui/prompts.js').then(m => m.runPrompts(route));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
