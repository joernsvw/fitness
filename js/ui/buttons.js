// Button-Zustände nach „11 App-Buttons, die nicht nach KI-Slop aussehen":
// Ladekreis → Haken, Halten zum Bestätigen, Wackeln bei Fehler, „Kopiert", sagt warum grau.
import { reduced } from './motion.js';

const wait = ms => new Promise(r => setTimeout(r, ms));

/** Button zeigt einen Ladekreis; ok() wird kurz zum Haken, fail() wackelt. */
export function loading(btn) {
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.classList.remove('ok');
  btn.classList.add('loading');
  const end = () => { btn.classList.remove('loading'); btn.removeAttribute('aria-busy'); };
  return {
    async ok(ms = 650) { end(); btn.classList.add('ok'); await wait(reduced() ? 0 : ms); btn.classList.remove('ok'); btn.disabled = false; },
    fail() { end(); btn.disabled = false; shake(btn); }
  };
}

/** fn mit Ladekreis ausführen. Erfolg → Haken, Fehler → Wackeln und weiterwerfen. */
export async function withLoading(btn, fn) {
  const l = loading(btn);
  try { const r = await fn(); await l.ok(); return r; }
  catch (e) { l.fail(); throw e; }
}

/** Kurzes Wackeln (Fehler oder „geht nicht"). */
export function shake(node) {
  if (!node || reduced()) return;
  node.classList.remove('shake');
  void node.offsetWidth;
  node.classList.add('shake');
  node.addEventListener('animationend', () => node.classList.remove('shake'), { once: true });
  navigator.vibrate?.([12, 40, 12]);
}

/** Text kurz zu „Kopiert ✓" wechseln. */
export function copied(btn, label = 'Kopiert ✓', ms = 1600) {
  const old = btn.dataset.label || btn.textContent;
  btn.dataset.label = old;
  btn.textContent = label;
  btn.classList.add('done');
  clearTimeout(btn._ct);
  btn._ct = setTimeout(() => { btn.textContent = old; btn.classList.remove('done'); }, ms);
}

/**
 * Halten zum Bestätigen: der Button füllt sich, erst wenn er voll ist, passiert onConfirm.
 * Mit Tastatur (Enter/Leertaste) oder bei „weniger Bewegung" reicht ein normaler Klick.
 */
export function holdToConfirm(btn, onConfirm, ms = 900) {
  btn.classList.add('hold');
  btn.style.setProperty('--hold', `${ms}ms`);
  if (!btn.title) btn.title = 'Gedrückt halten';
  let t = null;
  const cancel = () => { clearTimeout(t); t = null; btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', e => {
    if (btn.disabled || e.button > 0) return;
    if (reduced()) return;
    btn.classList.add('holding');
    t = setTimeout(() => { t = null; btn.classList.remove('holding'); navigator.vibrate?.(20); onConfirm(); }, ms);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, () => {
    if (t) { cancel(); hint(btn); }
  }));
  btn.addEventListener('click', e => {
    // Klick per Tastatur (detail 0) oder ohne Animation: direkt bestätigen
    if (e.detail === 0 || reduced()) onConfirm();
  });
  btn.addEventListener('contextmenu', e => e.preventDefault());
}

function hint(btn) {
  const sub = btn.querySelector('.holdhint') || Object.assign(document.createElement('small'), { className: 'holdhint' });
  sub.textContent = 'Gedrückt halten';
  if (!sub.parentNode) btn.append(sub);
  clearTimeout(btn._ht);
  btn._ht = setTimeout(() => sub.remove(), 1400);
}

/**
 * Grauer Button sagt, warum: statt disabled bekommt er aria-disabled und data-why.
 * Ein Tipp zeigt den Grund als Toast und wackelt kurz.
 */
export function explainDisabled(root, toast) {
  root.querySelectorAll('[aria-disabled="true"][data-why]').forEach(b => {
    b.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); shake(b); toast(b.dataset.why); }, true);
  });
}
