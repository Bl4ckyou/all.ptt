import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJsonFile, writeJsonFile } from '@ptt/backends';
import { baseLanguage, languageName, protectTokens, restoreTokens } from '@ptt/core';
import type { ChatMessage } from '@ptt/core';
import type { ProviderRegistry } from './providers.js';

export interface Translator {
  translate(texts: string[], locale: string): Promise<string[]>;
  isReady?(): boolean;
}

export class MutableTranslator implements Translator {
  inner: Translator | null = null;

  isReady(): boolean {
    return this.inner !== null;
  }

  async translate(texts: string[], locale: string): Promise<string[]> {
    return this.inner ? this.inner.translate(texts, locale) : texts;
  }
}

export interface TranslationConfig {
  providerId: string;
  model: string;
}

export const TRANSLATION_CACHE_VERSION = 7;

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

function readCache(stored: { version?: number; entries?: Record<string, unknown> } | null): {
  entries: Record<string, string>;
  migrated: boolean;
} {
  const entries: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored?.entries ?? {})) {
    if (typeof value === 'string' && value.trim()) entries[key] = value;
  }
  return {
    entries,
    migrated: Boolean(stored && stored.version !== TRANSLATION_CACHE_VERSION),
  };
}

function cacheKey(locale: string): string {
  return locale.toLowerCase().replace(/[^a-z0-9-]/g, '_');
}

function splitEnv(text: string): { clean: string; env: string } {
  const env = [...text.matchAll(/\s*\((env:[^)]*)\)/gi)]
    .map((match) => `(${match[1]})`)
    .join(' ');
  const clean = text
    .replace(/\s*\(env:[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { clean, env };
}

function cachePath(root: string, locale: string): string {
  return join(root, '.ptt', 'translations', `${cacheKey(locale)}.json`);
}

function parseArray(content: string): string[] | null {
  const start = content.indexOf('[');
  const end = content.lastIndexOf(']');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(content.slice(start, end + 1)) as unknown;
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) return null;
    return value;
  } catch {
    return null;
  }
}

export class ProviderTranslator implements Translator {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly config: TranslationConfig,
  ) {}

  async translate(texts: string[], locale: string): Promise<string[]> {
    const provider = this.registry.get(this.config.providerId);
    if (!provider) throw new Error(`unknown translation provider: ${this.config.providerId}`);

    const result: string[] = [];
    for (const chunk of chunkTexts(texts)) {
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            `You are a translation engine. Translate every item of the JSON array into ${languageName(locale)}. ` +
            'Keep placeholders like \uE0000\uE001 unchanged. Keep flags, code spans and model names unchanged. ' +
            'Reply with only a JSON array of strings, same length and order.',
        },
        { role: 'user', content: JSON.stringify(chunk) },
      ];

      let content = '';
      for await (const event of provider.chat({
        model: this.config.model,
        messages,
        temperature: 0,
        maxTokens: 1024,
        signal: AbortSignal.timeout(60_000),
      })) {
        if (event.type === 'content') content += event.delta;
      }

      const parsed = parseArray(content);
      if (!parsed || parsed.length !== chunk.length) {
        throw new Error('translation provider returned an invalid response');
      }
      result.push(...parsed);
    }
    return result;
  }
}

function chunkTexts(texts: string[], limit = 4000): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let size = 0;

  for (const text of texts) {
    if (current.length > 0 && size + text.length > limit) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(text);
    size += text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export class TranslationService {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly root: string,
    private readonly translator: Translator | null,
  ) {}

  async coverage(
    texts: string[],
    locale: string,
  ): Promise<{ translated: number; total: number }> {
    if (baseLanguage(locale) === 'en' || texts.length === 0) {
      return { translated: texts.length, total: texts.length };
    }
    const stored = await readJsonFile<{ version?: number; entries?: Record<string, unknown> }>(
      cachePath(this.root, locale),
    );
    const { entries: cache } = readCache(stored);
    const translated = texts
      .map((text) => splitEnv(text).clean)
      .map(hash)
      .filter((key) => cache[key] !== undefined).length;
    return { translated, total: texts.length };
  }

  async translate(texts: string[], locale: string): Promise<string[]> {
    if (!this.translator || texts.length === 0 || baseLanguage(locale) === 'en') return texts;
    const ready = !this.translator.isReady || this.translator.isReady();
    return this.withLock(cacheKey(locale), () => this.run(texts, locale, ready));
  }

  private async run(texts: string[], locale: string, ready: boolean): Promise<string[]> {
    const file = cachePath(this.root, locale);
    const stored = await readJsonFile<{ version?: number; entries?: Record<string, unknown> }>(file);
    const { entries: cache, migrated } = readCache(stored);
    const split = texts.map(splitEnv);
    const sources = split.map((entry) => entry.clean);
    const keys = sources.map(hash);

    const pending = new Map<string, { masked: string; tokens: string[] }>();
    sources.forEach((text, index) => {
      if (cache[keys[index]] === undefined && !pending.has(keys[index])) {
        pending.set(keys[index], protectTokens(text));
      }
    });

    // A cache from an older version is kept in place: its entries are keyed by
    // source text, so they stay usable and are rewritten with the new version.
    let changed = migrated && Object.keys(cache).length > 0;

    if (ready && pending.size > 0) {
      const entries = [...pending.entries()];
      try {
        const translated = await this.translator!.translate(
          entries.map(([, value]) => value.masked),
          locale,
        );
        entries.forEach(([key, value], index) => {
          const output = translated[index] ?? '';
          if (!output.trim()) return;
          const restored = restoreTokens(output, value.tokens);
          if (restored === null) return;
          const source = sources[keys.indexOf(key)] ?? '';
          // Never persist an English fallback (or any unchanged text) in the
          // target-locale cache: it would stay frozen even after "Translate".
          if (restored.trim() === source.trim()) return;
          cache[key] = restored;
          changed = true;
        });
      } catch {
        if (changed) {
          await writeJsonFile(file, { version: TRANSLATION_CACHE_VERSION, entries: cache });
        }
        return texts;
      }
    }

    if (changed) {
      await writeJsonFile(file, { version: TRANSLATION_CACHE_VERSION, entries: cache });
    }

    return texts.map((text, index) => {
      const translated = cache[keys[index]];
      if (!translated) return text;
      const env = split[index].env;
      return env ? `${translated} ${env}` : translated;
    });
  }

  private async withLock<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const next = previous.then(run, run);
    const tracked = next.catch(() => undefined);
    this.locks.set(key, tracked);
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === tracked) this.locks.delete(key);
    }
  }
}
