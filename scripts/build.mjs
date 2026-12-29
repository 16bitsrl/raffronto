// Builds the site in site/ from src/: one page per language and per entry of src/pages.mjs, plus manifests,
// sitemap, service worker, icons and preview images. Usage: node scripts/build.mjs
//
// src/index.html is written in English. Texts in the markup are {{English text}}, texts in the script are
// tx('English text'); src/strings.it.json translates them. A text without its Italian translation stops the
// build, so the Italian site never shows English by accident. {{@name}} are the slots filled per page.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, copyFileSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pages, languages } from '../src/pages.mjs';
import { legal, legalUi } from '../src/legal.mjs';
import { download } from '../src/download.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src'), out = join(root, 'site');
const ORIGIN = 'https://raffronto.app';
const LANGS = ['it', 'en'];
const SOURCE = '<a href="https://github.com/16bitsrl/raffronto">Open source</a>'; // in every footer

const template = readFileSync(join(src, 'index.html'), 'utf8');

// pdf.js and the fonts come from the npm packages pinned in package.json (npm ci in the project root) and are
// served by the site itself, so no third party gets the visitor's address. pdf.js lives under its version
// (/vendor/pdfjs/<version>/, named in index.html and sw.js): a new version is a new address, never a stale copy.
const modules = join(root, 'node_modules');
if (!existsSync(join(modules, 'pdfjs-dist/package.json'))) fail('missing node_modules: run "npm ci" in the project root first');
const pdfjsVersion = JSON.parse(readFileSync(join(modules, 'pdfjs-dist/package.json'), 'utf8')).version;
const PDFJS = `/vendor/pdfjs/${pdfjsVersion}/`;
for (const f of ['index.html', 'sw.js']) {
  if (!readFileSync(join(src, f), 'utf8').includes(PDFJS)) fail(`src/${f} does not load pdf.js from ${PDFJS}: align it with "pdfjs-dist" in package.json`);
}
// Instrument Sans (variable, 400 to 700) and Instrument Serif (regular and italic), woff2 only
const FONTS = [['@fontsource-variable/instrument-sans', 'wght.css'], ['@fontsource/instrument-serif', '400.css'], ['@fontsource/instrument-serif', '400-italic.css']];
const dict = { it: JSON.parse(readFileSync(join(src, 'strings.it.json'), 'utf8')), en: {} };

// every translatable text of the template
const markupKeys = [...template.matchAll(/\{\{(?!@)(.+?)\}\}/gs)].map(m => m[1]);
const scriptKeys = [];
for (const m of template.matchAll(/\btx\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
  if (m[1] === '`' && m[2].includes('${')) fail(`tx() with \${...} inside: use a {placeholder} instead: ${m[2]}`);
  scriptKeys.push(Function(`return ${m[1]}${m[2]}${m[1]}`)());
}
const missing = [...new Set([...markupKeys, ...scriptKeys])].filter(k => !(k in dict.it));
if (missing.length) fail('missing in src/strings.it.json:\n  ' + missing.join('\n  '));
const unused = Object.keys(dict.it).filter(k => !markupKeys.includes(k) && !scriptKeys.includes(k));
if (unused.length) console.warn('build: unused in src/strings.it.json:\n  ' + unused.join('\n  '));

function fail(msg) { console.error('build: ' + msg); process.exit(1); }
const attr = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const url = path => ORIGIN + path;
const other = lang => LANGS.find(l => l !== lang);

function render(page, lang) {
  const p = page[lang], L = languages[lang], o = other(lang);
  const nav = pages.filter(x => x[lang].nav).map(x =>
    `<a href="${x[lang].path}"${x === page ? ' aria-current="page"' : ''}>${x[lang].nav}</a>`).join('');
  const sections = p.cards ? `<section class="uses">
    <h2>${p.h2}</h2>
    <div class="cards">${p.cards.map(([h, t]) => `
      <article><h3>${h}</h3><p>${t}</p></article>`).join('')}
    </div>
  </section>` : '';
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Raffronto', url: url(p.path),
    description: p.description, applicationCategory: 'BusinessApplication', operatingSystem: L.os,
    inLanguage: lang, isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    creator: { '@type': 'Organization', name: '16bit', url: 'https://16bit.it/' },
  };
  const strip = s => s.replace(/<[^>]+>/g, '');
  // common questions, as a section of the page and as FAQPage data for search engines
  const faq = p.faq ? `<section class="faq site-only">
    <h2>${L.faq}</h2>${p.faq.map(([q, a]) => `
    <details><summary>${q}</summary><p>${a}</p></details>`).join('')}
  </section>` : '';
  const data = p.faq ? { '@context': 'https://schema.org', '@graph': [{ ...jsonld, '@context': undefined }, {
    '@type': 'FAQPage', inLanguage: lang,
    mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: strip(q), acceptedAnswer: { '@type': 'Answer', text: strip(a) } })),
  }] } : jsonld;
  const slots = {
    lang, title: attr(p.title), description: attr(p.description), url: url(p.path), locale: L.locale,
    ogDescription: attr(p.cards ? p.description : L.slogan), image: url(L.image), imageAlt: attr(L.imageAlt),
    alternates: [...LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${url(page[l].path)}">`),
      `<link rel="alternate" hreflang="x-default" href="${url(page.en.path)}">`].join('\n'),
    jsonld: JSON.stringify(data).replaceAll('<', '\\u003c'),
    manifest: lang === 'it' ? '/manifest.webmanifest' : `/${lang}/manifest.webmanifest`,
    home: pages[0][lang].path,
    hero: `<h1>${p.h1}</h1>\n    <p class="lede">${p.lede}</p>`,
    sections, faq, professions: nav,
    langHint: `<a href="${page[o].path}" hreflang="${o}" lang="${o}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>${languages[o].hint}<span class="go" aria-hidden="true">→</span></a>`,
    langSwitch: `<a href="${page[o].path}" hreflang="${o}" lang="${o}">${languages[o].name}</a>`,
    legal: [...[download, ...legal].map(d => `<a href="${d[lang].path}">${d[lang].link}</a>`), SOURCE].join(' '),
    download: download[lang].path,
  };
  let html = template.replace(/\{\{@(\w+)\}\}/g, (m, k) => {
    if (!(k in slots)) fail('unknown slot ' + m);
    return slots[k];
  });
  html = html.replace(/\{\{(?!@)(.+?)\}\}/gs, (m, k) => {
    const v = dict[lang][k] ?? k;
    return v.replaceAll('"', '&quot;');
  });
  const strings = Object.fromEntries(scriptKeys.filter(k => k in dict[lang]).map(k => [k, dict[lang][k]]));
  const marker = 'const STRINGS = {/*STRINGS*/};';
  if (html.split(marker).length !== 2) fail('STRINGS marker not found exactly once');
  return html.replace(marker, () => `const STRINGS = ${JSON.stringify(strings).replaceAll('<', '\\u003c')};`);
}

rmSync(out, { recursive: true, force: true });
for (const page of pages) for (const lang of LANGS) {
  const dir = join(out, page[lang].path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), render(page, lang));
}

// privacy policy and terms of use (src/legal.mjs) and the desktop app download page (src/download.mjs): plain
// pages in src/legal.html, not the app
const legalTemplate = readFileSync(join(src, 'legal.html'), 'utf8');
const docs = [download, ...legal];
for (const doc of docs) for (const lang of LANGS) {
  const d = doc[lang], o = other(lang), ui = legalUi[lang];
  const slots = {
    lang, title: attr(d.htmlTitle ?? `${d.title} · Raffronto`), description: attr(d.description), url: url(d.path),
    locale: languages[lang].locale,
    alternates: [...LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${url(doc[l].path)}">`),
      `<link rel="alternate" hreflang="x-default" href="${url(doc.en.path)}">`].join('\n'),
    home: pages[0][lang].path, homeLabel: attr(ui.home), themeTitle: attr(ui.theme), themeLabel: attr(ui.themeLabel),
    head: d.head ?? '', h1: d.title, body: d.body,
    intro: d.lede ? `<p class="lede">${d.lede}</p>` : `<p class="updated">${ui.updated} ${d.updated}</p>`,
    footer: [`<a href="${pages[0][lang].path}">${ui.home}</a>`,
      ...docs.filter(x => x !== doc).map(x => `<a href="${x[lang].path}">${x[lang].link}</a>`), SOURCE,
      `<a class="end" href="${doc[o].path}" hreflang="${o}" lang="${o}">${languages[o].name}</a>`].join('\n'),
  };
  const html = legalTemplate.replace(/\{\{@(\w+)\}\}/g, (m, k) => {
    if (!(k in slots)) fail('unknown slot in legal.html ' + m);
    return slots[k];
  });
  mkdirSync(join(out, d.path), { recursive: true });
  writeFileSync(join(out, d.path, 'index.html'), html);
}

// one installable app per language, opening on its home page
const manifest = JSON.parse(readFileSync(join(src, 'manifest.webmanifest'), 'utf8'));
for (const lang of LANGS) {
  const home = pages[0][lang].path;
  const m = { ...manifest, lang, start_url: home, id: home, description: pages[0][lang].description };
  writeFileSync(join(out, home, 'manifest.webmanifest'), JSON.stringify(m, null, 2) + '\n');
}

writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${[...pages, ...docs].flatMap(page => LANGS.map(lang => `  <url>
    <loc>${url(page[lang].path)}</loc>
${LANGS.map(l => `    <xhtml:link rel="alternate" hreflang="${l}" href="${url(page[l].path)}"/>`).join('\n')}
  </url>`)).join('\n')}
</urlset>
`);

for (const f of ['sw.js', 'robots.txt', 'icons', 'social.png', 'social-en.png', 'screens']) cpSync(join(src, f), join(out, f), { recursive: true });

// pdf.js (only the files the page loads) and the fonts, each with its license
mkdirSync(join(out, PDFJS), { recursive: true });
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) copyFileSync(join(modules, 'pdfjs-dist', f), join(out, PDFJS, basename(f)));
mkdirSync(join(out, 'fonts'));
let css = '/* Instrument Sans and Instrument Serif, SIL Open Font License 1.1 (LICENSE-*.txt here), from Fontsource */\n';
for (const [pkg, file] of FONTS) {
  const dir = join(modules, pkg);
  css += '\n' + readFileSync(join(dir, file), 'utf8')
    .replace(/,\s*url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '')
    .replace(/url\(\.\/files\/([^)]+\.woff2)\)/g, (_, name) => {
      copyFileSync(join(dir, 'files', name), join(out, 'fonts', name));
      return `url(${name})`;
    });
  copyFileSync(join(dir, 'LICENSE'), join(out, 'fonts', `LICENSE-${basename(pkg)}.txt`));
}
css = css.replaceAll("'Instrument Sans Variable'", "'Instrument Sans'");
if (/url\((?!instrument-[\w-]+\.woff2\))/.test(css)) fail('fonts.css: unexpected font source, only the woff2 files copied next to it are allowed');
writeFileSync(join(out, 'fonts/fonts.css'), css);
// every /fonts/ and /vendor/ file named by the pages or the service worker must exist
for (const f of ['index.html', 'legal.html', 'sw.js']) {
  for (const [ref] of readFileSync(join(src, f), 'utf8').matchAll(/\/(?:fonts|vendor)\/[\w.\/-]+\.\w+/g)) {
    if (!existsSync(join(out, ref))) fail(`src/${f} names ${ref}, which is not in site/`);
  }
}
// Cloudflare cache rules for the static files: pdf.js never changes at its versioned address
writeFileSync(join(out, '_headers'), `/vendor/*
  Cache-Control: public, max-age=31536000, immutable
/fonts/*
  Cache-Control: public, max-age=604800
`);
console.log(`build: site/ ready (${(pages.length + docs.length) * LANGS.length} pages)`);
