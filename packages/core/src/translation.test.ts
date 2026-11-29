import { describe, expect, it } from 'vitest';
import {
  baseLanguage,
  isTranslationModel,
  languageName,
  protectTokens,
  restoreTokens,
  segmentText,
} from './translation.js';

function roundTrip(text: string): string | null {
  const { masked, tokens } = protectTokens(text);
  return restoreTokens(masked, tokens);
}

describe('protectTokens', () => {
  it('protects flags, placeholders and quant names', () => {
    const { masked, tokens } = protectTokens(
      'Set --context-size with Q4_K_M and {cpu}; see `--flash-attn`.',
    );
    expect(masked).not.toContain('--context-size');
    expect(masked).not.toContain('Q4_K_M');
    expect(masked).not.toContain('{cpu}');
    expect(masked).not.toContain('--flash-attn');
    expect([...tokens].sort()).toEqual(
      ['`--flash-attn`', '--context-size', '{cpu}', 'Q4_K_M'].sort(),
    );
  });

  it('protects technical names introduced by a dash', () => {
    const { tokens } = protectTokens(
      'NUMA --numa: - distribute: spread over nodes - isolate: one node - numactl: use its CPU map',
    );
    expect(tokens).toContain('--numa');
    expect(tokens).toContain('- distribute');
    expect(tokens).toContain('- isolate');
    expect(tokens).toContain('- numactl');
  });

  it('does not treat ordinary hyphenated words as list keys', () => {
    const { tokens } = protectTokens('A state-of-the-art memory-mapped model.');
    expect(tokens).toEqual([]);
  });

  it('protects angle metavars and bracketed defaults', () => {
    const text = 'Use --spec-type <type> (default: 0) [default: 0] and --threads <N>.';
    const { masked, tokens } = protectTokens(text);
    expect(tokens).toContain('<type>');
    expect(tokens).toContain('<N>');
    expect(tokens).toContain('[default: 0]');
    expect(masked).not.toContain('<type>');
    expect(restoreTokens(masked, tokens)).toBe(text);
  });

  it('splits a flag followed by a closing parenthesis exactly once', () => {
    const segments = segmentText('same as --threads)');
    expect(segments.map((segment) => [segment.kind, segment.text])).toEqual([
      ['text', 'same as '],
      ['technical', '--threads'],
      ['text', ')'],
    ]);
    expect(roundTrip('same as --threads)')).toBe('same as --threads)');
  });

  it('segments quoted enum values and keeps them intact', () => {
    const segments = segmentText("levels: 'default', 'low' or \"high\".");
    expect(segments.filter((segment) => segment.kind === 'value').map((segment) => segment.text)).toEqual([
      "'default'",
      "'low'",
      '"high"',
    ]);
    const { tokens } = protectTokens("levels: 'default', 'low' or \"high\".");
    expect(tokens).toEqual(["'default'", "'low'", '"high"']);
  });

  it('protects urls and plain float types', () => {
    const { tokens } = protectTokens('Use f16 or BF16 from https://example.test/model');
    expect([...tokens].sort()).toEqual(['BF16', 'https://example.test/model'].sort());
  });

  it('segments prose from technical fragments', () => {
    const segments = segmentText('Use --threads and - distribute, see https://example.test `cmd`.');
    expect(segments.map((segment) => [segment.kind, segment.text])).toEqual([
      ['text', 'Use '],
      ['technical', '--threads'],
      ['text', ' and '],
      ['technical', '- distribute'],
      ['text', ', see '],
      ['url', 'https://example.test'],
      ['text', ' '],
      ['code', '`cmd`'],
      ['text', '.'],
    ]);
  });

  it('round-trips the original text', () => {
    const text = 'Use --threads 8 with Q4_K_M and {cpu} on `llama.cpp`.';
    expect(roundTrip(text)).toBe(text);
  });
});

describe('restoreTokens', () => {
  it('returns null when the model dropped a placeholder', () => {
    const { tokens } = protectTokens('Use --threads 8');
    expect(restoreTokens('Utiliser', tokens)).toBeNull();
  });

  it('returns null for an unknown placeholder', () => {
    expect(restoreTokens('Utiliser \uE0005\uE001', ['--threads'])).toBeNull();
  });
});

describe('isTranslationModel', () => {
  it('detects translation capability from GGUF tags', () => {
    expect(isTranslationModel(['translation'])).toBe(true);
    expect(isTranslationModel(['Multilingual', 'Translation'])).toBe(true);
  });

  it('detects translation capability from the chat template', () => {
    expect(isTranslationModel([], '{% if target_lang %}x{% endif %}')).toBe(true);
  });

  it('ignores unrelated models', () => {
    expect(isTranslationModel(['chat'], '{{ messages }}')).toBe(false);
    expect(isTranslationModel(undefined)).toBe(false);
  });
});

describe('locales', () => {
  it('normalizes locale variants', () => {
    expect(baseLanguage('zh-CN')).toBe('zh');
    expect(baseLanguage('pt_BR')).toBe('pt');
  });

  it('resolves a human language name', () => {
    expect(languageName('fr')).toBe('French');
    expect(languageName('zh-CN')).toBe('Chinese');
  });
});
