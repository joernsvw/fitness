// Diktat über die Spracherkennung des Browsers (Web Speech API).
// Das Mikrofon wählt dabei immer das Handy: Chrome auf Android nimmt hier keine eigene Tonspur an.
import { joinText, transcript, speechError } from '../lib/speech.js';

const Recognition = () => window.SpeechRecognition || window.webkitSpeechRecognition;
export const dictationSupported = () => !!Recognition();

const MAX_QUIET = 3; // so viele Durchgänge ohne ein Wort, dann hört es von selbst auf

/**
 * onText(text): bisher Gesagtes; onEnd(text, fehler): fertig (auch von selbst nach langer Stille).
 * Rückgabe: { stop(): Promise<text>, cancel() }
 */
export function startDictation({ onText, onEnd, lang = 'de-DE' }) {
  const android = /android/i.test(navigator.userAgent);
  let done = '', session = '', quiet = 0, stopping = false, finished = false, error = null, rec = null, resolveStop, killer;

  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(killer);
    done = joinText(done, session); session = '';
    onEnd(done, error);
    resolveStop?.(done);
  };
  const listen = () => {
    session = '';
    rec = new (Recognition())();
    rec.lang = lang;
    rec.interimResults = true;
    // Auf Android verdoppelt der Dauermodus Text, deshalb dort Satz für Satz und danach neu starten.
    rec.continuous = !android;
    rec.onresult = e => { if (finished) return; session = transcript(e.results); quiet = 0; onText(joinText(done, session)); };
    rec.onerror = e => { const msg = speechError(e.error); if (msg) { error = msg; stopping = true; } };
    rec.onend = () => {
      if (finished) return;
      if (!session) quiet++;
      if (stopping || quiet >= MAX_QUIET) return finish();
      done = joinText(done, session);
      try { listen(); } catch { finish(); }
    };
    rec.start();
  };
  listen();

  return {
    stop() {
      if (finished) return Promise.resolve(done);
      stopping = true;
      return new Promise(res => {
        resolveStop = res;
        killer = setTimeout(finish, 1500); // falls der Browser kein Ende meldet
        try { rec.stop(); } catch { finish(); }
      });
    },
    cancel() { finished = true; clearTimeout(killer); try { rec.abort(); } catch { /* schon beendet */ } }
  };
}
