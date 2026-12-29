// Mac release files, without releasing anything: the real desktop/scripts/release.mjs (--dry-run) runs on a copy in a
// temporary folder with a throwaway key, stand-ins for the build and for Apple's tools, and the real `tauri signer`. Every
// file sent to users must carry a signature of its own for this version, made after Apple's ticket is attached to the .dmg
// (which changes the file). Then the step of .github/workflows/desktop.yml that prepares the release runs on those files,
// with a stand-in for gh: the signatures of the .dmg must not get in its way.
// Usage: node tests/release-signatures.mjs   (called by tests/download.sh; needs npm ci in desktop/)
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauri = join(root, 'desktop/node_modules/.bin/tauri');
const tmp = mkdtempSync(join(tmpdir(), 'raffronto-release-'));
const version = JSON.parse(readFileSync(join(root, 'desktop/src-tauri/tauri.conf.json'), 'utf8')).version;
let failed = 0;
const check = (name, problems) => { if (problems.length) failed++; console.log(problems.length ? `FAIL ${name}: ${problems.join('; ')}` : `ok   ${name}`); };

// same checks as the updater of the apps (minisign, with the version in the signed comment)
function problem(content, sig, pub) {
  const raw = Buffer.from(Buffer.from(pub, 'base64').toString().split('\n')[1], 'base64');
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.subarray(10).toString('base64url') }, format: 'jwk' });
  const [, line, comment, global] = Buffer.from(sig, 'base64').toString().split('\n');
  const packed = Buffer.from(line, 'base64'), trusted = comment.replace(/^trusted comment: /, '');
  if (!verify(null, createHash('blake2b512').update(content).digest(), key, packed.subarray(10))) return 'la firma non corrisponde al file';
  if (!verify(null, Buffer.concat([packed.subarray(10), Buffer.from(trusted)]), key, Buffer.from(global, 'base64'))) return 'commento non firmato';
  return trusted.split('\t').includes(`version:${version}`) ? null : `versione sbagliata (${trusted})`;
}

try {
  const home = join(tmp, 'home'), bin = join(tmp, 'bin'), desktop = join(tmp, 'desktop');
  for (const dir of [join(home, '.tauri'), join(home, '.appstoreconnect/private_keys'), bin, desktop]) mkdirSync(dir, { recursive: true });
  for (const file of ['scripts/release.mjs', 'package.json', 'CHANGELOG.md', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml']) cpSync(join(root, 'desktop', file), join(desktop, file));
  execFileSync(tauri, ['signer', 'generate', '--ci', '-p', '', '-w', join(home, '.tauri/raffronto.key')], { stdio: 'ignore' });
  const pub = readFileSync(join(home, '.tauri/raffronto.key.pub'), 'utf8');
  writeFileSync(join(home, '.appstoreconnect/private_keys/AuthKey_TEST.p8'), '');

  const script = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\nset -euo pipefail\n${body}\n`, { mode: 0o755 });
  // npx tauri build: the files a real build leaves; npx tauri signer: the real one
  script('npx', `shift
if [ "$1" != build ]; then exec '${tauri}' "$@"; fi
b="src-tauri/target/$3/release/bundle"; case "$3" in aarch64*) a=aarch64 ;; *) a=x64 ;; esac
mkdir -p "$b/macos/Raffronto.app" "$b/dmg"
echo "app $a" > "$b/macos/Raffronto.app.tar.gz"; echo "dmg $a" > "$b/dmg/Raffronto_${version}_$a.dmg"
'${tauri}' signer sign --app-version ${version} "$b/macos/Raffronto.app.tar.gz" > /dev/null`);
  script('xcrun', 'if [ "$1 $2" = "stapler staple" ]; then echo ticket >> "$3"; fi');
  script('spctl', 'exit 0');
  for (const name of ['gh', 'git']) script(name, `echo "${name} must not run in a dry run" >&2; exit 1`);
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, APPLE_API_KEY: 'TEST', APPLE_API_ISSUER: 'TEST' };
  for (const name of Object.keys(env)) if (name.startsWith('TAURI_')) delete env[name];

  const output = execFileSync(process.execPath, ['scripts/release.mjs', '--dry-run'], { cwd: desktop, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const files = output.split('release: Mac files ready\n')[1].trim().split('\n').map(line => line.trim());
  const problems = [];
  for (const arch of ['aarch64', 'x64']) for (const end of ['dmg', 'app.tar.gz']) {
    const file = files.find(f => basename(f) === `Raffronto_${version}_${arch}.${end}`);
    if (!file || !files.includes(file + '.sig')) { problems.push(`${arch}.${end}: file o firma non tra quelli della release`); continue; }
    const why = problem(readFileSync(file), readFileSync(file + '.sig', 'utf8'), pub);
    if (why) problems.push(`${basename(file)}: ${why}`);
  }
  check('ogni file per Mac è firmato per questa versione, i .dmg dopo la notarizzazione', problems);

  // ---- the workflow step, on the Mac files above plus the ones of the Windows and Linux builds
  const assets = join(tmp, 'assets'), work = join(tmp, 'work');
  mkdirSync(assets); mkdirSync(join(work, 'desktop/scripts'), { recursive: true });
  cpSync(join(root, 'desktop/scripts/update-manifest.mjs'), join(work, 'desktop/scripts/update-manifest.mjs'));
  for (const file of files) cpSync(file, join(assets, basename(file)));
  for (const end of ['x64-setup.exe', 'arm64-setup.exe', 'x64_en-US.msi', 'amd64.AppImage', 'aarch64.AppImage', 'amd64.deb', 'arm64.deb']) {
    const file = join(assets, `Raffronto_${version}_${end}`);
    writeFileSync(file, end);
    execFileSync(tauri, ['signer', 'sign', '-f', join(home, '.tauri/raffronto.key'), '-p', '', '--app-version', version, file], { stdio: 'ignore' });
  }
  script('gh', `case "$2" in
  view) ls '${assets}' ;;
  download) while [ $# -gt 0 ]; do case "$1" in --pattern) from=$2 ;; --output) to=$2 ;; esac; shift; done; cp "${assets}/$from" "$to" ;;
  upload) shift 2; for f in "$@"; do case "$f" in fixed/*) echo "$f" >> uploaded.txt ;; esac; done ;;
esac`);
  const step = readFileSync(join(root, '.github/workflows/desktop.yml'), 'utf8').split('- name: Add the installers with fixed names')[1].split('        run: |\n')[1].split('\n\n')[0].replace(/^ {10}/gm, '');
  execFileSync('bash', ['-e', '-c', step], { cwd: work, env: { ...env, GITHUB_REF_NAME: `v${version}`, GITHUB_REPOSITORY: 'x/y' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const uploaded = readFileSync(join(work, 'uploaded.txt'), 'utf8').trim().split('\n').map(f => basename(f)).sort();
  const manifest = JSON.parse(readFileSync(join(work, 'fixed/latest.json'), 'utf8'));
  const bad = [];
  if (uploaded.length !== 12 || uploaded.some(f => f.endsWith('.sig'))) bad.push('file caricati: ' + uploaded.join(' '));
  if (Object.keys(manifest.platforms).length !== 9 || JSON.stringify(manifest).includes('.dmg')) bad.push('latest.json: ' + Object.keys(manifest.platforms).join(' '));
  if (!readFileSync(join(work, 'fixed/Raffronto-mac-arm64.dmg')).equals(readFileSync(join(assets, `Raffronto_${version}_aarch64.dmg`)))) bad.push('il .dmg con il nome fisso è diverso');
  check('il flusso di GitHub prepara gli stessi file di prima anche con le firme dei .dmg', bad);
} catch (e) {
  check('esecuzione', [e.stderr?.toString() || String(e.stack)]);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
