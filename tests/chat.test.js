import test from 'node:test';
import assert from 'node:assert/strict';
import { markdown } from '../js/lib/markdown.js';
import { transcript, joinText, speechError } from '../js/lib/speech.js';
import { sseEvents } from '../js/lib/sse.js';

const res = (...t) => t.map(x => [{ transcript: x }]);

test('Markdown: Text und Liste ohne Leerzeile dazwischen', () => {
  assert.equal(markdown('Plan:\n- **Di** locker\n- Do Fußball\nPasst?'), '<p>Plan:</p><ul><li><b>Di</b> locker</li><li>Do Fußball</li></ul><p>Passt?</p>');
});
test('Markdown: Überschrift, Nummern, kursiv, Code, Tabelle', () => {
  assert.equal(markdown('## Woche\n2. a\n3. *b*'), '<h4>Woche</h4><ol start="2"><li>a</li><li><i>b</i></li></ol>');
  assert.equal(markdown('`a*b*c` 5*3*2'), '<p><code>a*b*c</code> 5*3*2</p>');
  assert.match(markdown('| Tag | km |\n|---|---|\n| Mo | 8 |'), /<th>Tag<\/th>.*<td>8<\/td>/);
});
test('Markdown: HTML und gefährliche Links bleiben Text', () => {
  assert.equal(markdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.ok(!markdown('[x](javascript:alert(1))').includes('<a'));
  assert.ok(!markdown('[x](https://a.de/"onclick="b)').includes('"onclick'));
});
test('Markdown: halbfertiger Text bricht nicht', () => {
  for (const t of ['**fe', '| a | b |', '| a | b |\n|--', '- ', '#', '`x']) assert.equal(typeof markdown(t), 'string');
});
test('Diktat: Android-Wiederholungen werden ersetzt, echte Abschnitte angehängt', () => {
  assert.equal(transcript(res('lauf', 'Lauf morgen', 'lauf morgen früh')), 'lauf morgen früh');
  assert.equal(transcript(res('Wie war die Woche', ' und was kommt morgen')), 'Wie war die Woche und was kommt morgen');
  assert.equal(transcript(res('Lauf', 'Laufen')), 'Lauf Laufen');
  assert.equal(transcript(res('', 'ja')), 'ja');
});
test('Diktat: Text anhängen und Fehlertexte', () => {
  assert.equal(joinText('Hallo ', ' Coach'), 'Hallo Coach');
  assert.equal(joinText('', 'x'), 'x');
  assert.equal(speechError('no-speech'), null);
  assert.match(speechError('not-allowed'), /gesperrt/);
});
test('SSE: über Chunk-Grenzen, mit Umlauten und Ping', async () => {
  const bytes = new TextEncoder().encode(': ping\n\ndata: {"t":"für"}\n\ndata: {"t":2}\n\n');
  const body = new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close(); } });
  const out = []; for await (const e of sseEvents(body)) out.push(e);
  assert.deepEqual(out, [{ t: 'für' }, { t: 2 }]);
});
