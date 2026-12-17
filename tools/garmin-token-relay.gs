/**
 * Garmin-Token-Relay für die Fitness-App (Google Apps Script).
 *
 * Warum: Garmin gibt seit Dezember 2026 keine Personal-API-Tokens an Server in Rechenzentren
 * (Supabase, AWS, Azure) aus. Von Google Apps Script aus klappt es. Dieses Script holt alle
 * 12 Stunden einen Token (24 h gültig) und gibt ihn an die App weiter. Die App gleicht danach
 * die letzten 3 Tage ab, der nächtliche Abgleich nutzt den Token ebenfalls.
 *
 * Einrichten:
 * 1. script.google.com → Neues Projekt, diesen Code einfügen, speichern.
 * 2. Projekteinstellungen (Zahnrad) → Script-Properties:
 *      GARMIN_API_KEY = dein Garmin-Personal-API-Schlüssel
 *      RELAY_KEY      = der Schlüssel aus der App (Mehr → Garmin → Relay-Schlüssel)
 * 3. Funktion „einrichten" einmal ausführen und die Berechtigungen bestätigen.
 *    Sie holt sofort einen Token und legt den Zeitauslöser (alle 12 Stunden) an.
 * Neuer Garmin-Schlüssel: nur GARMIN_API_KEY hier und in GitHub ersetzen.
 */
const TOKEN_URL = 'https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token';
const APP_URL = 'https://gipkeigytjuoodhjcuyr.supabase.co/functions/v1/garmin';

function tokenWeitergeben() {
  const props = PropertiesService.getScriptProperties();
  const key = (props.getProperty('GARMIN_API_KEY') || '').trim();
  const relay = (props.getProperty('RELAY_KEY') || '').trim();
  if (!key || !relay) throw new Error('Script-Properties GARMIN_API_KEY und RELAY_KEY eintragen');

  const res = UrlFetchApp.fetch(TOKEN_URL, {
    method: 'post', headers: { Authorization: 'ApiKey ' + key, Accept: '*/*' }, muteHttpExceptions: true
  });
  const code = res.getResponseCode(), token = res.getContentText().trim();
  if (code !== 200 || !token) throw new Error('Garmin-Token: HTTP ' + code + ' ' + token.slice(0, 200));

  const out = UrlFetchApp.fetch(APP_URL, {
    method: 'post', contentType: 'application/json', headers: { 'x-relay-key': relay },
    payload: JSON.stringify({ action: 'token', token: token }), muteHttpExceptions: true
  });
  console.log('App: HTTP ' + out.getResponseCode() + ' ' + out.getContentText().slice(0, 500));
  if (out.getResponseCode() !== 200) throw new Error('App hat den Token abgelehnt: ' + out.getContentText().slice(0, 300));
}

function einrichten() {
  tokenWeitergeben();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tokenWeitergeben').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tokenWeitergeben').timeBased().everyHours(12).create();
  console.log('Fertig: Token übergeben, Auslöser alle 12 Stunden angelegt.');
}
