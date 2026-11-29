import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BackendLauncher,
  BackendLaunchError,
  findFreePort,
  formatCommand,
  resolveLocalTemplate,
} from './launch.js';

const temporaryDirectories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'ptt-launch-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('formatCommand', () => {
  it('quotes arguments containing spaces', () => {
    expect(formatCommand('/opt/llama-server', ['-m', '/models/my model.gguf'])).toBe(
      '/opt/llama-server -m "/models/my model.gguf"',
    );
  });
});

describe('resolveLocalTemplate', () => {
  it('fills a missing template from defaults and honours a custom model flag', () => {
    const defaults = { baseArgs: ['-m', '{model}', '--host', '{host}', '--port', '{port}'] };
    expect(resolveLocalTemplate(undefined, defaults)?.baseArgs).toEqual(defaults.baseArgs);
    expect(
      resolveLocalTemplate({ binary: '/opt/server', modelArg: '--model' }, defaults)?.baseArgs,
    ).toEqual(['--model', '{model}', '--host', '{host}', '--port', '{port}']);
  });
});

describe('BackendLauncher logs', () => {
  it.skipIf(process.platform === 'win32')(
    'fails fast when the binary cannot be started',
    async () => {
      const root = await workspace();
      const launcher = new BackendLauncher(root);

      let error: unknown;
      const started = Date.now();
      try {
        await launcher.launch({
          binary: join(root, 'missing-server'),
          modelPath: join(root, 'model.gguf'),
          local: { baseArgs: ['--model', '{model}'] },
        });
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(BackendLaunchError);
      expect(Date.now() - started).toBeLessThan(5_000);
      const providerId = (error as BackendLaunchError).providerId;
      expect(launcher.snapshot(providerId)?.lines.some((line) => line.text.startsWith('failed to start'))).toBe(
        true,
      );
    },
  );

  it.skipIf(process.platform === 'win32')(
    'records the command and the failure output of a backend',
    async () => {
      const root = await workspace();
      const launcher = new BackendLauncher(root);
      const lines: string[] = [];
      launcher.subscribe((event) => {
        if (event.type === 'line') lines.push(event.line.text);
      });

      let error: unknown;
      try {
        await launcher.launch({
          binary: '/bin/sh',
          modelPath: join(root, 'model.gguf'),
          local: { binary: '/bin/sh', baseArgs: ['-c', 'echo "boom: missing model" >&2; exit 3'] },
        });
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(BackendLaunchError);
      const providerId = (error as BackendLaunchError).providerId;
      expect(providerId).toMatch(/^local-\d+$/);

      expect(lines[0]).toBe(
        '$ /bin/sh -c "echo \\"boom: missing model\\" >&2; exit 3"',
      );
      expect(lines.some((line) => line.includes('boom: missing model'))).toBe(true);

      const snapshot = launcher.snapshot(providerId);
      expect(snapshot?.running).toBe(false);
      expect(snapshot?.command).toContain('/bin/sh');
      expect(snapshot?.lines.map((line) => line.text)).toContain('boom: missing model');
      expect(launcher.history().map((entry) => entry.providerId)).toContain(providerId);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'keeps a managed backend alive after its start command exits',
    async () => {
      const root = await workspace();
      const launcher = new BackendLauncher(root);
      const pidFile = join(root, 'server.pid');
      const port = await findFreePort(18100, 18140);

      try {
        const run = await launcher.launch({
          binary: '/bin/sh',
          modelPath: join(root, 'model.gguf'),
          port,
          local: {
            strategy: 'managed',
            health: '/',
            readyTimeoutMs: 10_000,
            baseArgs: [
              '-c',
              `python3 -m http.server ${port} --bind 127.0.0.1 >/dev/null 2>&1 & echo $! > ${pidFile}; exit 0`,
            ],
            stopArgs: ['-c', `kill $(cat ${pidFile}) 2>/dev/null || true`],
          },
        });

        expect(run.managed).toBe(true);
        const response = await fetch(`http://127.0.0.1:${port}/`);
        expect(response.ok).toBe(true);
        expect(launcher.list()).toHaveLength(1);

        expect(launcher.stop(run.providerId)).toBe(true);
        expect(launcher.list()).toHaveLength(0);
        await new Promise((resolve) => setTimeout(resolve, 700));
        await expect(
          fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1_000) }),
        ).rejects.toThrow();
      } finally {
        launcher.stopAll();
        await rm(pidFile, { force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'passes environment variables to the backend',
    async () => {
      const root = await workspace();
      const launcher = new BackendLauncher(root);
      const lines: string[] = [];
      launcher.subscribe((event) => {
        if (event.type === 'line') lines.push(event.line.text);
      });

      await launcher
        .launch({
          binary: '/bin/sh',
          modelPath: join(root, 'model.gguf'),
          env: { PTT_TEST_VALUE: 'hello' },
          local: { baseArgs: ['-c', 'echo "value=$PTT_TEST_VALUE" >&2; exit 3'] },
        })
        .catch(() => undefined);

      expect(lines).toContain('value=hello');
    },
  );
});
