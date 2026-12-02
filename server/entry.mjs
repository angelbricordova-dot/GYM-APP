// Adapta una petición de Vercel (ver api/index.mjs) al handler de la API.
import handler from './handler.mjs';

export async function run(request) {
  const url = new URL(request.url);
  const p = url.searchParams.get('__p');
  if (p !== null) {
    url.searchParams.delete('__p');
    url.pathname = `/api/${p.replace(/^\/+/, '')}`;
  }
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
  return handler(new Request(url, { method: request.method, headers: request.headers, body: body && body.byteLength ? body : undefined }));
}
