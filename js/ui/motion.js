// Kleine Bewegungs-Helfer. Regeln: Eintritt mit ease-out, Listen um 30 ms versetzt,
// Bewegungen mit ease-in-out, Ausgänge 20 % kürzer, kein Federn, alles aus bei "weniger Bewegung".
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const STAGGER_MS = 30;
const MAX_STAGGER = 10;

/** Neue Ansicht einblenden: Karten und Listenzeilen kommen leicht versetzt von unten. */
export function enterView(el) {
  if (reduced()) return;
  const items = [...el.children];
  items.forEach((c, i) => c.style.setProperty('--i', Math.min(i, MAX_STAGGER)));
  el.querySelectorAll('.list, .wklog').forEach(list =>
    [...list.children].forEach((li, i) => li.style.setProperty('--j', Math.min(i, MAX_STAGGER))));
  el.classList.remove('enter');
  void el.offsetWidth; // Neustart der Animation erzwingen
  el.classList.add('enter');
  const total = 260 + STAGGER_MS * MAX_STAGGER * 2;
  clearTimeout(enterView.t);
  enterView.t = setTimeout(() => el.classList.remove('enter'), total);
}

/** Ein gemeinsamer Marker gleitet zwischen den Tabs, statt dass jeder Tab seinen eigenen hat. */
export function moveTabIndicator(bar) {
  let ind = bar.querySelector('.ind');
  if (!ind) { ind = document.createElement('i'); ind.className = 'ind'; ind.setAttribute('aria-hidden', 'true'); bar.prepend(ind); }
  const a = bar.querySelector('a.active');
  if (!a) { ind.style.opacity = '0'; return; }
  if (!a.offsetWidth) return; // Leiste ist gerade ausgeblendet (Tastatur offen)
  const first = !ind.dataset.placed;
  if (first) ind.style.transition = 'none';
  ind.style.opacity = '1';
  ind.style.transform = `translateX(${a.offsetLeft + a.offsetWidth / 2 - 14}px)`;
  if (first) { void ind.offsetWidth; ind.style.transition = ''; ind.dataset.placed = '1'; }
}

/** Kurzer Puls als Bestätigung, ohne Nachfedern. */
export function pulse(node) {
  if (!node || reduced()) return;
  node.classList.remove('pulse');
  void node.offsetWidth;
  node.classList.add('pulse');
  node.addEventListener('animationend', () => node.classList.remove('pulse'), { once: true });
}

/** Sheet ausblenden (kürzer als das Einblenden) und dann schließen. */
export function closeSheet(d) {
  if (!d.open) return;
  if (reduced()) { d.close(); return; }
  const token = {};
  d._closing = token;
  d.classList.add('closing');
  const done = () => {
    if (d._closing !== token) return; // inzwischen neu geöffnet
    d._closing = null;
    d.classList.remove('closing');
    if (d.open) d.close();
  };
  d.addEventListener('animationend', done, { once: true });
  setTimeout(done, 260); // falls animationend ausbleibt
}

/** Vor dem (Neu-)Öffnen: ein laufendes Ausblenden abbrechen. */
export function cancelClose(d) {
  d._closing = null;
  d.classList.remove('closing');
}
