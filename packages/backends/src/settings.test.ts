import { describe, expect, it } from 'vitest';
import { loadManifest } from './manifest.js';
import { buildSettingArgs, buildSettings, parseLongFlags, resolveSettingMapping } from './settings.js';
import type { BackendEntry, SettingsCatalog } from './types.js';

const manifest = loadManifest();

function backend(settings: BackendEntry['settings']): BackendEntry {
  return {
    label: 'Synthetic',
    repo: 'example/synthetic',
    defaultVariant: 'auto',
    binaries: ['server'],
    selection: [],
    settings,
  };
}

describe('parseLongFlags', () => {
  it('collects long flags from help output', () => {
    const flags = parseLongFlags('-c, --ctx-size N context\n--flash-attn [on|off]\n--no-mmap');
    expect(flags.has('--ctx-size')).toBe(true);
    expect(flags.has('--flash-attn')).toBe(true);
    expect(flags.has('--no-mmap')).toBe(true);
  });
});

describe('buildSettingArgs', () => {
  it('maps the curated core to llama.cpp flags', () => {
    const args = buildSettingArgs(
      manifest.backends['llama-cpp'],
      manifest.settings,
      {
        'context-size': 4096,
        'gpu-layers': 20,
        'flash-attention': 'on',
        parallel: 2,
      },
    );
    expect(args).toEqual([
      '--ctx-size',
      '4096',
      '--n-gpu-layers',
      '20',
      '--parallel',
      '2',
      '--flash-attn',
      'on',
    ]);
  });

  it('inverts the multimodal projector offload flag', () => {
    const llama = manifest.backends['llama-cpp'];
    expect(
      buildSettingArgs(llama, manifest.settings, { 'mmproj-offload': false }),
    ).toEqual(['--no-mmproj-offload']);
    expect(buildSettingArgs(llama, manifest.settings, { 'mmproj-offload': true })).toEqual([]);
  });

  it('maps the Jinja toggle through the variant each backend advertises', () => {
    const llama = manifest.backends['llama-cpp'];
    const both = new Set(['--jinja', '--no-jinja']);
    expect(buildSettingArgs(llama, manifest.settings, { jinja: true }, both)).toEqual(['--jinja']);
    expect(buildSettingArgs(llama, manifest.settings, { jinja: false }, both)).toEqual(['--no-jinja']);

    const ik = manifest.backends['ik-llama-cpp'];
    const onlyOn = new Set(['--jinja']);
    expect(buildSettingArgs(ik, manifest.settings, { jinja: true }, onlyOn)).toEqual(['--jinja']);
    expect(buildSettingArgs(ik, manifest.settings, { jinja: false }, onlyOn)).toEqual([]);
  });

  it('skips mappings the backend does not advertise', () => {
    const llama = manifest.backends['llama-cpp'];
    const args = buildSettingArgs(
      llama,
      manifest.settings,
      { 'context-size': 4096, 'gpu-layers': 10, jinja: true },
      new Set(['--ctx-size', '--jinja']),
    );
    expect(args).toEqual(['--ctx-size', '4096', '--jinja']);
  });

  it('skips enum values that the backend does not advertise', () => {
    const enumBackend = backend({ mode: '--mode' });
    const catalog: SettingsCatalog = {
      mode: { type: 'enum', category: 'performance', choices: ['fast', 'slow'] },
    };
    expect(buildSettingArgs(enumBackend, catalog, { mode: 'turbo' })).toEqual([]);
    expect(buildSettingArgs(enumBackend, catalog, { mode: 'slow' })).toEqual(['--mode', 'slow']);
  });

  it('also validates enum choices declared by the backend mapping', () => {
    const mapped = backend({
      mode: { flag: '--mode', choices: ['fast', 'slow'] },
    });
    const catalog: SettingsCatalog = {
      mode: { type: 'enum', category: 'performance' },
    };
    expect(buildSettingArgs(mapped, catalog, { mode: 'turbo' })).toEqual([]);
    expect(buildSettingArgs(mapped, catalog, { mode: 'fast' })).toEqual(['--mode', 'fast']);
  });

  it('picks a coherent capability variant and never mixes flags', () => {
    const mapping = {
      variants: [
        { detect: ['--jinja', '--no-jinja'], flag: '--jinja', offFlag: '--no-jinja' },
        { detect: ['--use-jinja'], flag: '--use-jinja' },
      ],
    };
    expect(resolveSettingMapping(mapping, new Set(['--jinja', '--no-jinja']))).toMatchObject({
      flag: '--jinja',
      offFlag: '--no-jinja',
    });
    expect(resolveSettingMapping(mapping, new Set(['--use-jinja']))).toMatchObject({
      flag: '--use-jinja',
    });
    expect(resolveSettingMapping(mapping, new Set(['--nothing']))).toBeNull();
  });

  it('maps draft and multimodal settings', () => {
    expect(
      buildSettingArgs(manifest.backends['llama-cpp'], manifest.settings, {
        'draft-model': '/models/draft.gguf',
        'draft-gpu-layers': 10,
        mmproj: '/models/mmproj.gguf',
        'mmproj-offload': false,
      }),
    ).toEqual([
      '--model-draft',
      '/models/draft.gguf',
      '--gpu-layers-draft',
      '10',
      '--mmproj',
      '/models/mmproj.gguf',
      '--no-mmproj-offload',
    ]);
  });
});

describe('generic argument shapes', () => {
  const catalog: SettingsCatalog = {
    lora: { type: 'list', category: 'model' },
    override: { type: 'list', category: 'performance' },
    device: { type: 'string', category: 'gpu' },
    threads: { type: 'number', category: 'cpu' },
    visible: { type: 'string', category: 'gpu' },
  };
  const shaped = backend({
    lora: { flag: '--lora' },
    override: { flag: '--override-tensor', style: 'equals' },
    device: { flag: '--device', style: 'colon' },
    threads: { flag: '--threads', env: 'OMP_NUM_THREADS' },
    visible: { env: 'CUDA_VISIBLE_DEVICES' },
  });

  it('repeats list values and formats key/value styles', () => {
    expect(
      buildSettingArgs(shaped, catalog, {
        lora: 'a.gguf, b.gguf',
        override: 'blk.0=CPU,blk.1=CPU',
        device: 'cuda:0',
      }),
    ).toEqual([
      '--lora',
      'a.gguf',
      '--lora',
      'b.gguf',
      '--override-tensor=blk.0=CPU',
      '--override-tensor=blk.1=CPU',
      '--device:cuda:0',
    ]);
  });

  it('builds environment variables alongside arguments', () => {
    expect(
      buildSettings(shaped, catalog, {
        threads: 4,
        visible: '0,1',
      }),
    ).toEqual({
      args: ['--threads', '4'],
      env: { OMP_NUM_THREADS: '4', CUDA_VISIBLE_DEVICES: '0,1' },
    });
  });
});

describe('composed settings', () => {
  const catalog: SettingsCatalog = {
    'spec-type': { type: 'enum', category: 'speculative', choices: ['none', 'mtp'] },
    'spec-type-secondary': {
      type: 'enum',
      category: 'speculative',
      choices: ['none', 'ngram-map-k'],
    },
    'spec-n-max': {
      type: 'number',
      category: 'speculative',
      dependsOn: { setting: 'spec-type', values: ['mtp'] },
    },
    'spec-ngram-size-n': {
      type: 'number',
      category: 'speculative',
      dependsOn: { setting: 'spec-type-secondary', values: ['ngram-map-k'] },
    },
  };
  const composed = backend({
    'spec-type': { flag: '--spec-type', compose: 'spec', stage: true },
    'spec-n-max': { flag: '--spec-type', compose: 'spec', key: 'n_max', stageId: 'spec-type' },
    'spec-type-secondary': { flag: '--spec-type', compose: 'spec', stage: true },
    'spec-ngram-size-n': {
      flag: '--spec-type',
      compose: 'spec',
      key: 'ngram_size_n',
      stageId: 'spec-type-secondary',
    },
  });

  it('joins stages and their parameters into one argument', () => {
    expect(
      buildSettingArgs(composed, catalog, {
        'spec-type': 'mtp',
        'spec-n-max': 4,
        'spec-type-secondary': 'ngram-map-k',
        'spec-ngram-size-n': 8,
      }),
    ).toEqual(['--spec-type', 'mtp:n_max=4,ngram-map-k:ngram_size_n=8']);
  });

  it('skips dependent parameters whose stage does not match', () => {
    expect(
      buildSettingArgs(composed, catalog, { 'spec-type': 'none', 'spec-n-max': 4 }),
    ).toEqual([]);
    expect(
      buildSettingArgs(composed, catalog, {
        'spec-type': 'mtp',
        'spec-type-secondary': 'none',
        'spec-ngram-size-n': 8,
      }),
    ).toEqual(['--spec-type', 'mtp']);
  });
});
