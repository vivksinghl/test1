export async function api(method, path, body) {
  let r;
  try {
    r = await fetch(`/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('The lab server is not running. Start it again with ./start.sh.');
  }
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error ?? `Request failed (${r.status})`);
  return json;
}

export function download(path) {
  const a = document.createElement('a');
  a.href = `/api${path}`;
  a.download = '';
  a.click();
}
