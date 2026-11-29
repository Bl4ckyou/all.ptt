import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { x as extractTar } from 'tar';

function safePath(base: string, entry: string): string | null {
  const normalized = entry.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;

  const parts = normalized.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.some((part) => part === '..')) return null;

  const root = resolve(base);
  const target = resolve(root, ...parts);
  return target === root || target.startsWith(root + sep) ? target : null;
}

async function extractZip(file: string, destination: string): Promise<void> {
  const entries = unzipSync(new Uint8Array(await readFile(file)));

  for (const [entry, bytes] of Object.entries(entries)) {
    const target = safePath(destination, entry);
    if (!target) continue;

    if (entry.endsWith('/')) {
      await mkdir(target, { recursive: true });
      continue;
    }

    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
}

export async function extractArchive(file: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });

  if (file.endsWith('.zip')) {
    await extractZip(file, destination);
    return;
  }
  if (file.endsWith('.tar.gz') || file.endsWith('.tgz')) {
    await extractTar({
      file,
      cwd: destination,
      preservePaths: false,
      filter: (entry) => safePath(destination, entry) !== null,
    });
    return;
  }
  throw new Error(`unsupported archive: ${file}`);
}
