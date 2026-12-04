// scripts/indexnow.mjs — avisa a Bing y a los demás buscadores de IndexNow qué páginas cambiaron (2026-12-03).
// ChatGPT y Copilot buscan sobre el índice de Bing: avisar el mismo día acorta lo que tarda una página nueva en aparecer ahí.
// Se corre DESPUÉS de publicar, cuando el sitio en vivo ya trae el cambio:
//   node scripts/indexnow.mjs --desde <commit>      páginas cuyo texto cambió desde ese commit (src/content/paginas)
//   node scripts/indexnow.mjs /blog/x/ /nosotros/   rutas a mano
//   --probar                                        solo imprime la lista, no envía
// La llave es pública por diseño: vive en public/<llave>.txt y el buscador la lee ahí para comprobar que el aviso es nuestro.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'ingeniak.mx';
const args = process.argv.slice(2);
const probar = args.includes('--probar');
const iDesde = args.indexOf('--desde');
const desde = iDesde >= 0 ? args[iDesde + 1] : null;
const aMano = args.filter((a, i) => a.startsWith('/') && (iDesde < 0 || i !== iDesde + 1));

const keyFile = readdirSync(path.join(ROOT, 'public')).find((f) => /^[a-f0-9]{32}\.txt$/.test(f));
if (!keyFile) { console.error('[indexnow] falta public/<llave>.txt'); process.exit(1); }
const key = keyFile.replace('.txt', '');

const rutas = new Set(aMano);
if (desde) {
  const out = execFileSync('git', ['diff', '--name-only', desde, 'HEAD', '--', 'src/content/paginas'], { cwd: ROOT, encoding: 'utf8' });
  for (const f of out.split('\n').filter((x) => x.endsWith('.json'))) {
    const abs = path.join(ROOT, f);
    if (!existsSync(abs) || path.basename(f).startsWith('_')) continue;
    const j = JSON.parse(readFileSync(abs, 'utf8'));
    // Solo páginas publicadas y públicas: ni borradores ni las internas o de campaña.
    if (typeof j.url !== 'string' || !j.url.startsWith('/') || j.estado === 'borrador') continue;
    if (/^\/(comercial|agendar|dev)\//.test(j.url)) continue;
    rutas.add(j.url);
  }
}
const urlList = [...rutas].map((r) => `https://${HOST}${r}`);
if (!urlList.length) { console.log('[indexnow] nada que avisar'); process.exit(0); }
console.log(`[indexnow] ${urlList.length} página(s):\n  ` + urlList.join('\n  '));
if (probar) process.exit(0);

// La llave tiene que estar ya publicada: si no, el buscador rechaza el aviso.
const live = await fetch(`https://${HOST}/${keyFile}`).then((r) => (r.ok ? r.text() : ''), () => '');
if (live.trim() !== key) { console.error('[indexnow] la llave todavía no está en el sitio en vivo; publica primero y vuelve a correrlo'); process.exit(1); }

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${keyFile}`, urlList }),
});
console.log(`[indexnow] respuesta ${res.status} ${res.statusText}`);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
