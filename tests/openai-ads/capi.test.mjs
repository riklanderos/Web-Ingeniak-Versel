// API de conversiones de OpenAI Ads (server/openai-capi.js). OpenAI, Kommo y Google simulados con `fetch`: nunca sale a
// internet y ninguna clave es real. Apagada sin clave o fuera de producción; en producción manda la conversión con el
// identificador que también usa el píxel, las cookies del píxel y los datos personales solo con hash; un fallo de OpenAI
// nunca lanza ni registra la clave. /api/cotizar/ y /api/agenda/reservar/ la mandan una vez por solicitud real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { armarEvento, enviarConversion, eventIdCotizacion, nombreParaHash, openaiCapiActivo, telefonoParaHash } from '../../server/openai-capi.js';
import { OPENAI_PIXEL_ID } from '../../shared/openai-ads.js';
import { bookableDates, cdmxToIso } from '../../shared/agenda.js';
import reservar from '../../api/agenda/reservar.js';
import { env, REAL, FakeGoogle, FakeStripe, mockFetch, form, ATRIB, req, read, captureLogs } from '../agenda/_util.mjs';
import * as cot from '../cotizar/_util.mjs';

const CLAVE = 'clave-openai-de-prueba-no-real';
const PROD = { VERCEL_ENV: 'production', OPENAI_ADS_CONVERSIONS_KEY: CLAVE };
const sha = (v) => createHash('sha256').update(v, 'utf8').digest('hex');
const COOKIES = '_ga=x; __oppref=opp%3Aabc-123; __obref=123e4567-e89b-42d3-a456-426614174000; _fbp=fb.1.1.2';
const pedido = (headers = {}) => req('/api/cotizar/', {
  method: 'POST', body: {},
  headers: { cookie: COOKIES, 'user-agent': 'UA de prueba', 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'x-vercel-ip-country': 'mx', ...headers },
});
const entrada = (over = {}) => ({
  request: pedido(), tipo: 'lead_created', id: 'cot-1', sourceUrl: 'https://ingeniak.mx/cotizar/',
  email: ' User@Example.com ', telefono: '+1 (415) 555-2671', nombre: 'José O\'Connor', ahora: 1773892800000, ...over,
});

/** OpenAI de mentira para `mockFetch` (pruebas de la agenda): guarda lo que recibió. */
class FakeOpenAI {
  constructor(status = 200) { this.status = status; this.calls = []; }
  handle(u, init) {
    if (u.host !== 'bzr.openai.com') return null;
    this.calls.push({ url: u.href, headers: Object.fromEntries(new Headers(init.headers ?? {}).entries()), body: JSON.parse(init.body) });
    return new Response('{}', { status: this.status });
  }
}

test('normalización · teléfono y nombre como los pide OpenAI (ejemplos de su documentación)', () => {
  assert.equal(telefonoParaHash('+1 (415) 555-2671'), '14155552671');
  assert.equal(telefonoParaHash('+523312345678'), '523312345678');
  assert.equal(telefonoParaHash('(33) 1234-5678'), '523312345678', '10 dígitos sin lada de país: México');
  assert.equal(telefonoParaHash('+52 1 33 1234 5678'), '523312345678', 'formato viejo de celular mexicano');
  assert.equal(telefonoParaHash('0044 20 7946 0958'), '442079460958', 'sin ceros al inicio');
  assert.equal(telefonoParaHash('12345'), '');
  assert.equal(telefonoParaHash(undefined), '');
  assert.equal(nombreParaHash('Mary Jane'), 'maryjane');
  assert.equal(nombreParaHash("O'Connor"), 'oconnor');
  assert.equal(nombreParaHash('José'), 'josé');
  // Hashes publicados en la documentación de OpenAI para esos mismos valores.
  assert.equal(sha(telefonoParaHash('+1 (415) 555-2671')), '758fbf68945f21c416814c539ab578876c8d98fb69e6da692def92cd52417fe0');
  assert.equal(sha('user@example.com'), 'b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514');
});

test('armarEvento · forma exacta, cookies del píxel tal cual y datos personales solo con hash', () => {
  const ev = armarEvento(entrada());
  assert.deepEqual(ev, {
    id: 'cot-1',
    type: 'lead_created',
    timestamp_ms: 1773892800000,
    source_url: 'https://ingeniak.mx/cotizar/',
    action_source: 'web',
    oppref: 'opp:abc-123',
    user: {
      obref: '123e4567-e89b-42d3-a456-426614174000',
      emails_sha256: ['b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514'],
      phone_numbers_sha256: ['758fbf68945f21c416814c539ab578876c8d98fb69e6da692def92cd52417fe0'],
      first_names_sha256: [sha('josé')],
      last_names_sha256: [sha('oconnor')],
      countries: ['MX'],
      ip_address: '203.0.113.9',
      user_agent: 'UA de prueba',
    },
    data: { type: 'customer_action' },
  });
  assert.doesNotMatch(JSON.stringify(ev), /example\.com|4155552671|José|Connor/i);
});

test('armarEvento · sin cookies ni datos no inventa nada; con tres palabras no adivina el apellido', () => {
  const limpio = req('/api/cotizar/', { method: 'POST', body: {} });
  const ev = armarEvento({ request: limpio, tipo: 'appointment_scheduled', id: 'r-1', sourceUrl: 'https://ingeniak.mx/agendar/gracias/', ahora: 5 });
  assert.deepEqual(ev, { id: 'r-1', type: 'appointment_scheduled', timestamp_ms: 5, source_url: 'https://ingeniak.mx/agendar/gracias/', action_source: 'web', user: {}, data: { type: 'customer_action' } });
  const tres = armarEvento(entrada({ nombre: 'Ana Prueba Ejemplo' }));
  assert.deepEqual(tres.user.first_names_sha256, [sha('ana')]);
  assert.equal(tres.user.last_names_sha256, undefined);
  const raro = armarEvento(entrada({ request: pedido({ cookie: `__oppref=${'x'.repeat(2000)}; __obref=%E0%A4%A`, 'x-vercel-ip-country': 'México' }) }));
  assert.equal(raro.oppref, undefined, 'una referencia enorme no se manda');
  assert.equal(raro.user.obref, '%E0%A4%A', 'si no se puede decodificar, va como llegó');
  assert.equal(raro.user.countries, undefined);
});

test('apagada sin clave o fuera de producción: no llama a nadie', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...a) => { calls.push(a); return new Response('{}'); });
  env(t);
  assert.equal(openaiCapiActivo(), false);
  assert.equal(await enviarConversion(entrada()), false);
  env(t, { ...PROD, VERCEL_ENV: 'preview' });
  assert.equal(openaiCapiActivo(), false);
  assert.equal(await enviarConversion(entrada()), false);
  env(t, { ...PROD, OPENAI_ADS_CONVERSIONS_KEY: '  ' });
  assert.equal(await enviarConversion(entrada()), false);
  assert.equal(calls.length, 0);
});

test('producción · manda un evento al píxel de Ingeniak con la clave en la cabecera', async (t) => {
  const openai = new FakeOpenAI();
  mockFetch(t, openai);
  const lines = captureLogs(t);
  env(t, PROD);
  assert.equal(openaiCapiActivo(), true);
  assert.equal(await enviarConversion(entrada()), true);
  assert.equal(openai.calls.length, 1);
  const c = openai.calls[0];
  assert.equal(c.url, `https://bzr.openai.com/v1/events?pid=${OPENAI_PIXEL_ID}`);
  assert.equal(c.headers.authorization, `Bearer ${CLAVE}`);
  assert.equal(c.body.validate_only, false);
  assert.equal(c.body.events.length, 1);
  assert.equal(c.body.events[0].id, 'cot-1');
  assert.equal(c.body.events[0].type, 'lead_created');
  assert.doesNotMatch(c.url, /clave-openai/, 'la clave nunca va en la dirección');
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ evento: 'openai-capi', accion: 'lead_created', ok: true }]);
});

test('un fallo de OpenAI no lanza y no registra la clave ni datos de la persona', async (t) => {
  const lines = captureLogs(t);
  env(t, PROD);
  mockFetch(t, new FakeOpenAI(401));
  assert.equal(await enviarConversion(entrada()), false);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('red caída'); });
  assert.equal(await enviarConversion(entrada()), false);
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), { evento: 'openai-capi', accion: 'lead_created', ok: false, status: 401 });
  assert.doesNotMatch(lines.join('\n'), /clave-openai|example\.com|4155552671/);
});

test('eventIdCotizacion · estable por envío, distinto entre envíos y sin el identificador original', () => {
  const id = '6f1c2d3e-4b5a-4c3d-8e2f-1a2b3c4d5e6f';
  assert.match(eventIdCotizacion(id), /^cot-[0-9a-f]{32}$/);
  assert.equal(eventIdCotizacion(id), eventIdCotizacion(id));
  assert.notEqual(eventIdCotizacion(id), eventIdCotizacion('7f1c2d3e-4b5a-4c3d-8e2f-1a2b3c4d5e6f'));
  assert.doesNotMatch(eventIdCotizacion(id), /6f1c2d/i, 'no deja ver el folio');
});

test('cotizar · cotización real en producción: avisa a OpenAI una vez y devuelve el mismo eventId', async (t) => {
  const { handler, cotizar, http } = await cot.cargar();
  http.__resetHttp();
  cotizar.__resetCotizar();
  cot.entorno(t, cot.kommoVars({ ...PROD }));
  cot.logs(t);
  const ID = '6f1c2d3e-4b5a-4c3d-8e2f-1a2b3c4d5e6f';
  const llamadas = cot.simularFetch(t, [
    { match: 'GET /contacts', status: 204 },
    { match: 'GET /leads/pipelines', json: cot.KOMMO.pipelines },
    { match: 'GET /leads/custom_fields', json: cot.KOMMO.campos },
    { match: 'POST /leads/complex', json: cot.KOMMO.complexOk },
    { match: 'POST /leads/notes', json: cot.KOMMO.notaOk },
    { match: 'POST https://bzr.openai.com/v1/events', json: {} },
  ]);
  const pedir = () => handler.fetch(cot.peticion(cot.valido({ submission_id: ID }), { headers: { cookie: COOKIES, 'user-agent': 'UA de prueba' } }));
  const r = await pedir();
  assert.equal(r.status, 200);
  const b = await cot.cuerpo(r);
  assert.deepEqual(b, { ok: true, folio: 'IK-6F1C2D', delivered: 'kommo', eventId: eventIdCotizacion(ID) });

  const aOpenAI = llamadas.filter((c) => c.url.startsWith('https://bzr.openai.com/'));
  assert.equal(aOpenAI.length, 1);
  const ev = aOpenAI[0].body.events[0];
  assert.equal(ev.id, b.eventId);
  assert.equal(ev.type, 'lead_created');
  assert.equal(ev.source_url, 'https://ingeniak.mx/servicios/agentes-ia-whatsapp/');
  assert.equal(ev.oppref, 'opp:abc-123');
  assert.deepEqual(ev.user.emails_sha256, [sha('ana@empresa.mx')]);
  assert.deepEqual(ev.user.phone_numbers_sha256, [sha('523312345678')]);
  assert.deepEqual(ev.user.first_names_sha256, [sha('ana')]);
  assert.deepEqual(ev.user.last_names_sha256, [sha('pérez')]);
  assert.doesNotMatch(JSON.stringify(aOpenAI[0].body), /empresa\.mx|3312345678|Pérez|Clínica/i);

  // El mismo envío repetido devuelve la misma respuesta sin avisar otra vez.
  const r2 = await pedir();
  assert.deepEqual(await cot.cuerpo(r2), b);
  assert.equal(llamadas.filter((c) => c.url.startsWith('https://bzr.openai.com/')).length, 1);
});

test('cotizar · si OpenAI falla, la cotización se registra igual', async (t) => {
  const { handler, cotizar, http } = await cot.cargar();
  http.__resetHttp();
  cotizar.__resetCotizar();
  cot.entorno(t, cot.kommoVars({ ...PROD }));
  cot.logs(t);
  cot.simularFetch(t, [
    { match: 'GET /contacts', status: 204 },
    { match: 'GET /leads/pipelines', json: cot.KOMMO.pipelines },
    { match: 'GET /leads/custom_fields', json: cot.KOMMO.campos },
    { match: 'POST /leads/complex', json: cot.KOMMO.complexOk },
    { match: 'POST /leads/notes', json: cot.KOMMO.notaOk },
    { match: 'POST https://bzr.openai.com/v1/events', status: 500 },
  ]);
  const r = await handler.fetch(cot.peticion(cot.valido()));
  assert.equal(r.status, 200);
  const b = await cot.cuerpo(r);
  assert.equal(b.ok, true);
  assert.equal(b.delivered, 'kommo');
});

test('reservar · la Discovery confirmada avisa a OpenAI con el mismo identificador que devuelve', async (t) => {
  env(t, { ...REAL, ...PROD });
  const openai = new FakeOpenAI();
  mockFetch(t, new FakeGoogle(), new FakeStripe(), openai);
  captureLogs(t);
  const start = cdmxToIso(bookableDates(new Date())[1], '12:00');
  const r = await read(await reservar.fetch(req('/api/agenda/reservar/', {
    method: 'POST',
    body: { tipo: 'discovery', form: form('discovery'), start, origen: 'Sección: hero', atribucion: ATRIB, website_url: '', elapsed_ms: 48231 },
    headers: { cookie: COOKIES },
  })));
  assert.equal(r.status, 200);
  assert.equal(r.body.kind, 'confirmed');
  assert.equal(openai.calls.length, 1);
  const ev = openai.calls[0].body.events[0];
  assert.equal(ev.type, 'appointment_scheduled');
  assert.equal(ev.id, r.body.metaEventId);
  assert.equal(ev.source_url, 'https://ingeniak.mx/agendar/gracias/');
  assert.deepEqual(ev.user.emails_sha256, [sha('ana@ejemplo.test')]);
  assert.deepEqual(ev.user.phone_numbers_sha256, [sha('523312345678')]);
  assert.doesNotMatch(JSON.stringify(openai.calls[0].body), /ejemplo\.test|3312345678|Prueba/i);
});

test('reservar · la Power Session no se manda a OpenAI', async (t) => {
  env(t, { ...REAL, ...PROD });
  const openai = new FakeOpenAI();
  mockFetch(t, new FakeGoogle(), new FakeStripe(), openai);
  captureLogs(t);
  const start = cdmxToIso(bookableDates(new Date())[1], '10:00');
  const r = await read(await reservar.fetch(req('/api/agenda/reservar/', {
    method: 'POST',
    body: { tipo: 'power', form: form('power'), start, origen: 'Sección: hero', atribucion: ATRIB, website_url: '', elapsed_ms: 48231 },
  })));
  assert.equal(r.status, 200);
  assert.equal(r.body.kind, 'checkout');
  assert.equal(openai.calls.length, 0);
});
