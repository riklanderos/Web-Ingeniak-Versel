/**
 * API de conversiones de OpenAI Ads (anuncios en ChatGPT): manda desde el servidor la cotización enviada
 * (`lead_created`) y la Discovery agendada (`appointment_scheduled`). Complementa al píxel del navegador
 * (src/components/layout/OpenAIAdsPixel.astro): los dos mandan el mismo identificador y OpenAI cuenta la conversión una
 * sola vez. Recupera las que el navegador no reporta (bloqueadores, iPhone) y manda mejores datos de coincidencia.
 * Documentación: https://developers.openai.com/ads/conversions-api
 *
 * - Solo en producción (`VERCEL_ENV=production`), con el interruptor de shared/openai-ads.js encendido y con la
 *   «Clave de conversión» capturada en Vercel como OPENAI_ADS_CONVERSIONS_KEY (la crea Rik en el gestor de anuncios:
 *   Conversiones → Fuentes de datos). Sin ella no hace nada. Nunca lanza: un fallo de OpenAI no afecta a la solicitud.
 * - Datos que viajan: correo, teléfono y nombre con hash SHA-256 (nunca en claro), IP, navegador y país del visitante, y
 *   las dos cookies del píxel: `__oppref` (referencia del clic en el anuncio) y `__obref` (referencia del navegador).
 *   El aviso de privacidad lo declara («Herramientas de medición y publicidad del sitio»); si cambia lo que se manda
 *   aquí, cambia también ese párrafo.
 * - El clic a WhatsApp no pasa por el servidor: lo sigue mandando solo el píxel.
 */
import { createHash } from 'node:crypto';
import { clientIp } from './http.js';
import { OPENAI_ADS_ENCENDIDO, OPENAI_PIXEL_ID } from '../shared/openai-ads.js';

const ENDPOINT = 'https://bzr.openai.com/v1/events';
const TIMEOUT_MS = 2500;

/** @param {string} v */
const sha256 = (v) => createHash('sha256').update(v, 'utf8').digest('hex');

/**
 * Cookie del píxel, tal como la escribió (el píxel la guarda con encodeURIComponent). Vacía, rara o enorme → undefined.
 * @param {string} header @param {string} name
 */
function cookie(header, name) {
  const m = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (!m) return undefined;
  let v = m[1];
  try { v = decodeURIComponent(v); } catch { /* se manda como llegó */ }
  v = v.trim();
  return v && v.length <= 1024 ? v : undefined;
}

/**
 * Teléfono como lo pide OpenAI antes del hash: solo dígitos, con lada de país, sin `+` ni ceros al inicio (8 a 15).
 * La agenda acepta el número sin lada de país: con 10 dígitos exactos se asume México (52). El formato viejo de
 * celular mexicano (521 + 10 dígitos) se deja como 52 + 10 dígitos.
 * @param {unknown} v
 * @returns {string} '' si no queda un número válido
 */
export function telefonoParaHash(v) {
  let d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10) d = `52${d}`;
  else if (d.length === 13 && d.startsWith('521')) d = `52${d.slice(3)}`;
  return d.length >= 8 && d.length <= 15 ? d : '';
}

/**
 * Nombre o apellido como lo pide OpenAI antes del hash: minúsculas, sin espacios ni puntuación ASCII; los acentos se conservan.
 * @param {unknown} v
 */
export function nombreParaHash(v) {
  return String(v ?? '').toLowerCase().replace(/[\s!-/:-@[-`{-~]/g, '');
}

/**
 * Datos de coincidencia de la persona. Todo lo personal sale con hash; lo que falta, no se manda.
 * El formulario pide el nombre completo en un solo campo: la primera palabra va como nombre y, solo si son dos palabras,
 * la segunda como apellido (con tres o más no se puede saber dónde empieza el apellido).
 * @param {{ request: Request, email?: string, telefono?: string, nombre?: string }} input
 */
function usuario({ request, email, telefono, nombre }) {
  const cookies = request.headers.get('cookie') ?? '';
  const ip = clientIp(request);
  const ua = (request.headers.get('user-agent') ?? '').trim();
  const pais = (request.headers.get('x-vercel-ip-country') ?? '').trim().toUpperCase();
  const em = (email ?? '').trim().toLowerCase();
  const tel = telefonoParaHash(telefono);
  const palabras = String(nombre ?? '').trim().split(/\s+/).filter(Boolean);
  const nom = nombreParaHash(palabras[0]);
  const ape = palabras.length === 2 ? nombreParaHash(palabras[1]) : '';

  /** @type {Record<string, unknown>} */
  const u = {};
  const obref = cookie(cookies, '__obref');
  if (obref) u.obref = obref;
  if (em) u.emails_sha256 = [sha256(em)];
  if (tel) u.phone_numbers_sha256 = [sha256(tel)];
  if (nom) u.first_names_sha256 = [sha256(nom)];
  if (ape) u.last_names_sha256 = [sha256(ape)];
  if (/^[A-Z]{2}$/.test(pais)) u.countries = [pais];
  if (ip !== 'desconocida') u.ip_address = ip;
  if (ua) u.user_agent = ua.slice(0, 500);
  return u;
}

/**
 * Evento con la forma que pide la API. Sin efectos: se puede probar sin red.
 * @param {{ request: Request, tipo: 'lead_created' | 'appointment_scheduled', id: string, sourceUrl: string,
 *           email?: string, telefono?: string, nombre?: string, ahora?: number }} input
 */
export function armarEvento({ request, tipo, id, sourceUrl, email, telefono, nombre, ahora = Date.now() }) {
  /** @type {Record<string, unknown>} */
  const ev = { id, type: tipo, timestamp_ms: ahora, source_url: sourceUrl, action_source: 'web' };
  const oppref = cookie(request.headers.get('cookie') ?? '', '__oppref');
  if (oppref) ev.oppref = oppref;
  ev.user = usuario({ request, email, telefono, nombre });
  ev.data = { type: 'customer_action' };
  return ev;
}

/** Clave activa o null. */
function clave() {
  if (!OPENAI_ADS_ENCENDIDO || process.env.VERCEL_ENV !== 'production') return null;
  return (process.env.OPENAI_ADS_CONVERSIONS_KEY ?? '').trim() || null;
}

/** true si el servidor manda conversiones a OpenAI (producción, interruptor encendido y clave capturada). */
export function openaiCapiActivo() {
  return clave() !== null;
}

/**
 * Identificador de la cotización para OpenAI: el mismo en el servidor y en el navegador, y el mismo si la persona
 * reintenta el envío. Sale del identificador del envío, pero no permite reconstruirlo (ni el folio).
 * @param {string} submissionId
 */
export function eventIdCotizacion(submissionId) {
  return `cot-${sha256(`openai-ads:${submissionId}`).slice(0, 32)}`;
}

/**
 * Manda una conversión a OpenAI. Devuelve true si OpenAI la aceptó.
 * @param {Parameters<typeof armarEvento>[0]} input
 * @returns {Promise<boolean>}
 */
export async function enviarConversion(input) {
  const key = clave();
  if (!key) return false;
  try {
    const r = await fetch(`${ENDPOINT}?pid=${encodeURIComponent(OPENAI_PIXEL_ID)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ validate_only: false, events: [armarEvento(input)] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.ok) console.log(JSON.stringify({ evento: 'openai-capi', accion: input.tipo, ok: true }));
    else console.error(JSON.stringify({ evento: 'openai-capi', accion: input.tipo, ok: false, status: r.status }));
    return r.ok;
  } catch (e) {
    console.error(JSON.stringify({ evento: 'openai-capi', accion: input.tipo, ok: false, error: e instanceof Error ? e.name : 'error' }));
    return false;
  }
}
