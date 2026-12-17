// Rolle (Rollentrainer): Bluetooth-Parser, Zusammenfassung, TCX. Übernommen aus joernsvw/Rollentrainer.
// Läuft im Browser, in Node-Tests und in den Edge Functions (TCX für den Strava-Upload).
// Ein Messpunkt: [zeit ms, watt, m/s, U/min, meter, puls]

/** Cycling Power Measurement (0x2A63) @param {DataView} dv */
export function parseCP(dv) {
  let o = 0;
  const f = dv.getUint16(o, true); o += 2;
  const power = dv.getInt16(o, true); o += 2;
  if (f & 0x01) o += 1;              // Pedal Power Balance
  if (f & 0x04) o += 2;              // Accumulated Torque
  let wheel = null, crank = null;
  if (f & 0x10) { wheel = { revs: dv.getUint32(o, true), time: dv.getUint16(o + 4, true), unit: 2048 }; o += 6; }
  if (f & 0x20) { crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true), unit: 1024 }; o += 4; }
  return { power, wheel, crank };
}

/** CSC Measurement (0x2A5B) @param {DataView} dv */
export function parseCSC(dv) {
  let o = 0;
  const f = dv.getUint8(o); o += 1;
  let wheel = null, crank = null;
  if (f & 0x01) { wheel = { revs: dv.getUint32(o, true), time: dv.getUint16(o + 4, true), unit: 1024 }; o += 6; }
  if (f & 0x02) { crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true), unit: 1024 }; o += 4; }
  return { wheel, crank };
}

/** Heart Rate Measurement (0x2A37) @param {DataView} dv */
export function parseHR(dv) {
  return (dv.getUint8(0) & 0x01) ? dv.getUint16(1, true) : dv.getUint8(1);
}

const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/**
 * @param {number[][]} samples @param {number} start @param {number} activeMs @param {number} distance
 */
export function summarize(samples, start, activeMs, distance) {
  const pw = samples.map(s => s[1]);
  const cads = samples.map(s => s[3]).filter(c => c > 0);
  const hrs = samples.map(s => s[5]).filter(h => h > 0);
  return {
    id: start, start, activeMs, distance,
    avgP: avg(pw), maxP: pw.length ? Math.max(...pw) : 0,
    avgC: avg(cads), avgHr: avg(hrs), maxHr: hrs.length ? Math.max(...hrs) : 0,
    samples
  };
}

/** Training → rolle_workouts-Zeile (ohne user_id) */
export function toRow(w) {
  return {
    start_at: new Date(w.start).toISOString(), active_ms: Math.round(w.activeMs), distance_m: Math.round(w.distance),
    avg_power: Math.round(w.avgP) || null, max_power: Math.round(w.maxP) || null, avg_cadence: Math.round(w.avgC) || null,
    avg_hr: Math.round(w.avgHr) || null, max_hr: Math.round(w.maxHr) || null, samples: w.samples
  };
}
/** rolle_workouts-Zeile → Training */
export function fromRow(r) {
  const start = Date.parse(r.start_at);
  return {
    id: start, dbId: r.id, start, activeMs: r.active_ms, distance: Number(r.distance_m), avgP: Number(r.avg_power || 0), maxP: Number(r.max_power || 0),
    avgC: Number(r.avg_cadence || 0), avgHr: Number(r.avg_hr || 0), maxHr: Number(r.max_hr || 0), samples: r.samples || [],
    stravaId: r.strava_activity_id || null, uploadId: r.strava_upload_id || null
  };
}

/** Training → activities-Zeile (source rolle), damit es im Verlauf zählt und mit dem Strava-Upload zusammengeführt wird */
export function toActivity(w) {
  const lastT = w.samples.length ? w.samples[w.samples.length - 1][0] : w.start + w.activeMs;
  const end = Math.max(lastT, w.start + w.activeMs);
  return {
    source: 'rolle', external_id: String(w.start), category: 'rad', subtype: 'rolle', sport_type: 'VirtualRide', name: 'Rolle',
    start_at: new Date(w.start).toISOString(), end_at: new Date(end).toISOString(),
    duration_s: Math.round((end - w.start) / 1000), moving_s: Math.round(w.activeMs / 1000), distance_m: Math.round(w.distance) || null,
    hr_avg: Math.round(w.avgHr) || null, hr_max: Math.round(w.maxHr) || null,
    raw: { avg_watt: Math.round(w.avgP), max_watt: Math.round(w.maxP), avg_cadence: Math.round(w.avgC) }
  };
}

/** TCX für Strava (Sport Biking, Watt und Geschwindigkeit als Erweiterung) */
export function buildTCX(w) {
  const iso = t => new Date(t).toISOString();
  const avgC = Math.round(w.avgC);
  const maxS = w.samples.length ? Math.max(...w.samples.map(s => s[2])) : 0;
  const pts = w.samples.map(([t, p, v, c, d, h]) =>
    `<Trackpoint><Time>${iso(t)}</Time><DistanceMeters>${d}</DistanceMeters>` +
    (h > 0 ? `<HeartRateBpm><Value>${h}</Value></HeartRateBpm>` : '') +
    `<Cadence>${Math.min(c, 254)}</Cadence>` +
    `<Extensions><ns3:TPX><ns3:Speed>${v}</ns3:Speed><ns3:Watts>${p}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Id>${iso(w.start)}</Id>
<Lap StartTime="${iso(w.start)}"><TotalTimeSeconds>${Math.round(w.activeMs / 1000)}</TotalTimeSeconds><DistanceMeters>${Math.round(w.distance)}</DistanceMeters>
<MaximumSpeed>${maxS}</MaximumSpeed><Calories>0</Calories>${w.avgHr ? `<AverageHeartRateBpm><Value>${Math.round(w.avgHr)}</Value></AverageHeartRateBpm><MaximumHeartRateBpm><Value>${w.maxHr}</Value></MaximumHeartRateBpm>` : ''}<Intensity>Active</Intensity><Cadence>${Math.min(avgC, 254)}</Cadence><TriggerMethod>Manual</TriggerMethod>
<Track>
${pts}
</Track>
<Extensions><ns3:LX><ns3:AvgWatts>${Math.round(w.avgP)}</ns3:AvgWatts><ns3:MaxWatts>${Math.round(w.maxP)}</ns3:MaxWatts></ns3:LX></Extensions>
</Lap><Creator xsi:type="Device_t" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Name>Rolle</Name></Creator></Activity></Activities>
</TrainingCenterDatabase>`;
}

/** Dateiname wie in der alten Rolle-App */
export function tcxName(w) {
  const d = new Date(w.start), p = n => String(n).padStart(2, '0');
  return `rolle-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.tcx`;
}

/** TCX-Text → Training (ohne DOMParser, damit es auch in Tests läuft) */
export function parseTCX(text) {
  const tag = (s, name) => { const m = s.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`)); return m ? m[1].trim() : ''; };
  const tps = text.match(/<(?:\w+:)?Trackpoint\b[\s\S]*?<\/(?:\w+:)?Trackpoint>/g) || [];
  const samples = tps.map(tp => [
    Date.parse(tag(tp, 'Time')), Math.round(+tag(tp, 'Watts') || 0), +(+tag(tp, 'Speed') || 0).toFixed(2),
    Math.round(+tag(tp, 'Cadence') || 0), Math.round(+tag(tp, 'DistanceMeters') || 0), Math.round(+tag(tag(tp, 'HeartRateBpm'), 'Value') || +tag(tp, 'HeartRateBpm') || 0)
  ]).filter(x => !isNaN(x[0]));
  if (!samples.length) throw new Error('In der Datei sind keine Messpunkte.');
  const laps = text.match(/<(?:\w+:)?Lap\b[\s\S]*?<\/(?:\w+:)?Lap>/g) || [];
  const lapVal = (l, name) => { const noTrack = l.replace(/<(?:\w+:)?Track\b[\s\S]*?<\/(?:\w+:)?Track>/, ''); return +tag(noTrack, name) || 0; };
  const start = Date.parse(tag(text, 'Id')) || samples[0][0];
  const activeMs = laps.reduce((a, l) => a + lapVal(l, 'TotalTimeSeconds'), 0) * 1000 || samples.length * 1000;
  const distance = laps.reduce((a, l) => a + lapVal(l, 'DistanceMeters'), 0) || samples[samples.length - 1][4];
  return summarize(samples, start, activeMs, distance);
}
