// scripts/capturas-proyectos.mjs — material bruto de los sitios del portafolio (/proyectos/).
// Por cada sitio abre Chrome sin ventana y guarda: la portada en escritorio (1440 × 900), la portada y una segunda
// pantalla en celular (390 × 844 a 2x) y los cuadros de un recorrido con la rueda del ratón (para armar el video corto
// de la ficha). No toca el sitio visitado: solo navega y desplaza.
// Uso: node scripts/capturas-proyectos.mjs --out <carpeta> slug=https://sitio/ [slug=https://otro/ ...] [--seg 9] [--espera 5000]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const OUT = flag('out');
const SEG = Number(flag('seg', 9));
const ESPERA = Number(flag('espera', 5000));
const sitios = argv.filter((a) => /^[a-z0-9-]+=https?:\/\//.test(a)).map((a) => { const i = a.indexOf('='); return { slug: a.slice(0, i), url: a.slice(i + 1) }; });
if (!OUT || !sitios.length) { console.error('Uso: --out <carpeta> slug=https://sitio/ …'); process.exit(1); }

async function chrome(profile) {
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--force-color-profile=srgb', '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  let ws;
  for (let i = 0; i < 75 && !ws; i++) {
    try { const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch {}
    if (!ws) await sleep(200);
  }
  if (!ws) { proc.kill('SIGKILL'); throw new Error('Chrome no respondió'); }
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0; const pending = new Map(); const on = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
    else if (d.method && on.has(d.method)) on.get(d.method)(d.params);
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  return { send, on, close: async () => { try { ws.close(); } catch {} proc.kill('SIGKILL'); await sleep(200); } };
}
const evalJs = async (c, expression) => (await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
const shot = async (c) => Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
async function view(c, { w, h, dpr, mobile }) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
  await c.send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  if (mobile) await c.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
}
/** Desplaza con la rueda del ratón (como una persona): dist px en ms milisegundos, con arranque y freno suaves. */
async function wheel(c, x, y, dist, ms) {
  const t0 = Date.now(); let done = 0;
  while (true) {
    const p = Math.min(1, (Date.now() - t0) / ms);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const d = Math.round(dist * e) - done;
    if (d) { await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: d }); done += d; }
    if (p >= 1) break;
    await sleep(16);
  }
}

for (const s of sitios) {
  const dir = join(OUT, s.slug); const fdir = join(dir, 'cuadros');
  rmSync(dir, { recursive: true, force: true }); mkdirSync(fdir, { recursive: true });
  const prof = join(OUT, `.perfil-${s.slug}`); rmSync(prof, { recursive: true, force: true });
  const c = await chrome(prof);
  try {
    // ── Escritorio: portada + recorrido ──
    await view(c, { w: 1440, h: 900, dpr: 1, mobile: false });
    await c.send('Page.navigate', { url: s.url });
    await sleep(ESPERA);
    writeFileSync(join(dir, 'portada-escritorio.png'), await shot(c));
    const alto = await evalJs(c, 'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)');
    const frames = [];
    c.on.set('Page.screencastFrame', (p) => { frames.push({ data: p.data, t: p.metadata.timestamp }); c.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {}); });
    await c.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 });
    await sleep(900);
    const dist = Math.max(0, Math.min(alto - 900, SEG * 620));
    await wheel(c, 720, 450, dist, SEG * 1000);
    await sleep(700);
    await c.send('Page.stopScreencast');
    c.on.delete('Page.screencastFrame');
    let lista = '';
    frames.forEach((f, i) => {
      const name = `c${String(i).padStart(4, '0')}.jpg`;
      writeFileSync(join(fdir, name), Buffer.from(f.data, 'base64'));
      const dur = i < frames.length - 1 ? Math.max(0.001, frames[i + 1].t - f.t) : 0.04;
      lista += `file '${name}'\nduration ${dur.toFixed(4)}\n`;
    });
    if (frames.length) lista += `file 'c${String(frames.length - 1).padStart(4, '0')}.jpg'\n`;
    writeFileSync(join(fdir, 'lista.txt'), lista);
    const y = await evalJs(c, 'Math.round(window.scrollY)');
    writeFileSync(join(dir, 'media-escritorio.png'), await shot(c));
    // ── Celular: portada + segunda pantalla ──
    await view(c, { w: 390, h: 844, dpr: 2, mobile: true });
    await c.send('Page.navigate', { url: s.url });
    await sleep(ESPERA);
    writeFileSync(join(dir, 'portada-movil.png'), await shot(c));
    await evalJs(c, 'window.scrollTo(0, 760); true');
    await sleep(1600);
    writeFileSync(join(dir, 'segunda-movil.png'), await shot(c));
    const info = await evalJs(c, `JSON.stringify({ title: document.title, lang: document.documentElement.lang, theme: (document.querySelector('meta[name="theme-color"]') || {}).content || null, bg: getComputedStyle(document.body).backgroundColor, font: getComputedStyle(document.body).fontFamily.slice(0, 80), h1: (document.querySelector('h1') || {}).innerText || null })`);
    writeFileSync(join(dir, 'info.json'), JSON.stringify({ ...s, alto, cuadros: frames.length, segundos: frames.length ? +(frames[frames.length - 1].t - frames[0].t).toFixed(2) : 0, scrollFinal: y, ...JSON.parse(info || '{}') }, null, 2));
    console.log(`${s.slug}: alto ${alto}px · ${frames.length} cuadros · recorrió ${y}px`);
  } catch (e) { console.log(`${s.slug}: ERROR ${e.message}`); }
  await c.close(); rmSync(prof, { recursive: true, force: true });
}
