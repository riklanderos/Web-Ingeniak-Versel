// Formulario corto de la landing de anuncios (`modo: 'corto'`; pedido de Rik Landeros, 2026-12-04):
// se piden objetivo, industria, nombre, WhatsApp, correo y consentimiento; lo demás puede venir vacío.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cargar, entorno, logs, peticion, simularFetch, valido } from './_util.mjs';

const { handler, cotizar, kommo, http } = await cargar();
const { validate, cleanMeta, buildKommo, noteFor, camposFor, webhookData } = cotizar;
const AHORA = new Date('2026-12-04T18:34:00.000Z');

beforeEach(() => {
  http.__resetHttp();
  cotizar.__resetCotizar();
  kommo.__resetKommo();
});

/** El envío que hace el modal corto: sin equipo, presupuesto, plazo, canales, CRM, empresa, enlace ni descripción. */
function corto(overrides = {}) {
  const { tamano, presupuesto, plazo, canales, crm, empresa, sitio, vision, ...base } = valido();
  return {
    ...base,
    modo: 'corto',
    servicios: ['agentes-ia'],
    tamano: '', presupuesto: '', plazo: '', canales: [], crm: '', empresa: '', sitio: '', sin_sitio: false, vision: '',
    meta: { ...base.meta, pagina: '/lp/agentes-ia-whatsapp/', cta: 'hero' },
    ...overrides,
  };
}

test('corto · válido con solo objetivo, industria y contacto', () => {
  const v = validate(corto());
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.data.modo, 'corto');
  assert.equal(v.data.canal_preferido, 'whatsapp');
  for (const k of ['tamano', 'presupuesto', 'plazo', 'crm', 'empresa', 'sitio', 'vision']) assert.equal(v.data[k], '', k);
  assert.deepEqual(v.data.canales, []);
});

test('corto · también vale si los campos opcionales no vienen (y el canal preferido queda en WhatsApp)', () => {
  const { tamano, presupuesto, plazo, canales, crm, empresa, sitio, sin_sitio, vision, canal_preferido, ...minimo } = corto();
  const v = validate(minimo);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.data.canal_preferido, 'whatsapp');
});

test('corto · lo obligatorio sigue siéndolo', () => {
  const v = validate(corto({ industria: '', nombre: '', email: 'no-es-correo', telefono: { pais: 'mx', lada: '+52', numero: '123' }, consentimiento: false, objetivo: '', servicios: [] }));
  assert.equal(v.ok, false);
  assert.deepEqual(Object.keys(v.errors).sort(), ['consentimiento', 'email', 'industria', 'nombre', 'objetivo', 'servicios', 'telefono']);
});

test('corto · un opcional con valor se valida igual que siempre', () => {
  const v = validate(corto({ presupuesto: 'un-millon', canales: ['fax'], crm: 'otro-crm-raro', empresa: 'X', sitio: 'no es un enlace', canal_preferido: 'paloma' }));
  assert.equal(v.ok, false);
  assert.deepEqual(Object.keys(v.errors).sort(), ['canal_preferido', 'canales', 'crm', 'empresa', 'presupuesto', 'sitio']);
  const ok = validate(corto({ presupuesto: '3k-5k', canales: ['whatsapp'], crm: 'ninguno', empresa: 'Clínica Ejemplo', sitio: 'clinicaejemplo.mx' }));
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.data.empresa, 'Clínica Ejemplo');
});

test('sin `modo` nada cambia: el formulario completo sigue pidiendo todo', () => {
  const { modo, ...completo } = corto();
  const v = validate(completo);
  assert.equal(v.ok, false);
  assert.deepEqual(Object.keys(v.errors).sort(), ['canales', 'crm', 'empresa', 'plazo', 'presupuesto', 'sitio', 'tamano', 'vision']);
  assert.equal(validate(valido()).data.modo, undefined);
});

test('corto · nota sin renglones vacíos, lead con el nombre de la persona y sin empresa', () => {
  const input = corto();
  const v = validate(input);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const data = { ...v.data, submission_id: input.submission_id, folio: 'IK-6F1C2D' };
  const meta = cleanMeta(input.meta);
  const nota = noteFor(data, meta, {}, AHORA);
  const lineas = nota.split('\n');
  assert.equal(lineas[0], 'Solicitud de cotización · sitio web · Folio IK-6F1C2D');
  assert.match(lineas[1], /^Formulario corto/);
  assert.ok(lineas.includes('Industria: Salud'), nota);
  assert.ok(lineas.includes('Nombre: Ana Pérez'), nota);
  assert.ok(lineas.includes('Prefiere que lo contactemos por: WhatsApp'), nota);
  for (const no of ['Equipo:', 'Presupuesto estimado:', 'Plazo:', 'Canales que usan hoy:', 'CRM actual:', 'Empresa:', 'Sitio o redes:', 'Su proyecto:', 'undefined', 'null']) {
    assert.ok(!nota.includes(no), `la nota no debe traer «${no}»:\n${nota}`);
  }
  assert.ok(lineas.every((l) => l.trim() !== '' && !/:\s*$/.test(l) && !/·\s*$/.test(l)), nota);

  const k = buildKommo(data, meta, {}, AHORA);
  assert.equal(k.lead.name, 'Cotización web · Ana Pérez');
  assert.equal(k.lead.company, '');
  assert.equal(k.lead.web, '');
  const campos = camposFor(data, meta);
  for (const c of ['tamano', 'presupuesto', 'plazo', 'crm', 'canales']) assert.ok(!(c in campos), c);
  assert.ok('industria' in campos && 'objetivo' in campos && 'contacto' in campos);
  assert.equal(webhookData(data, meta, AHORA).modo, 'corto');
});

test('corto · con empresa, el lead y la nota la llevan', () => {
  const input = corto({ empresa: 'Clínica Ejemplo' });
  const v = validate(input);
  const data = { ...v.data, submission_id: input.submission_id, folio: 'IK-6F1C2D' };
  const meta = cleanMeta(input.meta);
  assert.equal(buildKommo(data, meta, {}, AHORA).lead.name, 'Cotización web · Clínica Ejemplo');
  assert.ok(noteFor(data, meta, {}, AHORA).includes('Nombre: Ana Pérez · Empresa: Clínica Ejemplo'));
});

test('corto · el manejador responde 200 en simulación (sin variables) y 422 si falta el contacto', async (t) => {
  entorno(t, {});
  logs(t);
  const llamadas = simularFetch(t, []);
  const r = await handler.fetch(peticion(corto()));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.dryRun, true);
  assert.equal(llamadas.length, 0);
  const r2 = await handler.fetch(peticion(corto({ nombre: '' })));
  assert.equal(r2.status, 422);
  assert.deepEqual(Object.keys((await r2.json()).errors), ['nombre']);
});
