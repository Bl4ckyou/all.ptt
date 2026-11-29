import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolveInstalledBinary } from './state.js';
import type { LocalBackend } from './types.js';

export interface RunningBackend {
  providerId: string;
  backendId: string;
  port: number;
  modelPath: string;
  startedAt: string;
  managed: boolean;
  log: string[];
}

export interface LaunchOptions {
  backendId?: string;
  modelPath: string;
  port?: number;
  extraArgs?: string[];
  env?: Record<string, string>;
  local?: LocalBackend;
  binary?: string;
  vars?: Record<string, string>;
}

export type BackendLogStream = 'system' | 'stdout' | 'stderr';

export interface BackendLogLine {
  providerId: string;
  backendId: string;
  stream: BackendLogStream;
  text: string;
  at: string;
}

export interface BackendLogSnapshot {
  providerId: string;
  backendId: string;
  modelPath: string;
  command: string;
  startedAt: string;
  running: boolean;
  exitCode: number | null;
  lines: BackendLogLine[];
}

export type BackendLogEvent =
  | { type: 'line'; line: BackendLogLine }
  | { type: 'status'; snapshot: BackendLogSnapshot };

export class BackendLaunchError extends Error {
  constructor(
    message: string,
    readonly providerId: string,
  ) {
    super(message);
    this.name = 'BackendLaunchError';
  }
}

interface LogEntry {
  providerId: string;
  backendId: string;
  modelPath: string;
  command: string;
  startedAt: string;
  running: boolean;
  exitCode: number | null;
  lines: BackendLogLine[];
}

interface ProcessEntry {
  providerId: string;
  backendId: string;
  port: number;
  modelPath: string;
  startedAt: string;
  binary: string;
  child: ChildProcess;
  entry: LogEntry;
  managed: boolean;
  stopArgs?: string[];
  env: Record<string, string>;
}

const MAX_LOG_LINES = 2_000;
const MAX_LOG_ENTRIES = 10;

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

export async function findFreePort(start = 8080, end = 8099): Promise<number> {
  for (let port = start; port <= end; port++) {
    if (await portFree(port)) return port;
  }
  throw new Error(`no free port between ${start} and ${end}`);
}

async function waitForHealth(
  child: ChildProcess,
  port: number,
  healthPath = '/health',
  timeoutMs = 120_000,
  failure?: () => Error | null,
  managed = false,
): Promise<void> {
  const path = healthPath.startsWith('/') ? healthPath : `/${healthPath}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const error = failure?.();
    if (error) throw error;
    if (child.exitCode !== null) {
      if (!managed) throw new Error('backend exited before becoming ready');
      if (child.exitCode !== 0) {
        throw new Error(`managed start command exited with code ${child.exitCode}`);
      }
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      if (response.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('backend did not become ready in time');
}

function quote(value: string): string {
  return /[\s"'$`\\]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

// Merge a custom/local backend descriptor with the data defaults, and replace
// the model flag in the default template when the backend declares another one.
export function resolveLocalTemplate(
  local: LocalBackend | undefined,
  defaults: LocalBackend | undefined,
): LocalBackend | undefined {
  const merged = { ...(defaults ?? {}), ...(local ?? {}) };
  const baseArgs = local?.baseArgs?.length ? local.baseArgs : defaults?.baseArgs;
  if (!baseArgs || baseArgs.length === 0) return Object.keys(merged).length > 0 ? merged : undefined;

  const modelArg = local?.modelArg ?? defaults?.modelArg;
  const modelIndex = baseArgs.indexOf('{model}');
  if (modelArg && modelIndex > 0) {
    const copy = [...baseArgs];
    copy[modelIndex - 1] = modelArg;
    return { ...merged, baseArgs: copy };
  }
  return { ...merged, baseArgs: [...baseArgs] };
}

export function formatCommand(binary: string, args: string[]): string {
  return [binary, ...args].map(quote).join(' ');
}

export class BackendLauncher {
  private readonly processes = new Map<string, ProcessEntry>();
  private readonly logs = new Map<string, LogEntry>();
  private readonly listeners = new Set<(event: BackendLogEvent) => void>();

  constructor(
    private readonly root: string,
    private readonly onExit?: (providerId: string) => void,
  ) {}

  list(): RunningBackend[] {
    return [...this.processes.values()].map((entry) => ({
      providerId: entry.providerId,
      backendId: entry.backendId,
      port: entry.port,
      modelPath: entry.modelPath,
      startedAt: entry.startedAt,
      managed: entry.managed,
      log: entry.entry.lines.map((line) => line.text),
    }));
  }

  history(): BackendLogSnapshot[] {
    return [...this.logs.values()]
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((entry) => this.toSnapshot(entry));
  }

  snapshot(providerId: string): BackendLogSnapshot | null {
    const entry = this.logs.get(providerId);
    return entry ? this.toSnapshot(entry) : null;
  }

  subscribe(listener: (event: BackendLogEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private toSnapshot(entry: LogEntry): BackendLogSnapshot {
    return {
      providerId: entry.providerId,
      backendId: entry.backendId,
      modelPath: entry.modelPath,
      command: entry.command,
      startedAt: entry.startedAt,
      running: entry.running,
      exitCode: entry.exitCode,
      lines: [...entry.lines],
    };
  }

  private emit(event: BackendLogEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private status(entry: LogEntry): void {
    this.emit({ type: 'status', snapshot: this.toSnapshot(entry) });
  }

  private push(entry: LogEntry, stream: BackendLogStream, text: string): void {
    const line: BackendLogLine = {
      providerId: entry.providerId,
      backendId: entry.backendId,
      stream,
      text,
      at: new Date().toISOString(),
    };
    entry.lines.push(line);
    if (entry.lines.length > MAX_LOG_LINES) entry.lines.shift();
    this.emit({ type: 'line', line });
  }

  private remember(entry: LogEntry): void {
    this.logs.set(entry.providerId, entry);
    if (this.logs.size <= MAX_LOG_ENTRIES) return;

    const oldest = [...this.logs.values()]
      .filter((candidate) => !candidate.running)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0];
    if (oldest) this.logs.delete(oldest.providerId);
  }

  async launch(options: LaunchOptions): Promise<RunningBackend> {
    const resolved = options.binary
      ? { backendId: options.backendId ?? 'translation', record: { binary: options.binary } }
      : await resolveInstalledBinary(this.root, options.backendId);
    if (!resolved) throw new Error('no installed backend binary found');

    const managed = options.local?.strategy === 'managed';
    const port = options.port ?? (await findFreePort());
    const providerId = `local-${port}`;

    const context: Record<string, string> = {
      model: options.modelPath,
      host: '127.0.0.1',
      port: String(port),
      ...(options.vars ?? {}),
    };
    const template = options.local?.baseArgs;
    if (!template || template.length === 0) {
      throw new Error('backend has no launch template');
    }
    const render = (arg: string): string =>
      arg.replace(/\{(\w+)\}/g, (_match, key: string) => context[key] ?? '');
    const args = [...template.map(render), ...(options.extraArgs ?? [])];
    const stopArgs = options.local?.stopArgs?.map(render);
    const env: Record<string, string> = { ...process.env } as Record<string, string>;
    for (const [name, value] of Object.entries(options.local?.env ?? {})) {
      env[name] = value.replace(/\{(\w+)\}/g, (_match, key: string) => context[key] ?? '');
    }
    Object.assign(env, options.env ?? {});

    const command = formatCommand(resolved.record.binary, args);
    const entry: LogEntry = {
      providerId,
      backendId: resolved.backendId,
      modelPath: options.modelPath,
      command,
      startedAt: new Date().toISOString(),
      running: true,
      exitCode: null,
      lines: [],
    };
    this.remember(entry);
    this.push(entry, 'system', `$ ${command}`);
    this.status(entry);

    const child = spawn(resolved.record.binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });

    const processEntry: ProcessEntry = {
      providerId,
      backendId: resolved.backendId,
      port,
      modelPath: options.modelPath,
      startedAt: entry.startedAt,
      binary: resolved.record.binary,
      child,
      entry,
      managed,
      stopArgs,
      env,
    };
    this.processes.set(providerId, processEntry);

    // Keep partial lines between chunks so progress output stays readable.
    const buffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
    const append = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
      const parts = `${buffers[stream]}${chunk.toString('utf8')}`.split(/\r?\n/);
      buffers[stream] = parts.pop() ?? '';
      for (const line of parts) {
        if (line.trim()) this.push(entry, stream, line);
      }
    };
    const flush = (stream: 'stdout' | 'stderr'): void => {
      const line = buffers[stream];
      buffers[stream] = '';
      if (line.trim()) this.push(entry, stream, line);
    };

    child.stdout?.on('data', (chunk: Buffer) => append('stdout', chunk));
    child.stderr?.on('data', (chunk: Buffer) => append('stderr', chunk));

    let spawnError: Error | null = null;
    child.on('error', (error) => {
      spawnError = error;
      this.push(entry, 'system', `failed to start: ${error.message}`);
    });
    child.on('exit', (code, signal) => {
      flush('stdout');
      flush('stderr');
      this.push(
        entry,
        'system',
        signal ? `process terminated (${signal})` : `process exited with code ${code ?? '?'}`,
      );
      if (managed) {
        // A managed start command may exit 0 after daemonizing the server: the
        // backend stays available until stopArgs is invoked.
        if (code !== 0) entry.exitCode = code;
        return;
      }
      entry.running = false;
      entry.exitCode = code;
      this.status(entry);
      this.processes.delete(providerId);
      this.onExit?.(providerId);
    });

    try {
      await waitForHealth(
        child,
        port,
        options.local?.health,
        options.local?.readyTimeoutMs ?? 120_000,
        () => spawnError,
        managed,
      );
    } catch (error) {
      child.kill('SIGTERM');
      this.processes.delete(providerId);
      const message = (error as Error).message;
      this.push(entry, 'system', `launch failed: ${message}`);
      if (entry.running) {
        entry.running = false;
        entry.exitCode = child.exitCode;
        this.status(entry);
      }
      const tail = entry.lines
        .filter((line) => line.stream !== 'system')
        .slice(-8)
        .map((line) => line.text)
        .join('\n');
      throw new BackendLaunchError(`${message}${tail ? `\n${tail}` : ''}`, providerId);
    }

    const elapsed = Date.now() - Date.parse(entry.startedAt);
    this.push(entry, 'system', `ready on http://127.0.0.1:${port} (${elapsed} ms)`);

    return {
      providerId,
      backendId: entry.backendId,
      port,
      modelPath: entry.modelPath,
      startedAt: entry.startedAt,
      managed,
      log: entry.lines.map((line) => line.text),
    };
  }

  private runStop(entry: ProcessEntry): void {
    if (!entry.stopArgs || entry.stopArgs.length === 0) return;
    try {
      const child = spawn(entry.binary, entry.stopArgs, {
        stdio: 'ignore',
        windowsHide: true,
        env: entry.env,
      });
      child.unref();
    } catch {
      // stopping is best effort; the process kill below is the fallback
    }
  }

  stop(providerId: string): boolean {
    const entry = this.processes.get(providerId);
    if (!entry) return false;

    if (entry.managed) {
      this.runStop(entry);
      if (entry.child.exitCode === null) entry.child.kill('SIGTERM');
      entry.entry.running = false;
      this.push(entry.entry, 'system', 'stopped (managed backend)');
      this.status(entry.entry);
      this.processes.delete(providerId);
      return true;
    }

    entry.child.kill('SIGTERM');
    setTimeout(() => {
      if (entry.child.exitCode === null) entry.child.kill('SIGKILL');
    }, 5000).unref();

    this.processes.delete(providerId);
    return true;
  }

  stopAll(): void {
    for (const providerId of [...this.processes.keys()]) this.stop(providerId);
  }
}
