import type { ChatMessage, ModelInfo } from '@ptt/core';
import type {
  AuxiliaryFile,
  BackendInfo,
  ConversationMeta,
  HardwareInfo,
  JobInfo,
  LocalModelInfo,
  ProjectMeta,
  ProviderSummary,
  RunningBackendInfo,
  SystemInfo,
  UpdateInfo,
} from './types.js';

export interface State {
  view: 'chat' | 'manage';
  locale: string;
  locales: string[];
  defaultLocale: string;
  providers: ProviderSummary[];
  models: ModelInfo[];
  providerId: string | null;
  model: string | null;
  messages: ChatMessage[];
  streaming: boolean;
  error: string | null;
  errorDetail: string | null;
  busy: string | null;
  hardware: HardwareInfo | null;
  recommended: string | null;
  backends: BackendInfo[];
  backendLatest: Record<string, Record<string, string>>;
  localModels: LocalModelInfo[];
  drafts: LocalModelInfo[];
  auxiliary: AuxiliaryFile[];
  modelDirs: string[];
  running: RunningBackendInfo[];
  job: JobInfo | null;
  updateReady: boolean;
  system: SystemInfo | null;
  update: UpdateInfo | null;
  projects: ProjectMeta[];
  projectId: string | null;
  projectNotes: string;
  conversations: ConversationMeta[];
  conversationId: string | null;
}

export const state: State = {
  view: 'chat',
  locale: 'en',
  locales: [],
  defaultLocale: 'en',
  providers: [],
  models: [],
  providerId: null,
  model: null,
  messages: [],
  streaming: false,
  error: null,
  errorDetail: null,
  busy: null,
  hardware: null,
  recommended: null,
  backends: [],
  backendLatest: {},
  localModels: [],
  drafts: [],
  auxiliary: [],
  modelDirs: [],
  running: [],
  job: null,
  updateReady: false,
  system: null,
  update: null,
  projects: [],
  projectId: null,
  projectNotes: '',
  conversations: [],
  conversationId: null,
};

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribe(listener: Listener): void {
  listeners.add(listener);
}

export function notify(): void {
  for (const listener of listeners) listener();
}
