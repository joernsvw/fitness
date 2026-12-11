// Kleine DOM-Helfer ohne Framework.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);

export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}

/** Bottom-Sheet öffnen. `render(inner, close)` füllt den Inhalt. */
export function openSheet(title, render) {
  const d = $('#sheet');
  d.innerHTML = `<div class="inner"><h2><span>${esc(title)}</span><button class="x" aria-label="Schließen">×</button></h2><div class="body"></div></div>`;
  const close = () => d.close();
  $('.x', d).onclick = close;
  d.onclick = e => { if (e.target === d) close(); };
  render($('.body', d), close);
  d.showModal();
}
