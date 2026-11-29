import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { version as currentVersion, repository } from './generated/assets.js';

export type UpdateReason =
  | 'not-standalone'
  | 'unsupported-platform'
  | 'no-releases'
  | 'no-asset';

export interface UpdateInfo {
  standalone: boolean;
  current: string;
  latest: string | null;
  available: boolean;
  reason?: UpdateReason;
  asset: string | null;
  assetUrl: string | null;
  checksumsUrl: string | null;
  releaseUrl: string | null;
}

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface Release {
  tag_name: string;
  html_url: string;
  assets: ReleaseAsset[];
}

export interface UpdateOptions {
  current?: string;
  repository?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  force?: boolean;
}

export function releaseTarget(platform: string, arch: string): string | null {
  if (platform === 'win32' && arch === 'x64') return 'windows-x64';
  if ((platform === 'darwin' || platform === 'linux') && (arch === 'x64' || arch === 'arm64')) {
    return `${platform === 'darwin' ? 'darwin' : 'linux'}-${arch}`;
  }
  return null;
}

export function isStandaloneBinary(): boolean {
  return (
    (globalThis as { Bun?: { isStandaloneExecutable?: boolean } }).Bun?.isStandaloneExecutable ===
    true
  );
}

function parseVersion(value: string): { numbers: number[]; prerelease: string | null } {
  const [core, ...rest] = value.replace(/^v/, '').split('-');
  return {
    numbers: core.split('.').map((part) => Number.parseInt(part, 10) || 0),
    prerelease: rest.length > 0 ? rest.join('-') : null,
  };
}

export function isNewer(latest: string, current: string): boolean {
  const next = parseVersion(latest);
  const now = parseVersion(current);
  const length = Math.max(next.numbers.length, now.numbers.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (next.numbers[index] ?? 0) - (now.numbers[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  if (next.prerelease === now.prerelease) return false;
  if (next.prerelease === null) return true;
  if (now.prerelease === null) return false;
  return next.prerelease.localeCompare(now.prerelease, undefined, { numeric: true }) > 0;
}

export function assetName(version: string, platform: string, arch: string): string | null {
  const target = releaseTarget(platform, arch);
  if (!target) return null;
  return `ptt-${version}-${target}${target.startsWith('windows') ? '.exe' : ''}`;
}

let cache: { key: string; at: number; info: UpdateInfo } | null = null;
const CACHE_MS = 10 * 60 * 1000;

export async function checkForUpdate(options: UpdateOptions = {}): Promise<UpdateInfo> {
  const current = options.current ?? currentVersion;
  const repo = options.repository ?? repository;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const request = options.fetchImpl ?? fetch;
  const standalone = options.current === undefined ? isStandaloneBinary() : true;

  const base: UpdateInfo = {
    standalone,
    current,
    latest: null,
    available: false,
    asset: null,
    assetUrl: null,
    checksumsUrl: null,
    releaseUrl: null,
  };

  if (!standalone) return { ...base, reason: 'not-standalone' };
  if (!releaseTarget(platform, arch)) return { ...base, reason: 'unsupported-platform' };
  if (!repo) return { ...base, reason: 'no-releases' };

  const key = `${repo}|${current}|${platform}|${arch}`;
  if (!options.force && cache?.key === key && Date.now() - cache.at < CACHE_MS) {
    return cache.info;
  }

  const response = await request(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': `all.ptt/${current}`,
    },
  });
  if (response.status === 404) {
    const info = { ...base, reason: 'no-releases' as const };
    cache = { key, at: Date.now(), info };
    return info;
  }
  if (!response.ok) throw new Error(`update check failed: ${response.status}`);

  const release = (await response.json()) as Release;
  const latest = release.tag_name.replace(/^v/, '');
  const asset = assetName(latest, platform, arch);
  const found = release.assets.find((entry) => entry.name === asset) ?? null;
  const checksums = release.assets.find((entry) => entry.name === 'SHA256SUMS') ?? null;

  const info: UpdateInfo = {
    ...base,
    latest,
    available: found !== null && isNewer(latest, current),
    reason: !found ? 'no-asset' : undefined,
    asset: found?.name ?? null,
    assetUrl: found?.browser_download_url ?? null,
    checksumsUrl: checksums?.browser_download_url ?? null,
    releaseUrl: release.html_url,
  };
  cache = { key, at: Date.now(), info };
  return info;
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function expectedHash(url: string, asset: string, request: typeof fetch): Promise<string> {
  const response = await request(url, { headers: { 'user-agent': 'all.ptt-updater' } });
  if (!response.ok) throw new Error(`checksums unavailable: ${response.status}`);
  const lines = (await response.text()).split('\n');
  for (const line of lines) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (match && match[2] === asset) return match[1].toLowerCase();
  }
  throw new Error(`no checksum for ${asset}`);
}

export async function downloadUpdate(
  info: UpdateInfo,
  options: {
    fetchImpl?: typeof fetch;
    onProgress?: (done: number, total: number) => void;
    destination?: string;
  } = {},
): Promise<string> {
  if (!info.available || !info.asset || !info.assetUrl || !info.checksumsUrl) {
    throw new Error('no update available');
  }
  const request = options.fetchImpl ?? fetch;
  const expected = await expectedHash(info.checksumsUrl, info.asset, request);

  const response = await request(info.assetUrl, { headers: { 'user-agent': 'all.ptt-updater' } });
  if (!response.ok || !response.body) throw new Error(`download failed: ${response.status}`);

  const total = Number(response.headers.get('content-length')) || 0;
  const suffix = info.asset.endsWith('.exe') ? '.exe' : '';
  const destination =
    options.destination ??
    join(dirname(process.execPath), `.ptt-update-${randomUUID()}${suffix}`);
  const hash = createHash('sha256');
  let done = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      done += chunk.length;
      options.onProgress?.(done, total);
      callback(null, chunk);
    },
  });

  try {
    const body = Readable.fromWeb(
      response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
    );
    await pipeline(body, meter, createWriteStream(destination, { mode: 0o700 }));
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }

  if (hash.digest('hex').toLowerCase() !== expected) {
    await rm(destination, { force: true });
    throw new Error('downloaded file checksum does not match');
  }
  return destination;
}

function restartArguments(args: string[]): string[] {
  return args.filter((argument) => argument !== '--update' && argument !== '--check-update');
}

export function waitForExit(pid: number, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      let alive = true;
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
      }
      if (!alive || Date.now() - started > timeoutMs) {
        clearInterval(timer);
        resolve();
      }
    }, 100);
  });
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== 'EPERM' && code !== 'EBUSY') || attempt >= 4) throw error;
      await new Promise((done) => setTimeout(done, 20 * (attempt + 1)));
    }
  }
}

export async function cleanupOldBinary(): Promise<void> {
  await rm(`${process.execPath}.old`, { force: true }).catch(() => undefined);
  const directory = dirname(process.execPath);
  const entries = await readdir(directory).catch(() => []);
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith('.ptt-update-'))
      .map((entry) => rm(join(directory, entry), { force: true }).catch(() => undefined)),
  );
}

// Windows locks the running image, so move it aside before installing the new
// file. The restarted process deletes the .old copy at startup.
export async function replaceWindowsExecutable(
  executable: string,
  downloaded: string,
): Promise<string> {
  const previous = `${executable}.old`;
  await rm(previous, { force: true }).catch(() => undefined);
  await renameWithRetry(executable, previous);
  try {
    await renameWithRetry(downloaded, executable);
  } catch (error) {
    await renameWithRetry(previous, executable).catch(() => undefined);
    throw error;
  }
  return previous;
}

export async function applyUpdate(
  downloaded: string,
  args: string[] = process.argv.slice(2),
): Promise<never> {
  const executable = process.execPath;
  const nextArgs = restartArguments(args);

  if (process.platform === 'win32') {
    await replaceWindowsExecutable(executable, downloaded);
    spawn(executable, ['--restart-after', String(process.pid), ...nextArgs], {
      detached: true,
      stdio: 'inherit',
      windowsHide: false,
      cwd: process.cwd(),
      env: process.env,
    }).unref();
    process.exit(0);
  }

  await chmod(downloaded, 0o755);
  await renameWithRetry(downloaded, executable);
  const execve = (
    process as unknown as {
      execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => never;
    }
  ).execve;
  if (execve) {
    try {
      execve(executable, [executable, ...nextArgs], process.env);
    } catch {
      // fall through to spawning a replacement process
    }
  }
  spawn(executable, nextArgs, {
    detached: true,
    stdio: 'inherit',
    cwd: process.cwd(),
    env: process.env,
  }).unref();
  process.exit(0);
}
