// Sichtbare Höhe ohne Tastatur-Bereich als CSS-Variablen, dazu body.kb solange die Bildschirmtastatur offen ist.
let full = 0, width = 0;

export function watchViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    if (vv.scale > 1.01) return; // hineingezoomt: nichts verschieben
    if (vv.width !== width) { width = vv.width; full = 0; } // gedreht: Höhe neu lernen
    full = Math.max(full, vv.height);
    const editing = document.activeElement?.matches?.('input, textarea, select');
    root.style.setProperty('--vvh', `${vv.height}px`);
    root.style.setProperty('--vvt', `${vv.offsetTop}px`);
    document.body.classList.toggle('kb', !!editing && full - vv.height > 120 && matchMedia('(pointer: coarse)').matches);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => setTimeout(update, 50));
  update();
}
