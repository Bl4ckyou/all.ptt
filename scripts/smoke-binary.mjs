// Runs the freshly built executable for the current platform far enough to
// prove it starts. Used by CI on every OS; spawning directly avoids shell
// differences between runners.
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = join(root, 'dist', 'binaries');

function target(platform, arch) {
  if (platform === 'win32' && arch === 'x64') return 'windows-x64';
  if ((platform === 'darwin' || platform === 'linux') && (arch === 'x64' || arch === 'arm64')) {
    return `${platform}-${arch}`;
  }
  return null;
}

const key = target(process.platform, process.arch);
const binaries = (await readdir(directory)).filter(
  (file) => file.startsWith('ptt-') && (!key || file.includes(`-${key}`)),
);

if (binaries.length === 0) {
  console.error(`No binary for ${key ?? `${process.platform}-${process.arch}`} in dist/binaries.`);
  process.exit(1);
}

for (const binary of binaries) {
  const result = spawnSync(join(directory, binary), ['--version'], { encoding: 'utf8' });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (result.error || result.status !== 0 || !output.startsWith('all.ptt ')) {
    console.error(`${binary} failed: ${result.error?.message ?? output}`);
    process.exit(result.status ?? 1);
  }
  console.log(`${binary}: ${output}`);
}
