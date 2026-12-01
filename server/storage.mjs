// Almacenamiento clave→valor. En Vercel usa Upstash Redis + Vercel Blob; en Netlify (antes) Netlify Blobs; en local (LOCAL_DB_DIR) archivos.
// Así el mismo handler corre en producción y en pruebas sin servicios externos.
import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const enc = encodeURIComponent;
const dec = decodeURIComponent;

export function localStore(dir) {
  const file = (k) => join(dir, enc(k));
  const ready = mkdir(dir, { recursive: true });
  return {
    async get(key) {
      await ready;
      try { return JSON.parse(await readFile(file(key), 'utf8')); } catch { return null; }
    },
    async set(key, value) {
      await ready;
      await writeFile(file(key), JSON.stringify(value));
    },
    async del(key) {
      await ready;
      await rm(file(key), { force: true });
      await rm(file(key + '.meta'), { force: true });
    },
    async list(prefix) {
      await ready;
      return (await readdir(dir)).map(dec).filter((k) => k.startsWith(prefix) && !k.endsWith('.meta')).sort();
    },
    async getBin(key) {
      await ready;
      try {
        const meta = JSON.parse(await readFile(file(key + '.meta'), 'utf8'));
        return { data: await readFile(file(key)), type: meta.type };
      } catch { return null; }
    },
    async setBin(key, data, type) {
      await ready;
      await writeFile(file(key), data);
      await writeFile(file(key + '.meta'), JSON.stringify({ type }));
    },
  };
}

export function blobStore(opts = {}) {
  let storePromise;
  const store = () =>
    (storePromise ||= import('@netlify/blobs').then(({ getStore }) => getStore({ name: 'gymduo', consistency: 'strong', ...opts })));
  return {
    async get(key) { return (await store()).get(key, { type: 'json' }); },
    async set(key, value) { await (await store()).setJSON(key, value); },
    async del(key) { await (await store()).delete(key); },
    async list(prefix) {
      const { blobs } = await (await store()).list({ prefix });
      return blobs.map((b) => b.key).sort();
    },
    async getBin(key) {
      const r = await (await store()).getWithMetadata(key, { type: 'arrayBuffer' });
      return r ? { data: Buffer.from(r.data), type: r.metadata?.type || 'image/jpeg' } : null;
    },
    async setBin(key, data, type) { await (await store()).set(key, data, { metadata: { type } }); },
  };
}

// ---------- Vercel: Upstash Redis (datos, lecturas frecuentes) + Vercel Blob privado (fotos y videos) ----------
// Redis por REST (sin dependencias). Variables: KV_REST_API_URL / KV_REST_API_TOKEN (o UPSTASH_REDIS_REST_URL / _TOKEN).
// Vercel Blob: BLOB_READ_WRITE_TOKEN (la pone Vercel al conectar la tienda; debe ser una tienda PRIVADA).
const BIN_PREFIXES = ['photo/', 'evidence/']; // claves binarias: van a Blob; todo lo demás a Redis
export const isBin = (k) => BIN_PREFIXES.some((p) => k.startsWith(p));
export const _vercel = { blob: null, fetch: null }; // las pruebas lo reemplazan
let blobLib;
const blobSdk = () => _vercel.blob || (blobLib ||= import('@vercel/blob'));

export function vercelStore() {
  const base = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const P = 'lw:';
  const cmd = async (...args) => {
    const res = await (_vercel.fetch || fetch)(base, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) throw new Error(`Redis: ${j.error || res.status}`);
    return j.result;
  };
  const esc = (t) => t.replace(/[\\*?[\]]/g, '\\$&'); // en MATCH, esos caracteres son comodines
  const parse = (v) => (v == null ? null : JSON.parse(v));
  const listBlobs = async (prefix) => {
    const { list } = await blobSdk();
    const out = [];
    let cursor;
    do {
      const r = await list({ prefix: `bin/${prefix}`, cursor, limit: 1000 });
      for (const b of r.blobs) out.push(b.pathname.slice(4));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out.sort();
  };
  return {
    async get(key) { return parse(await cmd('GET', P + key)); },
    async getMany(keys) {
      const out = [];
      for (let i = 0; i < keys.length; i += 100) out.push(...(await cmd('MGET', ...keys.slice(i, i + 100).map((k) => P + k))).map(parse));
      return out;
    },
    async set(key, value) { await cmd('SET', P + key, JSON.stringify(value)); },
    async del(key) {
      if (isBin(key)) { const { del } = await blobSdk(); await del(`bin/${key}`); } else await cmd('DEL', P + key);
    },
    async list(prefix) {
      if (isBin(prefix)) return listBlobs(prefix);
      const found = new Set();
      let cursor = '0';
      do {
        const [next, keys] = await cmd('SCAN', cursor, 'MATCH', `${esc(P + prefix)}*`, 'COUNT', 500);
        for (const k of keys) found.add(k.slice(P.length));
        cursor = String(next);
      } while (cursor !== '0');
      return [...found].sort();
    },
    async getBin(key) {
      const { get } = await blobSdk();
      const r = await get(`bin/${key}`, { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return { data: Buffer.from(await new Response(r.stream).arrayBuffer()), type: r.blob.contentType || 'image/jpeg' };
    },
    async setBin(key, data, type) {
      const { put } = await blobSdk();
      const buf = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      await put(`bin/${key}`, buf, { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: type, cacheControlMaxAge: 60 });
    },
  };
}

/** Lo compartido (retos, cupones, notas…) cambia el “rev”: así la app puede preguntar solo “¿hay algo nuevo?” y no leer todo en cada revisión. */
const SHARED_PREFIXES = ['message/', 'proposal/', 'voucher/', 'challenge/', 'routine/', 'gift/'];
function withRev(raw) {
  const shared = (k) => SHARED_PREFIXES.some((p) => k.startsWith(p));
  const bump = () => raw.set('rev', { v: `${Date.now().toString(36)}${randomBytes(3).toString('hex')}` });
  return {
    ...raw,
    async getMany(keys) { return raw.getMany ? raw.getMany(keys) : Promise.all(keys.map((k) => raw.get(k))); },
    async set(key, value) { await raw.set(key, value); if (shared(key)) await bump(); },
    async del(key) { await raw.del(key); if (shared(key)) await bump(); },
    async getRev() { return (await raw.get('rev'))?.v || '0'; },
  };
}

export const createStorage = () => withRev(process.env.LOCAL_DB_DIR ? localStore(process.env.LOCAL_DB_DIR) : (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) ? vercelStore() : blobStore());
