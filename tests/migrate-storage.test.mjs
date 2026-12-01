import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localStore } from '../server/storage.mjs';
import { copyAll, open } from '../tools/migrate-storage.mjs';

test('migrar: copia datos y archivos de una carpeta a otra (y omite rev y site)', async () => {
  const a = localStore(mkdtempSync(join(tmpdir(), 'mig-a-')));
  const b = localStore(mkdtempSync(join(tmpdir(), 'mig-b-')));
  await a.set('meta', { secret: 'x', users: ['u1'] });
  await a.set('user/u1', { id: 'u1', name: 'Ángel', doc: { ledger: [1, 2] } });
  await a.set('message/0001-m', { id: 'm', text: 'hola' });
  await a.set('rev', { v: 'viejo' });
  await a.set('site', { origin: 'https://viejo.netlify.app' });
  await a.setBin('photo/u1/foto-123456', Buffer.from([0xff, 0xd8, 1, 2]), 'image/jpeg');
  await a.setBin('evidence/c1', Buffer.from('video'), 'video/mp4');
  const keys = await a.list('');
  const r = await copyAll(a, b, { keys });
  assert.deepEqual([r.json, r.bin], [3, 2]);
  assert.deepEqual(await b.get('user/u1'), { id: 'u1', name: 'Ángel', doc: { ledger: [1, 2] } });
  assert.equal((await b.get('meta')).secret, 'x'); // la llave de sesiones y los usuarios se conservan
  assert.deepEqual((await b.getBin('photo/u1/foto-123456')).data, Buffer.from([0xff, 0xd8, 1, 2]));
  assert.equal((await b.getBin('evidence/c1')).type, 'video/mp4');
  assert.equal(await b.get('rev'), null);
  assert.equal(await b.get('site'), null);
  assert.throws(() => open('netlify'), /NETLIFY_SITE_ID/);
});
