// npm run build:setup-exe: builds release/desktop-kit-setup.exe from bin/setup-exe/bootstrap.mjs with Node's single
// executable applications (node --build-sea), writes release/SHA256SUMS and, when the installed 7-Zip 26.03 or newer is
// there, packs both into release/desktop-kit-setup-<version>.zip. No signing step: the exe is unsigned by the decision
// of 2026-10-22, and the SHA-256 is what a person checks. The exe and the release carry no key and no secret.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locate7zip } from './seven-zip.mjs';

const kit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = path.join(kit, 'release');
const exeName = 'desktop-kit-setup.exe';
const exe = path.join(release, exeName);
const version = JSON.parse(fs.readFileSync(path.join(kit, 'package.json'), 'utf8')).version;
const say = (l) => process.stdout.write(`${l}\n`);
const stop = (l) => { process.stderr.write(`${l}\n`); process.exit(1); };

fs.mkdirSync(release, { recursive: true });
fs.rmSync(exe, { force: true });
const config = {
  main: path.join(kit, 'bin', 'setup-exe', 'bootstrap.mjs'),
  mainFormat: 'module',
  output: exe,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets: { 'package.json': path.join(kit, 'package.json') },
};
const configFile = path.join(release, 'sea-config.json');
fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

say(`building ${exe} with node ${process.versions.node} --build-sea`);
const built = spawnSync(process.execPath, ['--build-sea', configFile], { encoding: 'utf8', windowsHide: true });
if (built.status !== 0) {
  const why = `${built.stderr ?? ''}${built.stdout ?? ''}`.trim();
  if (/bad option|unknown option|not allowed/i.test(why)) {
    // an older Node without --build-sea: postject only when it is already in node_modules (no new dependency)
    const postject = path.join(kit, 'node_modules', 'postject', 'dist', 'cli.js');
    if (!fs.existsSync(postject)) stop(`this Node.js (${process.versions.node}) has no --build-sea and postject is not in node_modules: build with Node.js 25.5 or newer`);
    const blob = path.join(release, 'sea-prep.blob');
    const blobConfig = path.join(release, 'sea-config-blob.json');
    fs.writeFileSync(blobConfig, JSON.stringify({ ...config, output: blob }));
    execFileSync(process.execPath, ['--experimental-sea-config', blobConfig], { stdio: 'inherit', windowsHide: true });
    fs.copyFileSync(process.execPath, exe);
    execFileSync(process.execPath, [postject, exe, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], { stdio: 'inherit', windowsHide: true });
  } else stop(`node --build-sea failed:\n${why}`);
}
if (!fs.existsSync(exe)) stop(`${exe} was not written`);

const hash = createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
const sums = path.join(release, 'SHA256SUMS');
fs.writeFileSync(sums, `${hash}  ${exeName}\n`);
say(`${exeName}: ${(fs.statSync(exe).size / 1024 / 1024).toFixed(1)} MB, SHA-256 ${hash}`);
say('unsigned: no signing step, by the decision of 2026-10-22 (SmartScreen shows "More info, Run anyway")');

const seven = locate7zip();
if (!seven.ok) {
  say(`not packed: ${seven.problem}. The release is ${exeName} and SHA256SUMS in ${release}.`);
} else {
  const zip = `desktop-kit-setup-${version}.zip`;
  fs.rmSync(path.join(release, zip), { force: true });
  const r = spawnSync(seven.exe, ['a', '-tzip', '-bso0', '-bsp0', zip, exeName, 'SHA256SUMS'], { cwd: release, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) stop(`7-Zip ${seven.version} failed: ${(r.stderr || r.stdout || '').trim()}`);
  say(`packed with 7-Zip ${seven.version}: ${path.join(release, zip)}`);
}
