// Publishes a new version of the desktop app. Run it on the Mac that has the "Developer ID Application: 16bit Srl"
// certificate: the Mac files are signed and notarized here, so neither the certificate nor the Apple key ever leave it.
// GitHub Actions (.github/workflows/desktop.yml) then builds Windows and Linux and publishes the release.
//   1. checks: committed and pushed, same version everywhere, notes in CHANGELOG.md, tag not used yet
//   2. builds, signs and notarizes the app and the .dmg for Apple chips and Intel, checks them as macOS does, and signs
//      the .dmg with the key of the updates too
//   3. draft release on GitHub with the notes and the Mac files, then the tag, which starts the workflow
// Usage: node scripts/release.mjs [--dry-run]   (from desktop/; --dry-run stops before anything goes to GitHub)
// Environment: APPLE_API_KEY (key id) and APPLE_API_ISSUER of an App Store Connect key, with its .p8 in
// ~/.appstoreconnect/private_keys; the key that signs the updates is ~/.tauri/raffronto.key.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = '16bitsrl/raffronto';
const IDENTITY = 'Developer ID Application: 16bit Srl (LXR4AXUU8A)';
const dry = process.argv.includes('--dry-run');
const stop = why => { console.error('release: ' + why); process.exit(1); };
const read = (cmd, ...args) => execFileSync(cmd, args, { cwd: desktop, encoding: 'utf8' }).trim();
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: desktop, env, stdio: 'inherit' });

// 1. checks
const version = JSON.parse(readFileSync(join(desktop, 'src-tauri/tauri.conf.json'), 'utf8')).version;
const tag = 'v' + version;
if (JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version !== version) stop('package.json has another version');
if (!readFileSync(join(desktop, 'src-tauri/Cargo.toml'), 'utf8').includes(`\nversion = "${version}"\n`)) stop('Cargo.toml has another version');
const notes = readFileSync(join(desktop, 'CHANGELOG.md'), 'utf8').split(/^## /m).find(s => s.startsWith(version + '\n'))?.slice(version.length).trim();
if (!notes) stop(`no notes for ${version} in CHANGELOG.md`);
if (!dry) {
  if (read('git', 'status', '--porcelain')) stop('there are uncommitted changes');
  read('git', 'fetch', '--tags', 'origin', 'main');
  if (read('git', 'rev-parse', 'HEAD') !== read('git', 'rev-parse', 'origin/main')) stop('main is not pushed');
  if (read('git', 'tag', '-l', tag)) stop(`${tag} is already there`);
}
const { APPLE_API_KEY: key, APPLE_API_ISSUER: issuer } = process.env;
if (!key || !issuer) stop('APPLE_API_KEY and APPLE_API_ISSUER are needed to notarize');
const keyPath = join(homedir(), `.appstoreconnect/private_keys/AuthKey_${key}.p8`);
const updateKey = join(homedir(), '.tauri/raffronto.key');
for (const f of [keyPath, updateKey]) if (!existsSync(f)) stop(`${f} is missing`);
const env = {
  ...process.env, APPLE_SIGNING_IDENTITY: IDENTITY, APPLE_API_KEY_PATH: keyPath,
  TAURI_SIGNING_PRIVATE_KEY: readFileSync(updateKey, 'utf8'), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
};

// 2. Mac files (Tauri notarizes the app, not the .dmg)
const out = join(desktop, 'src-tauri/target/release-mac');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const files = [];
for (const [target, name] of [['aarch64-apple-darwin', 'aarch64'], ['x86_64-apple-darwin', 'x64']]) {
  run('npx', 'tauri', 'build', '--target', target, '--bundles', 'app,dmg', '--config', 'src-tauri/updater.conf.json');
  const bundle = join(desktop, 'src-tauri/target', target, 'release/bundle');
  const app = join(bundle, 'macos/Raffronto.app'), dmg = join(out, `Raffronto_${version}_${name}.dmg`);
  copyFileSync(join(bundle, `dmg/Raffronto_${version}_${name}.dmg`), dmg);
  run('xcrun', 'notarytool', 'submit', dmg, '--wait', '--key', keyPath, '--key-id', key, '--issuer', issuer);
  run('xcrun', 'stapler', 'staple', dmg);
  run('xcrun', 'stapler', 'validate', app);
  run('spctl', '-a', '-vv', '-t', 'exec', app);
  run('spctl', '-a', '-vv', '-t', 'open', '--context', 'context:primary-signature', dmg);
  // the release service wants a signature on every file; last, because notarizing changes the .dmg
  run('npx', 'tauri', 'signer', 'sign', '--app-version', version, dmg);
  files.push(dmg, dmg + '.sig');
  for (const end of ['', '.sig']) {
    const to = join(out, `Raffronto_${version}_${name}.app.tar.gz${end}`);
    copyFileSync(join(bundle, 'macos/Raffronto.app.tar.gz' + end), to);
    files.push(to);
  }
}
writeFileSync(join(out, 'notes.md'), notes + '\n');
console.log('\nrelease: Mac files ready\n  ' + files.join('\n  '));
if (dry) process.exit(0);

// 3. GitHub: the draft comes first, so the workflow finds it
run('gh', 'release', 'create', tag, '--repo', REPO, '--draft', '--target', read('git', 'rev-parse', 'HEAD'), '--title', `Raffronto ${version}`, '--notes-file', join(out, 'notes.md'), ...files);
run('git', 'tag', tag);
run('git', 'push', 'origin', tag);
console.log(`release: ${tag} sent; the release is published when https://github.com/${REPO}/actions finishes.`);
