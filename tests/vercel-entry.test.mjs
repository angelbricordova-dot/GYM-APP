import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.LOCAL_DB_DIR = mkdtempSync(join(tmpdir(), 'lindwyrm-entry-'));
delete process.env.SETUP_CODE;
const { run } = await import('../server/entry.mjs');

test('entrada de Vercel: la ruta de varios tramos llega bien venga en la URL o en ?__p=', async () => {
  // como la manda la regla de rewrite: /api/index?__p=<ruta>&<query original>
  const a = await run(new Request('https://x.vercel.app/api/index?__p=status'));
  assert.equal((await a.json()).setup, false);
  // creo el espacio (POST con cuerpo) y pruebo rutas de DOS tramos autenticadas
  const s = await run(new Request('https://x.vercel.app/api/index?__p=setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ángel', pin: '1234' }) }));
  const { token } = await s.json();
  assert.ok(token);
  const auth = { authorization: `Bearer ${token}` };
  const key = await run(new Request('https://x.vercel.app/api/index?__p=push%2Fkey', { headers: auth }));
  assert.equal(key.status, 200);
  assert.ok((await key.json()).key.length > 40);
  const since = await run(new Request('https://x.vercel.app/api/index?__p=space%2Fsince', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ date: '2025-12-07' }) }));
  assert.equal((await since.json()).since, '2025-12-07');
  // la query original se conserva (meAt) y la ruta directa /api/... también sirve
  const sync = await run(new Request('https://x.vercel.app/api/index?__p=sync&meAt=0', { headers: auth }));
  assert.equal(sync.status, 200);
  assert.equal((await sync.json()).since, '2025-12-07');
  const direct = await run(new Request('https://x.vercel.app/api/push/key', { headers: auth }));
  assert.equal(direct.status, 200);
});
