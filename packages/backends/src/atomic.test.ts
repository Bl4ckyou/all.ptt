import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeFileAtomic } from './atomic.js';

const temporaryDirectories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'ptt-atomic-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('writeFileAtomic', () => {
  it('creates parent directories and replaces the file', async () => {
    const directory = await workspace();
    const file = join(directory, 'nested', 'value.txt');
    await writeFileAtomic(file, 'first');
    await writeFileAtomic(file, 'second');
    await expect(readFile(file, 'utf8')).resolves.toBe('second');
    await expect(readdir(join(directory, 'nested'))).resolves.toEqual(['value.txt']);
  });

  it('keeps the last queued value under concurrent writes', async () => {
    const directory = await workspace();
    const file = join(directory, 'value.txt');
    await Promise.all(
      Array.from({ length: 25 }, (_value, index) => writeFileAtomic(file, `value-${index}`)),
    );
    await expect(readFile(file, 'utf8')).resolves.toBe('value-24');
    const entries = await readdir(directory);
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });
});
