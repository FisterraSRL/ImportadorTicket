import { createHash, timingSafeEqual } from 'node:crypto';
import { handleRequest } from '../dist/server/index.js';

const keyPattern = /^[A-Za-z0-9_-]{24,128}$/;
const digest = (value) => createHash('sha256').update(value).digest();
const responseHeaders = { 'Cache-Control': 'no-store' };

export default {
  fetch(request) {
    const key = process.env.IMPORTADOR_ACCESS_KEY ?? '';
    if (!keyPattern.test(key)) {
      return Response.json({ message: 'Falta configurar la clave del importador en Vercel.' }, { status: 503, headers: responseHeaders });
    }
    const credential = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{24,128})$/i)?.[1];
    if (!credential || !timingSafeEqual(digest(credential), digest(key))) {
      return Response.json({ message: 'La clave del importador no es válida.' }, { status: 401, headers: responseHeaders });
    }
    if (new URL(request.url).pathname === '/api/access' && request.method === 'GET') {
      return new Response(null, { status: 204, headers: responseHeaders });
    }
    return handleRequest(request, process.env, true);
  },
};
