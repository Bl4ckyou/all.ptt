import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replaceWindowsExecutable } from './update.js';

const temporaryDirectories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'ptt-replace-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('replaceWindowsExecutable', () => {
  it('keeps the running image as .old while installing the new file', async () => {
    const directory = await workspace();
    const executable = join(directory, 'ptt.exe');
    const downloaded = join(directory, 'download.exe');
    await writeFile(executable, 'old');
    await writeFile(downloaded, 'new');

    const previous = await replaceWindowsExecutable(executable, downloaded);

    await expect(readFile(executable, 'utf8')).resolves.toBe('new');
    await expect(readFile(previous, 'utf8')).resolves.toBe('old');
  });

  it('restores the running image when the new file cannot be moved', async () => {
    const directory = await workspace();
    const executable = join(directory, 'ptt.exe');
    await writeFile(executable, 'old');

    await expect(
      replaceWindowsExecutable(executable, join(directory, 'missing.exe')),
    ).rejects.toThrow();

    await expect(readFile(executable, 'utf8')).resolves.toBe('old');
  });
});
