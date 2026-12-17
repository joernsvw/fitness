// Einstieg: Login prüfen, Tabs routen, Service Worker registrieren.
import * as db from './db.js';
import { $, $$, esc } from './ui/dom.js';
import { enterView, moveTabIndicator } from './ui/motion.js';

const VIEWS = {
  heute: { title: 'Heute', load: () => import('./views/today.js') },
  verlauf: { title: 'Verlauf', load: () => import('./views/history.js') },
  plan: { title: 'Plan', load: () => import('./views/plan.js') },
  coach: { title: 'Coach', load: () => import('./views/coach.js') },
  mehr: { title: 'Mehr', load: () => import('./views/more.js') },
  kraft: { title: 'Krafttraining', tab: 'heute', load: () => import('./views/kraft.js') },
  fortschritt: { title: 'Leistung', tab: 'mehr', load: () => import('./views/fortschritt.js') },
  rolle: { title: 'Rolle', tab: 'heute', load: () => import('./views/rolle.js') },
  trends: { title: 'Trends', tab: 'mehr', load: () => import('./views/trends.js') }
};

let lastView = null;

async function route() {
  const el = $('#view');
  if (db.state.mode === 'live' && !db.state.user) {
    $('#tabbar').hidden = true;
    $('#title').textContent = '';
    (await import('./views/login.js')).render(el);
    return;
  }
  $('#tabbar').hidden = false;
  const key = (location.hash.match(/^#\/(\w+)/) || [])[1];
  const name = VIEWS[key] ? key : 'heute';
  $('#title').textContent = VIEWS[name].title;
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === (VIEWS[name].tab || name)));
  moveTabIndicator($('#tabbar'));
  try {
    const mod = await VIEWS[name].load();
    await mod.render(el, route);
    // Nur beim Wechsel der Ansicht einblenden, nicht bei jedem Neuzeichnen nach dem Speichern.
    if (name !== lastView) enterView(el);
    lastView = name;
  } catch (err) {
    console.error(err);
    el.innerHTML = `<section class="card"><h2>Fehler</h2><p class="error">${esc(err.message)}</p><button class="btn" onclick="location.reload()">Neu laden</button></section>`;
  }
}

(async () => {
  await db.init();
  $('#modeBadge').hidden = db.state.mode !== 'demo';
  window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
  window.addEventListener('resize', () => moveTabIndicator($('#tabbar')));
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
