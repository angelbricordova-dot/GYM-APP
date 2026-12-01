// Punto de entrada en Vercel: todas las rutas /api/* pasan por el mismo handler que corría en Netlify.
import handler from '../server/handler.mjs';

export const config = { maxDuration: 30 };

const run = (request) => handler(request);
export const GET = run;
export const POST = run;
export const PUT = run;
export const DELETE = run;
export const PATCH = run;
export const HEAD = run;
export const OPTIONS = run;
