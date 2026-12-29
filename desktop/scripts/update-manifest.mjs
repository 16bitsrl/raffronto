// Writes latest.json, the file the installed apps read to find a new version (plugins.updater in tauri.conf.json), from the
// signatures made by the builds. The addresses are the ones of the site, never GitHub's: see cloudflare/src/index.ts.
// Usage: node desktop/scripts/update-manifest.mjs <version> <folder with the fixed-name files and their .sig>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [version, dir] = process.argv.slice(2);
const files = {
  'darwin-aarch64': 'Raffronto-mac-arm64.app.tar.gz',
  'darwin-x86_64': 'Raffronto-mac-x64.app.tar.gz',
  'windows-x86_64-nsis': 'Raffronto-windows-x64-setup.exe',
  'windows-x86_64-msi': 'Raffronto-windows-x64.msi',
  'windows-aarch64-nsis': 'Raffronto-windows-arm64-setup.exe',
  'linux-x86_64-appimage': 'Raffronto-linux-x64.AppImage',
  'linux-x86_64-deb': 'Raffronto-linux-x64.deb',
  'linux-aarch64-appimage': 'Raffronto-linux-arm64.AppImage',
  'linux-aarch64-deb': 'Raffronto-linux-arm64.deb',
};
const platforms = {}, problems = [];
for (const [platform, name] of Object.entries(files)) {
  const sig = join(dir, name + '.sig');
  if (!existsSync(join(dir, name)) || !existsSync(sig)) { problems.push(`${name}: file or signature missing`); continue; }
  const signature = readFileSync(sig, 'utf8').trim();
  // the apps refuse a file whose signature does not carry the announced version (requireSignedVersion)
  if (!Buffer.from(signature, 'base64').toString().split(/\s/).includes(`version:${version}`)) problems.push(`${name}: not signed as version ${version}`);
  platforms[platform] = { url: `https://raffronto.app/download/${name}`, signature };
}
if (problems.length) { console.error('update-manifest: ' + problems.join('\n  ')); process.exit(1); }
writeFileSync(join(dir, 'latest.json'), JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2) + '\n');
console.log(`update-manifest: latest.json for ${version}, ${Object.keys(platforms).length} files.`);
