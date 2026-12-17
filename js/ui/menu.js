// Eigenes Auswahlmenü (statt nativem <select>): Pill-Knopf, darunter eine kleine Liste im App-Stil.
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * HTML für den Knopf. Mit bindMenu() aktivieren.
 * @param {{ value: string, label: string, color?: string }[]} options
 */
export function menuHtml(id, options, value) {
  const cur = options.find(o => o.value === value) || options[0];
  return `<div class="menu" data-menu="${esc(id)}">
    <button class="pick" type="button" aria-haspopup="listbox" aria-expanded="false">${cur.color ? `<span class="dot" style="background:${cur.color}"></span>` : ''}<span>${esc(cur.label)}</span><span class="chev" aria-hidden="true">▾</span></button>
    <ul class="menu-list" role="listbox" hidden>${options.map(o => `<li role="option" aria-selected="${o.value === cur.value}" data-v="${esc(o.value)}" tabindex="-1">
      ${o.color ? `<span class="dot" style="background:${o.color}"></span>` : '<span class="dot"></span>'}<span>${esc(o.label)}</span>${o.value === cur.value ? '<span class="ok" aria-hidden="true">✓</span>' : ''}</li>`).join('')}</ul>
  </div>`;
}

/** Öffnen/Schließen, Auswahl per Klick oder Tastatur. onChange(value) bei neuer Auswahl. */
export function bindMenu(root, id, onChange) {
  const m = root.querySelector(`[data-menu="${id}"]`);
  if (!m) return;
  const btn = m.querySelector('.pick'), list = m.querySelector('.menu-list');
  const items = [...list.querySelectorAll('li')];
  const close = () => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); m.classList.remove('open'); document.removeEventListener('pointerdown', outside, true); };
  const outside = e => { if (!m.contains(e.target)) close(); };
  const open = () => {
    list.hidden = false; btn.setAttribute('aria-expanded', 'true'); m.classList.add('open');
    (items.find(i => i.getAttribute('aria-selected') === 'true') || items[0]).focus();
    document.addEventListener('pointerdown', outside, true);
  };
  btn.onclick = () => (list.hidden ? open() : close());
  items.forEach((li, k) => {
    li.onclick = () => { close(); if (li.getAttribute('aria-selected') !== 'true') onChange(li.dataset.v); };
    li.onkeydown = e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(k + 1, items.length - 1)].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(k - 1, 0)].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); }
    };
  });
}
