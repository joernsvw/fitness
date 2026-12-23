// Server-Sent Events aus einem Fetch-Body lesen: liefert je „data:"-Block das geparste JSON.
export async function* sseEvents(body) {
  const reader = body.getReader(), dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      let end;
      while ((end = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, end).split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
        buf = buf.slice(end + 2);
        if (data) yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally { reader.cancel().catch(() => {}); }
}
