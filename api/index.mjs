// Punto de entrada en Vercel: todas las rutas /api/* llegan aquí (ver `rewrites` en vercel.json) y pasan por el mismo handler que corría en Netlify.
import { run } from '../server/entry.mjs';

export const config = { maxDuration: 30 };

export const GET = run;
export const POST = run;
export const PUT = run;
export const DELETE = run;
export const PATCH = run;
export const HEAD = run;
export const OPTIONS = run;
