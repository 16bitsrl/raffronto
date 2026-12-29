// Writes src-tauri/gen/THIRD-PARTY-LICENSES.txt, bundled with the app (bundle.resources in tauri.conf.json): the
// notices of the Rust crates linked into it, of pdf.js and of the fonts. Called by prepare-web.mjs at every build.
// The crates are the ones of the platform being built (TAURI_ENV_TARGET_TRIPLE, set by Tauri; otherwise this computer).
// A crate without any license text stops the build.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauri = join(desktop, 'src-tauri');
const modules = join(desktop, '../node_modules');
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: tauri, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const read = f => readFileSync(f, 'utf8').replaceAll('\r\n', '\n').trim();

const target = process.env.TAURI_ENV_TARGET_TRIPLE || run('rustc', '-vV').match(/^host: (.+)$/m)[1];
const meta = JSON.parse(run('cargo', 'metadata', '--format-version', '1', '--locked', '--filter-platform', target));

// crates reached through normal dependencies: build and test tools are not in the app
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
const linked = new Set(), queue = [meta.resolve.root];
while (queue.length) {
  const id = queue.pop();
  if (linked.has(id)) continue;
  linked.add(id);
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some(k => k.kind === null)) queue.push(d.pkg);
}
linked.delete(meta.resolve.root);
const byName = (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en');
const crates = meta.packages.filter(p => linked.has(p.id)).sort(byName);

const textsOf = p => {
  const dir = dirname(p.manifest_path);
  const names = readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice|unlicense|copyright)/i.test(f));
  if (p.license_file && !names.includes(p.license_file)) names.push(p.license_file);
  return names.sort().map(f => join(dir, f)).flatMap(f => statSync(f).isDirectory() ? readdirSync(f).sort().map(x => join(f, x)) : [f]).map(read).filter(Boolean);
};
const MIT = read(join(desktop, '../LICENSE')).replace(/^Copyright.*$/m, '{copyright}');
const APACHE = read(join(modules, 'pdfjs-dist/LICENSE'));
// some crates are published without the text: take it from a crate of the same repository or, for the MPL, from any
// crate under it (the text names no author); otherwise the standard text with the declared authors
function fallback(p) {
  const twin = meta.packages.find(q => q !== p && q.repository && q.repository === p.repository && q.license === p.license && textsOf(q).length);
  if (twin) return textsOf(twin);
  if (/\bMIT\b/.test(p.license)) return [MIT.replace('{copyright}', `Copyright (c) ${p.authors.join(', ') || `the ${p.name} authors`}`)];
  if (/\bApache-2\.0\b/.test(p.license)) return [APACHE];
  const same = p.license === 'MPL-2.0' && meta.packages.find(q => q.license === 'MPL-2.0' && textsOf(q).length);
  if (same) return textsOf(same);
  console.error(`licenses: no license text for ${p.name} ${p.version} (${p.license}); add it to scripts/licenses.mjs`);
  process.exit(1);
}

// the same text is written once, after the names of everything it applies to
const groups = new Map();
const add = (entry, texts) => { const key = texts.join('\n\n'); groups.set(key, [...(groups.get(key) ?? []), entry]); };
const pkg = name => JSON.parse(read(join(modules, name, 'package.json')));
for (const [label, name, source] of [
  ['pdf.js', 'pdfjs-dist', 'https://github.com/mozilla/pdf.js'],
  ['Instrument Sans', '@fontsource-variable/instrument-sans', 'https://github.com/Instrument/instrument-sans'],
  ['Instrument Serif', '@fontsource/instrument-serif', 'https://github.com/Instrument/instrument-serif'],
]) add(`- ${label} ${pkg(name).version} (${pkg(name).license}) ${source}`, [read(join(modules, name, 'LICENSE'))]);
add('- Rust standard library (MIT OR Apache-2.0) https://github.com/rust-lang/rust', [MIT.replace('{copyright}', 'Copyright (c) The Rust Project Contributors')]);
for (const p of crates) {
  const texts = textsOf(p);
  add(`- ${p.name} ${p.version} (${p.license ?? 'see below'}) https://crates.io/crates/${p.name}/${p.version}`, texts.length ? texts : fallback(p));
}

const line = '='.repeat(80);
const out = `Raffronto is released under the MIT license, Copyright (c) 2026 16bit Srl.
https://github.com/16bitsrl/raffronto

It includes the third-party parts listed here, each under its own license. The source code of each one is at the
address next to its name.

${[...groups].map(([text, entries]) => `${line}\n${entries.join('\n')}\n\n${text}\n`).join('\n')}`;
mkdirSync(join(tauri, 'gen'), { recursive: true });
writeFileSync(join(tauri, 'gen/THIRD-PARTY-LICENSES.txt'), out);
console.log(`licenses: ${crates.length} crates for ${target}, ${groups.size} texts, ${Math.round(out.length / 1024)} KB`);
