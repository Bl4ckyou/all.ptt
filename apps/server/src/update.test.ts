import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assetName,
  checkForUpdate,
  downloadUpdate,
  isNewer,
  releaseTarget,
  type UpdateInfo,
} from './update.js';

const files: string[] = [];

afterEach(async () => {
  await Promise.all(files.splice(0).map((file) => rm(file, { force: true })));
});

function release(version: string, assets: { name: string; url: string }[]): Response {
  return new Response(
    JSON.stringify({
      tag_name: `v${version}`,
      html_url: `https://github.com/example/all.ptt/releases/tag/v${version}`,
      assets: assets.map((asset) => ({
        name: asset.name,
        browser_download_url: asset.url,
      })),
    }),
    { headers: { 'content-type': 'application/json' } },
  );
}

describe('isNewer', () => {
  it('compares numeric versions', () => {
    expect(isNewer('0.2.0', '0.1.0')).toBe(true);
    expect(isNewer('0.1.1', '0.1.0')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0', '0.2.0')).toBe(false);
  });

  it('treats a release as newer than its prerelease', () => {
    expect(isNewer('1.0.0', '1.0.0-beta.2')).toBe(true);
    expect(isNewer('1.0.0-beta.3', '1.0.0-beta.2')).toBe(true);
    expect(isNewer('1.0.0-beta.2', '1.0.0')).toBe(false);
  });
});

describe('release assets', () => {
  it('maps platform and architecture to release targets', () => {
    expect(releaseTarget('win32', 'x64')).toBe('windows-x64');
    expect(releaseTarget('darwin', 'arm64')).toBe('darwin-arm64');
    expect(releaseTarget('linux', 'x64')).toBe('linux-x64');
    expect(releaseTarget('freebsd', 'x64')).toBeNull();
    expect(assetName('0.2.0', 'win32', 'x64')).toBe('ptt-0.2.0-windows-x64.exe');
    expect(assetName('0.2.0', 'linux', 'arm64')).toBe('ptt-0.2.0-linux-arm64');
  });
});

describe('checkForUpdate', () => {
  it('finds the matching asset', async () => {
    const info = await checkForUpdate({
      current: '0.1.0',
      repository: 'example/one',
      platform: 'linux',
      arch: 'x64',
      fetchImpl: async () =>
        release('0.2.0', [
          { name: 'ptt-0.2.0-linux-x64', url: 'https://example.test/ptt' },
          { name: 'SHA256SUMS', url: 'https://example.test/SHA256SUMS' },
        ]),
    });

    expect(info.available).toBe(true);
    expect(info.latest).toBe('0.2.0');
    expect(info.asset).toBe('ptt-0.2.0-linux-x64');
    expect(info.reason).toBeUndefined();
  });

  it('reports a missing asset for this platform', async () => {
    const info = await checkForUpdate({
      current: '0.1.0',
      repository: 'example/two',
      platform: 'linux',
      arch: 'arm64',
      fetchImpl: async () => release('0.2.0', [{ name: 'ptt-0.2.0-linux-x64', url: 'x' }]),
    });

    expect(info.available).toBe(false);
    expect(info.reason).toBe('no-asset');
  });

  it('does not update when the running version is current', async () => {
    const info = await checkForUpdate({
      current: '0.2.0',
      repository: 'example/three',
      platform: 'linux',
      arch: 'x64',
      fetchImpl: async () =>
        release('0.2.0', [{ name: 'ptt-0.2.0-linux-x64', url: 'https://example.test/ptt' }]),
    });

    expect(info.available).toBe(false);
  });
});

describe('downloadUpdate', () => {
  it('writes the asset only when its checksum matches', async () => {
    const content = Buffer.from('standalone binary');
    const hash = createHash('sha256').update(content).digest('hex');
    const info: UpdateInfo = {
      standalone: true,
      current: '0.1.0',
      latest: '0.2.0',
      available: true,
      asset: 'ptt-0.2.0-linux-x64',
      assetUrl: 'https://example.test/ptt',
      checksumsUrl: 'https://example.test/SHA256SUMS',
      releaseUrl: 'https://example.test/release',
    };
    const fetchImpl = (async (input: string | URL | Request) => {
      if (String(input).endsWith('SHA256SUMS')) {
        return new Response(`${hash}  ptt-0.2.0-linux-x64\n`);
      }
      return new Response(content);
    }) as typeof fetch;

    const file = await downloadUpdate(info, {
      fetchImpl,
      destination: join(tmpdir(), `ptt-update-test-${randomUUID()}`),
    });
    files.push(file);
    await expect(readFile(file)).resolves.toEqual(content);
  });

  it('rejects a corrupted download', async () => {
    const info: UpdateInfo = {
      standalone: true,
      current: '0.1.0',
      latest: '0.2.0',
      available: true,
      asset: 'ptt-0.2.0-linux-x64',
      assetUrl: 'https://example.test/ptt',
      checksumsUrl: 'https://example.test/SHA256SUMS',
      releaseUrl: 'https://example.test/release',
    };
    const fetchImpl = (async (input: string | URL | Request) => {
      if (String(input).endsWith('SHA256SUMS')) {
        return new Response(`${'0'.repeat(64)}  ptt-0.2.0-linux-x64\n`);
      }
      return new Response('corrupted');
    }) as typeof fetch;

    await expect(
      downloadUpdate(info, {
        fetchImpl,
        destination: join(tmpdir(), `ptt-update-test-${randomUUID()}`),
      }),
    ).rejects.toThrow('checksum');
  });
});
