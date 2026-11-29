import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  BackendLaunchError,
  buildSettings,
  classifyGguf,
  readGgufSignature,
  detectTarget,
  discoverFlags,
  fetchReleases,
  readInstalledStates,
  readModelConfig,
  recommendBackend,
  resolveBackend,
  resolveInstalledBinary,
  resolveLocalTemplate,
  resolveSettings,
  selectAsset,
  toAssets,
  type BackendEntry,
  type ResolvedSettingWithFlag,
} from '@ptt/backends';
import { OpenAICompatibleProvider } from '@ptt/providers';
import type { AppContext } from '../context.js';
import { sendError, sendJson, readJsonOrFallback, readJsonOrError } from '../http.js';
import type { Handler } from '../router.js';

function variantsFor(backend: BackendEntry): string[] {
  const supported = new Set<string>();
  for (const rule of backend.selection) {
    for (const key of rule.targets) {
      if (key.endsWith('-cuda')) supported.add('cuda');
      else if (key.endsWith('-vulkan')) supported.add('vulkan');
      else if (key.endsWith('-rocm')) supported.add('rocm');
      else if (key.includes('metal')) supported.add('metal');
      else if (key.endsWith('-cpu')) supported.add('cpu');
    }
  }
  return ['auto', ...['cpu', 'cuda', 'vulkan', 'rocm', 'metal'].filter((v) => supported.has(v))];
}

export function backendsRoute(context: AppContext): Handler {
  return async ({ res }) => {
    const target = detectTarget();
    const states = await readInstalledStates(context.root);

    const backends = Object.entries(context.manifest.backends).map(([id, backend]) => ({
      id,
      label: backend.label,
      shortLabel: backend.shortLabel ?? backend.label,
      repo: backend.repo,
      defaultVariant: backend.defaultVariant,
      variants: variantsFor(backend),
      installed: Object.values(states[id]?.variants ?? {}),
      kind: backend.kind ?? 'github',
      custom: backend.custom ?? false,
    }));

    sendJson(res, 200, {
      target,
      recommended: recommendBackend(target, context.manifest.defaults),
      backends,
      running: context.launcher.list(),
    });
  };
}

const latestCache = new Map<string, { at: number; latest: Record<string, string> }>();
const LATEST_TTL_MS = 10 * 60_000;

// Compare installed variants with the newest matching GitHub release.
export function backendLatestRoute(context: AppContext): Handler {
  return async ({ res }) => {
    const target = detectTarget();
    const states = await readInstalledStates(context.root);
    const latest: Record<string, Record<string, string>> = {};

    await Promise.all(
      Object.entries(states).map(async ([id, state]) => {
        const variants = Object.values(state.variants ?? {});
        if (variants.length === 0) return;

        const cached = latestCache.get(id);
        if (cached && Date.now() - cached.at < LATEST_TTL_MS) {
          latest[id] = cached.latest;
          return;
        }

        const backend = context.manifest.backends[id];
        if (!backend || backend.kind === 'local') return;

        let releases;
        try {
          releases = await fetchReleases(backend.repo, {
            token: process.env.GITHUB_TOKEN,
            perPage: 15,
          });
        } catch {
          return;
        }

        const assetContext = {
          cpu: target.cpu ?? 'avx2',
          cuda: target.gpu.cuda ?? '',
          os: target.os,
          arch: target.arch,
        };
        const tags: Record<string, string> = {};
        for (const variant of variants) {
          if (tags[variant.target]) continue;
          for (const release of releases) {
            const match = selectAsset(
              toAssets(release),
              backend.selection,
              [variant.target],
              assetContext,
            );
            if (match) {
              tags[variant.target] = release.tag_name;
              break;
            }
          }
        }

        latestCache.set(id, { at: Date.now(), latest: tags });
        latest[id] = tags;
      }),
    );

    sendJson(res, 200, { latest });
  };
}

export function backendSettingsRoute(context: AppContext): Handler {
  return async ({ url, res }) => {
    const id = url.searchParams.get('backendId') ?? '';
    const backend = context.manifest.backends[id];
    if (!backend) {
      sendError(res, 400, 'error.unknown_backend');
      return;
    }

    const resolved = await resolveInstalledBinary(context.root, id);
    const effective = await resolveBackend(
      resolved?.record.binary ?? null,
      backend,
      context.manifest.settings,
    );
    const { settings, probed, ignored } = await resolveSettings(
      resolved?.record.binary ?? null,
      effective.backend,
      effective.catalog,
    );

    type Entry = Omit<ResolvedSettingWithFlag, 'invert'> & { descriptionLocale?: string };
    const entries: Entry[] = settings.map(({ invert: _invert, ...rest }) => rest);
    const locale = url.searchParams.get('locale') ?? 'en';
    const translate = url.searchParams.get('translate') !== '0';

    // Only descriptions are machine-translated: flag names stay technical and
    // the English source is kept for search.
    const dynamic = entries.filter(
      (entry) => !entry.descriptionKey && entry.description,
    );

    const sourceTexts = dynamic.map((entry) => entry.description as string);

    if (translate && dynamic.length > 0) {
      const translated = await context.translation.translate(sourceTexts, locale);
      dynamic.forEach((entry, index) => {
        entry.descriptionLocale = translated[index];
      });
    }

    const coverage = await context.translation.coverage(sourceTexts, locale);

    sendJson(res, 200, {
      probed,
      settings: entries,
      ignored,
      categorySpecTypes: backend.categorySpecTypes ?? {},
      translation: coverage,
    });
  };
}

interface InstallBody {
  id?: string;
  variant?: string;
  version?: string;
}

export function installBackendRoute(context: AppContext): Handler {
  return async ({ req, res }) => {
    const body = await readJsonOrError<InstallBody>(req, res);
    if (!body) return;

    const backend = body.id ? context.manifest.backends[body.id] : undefined;
    if (!body.id || !backend) {
      sendError(res, 400, 'error.unknown_backend');
      return;
    }
    if (backend.kind === 'local') {
      sendError(res, 400, 'error.local_backend');
      return;
    }

    const job = context.jobs.startBackends(
      'install',
      [{ id: body.id, label: backend.label, variant: body.variant, version: body.version }],
      {
        root: context.root,
        target: detectTarget(),
        backends: context.manifest.backends,
        token: process.env.GITHUB_TOKEN,
      },
    );
    sendJson(res, 202, job);
  };
}

interface UpdateBody {
  id?: string;
}

export function updateBackendsRoute(context: AppContext): Handler {
  return async ({ req, res }) => {
    const body = await readJsonOrFallback<UpdateBody>(req, {});

    const ids = body.id ? [body.id] : Object.keys(context.manifest.backends);
    const items = ids
      .filter((id) => context.manifest.backends[id]?.kind !== 'local')
      .map((id) => ({
        id,
        label: context.manifest.backends[id]?.label ?? id,
      }));

    const job = context.jobs.startBackends('update', items, {
      root: context.root,
      target: detectTarget(),
      backends: context.manifest.backends,
      token: process.env.GITHUB_TOKEN,
    });
    sendJson(res, 202, job);
  };
}

export function jobRoute(context: AppContext): Handler {
  return ({ params, res }) => {
    const job = context.jobs.get(params.id);
    if (!job) {
      sendError(res, 404, 'not_found');
      return;
    }
    sendJson(res, 200, job);
  };
}

function jobActionRoute(
  context: AppContext,
  action: 'pause' | 'resume' | 'cancel',
): Handler {
  return ({ params, res }) => {
    const job = context.jobs[action](params.id);
    if (!job) {
      sendError(res, 404, 'not_found');
      return;
    }
    sendJson(res, 200, job);
  };
}

export const pauseJobRoute = (context: AppContext): Handler =>
  jobActionRoute(context, 'pause');
export const resumeJobRoute = (context: AppContext): Handler =>
  jobActionRoute(context, 'resume');
export const cancelJobRoute = (context: AppContext): Handler =>
  jobActionRoute(context, 'cancel');

interface LaunchBody {
  backendId?: string;
  modelPath?: string;
  port?: number;
}

export function launchBackendRoute(context: AppContext): Handler {
  return async ({ req, res }) => {
    const body = await readJsonOrError<LaunchBody>(req, res);
    if (!body) return;

    if (!body.modelPath) {
      sendError(res, 400, 'error.bad_model');
      return;
    }

    try {
      const resolved = await resolveInstalledBinary(context.root, body.backendId);
      if (!resolved) {
        sendJson(res, 400, { error: 'error.not_installed' });
        return;
      }

      const backendId = resolved.backendId;
      const backend = context.manifest.backends[backendId];
      const modelKind = backend?.local?.modelKind ?? 'gguf';
      if (modelKind === 'directory') {
        const info = await stat(body.modelPath).catch(() => null);
        if (!info?.isDirectory()) {
          sendError(res, 400, 'error.bad_model');
          return;
        }
      } else if (!body.modelPath.toLowerCase().endsWith('.gguf')) {
        sendError(res, 400, 'error.bad_model');
        return;
      }
      const effective = backend
        ? await resolveBackend(resolved.record.binary, backend, context.manifest.settings)
        : null;
      const config = await readModelConfig(context.root, body.modelPath);
      const settings = { ...(config?.settings ?? {}) };

      if (effective) {
        const choicesFor = (id: string): string[] | undefined => {
          const definition = effective.catalog[id];
          if (definition?.choices) return definition.choices;
          const mapping = effective.backend.settings?.[id];
          return typeof mapping === 'object' ? mapping.choices : undefined;
        };

        // Secondary speculative stages are composed with the primary one and
        // cannot use another backend's names.
        const secondary = settings['spec-type-secondary'];
        const secondaryChoices = choicesFor('spec-type-secondary');
        if (
          secondaryChoices &&
          secondary !== undefined &&
          !secondaryChoices.includes(String(secondary))
        ) {
          delete settings['spec-type-secondary'];
        }

        // A draft model needs a matching speculative type. Older configs may
        // carry another backend's name ("mtp" instead of "draft-mtp").
        const validSpecs = choicesFor('spec-type');
        const draft = settings['draft-model'];
        const currentSpec = settings['spec-type'];
        if (
          typeof draft === 'string' &&
          validSpecs &&
          (!currentSpec || !validSpecs.includes(String(currentSpec))) &&
          backend?.categorySpecTypes
        ) {
          const signature = await readGgufSignature(draft).catch(() => null);
          if (signature) {
            const category = classifyGguf(basename(draft), signature).category;
            const inferred = backend.categorySpecTypes[category];
            if (inferred && validSpecs.includes(inferred)) {
              settings['spec-type'] = inferred;
            }
          }
        }
        if (
          typeof settings['draft-model'] === 'string' &&
          validSpecs &&
          validSpecs.length > 0 &&
          !settings['spec-type']
        ) {
          // Never load a draft without a strategy: llama.cpp can abort.
          delete settings['draft-model'];
        }
      }

      const availableFlags = effective ? await discoverFlags(resolved.record.binary) : null;
      const built = effective
        ? buildSettings(effective.backend, effective.catalog, settings, availableFlags)
        : { args: [], env: {} };

      // The user's model has priority over the temporary translator.
      context.translationManager.release();
      const run = await context.launcher.launch({
        backendId,
        modelPath: body.modelPath,
        port: body.port,
        extraArgs: built.args,
        env: built.env,
        local: resolveLocalTemplate(backend?.local, context.manifest.defaults.local),
      });

      context.registry.add(
        new OpenAICompatibleProvider({
          id: run.providerId,
          baseUrl: `http://127.0.0.1:${run.port}/v1`,
        }),
      );

      sendJson(res, 200, {
        providerId: run.providerId,
        backendId: run.backendId,
        port: run.port,
        modelPath: run.modelPath,
      });
    } catch (error) {
      sendJson(res, 500, {
        error: 'error.launch',
        message: (error as Error).message,
        ...(error instanceof BackendLaunchError ? { providerId: error.providerId } : {}),
      });
    }
  };
}

interface StopBody {
  providerId?: string;
}

export function backendLogsRoute(context: AppContext): Handler {
  return async ({ res }) => {
    sendJson(res, 200, { logs: context.launcher.history() });
  };
}

export function backendLogStreamRoute(context: AppContext): Handler {
  return async ({ req, res }) => {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });

    const send = (event: unknown): void => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    for (const snapshot of context.launcher.history()) send({ type: 'status', snapshot });
    const unsubscribe = context.launcher.subscribe(send);
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 15_000);
    keepAlive.unref();

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  };
}

export function stopBackendRoute(context: AppContext): Handler {
  return async ({ req, res }) => {
    const body = await readJsonOrError<StopBody>(req, res);
    if (!body) return;

    if (!body.providerId) {
      sendError(res, 400, 'error.bad_request');
      return;
    }

    const stopped = context.launcher.stop(body.providerId);
    context.registry.remove(body.providerId);
    sendJson(res, 200, { stopped });
  };
}
