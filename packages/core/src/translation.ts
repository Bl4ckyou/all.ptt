const PLACEHOLDER = /[\uE000](\d+)[\uE001]/g;

// Technical fragments that must never be translated. The rules are structural
// (code spans, URLs, flags, list keys, placeholders, quant names), never a
// list of specific words.
const TOKEN_PATTERNS: RegExp[] = [
  /`[^`]+`/g,
  /https?:\/\/[^\s<>"']+/g,
  /--[a-zA-Z0-9][a-zA-Z0-9-]*/g,
  /(?<=^|[\s(])-\s+[a-zA-Z0-9][\w.-]*/g,
  /(?<=^|[\s(])-[a-zA-Z0-9][\w.-]*/g,
  /["'][A-Za-z0-9][A-Za-z0-9._+-]{0,23}["']/g,
  /<[A-Za-z0-9_|.,:/+-]+>/g,
  /\[[^\]\n]{1,40}\]/g,
  /\{[a-zA-Z0-9_-]+\}/g,
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g,
  /\b(?:F16|F32|BF16|FP8|NVFP4)\b/g,
];

const COMBINED = new RegExp(
  TOKEN_PATTERNS.map((pattern, index) => `(?<t${index}>${pattern.source})`).join('|'),
  'g',
);

const TOKEN_KINDS: TextSegmentKind[] = [
  'code',
  'url',
  'technical',
  'technical',
  'technical',
  'value',
  'technical',
  'technical',
  'technical',
  'technical',
  'technical',
];

export type TextSegmentKind = 'text' | 'code' | 'url' | 'value' | 'technical';

export interface TextSegment {
  kind: TextSegmentKind;
  text: string;
}

export interface ProtectedText {
  masked: string;
  tokens: string[];
}

/** Split text into prose and technical fragments, using the same rules as MT. */
export function segmentText(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;

  for (const match of text.matchAll(COMBINED)) {
    const index = match.index ?? 0;
    if (index > last) segments.push({ kind: 'text', text: text.slice(last, index) });

    const group = TOKEN_PATTERNS.findIndex(
      (_pattern, groupIndex) => match.groups?.[`t${groupIndex}`] !== undefined,
    );
    segments.push({ kind: TOKEN_KINDS[group] ?? 'technical', text: match[0] });
    last = index + match[0].length;
  }

  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

export function protectTokens(text: string): ProtectedText {
  const tokens: string[] = [];
  let masked = '';

  for (const segment of segmentText(text)) {
    if (segment.kind === 'text') {
      masked += segment.text;
      continue;
    }
    const index = tokens.push(segment.text) - 1;
    masked += `\uE000${index}\uE001`;
  }

  return { masked, tokens };
}

export function restoreTokens(masked: string, tokens: string[]): string | null {
  const present = new Set([...masked.matchAll(PLACEHOLDER)].map((match) => Number(match[1])));
  for (let index = 0; index < tokens.length; index += 1) {
    if (!present.has(index)) return null;
  }

  return masked.replace(PLACEHOLDER, (_match, raw: string) => tokens[Number(raw)] ?? '');
}

export function isTranslationModel(
  tags: readonly string[] | undefined,
  chatTemplate?: string | null,
): boolean {
  if (/target_lang/.test(chatTemplate ?? '')) return true;
  return (tags ?? []).some((tag) => /translat/i.test(tag));
}

export function baseLanguage(locale: string): string {
  return locale.toLowerCase().split(/[-_]/)[0];
}

export function languageName(locale: string): string {
  const base = baseLanguage(locale);
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(base) ?? locale;
  } catch {
    return locale;
  }
}
