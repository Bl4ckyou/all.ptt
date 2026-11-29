import { discoverHelpOptions } from './help.js';
import type {
  BackendEntry,
  ResolvedSetting,
  SettingMapping,
  SettingMappingObject,
  SettingValue,
  SettingVariant,
  SettingsCatalog,
} from './types.js';

export interface ResolvedSettingWithFlag extends ResolvedSetting {
  flag?: string;
  invert?: boolean;
}

export function parseLongFlags(text: string): Set<string> {
  const flags = new Set<string>();
  for (const match of text.matchAll(/--[a-zA-Z0-9][a-zA-Z0-9-]*/g)) {
    flags.add(match[0]);
  }
  return flags;
}

// Read the real flags supported by an installed binary (survives renames).
export async function discoverFlags(binary: string): Promise<Set<string> | null> {
  const options = await discoverHelpOptions(binary);
  return options ? new Set(options.flatMap((option) => option.aliases)) : null;
}

function mappingOf(mapping: SettingMapping): SettingMappingObject {
  return typeof mapping === 'string' ? { flag: mapping } : mapping;
}

function variantFlags(variant: SettingVariant): string[] {
  if (variant.detect && variant.detect.length > 0) return variant.detect;
  return variant.flag ? [variant.flag] : [];
}

// Pick the variant whose detection flags are all advertised by the backend.
// A backend can rename a capability (or drop its "off" flag); the same semantic
// setting keeps working as long as one coherent variant matches.
export function resolveSettingMapping(
  mapping: SettingMapping,
  available: Set<string> | null,
): SettingMappingObject | null {
  const override = mappingOf(mapping);
  const variants = override.variants ?? [];
  if (variants.length === 0) {
    if (available && override.flag && !available.has(override.flag)) return null;
    return override;
  }

  for (const variant of variants) {
    const detect = variantFlags(variant);
    if (available && detect.length > 0 && !detect.every((flag) => available.has(flag))) continue;
    const merged = { ...override, ...variant };
    if (available && merged.flag && !available.has(merged.flag)) continue;
    return merged;
  }
  return null;
}

function expectedFlags(mapping: SettingMapping): string[] {
  const override = mappingOf(mapping);
  if (override.variants && override.variants.length > 0) {
    return [...new Set(override.variants.flatMap(variantFlags))];
  }
  return override.flag ? [override.flag] : [];
}

export interface SettingsDiagnostic {
  id: string;
  flags: string[];
}

function supportedOnThisPlatform(definition: { platforms?: string[] }): boolean {
  return !definition.platforms || definition.platforms.includes(process.platform);
}

function dependencySatisfied(
  definition: { dependsOn?: { setting: string; values?: string[]; includes?: string } },
  values: Record<string, SettingValue>,
): boolean {
  if (!definition.dependsOn) return true;
  const current = values[definition.dependsOn.setting];
  if (current === undefined) return false;
  const text = String(current);
  if (text === 'none') return false;
  if (definition.dependsOn.values && !definition.dependsOn.values.includes(text)) return false;
  if (definition.dependsOn.includes && !text.includes(definition.dependsOn.includes)) return false;
  return true;
}

// Resolve semantic settings for a backend, filtered by platform and help output.
export async function resolveSettings(
  binary: string | null,
  backend: BackendEntry,
  catalog: SettingsCatalog,
): Promise<{
  settings: ResolvedSettingWithFlag[];
  probed: boolean;
  ignored: SettingsDiagnostic[];
}> {
  const discovered = binary ? await discoverFlags(binary) : null;
  const settings: ResolvedSettingWithFlag[] = [];
  const ignored: SettingsDiagnostic[] = [];

  for (const [id, mapping] of Object.entries(backend.settings ?? {})) {
    const definition = catalog[id];
    if (!definition) continue;
    if (!supportedOnThisPlatform(definition)) continue;

    const override = resolveSettingMapping(mapping, discovered);
    if (!override) {
      // Only report a mapping that was expected to exist; platform filters are
      // normal and must stay silent.
      if (discovered) {
        const flags = expectedFlags(mapping);
        if (flags.length > 0) ignored.push({ id, flags });
      }
      continue;
    }

    settings.push({
      id,
      ...definition,
      ...(override.default !== undefined ? { default: override.default } : {}),
      ...(override.choices !== undefined ? { choices: override.choices } : {}),
      available: true,
      flag: override.flag,
      invert: override.invert,
    });
  }

  return { settings, probed: discovered !== null, ignored };
}

export interface BuiltSettings {
  args: string[];
  env: Record<string, string>;
}

function formatArg(
  flag: string,
  value: string,
  style?: 'separate' | 'equals' | 'colon',
): string[] {
  if (style === 'equals') return [`${flag}=${value}`];
  if (style === 'colon') return [`${flag}:${value}`];
  return [flag, value];
}

// Translate semantic settings into backend arguments and environment variables.
export function buildSettings(
  backend: BackendEntry,
  catalog: SettingsCatalog,
  values: Record<string, SettingValue>,
  available: Set<string> | null = null,
): BuiltSettings {
  const args: string[] = [];
  const env: Record<string, string> = {};
  const composed = new Map<
    string,
    {
      flag: string;
      order: string[];
      stages: Map<string, { value: string; params: string[] }>;
    }
  >();

  for (const [id, mapping] of Object.entries(backend.settings ?? {})) {
    const value = values[id];
    if (value === undefined) continue;

    const definition = catalog[id];
    if (!definition) continue;
    if (!supportedOnThisPlatform(definition)) continue;
    if (!dependencySatisfied(definition, values)) continue;

    const override = resolveSettingMapping(mapping, available);
    if (!override) continue;
    if (definition.type === 'enum') {
      const choices = override.choices ?? definition.choices;
      if (choices && !choices.includes(String(value))) continue;
    }

    if (override.env) {
      if (definition.type === 'boolean') {
        env[override.env] = value === true || value === 'true' ? '1' : '0';
      } else if (value !== '' && value !== null) {
        env[override.env] = String(value);
      }
    }

    if (override.compose) {
      const group = composed.get(override.compose) ?? {
        flag: '',
        order: [],
        stages: new Map<string, { value: string; params: string[] }>(),
      };
      if (override.flag) group.flag = override.flag;

      if (override.stage) {
        group.stages.set(id, { value: String(value), params: [] });
        if (!group.order.includes(id)) group.order.push(id);
      } else if (override.key && value !== '' && value !== undefined) {
        const stageId = override.stageId ?? group.order[group.order.length - 1];
        const stage = stageId ? group.stages.get(stageId) : undefined;
        if (stage) stage.params.push(`${override.key}=${String(value)}`);
      }

      composed.set(override.compose, group);
      continue;
    }

    const { flag, invert } = override;
    if (!flag) continue;

    if (definition.type === 'boolean') {
      const enabled = value === true || value === 'true';
      if (override.offFlag) {
        args.push(enabled ? flag : override.offFlag);
        continue;
      }
      const include = invert ? !enabled : enabled;
      if (include) args.push(flag);
      continue;
    }

    if (value === '' || value === null || value === undefined) continue;

    if (definition.type === 'list') {
      const items = String(value)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      for (const item of items) args.push(...formatArg(flag, item, override.style));
      continue;
    }

    args.push(...formatArg(flag, String(value), override.style));
  }

  for (const group of composed.values()) {
    const parts: string[] = [];
    for (const id of group.order) {
      const stage = group.stages.get(id);
      if (!stage || stage.value === '' || stage.value === 'none') continue;
      parts.push(
        stage.params.length > 0 ? `${stage.value}:${stage.params.join(',')}` : stage.value,
      );
    }
    if (group.flag && parts.length > 0) args.push(group.flag, parts.join(','));
  }

  return { args, env };
}

export function buildSettingArgs(
  backend: BackendEntry,
  catalog: SettingsCatalog,
  values: Record<string, SettingValue>,
  available: Set<string> | null = null,
): string[] {
  return buildSettings(backend, catalog, values, available).args;
}
