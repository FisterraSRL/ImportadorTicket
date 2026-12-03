const FINNEGANS = 'https://api.finneg.com/api';
const tokenCacheMs = 4 * 60 * 1000;
const catalogRoutes = {
  '/api/owners': { resource: 'FisPersona', label: 'propietarios', isOwnerCatalog: true, query: { '[updatedSince]': '' } },
  '/api/companies': { resource: 'empresaSucursal', label: 'empresas' },
};
const verifiedOwnerCodes = new Map([['gj.gimenez@fisterragroup.com', 'GNZL_G']]);
let cachedToken;

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
};

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { ...securityHeaders, 'Cache-Control': 'no-store' } });
}

function fail(message, state = 'not_sent', status = 400, finnegans) {
  return reply({ ok: false, state, message, finnegans }, status);
}

async function exchange(url, options, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, redirect: 'manual', signal: controller.signal });
    return { response, text: (await response.text()).trim() };
  } finally { clearTimeout(timer); }
}

async function signIn(env) {
  if (!env.FINNEGANS_CLIENT_ID || !env.FINNEGANS_CLIENT_SECRET) throw new Error('Faltan las credenciales de Finnegans en el servidor.');
  const now = Date.now();
  if (cachedToken?.until > now) return cachedToken.value;
  let response, value;
  try {
    ({ response, text: value } = await exchange(`${FINNEGANS}/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${env.FINNEGANS_CLIENT_SECRET}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.FINNEGANS_CLIENT_ID }).toString(),
    }, 12000));
  } catch (error) {
    const detail = String(error?.message || error?.name).replaceAll(env.FINNEGANS_CLIENT_SECRET, '[secreto]').replaceAll(env.FINNEGANS_CLIENT_ID, '[cliente]').slice(0, 300);
    console.error('Finnegans OAuth: error de transporte', detail);
    throw new Error('No se pudo conectar con la autenticación de Finnegans.');
  }
  if (!response.ok) throw new Error(`Finnegans rechazó la autenticación (HTTP ${response.status}).`);
  if (!/^[A-Za-z0-9._~+/=-]{1,8192}$/.test(value)) throw new Error('Finnegans devolvió un token de acceso inválido.');
  cachedToken = { value, until: now + tokenCacheMs };
  return value;
}

function invalidToken(status, text) {
  if (status === 401) return true;
  if (status !== 400 && status !== 403) return false;
  let body;
  try { body = JSON.parse(text); } catch {}
  const error = body?.error ?? body?.message ?? (typeof body === 'string' ? body : text);
  return typeof error === 'string' && /^(?:invalid (?:access )?token|expired (?:access )?token|(?:access )?token (?:is )?(?:invalid|expired))\.?$/i.test(error.trim());
}

async function authenticatedExchange(url, options, timeout, env) {
  let result;
  for (let attempt = 0; attempt < 2; attempt++) {
    let token;
    try { token = await signIn(env); }
    catch (error) { return { authenticationError: error.message }; }
    url.searchParams.set('ACCESS_TOKEN', token);
    const { response, text } = await exchange(url.href, options, timeout);
    const rejected = invalidToken(response.status, text);
    result = { response, text, token, rejected };
    if (!rejected) break;
    if (cachedToken?.value === token) cachedToken = undefined;
  }
  return result;
}

async function listCatalog({ resource, label, isOwnerCatalog, query }, env) {
  const url = new URL(`${FINNEGANS}/${resource}/list`);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  let upstream;
  try { upstream = await authenticatedExchange(url, { method: 'GET' }, 25000, env); }
  catch { return fail(`No se pudo conectar con el catálogo de ${label} de Finnegans.`, 'not_sent', 502); }
  if (upstream.authenticationError) return fail(upstream.authenticationError, 'not_sent', 503);
  const { response, text, rejected } = upstream;
  if (rejected) return fail(`Finnegans rechazó el token para el catálogo de ${label} incluso después de renovarlo.`, 'not_sent', 502);
  if (!response.ok) return fail(`Finnegans no devolvió el catálogo de ${label} (HTTP ${response.status}).`, 'not_sent', 502);

  let records;
  try { records = JSON.parse(text); } catch {}
  if (!Array.isArray(records)) return fail('Finnegans devolvió un formato de catálogo inesperado.', 'not_sent', 502);

  const unique = new Map();
  for (const record of records) {
    const rawCode = record?.codigo ?? record?.Codigo;
    const sourceCode = typeof rawCode === 'string' ? rawCode.trim() : '';
    const code = isOwnerCatalog ? verifiedOwnerCodes.get(sourceCode.toLowerCase()) ?? sourceCode : sourceCode;
    if (!internalCode.test(code) && !(isOwnerCatalog && code.length <= 254 && ownerEmail.test(code))) continue;
    const rawName = record.nombre ?? record.Nombre;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const alias = sourceCode !== code ? sourceCode : undefined;
    if (!unique.has(code) || (!unique.get(code).name && name)) unique.set(code, { code, name, alias });
  }
  const collator = new Intl.Collator('es-AR', { sensitivity: 'base', numeric: true });
  const options = [...unique.values()].sort((a, b) => collator.compare(a.name || a.code, b.name || b.code) || collator.compare(a.code, b.code));
  return reply({ ok: true, options });
}

async function readPayload(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json' || !request.body) {
    throw new Error('Se esperaba un ticket JSON.');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let json = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 500_000) {
      await reader.cancel();
      throw new Error('El ticket supera el tamaño admitido.');
    }
    json += decoder.decode(value, { stream: true });
  }
  const payload = JSON.parse(json + decoder.decode());
  if (!payload || !Array.isArray(payload.ProductosItems) || payload.ProductosItems.length !== 1 || !payload.ProductosItems[0]) {
    throw new Error('Cada fila debe tener un producto y una cantidad.');
  }
  const { ProductoID, Cantidad } = payload.ProductosItems[0];
  return buildTicket({ ...payload, ProductoID, Cantidad }, payload.PropietarioCodigo, payload.EmpresaCodigo);
}

async function sendTicket(ticket, env) {
  const url = new URL(`${FINNEGANS}/FIScasoProspect`);
  let upstream;
  try {
    upstream = await authenticatedExchange(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(ticket),
    }, 40000, env);
  } catch { return fail('Finnegans no confirmó el envío. Verificá si el ticket existe antes de reintentar.', 'uncertain', 502); }
  if (upstream.authenticationError) return fail(upstream.authenticationError, 'not_sent', 503);

  const { response, token, rejected } = upstream;
  let { text } = upstream;
  for (const secret of [token, env.FINNEGANS_CLIENT_SECRET, env.FINNEGANS_CLIENT_ID]) {
    if (!secret) continue;
    for (const value of [secret, encodeURIComponent(secret)]) text = text.replaceAll(value, '[redactado]');
  }
  let result;
  try { result = JSON.parse(text); } catch {}
  const details = result && typeof result === 'object' ? result : {};
  const truncated = text.length > 32000;
  const finnegans = {
    httpStatus: response.status,
    body: truncated ? text.slice(0, 32000) : result === undefined ? text || null : result,
    ...(truncated ? { truncated } : {}),
  };
  if (rejected) return fail('Finnegans rechazó el token incluso después de renovarlo.', 'not_sent', 503, finnegans);
  if (response.status >= 500 || [408, 425].includes(response.status)) {
    return fail(`Finnegans devolvió HTTP ${response.status}. Verificá si el ticket existe antes de reintentar.`, 'uncertain', 502, finnegans);
  }
  if (!response.ok || details.error || details.success === false || /^(?:[45]\d\d|error|failed|failure)$/i.test(details.status)) {
    const reason = [details.error, details.message, details.mensaje].find((entry) => typeof entry === 'string' && entry.trim());
    return fail(`Finnegans rechazó el ticket (HTTP ${response.status}).${reason ? ` ${reason.slice(0, 450)}` : ''}`, 'rejected', 422, finnegans);
  }
  if (response.status === 202 || /^\s*<(?:!doctype|html)\b/i.test(text)) {
    return fail('Finnegans recibió la solicitud sin confirmar el alta. Revisá el caso antes de reintentar.', 'uncertain', 502, finnegans);
  }
  const matching = Object.entries(details).find(([key, value]) => /^(id|transaccionid|identificacionexterna|codigo|code)$/i.test(key) && ['string', 'number'].includes(typeof value));
  const reference = matching?.[1] ?? (/^\d+$/.test(text) ? text : undefined);
  return reply({ ok: true, reference, finnegans });
}

export async function handleRequest(request, env, authenticated) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (!authenticated) return fail('Iniciá sesión para usar el importador.', 'not_sent', 401);
      if (Object.hasOwn(catalogRoutes, url.pathname)) {
        if (request.method !== 'GET') return fail('Método no permitido.', 'not_sent', 405);
        return listCatalog(catalogRoutes[url.pathname], env);
      }
      if (request.method === 'GET' && url.pathname === '/api/connection') {
        try { await signIn(env); return reply({ ok: true }); }
        catch (error) { return fail(error.message, 'not_sent', 503); }
      }
      if (url.pathname !== '/api/tickets') return fail('Ruta inexistente.', 'not_sent', 404);
      if (request.method !== 'POST') return fail('Método no permitido.', 'not_sent', 405);
      if (request.headers.get('Origin') !== url.origin) return fail('Origen de solicitud no permitido.', 'not_sent', 403);
      let ticket;
      try { ticket = await readPayload(request); }
      catch (error) { return fail(error instanceof SyntaxError ? 'El ticket JSON es inválido.' : error.message); }
      return sendTicket(ticket, env);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    const asset = assets[url.pathname];
    if (!asset) return new Response(null, { status: 404 });
    const headers = { ...securityHeaders, 'Content-Type': asset.type, 'Cache-Control': url.pathname === '/' ? 'no-store' : 'no-cache' };
    if (asset.filename) headers['Content-Disposition'] = `attachment; filename="${asset.filename}"`;
    return new Response(request.method === 'HEAD' ? null : asset.binary ? Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0)) : asset.body, { headers });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, Boolean(request.headers.get('oai-authenticated-user-id')));
  },
};
