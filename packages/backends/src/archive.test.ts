import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { extractArchive } from './archive.js';
import { findBinary } from './find-binary.js';

const temporaryDirectories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'ptt-backends-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('extractArchive', () => {
  it('extracts a zip and discovers the server binary', async () => {
    const directory = await workspace();
    const archive = join(directory, 'bundle.zip');
    await writeFile(archive, zipSync({ 'build/bin/llama-server': new Uint8Array([1, 2, 3]) }));

    const output = join(directory, 'out');
    await extractArchive(archive, output);
    const binary = await findBinary(output, ['llama-server']);

    expect(binary).not.toBeNull();
    expect([...(await readFile(binary as string))]).toEqual([1, 2, 3]);
  });

  it('does not write outside the destination', async () => {
    const directory = await workspace();
    const archive = join(directory, 'unsafe.zip');
    await writeFile(archive, zipSync({ '../escaped.txt': new Uint8Array([9]) }));

    const output = join(directory, 'out');
    await extractArchive(archive, output);

    await expect(stat(join(directory, 'escaped.txt'))).rejects.toThrow();
  });

  it('finds a Windows binary when the manifest omits .exe', async () => {
    const directory = await workspace();
    const archive = join(directory, 'bundle.zip');
    await writeFile(archive, zipSync({ 'bin/llama-server.exe': new Uint8Array([4]) }));

    const output = join(directory, 'out');
    await extractArchive(archive, output);
    const binary = await findBinary(output, ['llama-server'], 'win32');

    expect(binary).not.toBeNull();
    expect(binary?.toLowerCase().endsWith('llama-server.exe')).toBe(true);
  });

  it('rejects backslash traversal and absolute entries', async () => {    const directory = await workspace();
    const archive = join(directory, 'unsafe.zip');
    await writeFile(
      archive,
      zipSync({
        '..\\escaped.txt': new Uint8Array([9]),
        '/absolute.txt': new Uint8Array([9]),
        'C:\\drive.txt': new Uint8Array([9]),
        'safe/file.txt': new Uint8Array([1]),
      }),
    );

    const output = join(directory, 'out');
    await extractArchive(archive, output);

    await expect(stat(join(directory, 'escaped.txt'))).rejects.toThrow();
    await expect(stat(join(directory, 'absolute.txt'))).rejects.toThrow();
    await expect(stat(join(directory, 'drive.txt'))).rejects.toThrow();
    await expect(readdir(output)).resolves.toEqual(['safe']);
    await expect(readFile(join(output, 'safe', 'file.txt'))).resolves.toEqual(Buffer.from([1]));
  });
});
