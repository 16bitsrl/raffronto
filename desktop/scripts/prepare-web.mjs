// Builds desktop/dist from the web app: builds the site (../scripts/build.mjs), takes its Italian home page
// (../site/index.html) and adapts it to run offline inside the app.
// Every patch must match exactly once, and any network address left in the page stops the build, so a change to
// index.html never ships an app that silently goes back to the network.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, cpSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..');
const dist = join(desktop, 'dist');
execFileSync(process.execPath, [join(root, 'scripts/build.mjs')], { stdio: 'inherit' });
const site = join(root, 'site');
let html = readFileSync(join(site, 'index.html'), 'utf8');

function patch(label, pattern, replacement) {
  const hits = html.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'));
  if (!hits || hits.length !== 1) {
    console.error(`prepare-web: patch "${label}" matched ${hits ? hits.length : 0} times instead of once; update scripts/prepare-web.mjs.`);
    process.exit(1);
  }
  html = html.replace(pattern, replacement);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// 1. pdf.js and the fonts: the site already serves them itself (scripts/build.mjs copies them from the npm packages
// of the root package.json into site/vendor and site/fonts), so the app takes the same files at the same addresses
for (const dir of ['vendor', 'fonts']) cpSync(join(site, dir), join(dist, dir), { recursive: true });

// 2. Share by link: hidden, the receiver would need the web page anyway (see README.md).
patch('share button', /const canShare = \(\) => /, 'const canShare = () => false && ');
patch('privacy note', /I documenti restano sul tuo computer, a meno che tu non scelga di condividerli\./, 'I documenti restano sul tuo computer.');

// 3. Visit statistics, the desktop app download link and the other site links are for the website only; the 16bit credit stays as plain text, since a link would
// take the app window away from the comparison
patch('statistics', /<!-- visit statistics[^\n]*\n<script defer src="https:\/\/stats\.16bit\.cloud\/s\.js"[^\n]*\n/, '');
patch('language hint', /<div class="lang-hint"[^]*?<\/span><\/div>\n/, '');
patch('download button', /  <a class="btn get-app site-only" id="getApp"[^\n]*\n/, '');
patch('pages for each profession', /<nav class="for"[^]*?<\/nav>/, '');
patch('language switch', /<a href="\/en" hreflang="en" lang="en">English<\/a> /, '');
patch('desktop app, privacy, terms and source code', /<a href="\/scarica">App per computer<\/a> <a href="\/privacy">Privacy<\/a> <a href="\/termini">Termini<\/a> <a href="https:\/\/github\.com\/16bitsrl\/raffronto">Open source<\/a> /, '');
patch('16bit credit', /<a class="by" href="https:\/\/16bit\.it\/">([^]*?)<\/a>/, '<span class="by">$1</span>');

// 3b. App look: a quiet start screen (short title and hint instead of the marketing hero, no site sections,
// footer reduced to the 16bit credit) and native-feeling chrome. Everything hangs on the "app" class on
// <html>, so the page markup stays the one of the site; on macOS the title bar is drawn over the top bar
// (titleBarStyle "Overlay" in tauri.conf.json), which leaves room for the window buttons and drags the window.
patch('hero copy', /<h1>[^]*?<\/h1>\s*<p class="lede">[^]*?<\/p>/,
  '<h1 class="app-title">Confronta due documenti</h1>\n    <p class="app-hint">Word o PDF: l’originale a sinistra, la nuova versione a destra.</p>');
const APP_STYLE = `
.app body { -webkit-user-select: none; user-select: none; cursor: default; }
.app .scroller, .app .list, .app input, .app textarea { -webkit-user-select: text; user-select: text; }
.app button, .app label, .app .chip, .app .chg, .app .zoom output { cursor: default; }
.app img, .app svg { -webkit-user-drag: none; }
.app, .app body, .app .landing { overscroll-behavior: none; }
.app.mac .topbar { padding-left: 90px; }
.app.mac.fullscreen .topbar { padding-left: 18px; }
.app .site-only, .app .uses, .app .credit > :not(.end), .app .credit .end > :not(.by) { display: none !important; }
.app .landing { grid-template-rows: 1fr auto; align-content: stretch; padding: 32px 32px 0; }
.app .hero { align-self: center; max-width: 880px; }
.app .app-title { font-family: var(--display); font-weight: 400; font-size: 34px; line-height: 1.15; letter-spacing: -.01em; margin: 0 0 6px; }
.app .app-hint { margin: 0 0 24px; color: var(--muted); font-size: 14.5px; line-height: 1.5; }
.app .drop { min-height: 260px; }
.app .credit { max-width: none; margin: 0; padding: 20px 0 18px; border: 0; justify-content: center; }
.app .credit .end { margin: 0; justify-content: center; }
.app .credit { font-size: 12px; color: var(--faint); }
.app .credit .by img { height: 14px; }
.app-update { position: fixed; left: 50%; bottom: 52px; translate: -50% 0; z-index: 5; display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 18px; white-space: nowrap; font-size: 13.5px; background: var(--chrome); border: 1px solid var(--line); border-radius: 999px; box-shadow: 0 8px 30px -12px rgb(0 0 0 / .3); }
@media (max-height: 720px) { .app-update { left: auto; right: 32px; bottom: auto; top: 100px; translate: none; } }
.app-update[hidden], .app-update [hidden] { display: none; }
.app-update span { padding-right: 8px; font-variant-numeric: tabular-nums; }
.app-update .btn { height: 32px; font-size: 13.5px; }
`;
// runs in <head>: the classes are there before the first paint; the drag region is the top bar, minus
// the controls in it that are not buttons (Tauri already leaves buttons, links and menu items alone)
const APP_SCRIPT = `
(() => {
  const root = document.documentElement;
  root.classList.add('app');
  addEventListener('DOMContentLoaded', () => {
    document.querySelector('.topbar')?.setAttribute('data-tauri-drag-region', 'deep');
    for (const el of document.querySelectorAll('#zoomVal, #printMenu')) el.setAttribute('data-tauri-drag-region', 'false');
  });
  if (!/Mac/.test(navigator.platform)) return;
  root.classList.add('mac');
  // in full screen the window buttons are gone, and so is the room left for them
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  const check = () => invoke?.('plugin:window|is_fullscreen', { label: 'main' }).then(f => root.classList.toggle('fullscreen', f), () => {});
  addEventListener('resize', check);
  check();
})();
`;
// Updates: at launch the app asks raffronto.app for the latest version (desktop/README.md, "Aggiornamenti") and, if there
// is one, offers it on the start screen. Never over a comparison: the app restarts by itself only when no document is
// open, otherwise the update waits, ready, for the next time the start screen is shown.
const UPDATE_SCRIPT = `
addEventListener('DOMContentLoaded', async () => {
  const updater = window.__TAURI__?.updater;
  const update = await updater?.check({ timeout: 15000 }).catch(e => { console.warn('update check: ' + e); return null; });
  if (!update) return;
  const landing = document.querySelector('#landing');
  const box = document.createElement('div');
  box.className = 'app-update';
  box.setAttribute('role', 'status');
  box.innerHTML = '<span></span><button class="btn later" type="button">Più tardi</button><button class="btn primary" type="button"></button>';
  const [text, later, go] = box.children;
  const show = (message, action, canWait = true) => { text.textContent = message; go.textContent = action ?? ''; go.hidden = !action; later.hidden = !canWait; };
  const idle = () => !landing.hidden && !landing.querySelector('.drop.filled') && document.querySelector('#busy').hidden;
  const failed = () => { show('Aggiornamento non riuscito.', 'Riprova'); go.onclick = download; };
  const install = async () => {
    show('Installo l’aggiornamento…', null, false);
    try { await update.install(); await window.__TAURI__.process.relaunch(); } catch { failed(); }
  };
  const download = async () => {
    let size = 0, got = 0;
    show('Scarico l’aggiornamento…', null, false);
    try {
      await update.download(e => {
        if (e.event === 'Started') size = e.data.contentLength ?? 0;
        if (e.event !== 'Progress') return;
        got += e.data.chunkLength;
        if (size) text.textContent = 'Scarico l’aggiornamento… ' + Math.min(100, Math.round(got / size * 100)) + '%';
      });
    } catch { return failed(); }
    if (idle()) return install();
    show('L’aggiornamento è pronto.', 'Installa e riavvia');
    go.onclick = install;
  };
  show('È disponibile Raffronto ' + update.version + '.', 'Aggiorna');
  go.onclick = download;
  later.onclick = () => { box.hidden = true; };
  landing.append(box);
});
`;
patch('app look', /<\/head>/, `<style id="app-style">${APP_STYLE}</style>\n<script>${APP_SCRIPT}${UPDATE_SCRIPT}</script>\n</head>`);

// 4. Local files the page may reference (icons, manifest, service worker), copied when they exist; paths are
// absolute, and the app serves dist/ as its root
for (const [, ref] of html.matchAll(/(?:href|src)="(?!https?:|data:|#|\/\/)([^"?#]+)"/g)) {
  const from = join(site, ref);
  if (existsSync(join(dist, ref)) || !existsSync(from) || statSync(from).isDirectory()) continue;
  mkdirSync(dirname(join(dist, ref)), { recursive: true });
  copyFileSync(from, join(dist, ref));
}

writeFileSync(join(dist, 'index.html'), html);

// whatever still points to the network stops the build (XML namespaces are just names, the 16bit and raffronto.app
// addresses are plain text or metadata, the repository is a link in the site-only questions, hidden in the app)
const ignored = /^https?:\/\/(schemas\.openxmlformats\.org|schemas\.microsoft\.com|purl\.org|www\.w3\.org|ns\.adobe\.com|tools\.16bit\.cloud|schema\.org|raffronto\.app|16bit\.it|github\.com\/16bitsrl\/raffronto)/;
const left = [...new Set((html + readFileSync(join(dist, 'fonts/fonts.css'), 'utf8')).match(/https?:\/\/[^\s"'`)<>]+/g) ?? [])].filter(u => !ignored.test(u));
if (left.length) {
  console.error('prepare-web: network URLs still in index.html or fonts.css; the app must work offline:\n  ' + left.join('\n  '));
  process.exit(1);
}
// 5. Notices of the third-party parts, bundled with the app
execFileSync(process.execPath, [join(desktop, 'scripts/licenses.mjs')], { stdio: 'inherit' });
console.log('prepare-web: dist ready (pdf.js and fonts bundled, share hidden).');
