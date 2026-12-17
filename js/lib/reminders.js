// Inhalte der Push-Erinnerungen (reine Logik, getestet; läuft auch in der Edge Function „push").

/** Stunde in Berlin (0–23), damit der Abend-Job im Sommer und Winter um 21 Uhr greift */
export const berlinHour = (d = new Date()) => Number(d.toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false })) % 24;
export const REMINDER_HOUR = 21;

/**
 * Abend-Erinnerung: nur wenn heute weder Training noch Tagesstatus eingetragen ist.
 * @param today { sessions: number, status: string|null, planned: {title, status}[] }
 * @returns null oder { title, body, url, tag }
 */
export function eveningMessage({ sessions = 0, status = null, planned = [] }) {
  if (sessions > 0 || status) return null;
  const open = planned.filter(p => !p.status || p.status === 'geplant').map(p => p.title);
  return {
    title: 'Noch kein Training heute',
    body: open.length ? `Geplant war: ${open.join(', ')}. Noch Zeit dafür, oder Ruhetag eintragen?` : 'Noch eine Runde drin, oder Ruhetag eintragen?',
    url: './#/heute',
    tag: 'abend'
  };
}
