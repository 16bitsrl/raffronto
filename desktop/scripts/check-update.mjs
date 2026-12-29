// Checks the automatic update of the app on this Mac, end to end: a development build of version 0.0.1 finds 9.9.9 on a
// local server, offers it on the start screen, downloads it, checks its signature, replaces itself and starts again.
// Also: no notice without network or without a newer version, no notice over an open comparison, a file with a wrong
// signature or an older file passed off as new is refused.
// Uses its own throwaway signing key and copies of the app in a temporary folder.
// Usage: node scripts/check-update.mjs   (from desktop/, after npm ci here and in the project root)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drive, check, finish, sleep } from './app-driver.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = resolve(desktop, '../tests/fixtures');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'raffronto-update-'))); // the updater refuses paths with symlinks, like /var
const bundle = join(desktop, 'src-tauri/target/debug/bundle/macos');
const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';

// what the local server answers, changed by each check
let manifest = null, archive = null, asked = 0;
const server = createServer((req, res) => {
  if (req.url === '/latest.json') asked++;
  if (req.url === '/latest.json' && manifest) return res.setHeader('Content-Type', 'application/json').end(JSON.stringify(manifest));
  if (req.url === '/app.tar.gz' && archive) return res.end(archive);
  res.writeHead(404).end();
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

execFileSync('npx', ['tauri', 'signer', 'generate', '--ci', '-p', '', '-w', join(tmp, 'key')], { cwd: desktop, stdio: 'ignore' });
const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(join(tmp, 'key'), 'utf8'), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '', APPLE_SIGNING_IDENTITY: '-' };
function build(version) {
  const config = { version, bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: readFileSync(join(tmp, 'key.pub'), 'utf8'), endpoints: [`${base}/latest.json`] } } };
  execFileSync('npx', ['tauri', 'build', '--debug', '--bundles', 'app', '--config', JSON.stringify(config)], { cwd: desktop, env, stdio: process.env.VERBOSE ? 'inherit' : 'ignore' });
  const to = join(tmp, version);
  cpSync(bundle, to, { recursive: true, verbatimSymlinks: true });
  return { archive: readFileSync(join(to, 'Raffronto.app.tar.gz')), signature: readFileSync(join(to, 'Raffronto.app.tar.gz.sig'), 'utf8') };
}
const offer = (version, signature) => ({ version, platforms: { [`darwin-${arch}`]: { url: `${base}/app.tar.gz`, signature } } });
const appPath = join(tmp, 'installed/Raffronto.app');
const version = () => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(appPath, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
const notice = `(() => { const n = document.querySelector('.app-update'); return n && n.checkVisibility() ? n.innerText.replace(/\\s+/g, ' ').trim() : null; })()`;

async function withApp(run) {
  const before = asked, driver = drive(join(appPath, 'Contents/MacOS/raffronto'));
  try {
    await driver.ready();
    for (let i = 0; i < 50 && asked === before && server.listening; i++) await sleep(100);
    await sleep(700);
    check('  versione chiesta al server all\'avvio', asked === before + 1);
    await run(driver);
    check('  nessun errore nella pagina', !driver.pageErrors.length, driver.pageErrors.join(' '));
  } catch (e) { check('esecuzione', false, String(e)); throw e; } finally { driver.stop(); }
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v || Date.now() > end) return v; await sleep(200); } };

try {
  const next = build('9.9.9'), old = build('0.0.1');
  cpSync(join(tmp, '0.0.1/Raffronto.app'), appPath, { recursive: true, verbatimSymlinks: true });

  await withApp(async ({ page }) => check('sito non raggiungibile: nessun avviso', (await page(`return ${notice}`)) === null));

  manifest = offer('0.0.1', old.signature);
  await withApp(async ({ page }) => check('già aggiornata: nessun avviso', (await page(`return ${notice}`)) === null));

  manifest = offer('9.9.9', old.signature); archive = old.archive;
  await withApp(async ({ page }) => {
    await page(`document.querySelector('.app-update .primary').click()`);
    const text = await until(async () => { const t = await page(`return ${notice}`); return /non riuscito/.test(t ?? '') && t; });
    check('una versione vecchia spacciata per nuova è rifiutata', text && version() === '0.0.1', String(text));
  });

  manifest = offer('9.9.9', next.signature);
  await withApp(async ({ page }) => {
    await page(`document.querySelector('.app-update .primary').click()`);
    const text = await until(async () => { const t = await page(`return ${notice}`); return /non riuscito/.test(t ?? '') && t; });
    check('un file che non corrisponde alla firma è rifiutato', text && version() === '0.0.1', String(text));
  });

  archive = next.archive;
  await withApp(async ({ page }) => {
    const text = await page(`return ${notice}`);
    check('nuova versione proposta nella schermata iniziale', /Raffronto 9\.9\.9/.test(text ?? ''), String(text));
    await page(`document.querySelector('.app-update .later').click()`);
    check('"Più tardi" chiude l\'avviso', (await page(`return ${notice}`)) === null);
  });

  await withApp(async ({ app, page }) => {
    // a comparison opened during the download is never closed by the update
    const file = f => `new File([Uint8Array.from(atob('${readFileSync(join(fixtures, f)).toString('base64')}'), c => c.charCodeAt(0))], '${f}', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })`;
    await page(`const dt = new DataTransfer(); dt.items.add(${file('regulation-v1.docx')}); dt.items.add(${file('regulation-v2.docx')});
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      document.querySelector('.app-update .primary').click();`);
    const open = await until(() => page(`return !document.querySelector('#ws').hidden && !!window.__raffronto.result`));
    await sleep(3000);
    const seen = await page(`return { visibility: document.visibilityState, notice: ${notice}, busy: !document.querySelector('#busy').hidden, workspace: !document.querySelector('#ws').hidden }`);
    check('con un confronto aperto l\'app non si riavvia e non mostra avvisi', open && version() === '0.0.1' && seen.notice === null, JSON.stringify(seen));
    await page(`document.querySelector('#newBtn').click()`);
    const text = await until(() => page(`return ${notice}`));
    check('tornando all\'inizio l\'aggiornamento è pronto', /pronto/.test(text ?? ''), String(text));
    const before = asked;
    page(`document.querySelector('.app-update .primary').click()`).catch(() => {});
    // the new app is a process of its own, no longer tied to this check: it shows up by asking for the latest version
    const restarted = await until(async () => asked > before);
    const running = execFileSync('pgrep', ['-f', appPath], { encoding: 'utf8' }).trim().split('\n');
    check('installata e riavviata nella nuova versione', restarted && version() === '9.9.9' && running.length === 1 && +running[0] !== app.pid, version());
  });
} catch (e) {
  check('esecuzione', false, String(e));
} finally {
  server.close();
  try { execFileSync('pkill', ['-f', appPath]); } catch { /* already closed */ }
  rmSync(tmp, { recursive: true, force: true });
}
finish();
