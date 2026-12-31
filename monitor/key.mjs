export function parseKey(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 300) throw Error('badkey');
  const m = s.match(/^https:\/\/api\.day\.app\/([A-Za-z0-9_-]{8,128})(?:\/.*)?$/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{8,128}$/.test(s)) return s;
  throw Error('badkey');
}
