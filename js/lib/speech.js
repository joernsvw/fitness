// Reine Logik der Spracheingabe (ohne Browser testbar).

/** Zwei Textstücke mit genau einem Leerzeichen verbinden. */
export function joinText(a, b) {
  const x = String(a || '').trimEnd(), y = String(b || '').trim();
  return x && y ? `${x} ${y}` : x || y;
}

/**
 * Ergebnisse einer Erkennungs-Sitzung zu einem Text zusammensetzen.
 * Chrome auf Android liefert statt neuer Abschnitte oft den bisherigen Satz noch einmal, nur länger
 * („lauf", „lauf morgen", „lauf morgen früh"). Solche Wiederholungen ersetzen den Vorgänger.
 */
export function transcript(results) {
  const parts = [];
  for (const r of Array.from(results || [])) {
    const t = String(r?.[0]?.transcript || '').trim();
    if (!t) continue;
    const prev = parts.at(-1);
    const a = prev?.toLowerCase(), b = t.toLowerCase();
    if (prev && (b === a || b.startsWith(a + ' '))) parts[parts.length - 1] = t;
    else parts.push(t);
  }
  return parts.join(' ');
}

/** Fehlercodes der Web Speech API als Klartext. null = kein Fehler, den man zeigen muss. */
export function speechError(code) {
  switch (code) {
    case 'no-speech': case 'aborted': return null;
    case 'not-allowed': return 'Das Mikrofon ist für die App gesperrt. Erlaube es in den App-Infos oder in Chrome unter Website-Einstellungen → Mikrofon.';
    case 'service-not-allowed': return 'Die Spracherkennung ist auf diesem Gerät ausgeschaltet.';
    case 'audio-capture': return 'Kein Mikrofon gefunden, oder eine andere App benutzt es gerade.';
    case 'network': return 'Die Spracherkennung braucht Internet. Versuch es gleich noch mal.';
    case 'language-not-supported': return 'Dein Gerät kann Deutsch hier noch nicht erkennen.';
    default: return 'Die Spracheingabe hat nicht geklappt. Versuch es noch mal.';
  }
}
