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

const current = `${process.platform}-${process.arch}`;
const selected = process.argv.includes('--all')
  ? targets
  : targets.filter((target) => target.key === current);

if (selected.length === 0) {
  console.error(`No Bun target for ${current}. Supported: ${targets.map((t) => t.key).join(', ')}.`);
  process.exit(1);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

for (const target of selected) {
  const name = `ptt-${packageJson.version}-${target.key}${target.key.startsWith('windows') ? '.exe' : ''}`;
  const result = spawnSync(
    'bun',
    ['build', entry, '--compile', `--target=${target.bun}`, '--outfile', join(outDir, name)],
    { cwd: root, stdio: 'inherit' },
  );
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
