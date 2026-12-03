import { test } from 'node:test';
import assert from 'node:assert/strict';

// Sin LOCAL_DB_DIR y con las variables de Redis: el servidor usa el almacenamiento de Vercel (aquí con un Redis y un Blob falsos en memoria).
delete process.env.LOCAL_DB_DIR;
delete process.env.SETUP_CODE;
process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 'tok';

const redis = new Map();
const blobs = new Map();
let commands = 0;
const { _vercel } = await import('../server/storage.mjs');
const glob = (pat) => new RegExp(`^${pat.replace(/\\(.)/g, (_, c) => `\u0000${c.charCodeAt(0)}\u0000`).replace(/[.+^${}()|]/g, '\\$&').replace(/\*/g, '.*').replace(/\u0000(\d+)\u0000/g, (_, n) => `\\${String.fromCharCode(+n)}`)}$`);
_vercel.fetch = async (url, opts) => {
  assert.equal(opts.headers.authorization, 'Bearer tok');
  const [c, ...a] = JSON.parse(opts.body);
  commands++;
  let result;
  if (c === 'GET') result = redis.get(a[0]) ?? null;
  else if (c === 'SET') { redis.set(a[0], a[1]); result = 'OK'; }
  else if (c === 'DEL') result = redis.delete(a[0]) ? 1 : 0;
  else if (c === 'MGET') result = a.map((k) => redis.get(k) ?? null);
  else if (c === 'SCAN') { const re = glob(a[2]); result = ['0', [...redis.keys()].filter((k) => re.test(k))]; }
  else return new Response(JSON.stringify({ error: `comando ${c}` }), { status: 400 });
  return new Response(JSON.stringify({ result }), { status: 200 });
};
_vercel.blob = {
  put: async (path, body, o) => { assert.equal(o.access, 'private'); blobs.set(path, { data: Buffer.from(body), type: o.contentType }); return { pathname: path }; },
  get: async (path) => { const b = blobs.get(path); return b ? { statusCode: 200, stream: new Response(b.data).body, blob: { contentType: b.type } } : null; },
  del: async (path) => { blobs.delete(path); },
  list: async ({ prefix }) => ({ blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false }),
};
const { default: api } = await import('../server/handler.mjs');

const call = async (method, path, { token, body, raw, type } = {}) => {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body && !raw) headers['content-type'] = 'application/json';
  if (type) headers['content-type'] = type;
  const res = await api(new Request(`https://lindwyrm.vercel.app/api${path}`, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) }));
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
let A, B;

test('la app completa funciona sobre Redis + Blob (crear espacio, unirse, notas, retos, fotos)', async () => {
  A = (await call('POST', '/setup', { body: { name: 'Ángel', pin: '1234' } })).data;
  B = (await call('POST', '/join', { body: { name: 'Angélica', pin: '4321', inviteCode: A.inviteCode, pact: 'acepto mi amor te amo mucho' } })).data;
  assert.ok(A.token && B.token);
  assert.ok([...redis.keys()].every((k) => k.startsWith('lw:'))); // todo con prefijo
  await call('POST', '/messages', { token: A.token, body: { text: 'hola', kind: 'text' } });
  const s = (await call('GET', '/sync?meAt=0', { token: B.token })).data;
  assert.ok(s.messages.some((m) => m.text === 'hola'));
  assert.ok(s.rev);
  const c = (await call('POST', '/challenges', { token: A.token, body: { title: '10 flexiones', points: 10 } })).data.challenge;
  assert.equal((await call('GET', '/sync?meAt=0', { token: B.token })).data.challenges[0].id, c.id);
});

test('las fotos y las evidencias van a Blob (privado), no a Redis; se leen, se listan y se borran', async () => {
  assert.equal((await call('POST', '/photo?id=foto-123456', { token: A.token, raw: jpeg, type: 'image/jpeg' })).status, 200);
  assert.ok(blobs.has(`bin/photo/${A.uid}/foto-123456`));
  assert.ok(![...redis.keys()].some((k) => k.includes('photo/')));
  const got = await call('GET', `/photo/${A.uid}/foto-123456`, { token: B.token });
  assert.equal(got.status, 200);
  assert.deepEqual(got.data, jpeg);
  assert.equal((await call('GET', `/photo/${A.uid}/otra-foto-1`, { token: B.token })).status, 404);
  // evidencia de un reto (video)
  const ch = (await call('GET', '/sync?meAt=0', { token: B.token })).data.challenges[0];
  await call('POST', `/challenges/${ch.id}/start`, { token: B.token });
  const ev = await call('POST', `/challenges/${ch.id}/evidence`, { token: B.token, raw: Buffer.from('video-de-prueba'), type: 'video/mp4' });
  assert.equal(ev.status, 200);
  assert.ok(blobs.has(`bin/evidence/${ch.id}`));
  const back = await call('GET', `/challenges/${ch.id}/evidence`, { token: A.token });
  assert.equal(back.data.toString(), 'video-de-prueba');
  // eliminar a la persona borra sus fotos
  await call('POST', '/me/delete', { token: A.token });
  assert.ok(![...blobs.keys()].some((k) => k.startsWith(`bin/photo/${A.uid}/`)));
});

test('sync liviano: cuando nada cambió casi no se consulta Redis', async () => {
  const full = (await call('GET', '/sync?meAt=0', { token: B.token })).data;
  commands = 0;
  const same = (await call('GET', `/sync?meAt=0&partnerAt=0&rev=${full.rev}`, { token: B.token })).data;
  assert.equal(same.messages, undefined);
  assert.ok(commands <= 8, `usó ${commands} comandos`);
});

test('tarea horaria: solo con CRON_SECRET y la clave correcta', async () => {
  const get = (path, headers = {}) => api(new Request(`https://lindwyrm.vercel.app/api${path}`, { headers }));
  assert.equal((await get('/cron')).status, 404); // sin CRON_SECRET configurado no existe
  process.env.CRON_SECRET = 's3cret';
  assert.equal((await get('/cron')).status, 401);
  assert.equal((await get('/cron?key=mala')).status, 401);
  const ok = await get('/cron?key=s3cret');
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ok, true);
  assert.equal((await get('/cron', { authorization: 'Bearer s3cret' })).status, 200); // así la llama el cron de Vercel
  delete process.env.CRON_SECRET;
});

test('diagnóstico del servidor: dice si Redis y Blob funcionan', async () => {
  const r = await call('GET', '/diag', { token: B.token });
  assert.deepEqual([r.data.storage, r.data.redis, r.data.blob], ['vercel', 'ok', 'ok']);
  assert.equal(r.data.vars.KV_REST_API_URL, true);
  // si Blob falla (p. ej. tienda pública en vez de privada), el mensaje lo dice
  const real = _vercel.blob.put;
  _vercel.blob.put = async () => { throw new Error('Vercel Blob: Cannot use private access on a public store'); };
  const bad = await call('GET', '/diag', { token: B.token });
  assert.match(bad.data.blob, /falla: .*private access/);
  assert.equal(bad.data.redis, 'ok');
  _vercel.blob.put = real;
  assert.equal((await call('GET', '/diag')).status, 401); // solo con sesión
});
