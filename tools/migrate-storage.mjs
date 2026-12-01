// Copia TODOS los datos (cuentas, parejas, notas, retos, premios, fotos y videos…) de un almacenamiento a otro.
//
//   Origen  (--from):  netlify   → lee la tienda “gymduo” de Netlify Blobs (NETLIFY_SITE_ID + NETLIFY_AUTH_TOKEN)
//                      dir:RUTA  → lee una copia en carpeta (la que crea --to dir:RUTA)
//   Destino (--to):    vercel    → Upstash Redis + Vercel Blob (KV_REST_API_URL, KV_REST_API_TOKEN, BLOB_READ_WRITE_TOKEN)
//                      dir:RUTA  → guarda una copia de seguridad en una carpeta
//
// Ejemplos:
//   node tools/migrate-storage.mjs --from netlify --to dir:./respaldo     (solo respaldar)
//   node tools/migrate-storage.mjs --from dir:./respaldo --to vercel      (subir el respaldo a Vercel)
//   node tools/migrate-storage.mjs --from netlify --to vercel             (todo de una vez)
// Se omiten `rev` y `site` (se regeneran solos en el sitio nuevo). Es seguro repetirlo: sobrescribe con lo mismo.
import { localStore, blobStore, vercelStore, isBin } from '../server/storage.mjs';

const SKIP = new Set(['rev', 'site']);

export function open(spec) {
  if (spec === 'netlify') {
    if (!process.env.NETLIFY_SITE_ID || !process.env.NETLIFY_AUTH_TOKEN) throw new Error('Faltan NETLIFY_SITE_ID y NETLIFY_AUTH_TOKEN.');
    return blobStore({ siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_AUTH_TOKEN });
  }
  if (spec === 'vercel') {
    for (const v of ['BLOB_READ_WRITE_TOKEN']) if (!process.env[v]) throw new Error(`Falta ${v}.`);
    if (!(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL)) throw new Error('Faltan KV_REST_API_URL y KV_REST_API_TOKEN.');
    return vercelStore();
  }
  if (spec?.startsWith('dir:')) return localStore(spec.slice(4));
  throw new Error(`Almacenamiento desconocido: ${spec}`);
}

/** Todas las claves del origen. Para Netlify/Vercel se listan por prefijo conocido; para carpeta, todas. */
async function allKeys(src, spec) {
  if (spec.startsWith('dir:')) return [...new Set(await src.list(''))];
  const prefixes = ['meta', 'user/', 'proposal/', 'voucher/', 'message/', 'challenge/', 'routine/', 'gift/', 'qa/', 'photo/', 'evidence/'];
  const out = [];
  for (const p of prefixes) out.push(...(await src.list(p)));
  return [...new Set(out)];
}

export async function copyAll(src, dst, { keys, log = () => {} } = {}) {
  const list = keys || (await allKeys(src, 'dir:'));
  let json = 0, bin = 0, missing = 0;
  for (const key of list) {
    if (SKIP.has(key)) continue;
    if (isBin(key)) {
      const b = await src.getBin(key);
      if (!b) { missing++; continue; }
      await dst.setBin(key, b.data, b.type);
      bin++;
    } else {
      const v = await src.get(key);
      if (v == null) { missing++; continue; }
      await dst.set(key, v);
      json++;
    }
    if ((json + bin) % 25 === 0) log(`… ${json} datos, ${bin} archivos`);
  }
  return { json, bin, missing };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
  const from = arg('from'), to = arg('to');
  if (!from || !to) { console.error('Uso: node tools/migrate-storage.mjs --from netlify|dir:RUTA --to vercel|dir:RUTA'); process.exit(1); }
  const src = open(from), dst = open(to);
  const keys = await allKeys(src, from);
  console.log(`Origen: ${from} · ${keys.length} claves`);
  const r = await copyAll(src, dst, { keys, log: console.log });
  console.log(`Listo: ${r.json} datos y ${r.bin} fotos/videos copiados${r.missing ? ` (${r.missing} claves vacías omitidas)` : ''}.`);
}
