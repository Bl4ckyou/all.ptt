import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadManifest } from './manifest.js';
import { resolveInstalledBinary } from './state.js';

const run = promisify(execFile);
const manifest = loadManifest();
const root = process.cwd();

interface MappingShape {
  flag?: string;
  variants?: { detect?: string[]; flag?: string }[];
}

// A mapping is valid when its flag exists, or when at least one coherent
// capability variant is fully advertised by the backend.
function mappedFlags(backendId: string, available: Set<string>): string[] {
  const missing: string[] = [];
  for (const [id, raw] of Object.entries(manifest.backends[backendId].settings ?? {})) {
    const mapping: MappingShape =
      typeof raw === 'string' ? { flag: raw } : (raw as MappingShape);
    if (mapping.variants && mapping.variants.length > 0) {
      const viable = mapping.variants.some((variant) => {
        const detect = variant.detect ?? (variant.flag ? [variant.flag] : []);
        return (
          detect.every((flag) => available.has(flag)) &&
          (!variant.flag || available.has(variant.flag))
        );
      });
      if (!viable) {
        const candidates = mapping.variants.flatMap(
          (variant) => variant.detect ?? (variant.flag ? [variant.flag] : []),
        );
        missing.push(`${id}: none of ${[...new Set(candidates)].join(', ')}`);
      }
      continue;
    }
    if (mapping.flag && !available.has(mapping.flag)) missing.push(`${id}: ${mapping.flag}`);
  }
  return missing;
}

async function helpFlags(binary: string): Promise<Set<string>> {
  let output = '';
  try {
    const result = await run(binary, ['--help'], { maxBuffer: 64 * 1024 * 1024 });
    output = `${result.stdout}${result.stderr}`;
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`;
  }
  return new Set(output.match(/--[a-z0-9][a-z0-9-]*/gi) ?? []);
}

const backends = Object.keys(manifest.backends);
const installed: Record<string, Awaited<ReturnType<typeof resolveInstalledBinary>>> = {};
for (const id of backends) installed[id] = await resolveInstalledBinary(root, id);

describe('backend flags', () => {
  for (const id of backends) {
    const binary = installed[id]?.record.binary;

    it.skipIf(!binary)(`${id}: every mapped flag exists in the real --help`, async () => {
      const flags = await helpFlags(binary!);
      expect(mappedFlags(id, flags)).toEqual([]);
    });
  }
});
