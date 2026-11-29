import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  BackendEntry,
  SettingCategory,
  SettingDefinition,
  SettingMapping,
  SettingsCatalog,
} from './types.js';

export interface HelpOption {
  id: string;
  flag: string;
  aliases: string[];
  negated: boolean;
  kind: 'boolean' | 'number' | 'string' | 'enum';
  choices?: string[];
  description: string;
  default?: string;
  metavar?: string;
  section?: string;
}

const SKIP = new Set([
  'help',
  'version',
  'usage',
  'list-devices',
  'completion-bash',
  'completion-zsh',
  'cache-list',
  // Managed by the launcher: letting the user override these breaks starts.
  'model',
  'model-url',
  'host',
  'port',
  'mmproj-url',
  'hf-repo',
  'hf-file',
  'hf-token',
  'docker-repo',
  'models-dir',
  'models-preset',
  'ui',
  'ui-config',
  'ui-config-file',
]);

// Download presets exposed by llama.cpp; they pick a model by themselves.
const PRESET = /^(fim-qwen|gpt-oss|vision-gemma|embd-gemma|spec-default)/;

// HTTP/UI/router flags: PTT owns these, exposing them only adds noise and risk.
const SERVER_ONLY =
  /^(cors-|ssl-|api-|webui-|ui-|models-|mcp-|tools$|tools-|allow-unauthenticated-tools$|agent$|connect$|connect-|rerank|metrics$|props$|slots?$|slot-|media-|path$|reuse-port$|timeout$|sse-|log-|offline$|alias$|tags$|rpc$|threads-http$|sleep-idle-seconds$|verbose$|verbosity$|perf$|chat-template|jinja$|skip-chat-parsing$|prefill-assistant$|reasoning-format$)/;

// Keep only options related to running a model. Everything else is server/admin noise.
const INFERENCE =
  /(ctx|context|batch|ubatch|thread|cpu|gpu|cuda|vulkan|rocm|metal|offload|split|tensor|layer|moe|expert|ffn|cache|kv|(?:^|-)swa(?:$|-)|attention|flash|spec|draft|mtp|ngram|suffix|sampl|temp|top-|min-p|typical|xtc|dry|mirostat|penalty|seed|repeat|logit|grammar|json-schema|embed|embd|mmproj|mtmd|image|video|tts|lora|control-vector|rope|yarn|fit|predict|keep|quant|repack|merge|qkv|prio|priority|warmup|jinja|chat-template|reasoning|token|prompt|model|numa|mlock|mmap|prefetch|defer|resident|huge|transparent|pooling|device|load|eos)/;

const LABELS: Record<string, string> = {
  'n-predict': 'Tokens to predict',
  typical: 'Locally typical p',
  'embd-normalize': 'Embedding normalization',
  'prio-batch': 'Batch priority',
  'poll-batch': 'Batch polling',
  'mmproj-auto': 'Auto multimodal projector',
  'mtmd-batch-max-tokens': 'Max image tokens per batch',
  'kv-unified': 'Unified KV cache',
  'kv-unified-per-slot': 'KV cache per slot',
  'swa-full': 'Full-size SWA cache',
  'ctx-checkpoints': 'Context checkpoints',
  'context-shift': 'Context shift',
  'n-cpu-moe': 'CPU MoE layers',
  'n-cpu-ffn': 'CPU FFN layers',
  'op-offload': 'Offload tensor ops',
  'load-mode': 'Model load mode',
  'lazy-mode': 'Lazy tensor loading',
  fit: 'Fit to device memory',
  'fit-target': 'Fit margin per device',
  'fit-ctx': 'Minimum fit context',
  'reasoning-preserve': 'Preserve reasoning trace',
  'reasoning-effort': 'Reasoning effort',
  'reasoning-budget': 'Reasoning budget',
  'check-tensors': 'Check tensor data',
  'yarn-orig-ctx': 'YaRN original context',
  'yarn-ext-factor': 'YaRN extrapolation factor',
  'yarn-attn-factor': 'YaRN attention factor',
  'yarn-beta-slow': 'YaRN beta slow',
  'yarn-beta-fast': 'YaRN beta fast',
  'rope-scaling': 'RoPE scaling method',
  'rope-scale': 'RoPE scale',
  'rope-freq-base': 'RoPE base frequency',
  'rope-freq-scale': 'RoPE frequency scale',
  'moe-cache-mib': 'MoE cache size',
  'moe-cache-cpu-share': 'MoE CPU cache share',
  'lookup-cache-static': 'Static lookup cache',
  'lookup-cache-dynamic': 'Dynamic lookup cache',
  'xtc-probability': 'XTC probability',
  'xtc-threshold': 'XTC threshold',
  'adaptive-target': 'Adaptive-p target',
  'adaptive-decay': 'Adaptive-p decay',
  'override-kv': 'Override KV metadata',
  'control-vector': 'Control vector',
  'control-vector-scaled': 'Scaled control vector',
  'control-vector-layer-range': 'Control vector layers',
  lora: 'LoRA adapter',
  'lora-scaled': 'Scaled LoRA adapter',
  shard: 'Extra GGUF shards',
};

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function enumChoices(token: string): string[] | null {
  const bracketed = token.match(/^[<[{(](.+)[>\]})]$/);
  const inner = bracketed ? bracketed[1] : token;
  if (!bracketed && !/[|]/.test(inner)) return null;

  const parts = inner
    .split(/[|,]/)
    .map((part) => part.trim())
    .filter((part) => /^[A-Za-z0-9_.+-]+$/.test(part));
  if (parts.length < 2 || parts.some((part) => part.length > 24)) return null;
  return parts;
}

function looksNumber(token: string): boolean {
  if (/^[NFSIU]$/i.test(token)) return true;
  return /(^|[^A-Z])(N|NUM|INT|SIZE|COUNT|INDEX|PORT|LAYERS|GPU|THREADS?|CTX|TOKENS?|FLOAT)([^A-Z]|$)/.test(
    token,
  );
}

function splitSpec(content: string): { spec: string; inline: string } {
  const colon = content.match(/^(--[A-Za-z0-9-]+)\s*:\s+(.*)$/);
  if (colon) return { spec: colon[1], inline: colon[2] };

  const separator = /\s{2,}/g;
  let match: RegExpExecArray | null;
  while ((match = separator.exec(content))) {
    const rest = content.slice(match.index).trim();
    if (!/^-{1,2}[A-Za-z0-9]/.test(rest)) {
      return { spec: content.slice(0, match.index), inline: rest };
    }
    if (!/\s{2,}/.test(rest)) {
      // "-kvo,   --kv-offload, --no-kv-offload" is still spec.
      // "--vision   --serve takes images too" is prose.
      let afterAlias = false;
      let specification = true;
      for (const token of rest.split(/\s+/)) {
        if (token.startsWith('-')) {
          afterAlias = true;
        } else if (afterAlias) {
          afterAlias = false;
        } else {
          specification = false;
          break;
        }
      }
      if (!specification) return { spec: content.slice(0, match.index), inline: rest };
    }
  }
  return { spec: content, inline: '' };
}

interface SpecGroup {
  aliases: string[];
  metavar: string;
}

function parseSpec(spec: string): SpecGroup[] {
  const normalized = spec.replace(/,\s*(?=-)/g, ' ');
  const groups: SpecGroup[] = [];
  let aliases: string[] = [];
  let metavar = '';

  const push = (): void => {
    if (aliases.length > 0) groups.push({ aliases, metavar });
    aliases = [];
    metavar = '';
  };

  for (const token of normalized.split(/\s+/).filter(Boolean)) {
    if (token.startsWith('-')) {
      if (aliases.length > 0 && metavar) push();
      for (const part of token.split(',').filter(Boolean)) {
        if (part.startsWith('-')) aliases.push(part);
      }
    } else {
      metavar = metavar ? `${metavar} ${token}` : token;
    }
  }

  push();
  return groups;
}

function makeOption(longs: string[], metavar: string): HelpOption | null {
  const positive = longs
    .filter((flag) => !flag.startsWith('--no-'))
    .sort((a, b) => b.length - a.length)[0];
  const negative = longs.find((flag) => flag.startsWith('--no-'));
  const flag = positive ?? negative;
  if (!flag) return null;

  const negated = !positive && !!negative;
  const id = flag.replace(/^--/, '').replace(/^no-/, '');
  if (!id || SKIP.has(id) || flag.includes('*')) return null;

  const choices = metavar ? enumChoices(metavar) : null;
  const kind = !metavar ? 'boolean' : choices ? 'enum' : looksNumber(metavar) ? 'number' : 'string';

  return {
    id,
    flag,
    aliases: longs,
    negated,
    kind,
    choices: choices ?? undefined,
    description: '',
    metavar: metavar || undefined,
  };
}

const ENUM_METAVAR =
  /^(MODE|LEVEL|TYPE|FORMAT|METHOD|STRATEGY|KIND|PROFILE|PRECISION|POLICY)$/i;

// Some backends document enum values only in the description ("'low', 'high'"
// or "- auto: ..."). Infer them so the UI can offer a select instead of a
// free-text field. Only short, single-token values are considered.
function inferChoices(option: HelpOption): string[] | null {
  if (!option.metavar || !ENUM_METAVAR.test(option.metavar)) return null;

  const values: string[] = [];
  const add = (value: string): void => {
    if (!values.includes(value)) values.push(value);
  };

  for (const match of option.description.matchAll(
    /["']([A-Za-z0-9][A-Za-z0-9._+-]{0,23})["']/g,
  )) {
    add(match[1]);
  }
  for (const match of option.description.matchAll(
    /(?:^|[\s;])-\s+([A-Za-z0-9][A-Za-z0-9._+-]{0,23})\s*:/g,
  )) {
    add(match[1]);
  }

  return values.length >= 2 ? values.slice(0, 16) : null;
}

// Section headings are formatted differently by each backend:
//   ----- sampling params -----   (llama.cpp)
//   sampling:                    (ik_llama.cpp)
//   ### Sampling                 (markdown-style help)
function sectionHeading(content: string, indent: number): string | null {
  const dashed = content.match(/^[-=]{3,}\s*(.+?)\s*[-=]{3,}$/);
  if (dashed) return dashed[1].trim();
  if (indent > 2) return null;
  const hashed = content.match(/^#{1,6}\s+(.+)$/);
  if (hashed) return hashed[1].trim();
  const colon = content.match(/^([A-Za-z][A-Za-z0-9 /_&+.,()'-]{0,60}):$/);
  return colon ? colon[1].trim() : null;
}

// FALLBACK: unknown sections use the keyword heuristic in categoryOf().
// Only unambiguous sections are mapped directly. Broad sections such as
// "general:" or "backend:" mix CPU, model and sampling options, so they keep
// the per-option heuristic fallback.
const SECTION_CATEGORIES: Record<string, SettingCategory> = {
  sampling: 'sampling',
  'sampling params': 'sampling',
  'sampling parameters': 'sampling',
  grammar: 'sampling',
  speculative: 'speculative',
  'speculative params': 'speculative',
  'speculative decoding': 'speculative',
  template: 'model',
  templates: 'model',
  'chat template': 'model',
  'multi modality': 'multimodal',
  multimodal: 'multimodal',
  mmproj: 'multimodal',
  vision: 'multimodal',
  parallel: 'performance',
  performance: 'performance',
  embedding: 'model',
  embeddings: 'model',
  'export lora': 'model',
  lora: 'model',
  'context hacking': 'model',
  cpu: 'cpu',
  gpu: 'gpu',
  offload: 'gpu',
};

function sectionCategory(section: string | undefined): SettingCategory | null {
  if (!section) return null;
  const key = section
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return SECTION_CATEGORIES[key] ?? null;
}

// Help output is human-formatted: a line is an option when it starts with a
// flag and is either padded (aligned description), uses the "flag: desc"
// form, or contains only flags/metavars. Descriptions that happen to mention
// a flag (e.g. "implies --logit-bias EOS-inf)") are not option lines.
function looksLikeOptionLine(content: string, indent: number): boolean {
  if (!/^--?[a-zA-Z]/.test(content)) return false;
  // Wrapped descriptions are indented under the option column. llama.cpp and
  // ik_llama.cpp options themselves stay at 0-9 columns.
  if (indent > 12) return false;
  if (/ {2,}/.test(content)) return true;
  if (/^-{1,2}[a-zA-Z][\w-]*(?:\s+[A-Z][\w<>|.,-]*)?:/.test(content)) return true;
  const spec = content.replace(/^--?[a-zA-Z][\w-]*/, '').trim();
  if (spec === '') return true;
  // Lowercase comma lists such as "none,draft-mtp,ngram-cache" are metavars.
  if (!/\s/.test(spec) && /[,|\[\]]/.test(spec)) return true;
  return content.split(/\s+/).every(
    (token) =>
      token.startsWith('-') ||
      /^\([\w|,.:=-]*\)$/.test(token) ||
      /^[A-Za-z0-9_<>|.,:=\[\]-]+$/.test(token),
  );
}

export function parseHelpOptions(text: string): HelpOption[] {
  const options = new Map<string, HelpOption>();
  let current: HelpOption[] = [];
  let description: string[] = [];
  let currentSection: string | null = null;

  const flush = (): void => {
    const text = clean(description.join(' '));
    for (const option of current) {
      option.description = text;
      const existing = options.get(option.id);
      if (existing) {
        const aliases = [...new Set([...existing.aliases, ...option.aliases])];
        if (existing.negated && !option.negated) {
          Object.assign(existing, option, { aliases });
        } else {
          existing.aliases = aliases;
          if (!existing.description) existing.description = option.description;
        }
      } else {
        options.set(option.id, option);
      }
    }
    current = [];
    description = [];
  };

  text.replace(/\r/g, '').split('\n').forEach((raw) => {
    const line = raw.replace(/\t/g, '    ');
    const content = line.trim();
    if (!content) return;
    const indent = line.length - line.trimStart().length;
    const heading = sectionHeading(content, indent);
    if (heading) {
      flush();
      currentSection = heading;
      return;
    }
    if (/^-{3,}$/.test(content)) {
      flush();
      return;
    }

    if (!looksLikeOptionLine(content, indent)) {
      if (current.length > 0) description.push(content);
      return;
    }

    const { spec, inline } = splitSpec(content);

    const groups = parseSpec(spec);
    if (!groups.some((group) => group.aliases.some((alias) => alias.startsWith('--')))) {
      if (current.length > 0) description.push(content);
      return;
    }

    flush();
    current = groups
      .map((group) => makeOption(group.aliases.filter((alias) => alias.startsWith('--')), group.metavar))
      .filter((option): option is HelpOption => option !== null);
    for (const option of current) option.section = currentSection ?? undefined;
    if (inline) description.push(inline.replace(/^:\s*/, ''));
  });

  flush();

  for (const option of options.values()) {
    if (option.kind !== 'string' || option.choices) continue;
    const choices = inferChoices(option);
    if (!choices) continue;
    option.choices = choices;
    option.kind = 'enum';
  }

  return [...options.values()];
}

// FALLBACK: keyword grouping for options whose section is missing or mixed.
function categoryOf(id: string): SettingCategory {
  if (/gpu|cuda|vulkan|rocm|metal|tensor-split|split-mode|offload|flash-attn|cache-type/.test(id)) {
    return 'gpu';
  }
  if (/temp|top-|min-p|repeat|seed|sampl|penalty|mirostat|dry/.test(id)) return 'sampling';
  if (/spec|draft|mtp|ngram|suffix/.test(id)) return 'speculative';
  if (/thread|cpu|affinity|numa/.test(id)) return 'cpu';
  if (/model|mmproj|lora|vocab|embed|ctx|context|batch|ubatch/.test(id)) return 'model';
  return 'performance';
}

function humanize(id: string): string {
  const text = id.replace(/[-_]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface HelpSettings {
  settings: Record<string, SettingMapping>;
  catalog: SettingsCatalog;
}

export function buildHelpSettings(backend: BackendEntry, options: HelpOption[]): HelpSettings {
  const known = new Set<string>();
  for (const mapping of Object.values(backend.settings ?? {})) {
    if (typeof mapping === 'string') {
      known.add(mapping);
      continue;
    }
    for (const flag of [
      mapping.flag,
      mapping.offFlag,
      ...(mapping.variants ?? []).flatMap((variant) => [
        variant.flag,
        variant.offFlag,
        ...(variant.detect ?? []),
      ]),
    ]) {
      if (flag) known.add(flag);
    }
  }

  const settings: Record<string, SettingMapping> = {};
  const catalog: SettingsCatalog = {};

  for (const option of options) {
    if (SKIP.has(option.id) || PRESET.test(option.id) || SERVER_ONLY.test(option.id)) continue;
    if (!INFERENCE.test(option.id)) continue;
    if (/has been removed/i.test(option.description)) continue;
    if (option.aliases.some((alias) => known.has(alias)) || known.has(option.flag)) continue;
    if (settings[option.id]) continue;

    const definition: SettingDefinition = {
      type: option.kind,
      category: sectionCategory(option.section) ?? categoryOf(option.id),
      label: LABELS[option.id] ?? humanize(option.id),
      description: option.description || option.flag,
    };
    if (option.choices) definition.choices = option.choices;

    // No default on generated settings: they are only emitted when explicitly set.
    // Otherwise a single "save" would launch the backend with hundreds of flags.
    settings[option.id] =
      option.kind === 'boolean'
        ? { flag: option.flag, ...(option.negated ? { invert: true } : {}) }
        : option.flag;
    catalog[option.id] = definition;
  }

  return { settings, catalog };
}

function runOutput(binary: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;

    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(output || null);
    }, 6000);

    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.once('error', () => finish(null));
    child.once('exit', () => finish(output || null));
  });
}

export function readHelpOutput(binary: string): Promise<string | null> {
  return runOutput(binary, ['--help']);
}

function parseQuantTypes(text: string): Record<number, string> {
  const types: Record<number, string> = {};
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+or\s+([A-Z0-9_]+)\s*:/);
    if (match) types[Number(match[1])] = match[2];
  }
  return types;
}

async function siblingQuantize(binary: string, names: string[]): Promise<string | null> {
  const directory = dirname(binary);
  for (const name of names) {
    const candidate = join(directory, name);
    try {
      await stat(candidate);
      return candidate;
    } catch {
      // try the next name
    }
  }
  return null;
}

const quantCache = new Map<string, { mtimeMs: number; types: Record<number, string> }>();

export async function discoverQuantTypes(
  binary: string,
  quantizeNames: string[] = [],
): Promise<Record<number, string> | null> {
  const quantize = await siblingQuantize(binary, quantizeNames);
  if (!quantize) return null;

  let mtimeMs: number;
  try {
    mtimeMs = (await stat(quantize)).mtimeMs;
  } catch {
    return null;
  }

  const cached = quantCache.get(quantize);
  if (cached && cached.mtimeMs === mtimeMs) return cached.types;

  const [plain, help] = await Promise.all([
    runOutput(quantize, []),
    runOutput(quantize, ['--help']),
  ]);
  const types = { ...parseQuantTypes(plain ?? ''), ...parseQuantTypes(help ?? '') };
  if (Object.keys(types).length === 0) return null;

  quantCache.set(quantize, { mtimeMs, types });
  return types;
}

const optionCache = new Map<string, { mtimeMs: number; options: HelpOption[] }>();

export async function discoverHelpOptions(binary: string): Promise<HelpOption[] | null> {
  let mtimeMs: number;
  try {
    mtimeMs = (await stat(binary)).mtimeMs;
  } catch {
    return null;
  }

  const cached = optionCache.get(binary);
  if (cached && cached.mtimeMs === mtimeMs) return cached.options;

  const help = await readHelpOutput(binary);
  const options = help ? parseHelpOptions(help) : null;
  if (options) optionCache.set(binary, { mtimeMs, options });
  return options;
}

export async function resolveBackend(
  binary: string | null,
  backend: BackendEntry,
  catalog: SettingsCatalog,
): Promise<{ backend: BackendEntry; catalog: SettingsCatalog; probed: boolean }> {
  const options = binary ? await discoverHelpOptions(binary) : null;
  if (!options) return { backend, catalog, probed: false };

  const generated = buildHelpSettings(backend, options);
  return {
    backend: {
      ...backend,
      settings: { ...generated.settings, ...(backend.settings ?? {}) },
    },
    catalog: { ...catalog, ...generated.catalog },
    probed: true,
  };
}
