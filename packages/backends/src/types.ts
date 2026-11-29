export interface GpuInfo {
  vendor: string;
  name: string | null;
  cuda: string | null;
}

export interface Target {
  os: string;
  arch: string;
  cpu: string | null;
  gpu: GpuInfo;
  targets: string[];
}

export interface SelectionRule {
  targets: string[];
  include: string;
  exclude?: string[];
  prefer?: string[];
  runtime?: string;
}

export type SettingType = 'number' | 'boolean' | 'string' | 'enum' | 'path' | 'list';
export type SettingCategory =
  | 'model'
  | 'performance'
  | 'cpu'
  | 'gpu'
  | 'sampling'
  | 'speculative'
  | 'multimodal';
export type FileKind = 'model' | 'mmproj' | 'mtp' | 'file';

export interface SettingDependency {
  setting: string;
  values?: string[];
  includes?: string;
}

export interface SettingDefinition {
  type: SettingType;
  category: SettingCategory;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  choices?: string[];
  descriptionKey?: string;
  label?: string;
  description?: string;
  platforms?: string[];
  fileKind?: FileKind;
  dependsOn?: SettingDependency;
}

export type SettingsCatalog = Record<string, SettingDefinition>;

export interface SettingMappingObject {
  flag?: string;
  offFlag?: string;
  env?: string;
  style?: 'separate' | 'equals' | 'colon';
  invert?: boolean;
  default?: string | number | boolean;
  choices?: string[];
  compose?: string;
  key?: string;
  stage?: boolean;
  stageId?: string;
  variants?: SettingVariant[];
}

export interface SettingVariant {
  /** All of these flags must exist in the backend's help output. */
  detect?: string[];
  flag?: string;
  offFlag?: string;
  env?: string;
  style?: 'separate' | 'equals' | 'colon';
}

export type SettingMapping = string | SettingMappingObject;

export interface ResolvedSetting extends SettingDefinition {
  id: string;
  available: boolean;
}

export type SettingValue = string | number | boolean;

export interface LocalBackend {
  binary?: string;
  baseArgs?: string[];
  health?: string;
  modelArg?: string;
  env?: Record<string, string>;
  strategy?: 'process' | 'managed';
  stopArgs?: string[];
  readyTimeoutMs?: number;
  modelKind?: 'gguf' | 'directory';
}

export interface BackendEntry {
  label: string;
  shortLabel?: string;
  repo: string;
  defaultVariant: string;
  binaries: string[];
  settings?: Record<string, SettingMapping>;
  categorySpecTypes?: Record<string, string>;
  selection: SelectionRule[];
  kind?: 'github' | 'local';
  local?: LocalBackend;
  custom?: boolean;
}

export interface ManifestDefaults {
  cpuOnlyVendors: string[];
  cpuOnly: string;
  gpu: string;
  local?: LocalBackend;
  quantizeBinaries?: string[];
  customBinary?: string;
}

export interface TranslationManifest {
  backendIds: string[];
  repo: string;
  file: string;
  alias: string;
  baseArgs: string[];
  health?: string;
}

export interface Manifest {
  defaults: ManifestDefaults;
  settings: SettingsCatalog;
  backends: Record<string, BackendEntry>;
  translation: TranslationManifest;
}

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface InstalledVariant {
  variant: string;
  target: string;
  tag: string;
  asset: string;
  size: number;
  installedAt: string;
  binary: string;
  runtime?: string;
  legacy?: boolean;
}

export interface InstalledState {
  backend: string;
  variants: Record<string, InstalledVariant>;
}

export interface SyncRecord {
  variant: string;
  target: string;
  tag: string;
  asset: string;
  size?: number;
  binary?: string | null;
  runtime?: string;
  installedAt?: string;
  skipped?: boolean;
  dryRun?: boolean;
}

export interface SyncResult {
  id: string;
  skipped?: boolean;
  reason?: string;
  records: SyncRecord[];
  dryRun?: boolean;
}

export const VARIANTS = ['auto', 'cpu', 'vulkan', 'cuda', 'rocm', 'metal'] as const;

export type Variant = (typeof VARIANTS)[number];
