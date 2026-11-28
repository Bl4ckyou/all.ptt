import type { ProviderAdapter } from '@ptt/core';
import { OpenAICompatibleProvider } from './openai-compatible.js';

export interface ProviderConfig {
  id: string;
  kind: string;
  baseUrl: string;
  apiKey?: string;
}

// Every supported server speaks the OpenAI API. Kinds are free-form labels;
// no backend-specific branch is needed here.
export function createProvider(config: ProviderConfig): ProviderAdapter {
  return new OpenAICompatibleProvider({
    id: config.id,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
  });
}

export function createProviders(configs: readonly ProviderConfig[]): ProviderAdapter[] {
  return configs.map(createProvider);
}
