// Kleines, sicheres Markdown für Coach-Antworten: erst alles escapen, dann nur bekannte Formen in HTML wandeln.
// Verträgt halbfertigen Text, weil Antworten Stück für Stück ankommen.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);

/** Zeilen-Formatierung: `code`, **fett**, *kursiv*, [Text](https://…) */
export function inline(t) {
  return esc(t).split(/(`[^`]+`)/).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${part.slice(1, -1)}</code>`;
    return part
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<i>$2</i>');
  }).join('');
}

const BULLET = /^\s*[-•*] +(.*)$/, NUMBER = /^\s*(\d+)[.)] +(.*)$/, HEAD = /^#{1,6} +(.*)$/, RULE = /^\s*(-{3,}|\*{3,})\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

export function markdown(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; continue; }
    if (RULE.test(l)) { out.push('<hr>'); i++; continue; }
    if ((m = l.match(HEAD))) { out.push(`<h4>${inline(m[1])}</h4>`); i++; continue; }
    if (l.includes('|') && lines[i + 1]?.includes('|') && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(l), rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      out.push(`<div class="tbl"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
        rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (BULLET.test(l)) {
      const items = [];
      for (; i < lines.length && (m = lines[i].match(BULLET)); i++) items.push(`<li>${inline(m[1])}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if ((m = l.match(NUMBER))) {
      const start = Number(m[1]), items = [];
      for (; i < lines.length && (m = lines[i].match(NUMBER)); i++) items.push(`<li>${inline(m[2])}</li>`);
      out.push(`<ol${start !== 1 ? ` start="${start}"` : ''}>${items.join('')}</ol>`);
      continue;
    }
    const para = [inline(l)];
    for (i++; i < lines.length && lines[i].trim() && ![BULLET, NUMBER, HEAD, RULE].some(r => r.test(lines[i])); i++) para.push(inline(lines[i]));
    out.push(`<p>${para.join('<br>')}</p>`);
  }
  return out.join('');
}
