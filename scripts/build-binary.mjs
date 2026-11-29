// Cross-compiles standalone executables with Bun.
// `build:binary` builds the current platform, `build:binaries` builds every
// release target. Bun is the only requirement; no cross toolchain is needed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = join(root, 'apps/server/src/index.ts');
const outDir = join(root, 'dist/binaries');
const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

const targets = [
  { key: 'linux-x64', bun: 'bun-linux-x64' },
  { key: 'linux-arm64', bun: 'bun-linux-arm64' },
  { key: 'darwin-x64', bun: 'bun-darwin-x64' },
  { key: 'darwin-arm64', bun: 'bun-darwin-arm64' },
  { key: 'windows-x64', bun: 'bun-windows-x64' },
];

const current = `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
const requested = process.argv
  .filter((argument) => argument.startsWith('--targets='))
  .flatMap((argument) => argument.slice('--targets='.length).split(','))
  .map((value) => value.trim())
  .filter(Boolean);
const selected = process.argv.includes('--all')
  ? targets
  : requested.length > 0
    ? targets.filter((target) => requested.includes(target.key))
    : targets.filter((target) => target.key === current);

if (selected.length === 0) {
  console.error(`No Bun target for ${current}. Supported: ${targets.map((t) => t.key).join(', ')}.`);
  process.exit(1);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const windowsVersion = (() => {
  const parts = packageJson.version.replace(/-.*$/, '').split('.').slice(0, 3);
  while (parts.length < 3) parts.push('0');
  return [...parts, '0'].join('.');
})();

for (const target of selected) {
  const windows = target.key.startsWith('windows');
  const name = `ptt-${packageJson.version}-${target.key}${windows ? '.exe' : ''}`;
  const args = [
    'build',
    entry,
    '--compile',
    `--target=${target.bun}`,
    '--outfile',
    join(outDir, name),
  ];
  if (windows && process.platform === 'win32') {
    args.push(
      '--windows-icon=assets/icon.ico',
      '--windows-title=all.ptt',
      '--windows-publisher=all.ptt',
      `--windows-version=${windowsVersion}`,
      '--windows-description=Local AI, in your language.',
      '--windows-copyright=GPL-3.0-only',
    );
  } else if (windows) {
    console.warn('Windows metadata and icon need a Windows build host; cross-compiling without them.');
  }
  const result = spawnSync('bun', args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    console.error('bun is required for build:binary. See https://bun.sh');
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const files = (await readdir(outDir)).filter((file) => !file.startsWith('SHA256')).sort();
const checksums = [];
for (const file of files) {
  const hash = createHash('sha256').update(await readFile(join(outDir, file))).digest('hex');
  checksums.push(`${hash}  ${file}`);
}
await writeFile(join(outDir, 'SHA256SUMS'), `${checksums.join('\n')}\n`);

console.log(`binaries ready in dist/binaries (${files.length} target(s), ${packageJson.version})`);
