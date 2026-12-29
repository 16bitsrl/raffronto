// App downloads and updates (/download/...), over HTTP on the real Worker (cloudflare/src/index.ts, run by wrangler with
// storage of its own in a temporary folder) against a stand-in for the release service, which answers like the real one
// (addresses, 204, 302, 404, 410, downloads counted on GET only) and writes down every request it receives.
// Usage: node tests/download-service.mjs   (called by tests/download.sh; needs npm ci in the root and in cloudflare/)
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cloudflare = resolve(dirname(fileURLToPath(import.meta.url)), '../cloudflare');
const FILES = {
  'Raffronto-mac-arm64.dmg': ['application/x-apple-diskimage'],
  'Raffronto-mac-x64.dmg': ['application/x-apple-diskimage'],
  'Raffronto-mac-arm64.app.tar.gz': ['application/gzip', 'darwin-aarch64'],
  'Raffronto-mac-x64.app.tar.gz': ['application/gzip', 'darwin-x86_64'],
  'Raffronto-windows-x64-setup.exe': ['application/vnd.microsoft.portable-executable', 'windows-x86_64-nsis'],
  'Raffronto-windows-arm64-setup.exe': ['application/vnd.microsoft.portable-executable', 'windows-aarch64-nsis'],
  'Raffronto-windows-x64.msi': ['application/x-msi', 'windows-x86_64-msi'],
  'Raffronto-linux-x64.AppImage': ['application/vnd.appimage', 'linux-x86_64-appimage'],
  'Raffronto-linux-arm64.AppImage': ['application/vnd.appimage', 'linux-aarch64-appimage'],
  'Raffronto-linux-x64.deb': ['application/vnd.debian.binary-package', 'linux-x86_64-deb'],
  'Raffronto-linux-arm64.deb': ['application/vnd.debian.binary-package', 'linux-aarch64-deb'],
};
const DMG = 'Raffronto-mac-arm64.dmg', DEB = 'Raffronto-linux-x64.deb';

// ---- the stand-in service
let releases, requests, counts, hook; // hook(req, res) answers instead of the service when it returns true
function release(version) {
  releases.set(version, {
    withdrawn: false, notes: `Novità della ${version}: "virgolette", à è ì\n- riga`, pub_date: '2026-12-29T10:00:00.000Z',
    files: Object.fromEntries(Object.keys(FILES).map(name => [name, { content: randomBytes(200_000), signature: randomBytes(300).toString('base64') }])),
  });
}
const latest = () => [...releases].filter(([, r]) => !r.withdrawn).sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))[0];
const service = createServer((req, res) => {
  requests.push({ method: req.method, url: req.url, headers: { ...req.headers } });
  if (hook?.(req, res)) return;
  const origin = `http://${req.headers.host}`;
  const send = (status, headers = {}, body = '') => res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Length': body.length, ...headers }).end(req.method === 'HEAD' ? undefined : body);
  const json = (status, body) => send(status, { 'Content-Type': 'application/json' }, Buffer.from(JSON.stringify(body)));
  const [, product, version, name] = req.url.split('/');
  if (product !== 'raffronto') return json(401, { error: { code: 'access_key_required' } });
  const last = latest();
  if (version === 'latest.json') {
    if (!last) return res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
    const platforms = Object.fromEntries(Object.entries(FILES).filter(([, [, platform]]) => platform)
      .map(([file, [, platform]]) => [platform, { url: `${origin}/raffronto/${last[0]}/${file}`, signature: last[1].files[file].signature }]));
    return json(200, { version: last[0], notes: last[1].notes, pub_date: last[1].pub_date, platforms });
  }
  if (version === 'latest') return last?.[1].files[name] ? send(302, { Location: `${origin}/raffronto/${last[0]}/${name}` }) : json(404, { error: { code: 'not_found' } });
  const found = releases.get(version);
  if (found?.withdrawn) return json(410, { error: { code: 'version_withdrawn' } });
  const file = found?.files[name];
  if (!file) return json(404, { error: { code: 'not_found' } });
  if (req.method === 'GET') counts[`${version}/${name}`] = (counts[`${version}/${name}`] ?? 0) + 1;
  send(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` }, file.content);
});
function reset(...versions) { releases = new Map(); requests = []; counts = {}; hook = null; versions.forEach(release); }

// ---- the Worker
const tmp = mkdtempSync(join(tmpdir(), 'raffronto-download-'));
const children = [];
const freePort = async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(done => server.close(done));
  return port;
};
// host: the address the visitor sees; without it, wrangler uses the one in cloudflare.config.ts (raffronto.app)
async function startWorker(id, releasesUrl, host) {
  const port = await freePort();
  let output = '';
  const child = spawn(process.execPath, [join(cloudflare, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--experimental-new-config', '--ip', '127.0.0.1', '--port', port, '--inspector-port', '0',
    '--persist-to', join(tmp, id), '--var', `RELEASES:${releasesUrl}`, ...(host ? ['--host', host] : [])],
  { cwd: cloudflare, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => (output += data));
  const base = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 40_000; ; await new Promise(done => setTimeout(done, 100))) {
    if (await fetch(`${base}/api/share`).catch(() => null)) return base;
    if (child.exitCode !== null || Date.now() > end) throw new Error(`the Worker did not start:\n${output}`);
  }
}

// ---- checks
let failed = 0;
async function test(name, run) {
  const problems = [];
  const equal = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${what}: ${JSON.stringify(got)}, atteso ${JSON.stringify(want)}`); };
  try { await run(equal); } catch (e) { problems.push(String(e.stack ?? e)); }
  if (problems.length) failed++;
  console.log(problems.length ? `FAIL ${name}\n     ${problems.slice(0, 6).join('\n     ')}` : `ok   ${name}`);
}

try {
  await new Promise(done => service.listen(0, '127.0.0.1', done));
  const serviceUrl = `http://127.0.0.1:${service.address().port}`;
  const closed = `http://127.0.0.1:${await freePort()}`;
  execFileSync(process.execPath, ['scripts/sync.mjs'], { cwd: cloudflare, stdio: 'ignore' });
  reset();
  const [site, other] = await Promise.all([startWorker('site', serviceUrl), startWorker('other', closed, 'raffronto.example.workers.dev')]);
  const get = (path, init = {}) => fetch(`${site}/download/${path}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init });
  const bytes = async res => Buffer.from(await res.arrayBuffer());
  const same = async (res, version, name) => (await bytes(res)).equals(releases.get(version).files[name].content);

  await test('latest.json: indirizzi del sito con la versione, tutto il resto identico', async equal => {
    reset('0.1.2', '0.1.10');
    const res = await get('latest.json');
    equal('stato', res.status, 200);
    equal('tipo', res.headers.get('content-type'), 'application/json');
    equal('cache', res.headers.get('cache-control'), 'no-store');
    const { notes, pub_date, files } = releases.get('0.1.10');
    equal('contenuto', await res.json(), {
      version: '0.1.10', notes, pub_date,
      platforms: Object.fromEntries(Object.entries(FILES).filter(([, [, p]]) => p).map(([name, [, p]]) => [p, { url: `https://raffronto.app/download/0.1.10/${name}`, signature: files[name].signature }])),
    });
    equal('download contati', counts, {});
  });

  await test('ogni file, con il nome fisso e con la versione: identico, con tipo, nome e dimensione', async equal => {
    reset('0.1.2', '0.1.3');
    for (const [name, [type]] of Object.entries(FILES)) for (const [path, version] of [[name, '0.1.3'], [`0.1.2/${name}`, '0.1.2']]) {
      const res = await get(path);
      equal(path, [res.status, res.headers.get('content-type'), res.headers.get('content-disposition'), res.headers.get('content-length'), res.headers.get('cache-control'), res.headers.get('x-robots-tag')],
        [200, type, `attachment; filename="${name}"`, '200000', 'no-store', 'noindex']);
      equal(`${path}, contenuto`, await same(res, version, name), true);
    }
  });

  await test('una versione uscita tra il controllo e il download non scambia il file', async equal => {
    reset('0.1.2');
    const { platforms } = await (await get('latest.json')).json();
    release('0.1.3');
    const path = new URL(platforms['darwin-aarch64'].url).pathname.replace('/download/', '');
    equal('file della versione annunciata', await same(await get(path), '0.1.2', 'Raffronto-mac-arm64.app.tar.gz'), true);
  });

  await test('un ritiro vale subito, anche per un file appena scaricato', async equal => {
    reset('0.1.2', '0.1.3');
    await bytes(await get(DMG)); await bytes(await get(`0.1.3/${DMG}`));
    releases.get('0.1.3').withdrawn = true;
    for (const method of ['GET', 'HEAD']) equal(`${method} versione ritirata`, (await get(`0.1.3/${DMG}`, { method })).status, 410);
    equal('nome fisso', await same(await get(DMG), '0.1.2', DMG), true);
    equal('latest.json', (await (await get('latest.json')).json()).version, '0.1.2');
    releases.get('0.1.2').withdrawn = true;
    const none = await get('latest.json');
    equal('nessuna versione', [none.status, await none.text()], [204, '']);
    equal('nome fisso senza versioni', (await get(DMG)).status, 404);
  });

  await test('un ritiro mentre si cerca l\'ultima versione: arriva la precedente', async equal => {
    reset('0.1.2', '0.1.3');
    hook = req => { if (req.url === `/raffronto/0.1.3/${DMG}`) releases.get('0.1.3').withdrawn = true; };
    const res = await get(DMG);
    equal('stato', res.status, 200);
    equal('contenuto', await same(res, '0.1.2', DMG), true);
  });

  await test('indirizzi inesistenti: 404, e i nomi non permessi non arrivano al servizio', async equal => {
    reset('0.1.2');
    equal('versione inesistente', (await get(`9.9.9/${DMG}`)).status, 404);
    requests = [];
    for (const path of ['', 'Raffronto-other.dmg', `${DMG}.sig`, `${DMG}.minisig`, '0.1.2/', '0.1.2', '0.1.2/Raffronto-other.dmg', `0.1.2/${DMG}.minisig`, '0.1.2/latest.json', `latest/${DMG}`,
      `0.1/${DMG}`, `v0.1.2/${DMG}`, `0.1.2/x/${DMG}`, `0.1.2/${DMG}/`, `0.1.2%2F${DMG}`, `..%2Fapi/${DMG}`, 'constructor', '0.1.2/constructor'])
      equal(path || '(vuoto)', (await get(path)).status, 404);
    equal('richieste al servizio', requests.map(r => r.url), []);
  });

  await test('HEAD resta HEAD e non è contato; ogni GET è contato, senza copie in cache', async equal => {
    reset('0.1.2');
    for (const path of ['latest.json', DEB, `0.1.2/${DEB}`]) {
      const res = await get(path, { method: 'HEAD' });
      equal(`HEAD ${path}`, [res.status, await res.text()], [200, '']);
      if (path !== 'latest.json') equal(`HEAD ${path}, dimensione`, [res.headers.get('content-length'), res.headers.get('content-type')], ['200000', FILES[DEB][0]]);
    }
    equal('metodi arrivati al servizio', [...new Set(requests.map(r => r.method))], ['HEAD']);
    equal('contati dopo HEAD', counts, {});
    for (let i = 0; i < 2; i++) { await bytes(await get(DEB)); await bytes(await get(`0.1.2/${DEB}`)); }
    equal('contati dopo 4 GET', counts, { [`0.1.2/${DEB}`]: 4 });
  });

  await test('al servizio non arriva nulla del visitatore', async equal => {
    reset('0.1.2');
    const visitor = { 'User-Agent': 'visitor-ua', 'X-Forwarded-For': '203.0.113.7', 'X-Real-IP': '203.0.113.7', 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'visitor-country', Forwarded: 'for=203.0.113.7',
      Cookie: 'a=visitor-cookie', Referer: 'https://visitor.example/', 'Accept-Language': 'visitor-lang', Authorization: 'Bearer visitor-token', 'X-Anything': 'visitor-header', Range: 'bytes=0-9' };
    for (const method of ['GET', 'HEAD']) for (const path of ['latest.json', DEB, `0.1.2/${DEB}`]) await bytes(await get(`${path}?q=visitor-query`, { method, headers: visitor }));
    equal('richieste', requests.length, 8); // the fixed name takes two: which version, then the file
    equal('dati del visitatore', requests.filter(r => /visitor|203\.0\.113\.7|bytes=/.test(JSON.stringify(r))), []);
    equal('intestazioni', [...new Set(requests.flatMap(r => Object.keys(r.headers)))].filter(h => !['host', 'connection', 'accept', 'accept-encoding', 'cache-control', 'pragma', 'cf-worker'].includes(h)), []);
    equal('cf-worker (lo aggiunge Cloudflare)', [...new Set(requests.map(r => r.headers['cf-worker']))], ['raffronto.app']);
  });

  await test('altri metodi: 405', async equal => {
    reset('0.1.2');
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) for (const path of ['latest.json', DMG, `0.1.2/${DMG}`]) {
      const res = await get(path, { method });
      equal(`${method} ${path}`, [res.status, res.headers.get('allow')], [405, 'GET, HEAD']);
    }
    equal('richieste al servizio', requests.length, 0);
  });

  await test('il file passa man mano che arriva, senza essere tenuto in memoria', async equal => {
    reset('0.1.2');
    let finish;
    hook = (req, res) => { if (!req.url.endsWith(`0.1.2/${DMG}`)) return false; res.writeHead(200, { 'Content-Length': 200_000 }); res.write(Buffer.alloc(100_000, 1)); finish = () => res.end(Buffer.alloc(100_000, 2)); return true; };
    const res = await get(`0.1.2/${DMG}`);
    const reader = res.body.getReader();
    let size = (await reader.read()).value.length; // the service has not sent the second half yet
    finish();
    for (let part; !(part = await reader.read()).done;) size += part.value.length;
    equal('byte', size, 200_000);
  });

  await test('servizio che sbaglia una volta: si riprova; sempre, o con una risposta incomprensibile: 502', async equal => {
    for (const path of ['latest.json', DMG, `0.1.2/${DMG}`]) {
      reset('0.1.2');
      let failures = 1;
      hook = (req, res) => failures-- > 0 && !!res.writeHead(503).end('no');
      equal(`${path}, un errore`, (await get(path)).status, 200);
      for (const [what, answer] of [['errori', res => res.writeHead(503).end('no')], ['prodotto sconosciuto', res => res.writeHead(401).end('no')], ['connessione chiusa', res => res.destroy()],
        ...(path === 'latest.json' ? [['non JSON', res => res.end('<html>')], ['JSON inatteso', res => res.end('{}')]] : [])]) {
        hook = (req, res) => { answer(res); return true; };
        const res = await get(path);
        equal(`${path}, ${what}`, [res.status, res.headers.get('retry-after'), res.headers.get('cache-control')], [502, '60', 'no-store']);
      }
    }
  });

  await test('servizio spento: 502 (altro indirizzo del sito)', async equal => {
    for (const path of ['latest.json', DMG, `0.1.2/${DMG}`]) equal(path, (await fetch(`${other}/download/${path}`)).status, 502);
  });
} finally {
  await Promise.all(children.filter(c => c.exitCode === null).map(c => { const exited = once(c, 'exit'); c.kill('SIGTERM'); return exited; }));
  service.closeAllConnections(); service.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
