import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@fluent/syntax';

const localesDir = fileURLToPath(new URL('../packages/i18n/locales/', import.meta.url));
const webDir = fileURLToPath(new URL('../apps/web/src/', import.meta.url));
const REFERENCE = 'en';

function collectKeys(source) {
  const resource = parse(source);
  const keys = new Set();

  for (const entry of resource.body) {
    if (entry.type !== 'Message') continue;
    keys.add(entry.id.name);
    for (const attribute of entry.attributes ?? []) {
      keys.add(`${entry.id.name}.${attribute.id.name}`);
    }
  }
  return keys;
}

function diff(reference, candidate) {
  return [...reference].filter((key) => !candidate.has(key)).sort();
}

const files = (await readdir(localesDir)).filter((file) => file.endsWith('.ftl'));
const catalogs = new Map();

for (const file of files) {
  const locale = file.slice(0, -4);
  catalogs.set(locale, collectKeys(await readFile(join(localesDir, file), 'utf8')));
}

if (!catalogs.has(REFERENCE)) {
  console.error(`missing reference locale: ${REFERENCE}.ftl`);
  process.exit(1);
}

const referenceKeys = catalogs.get(REFERENCE);
let failures = 0;

for (const [locale, keys] of catalogs) {
  if (locale === REFERENCE) continue;

  const missing = diff(referenceKeys, keys);
  const extra = diff(keys, referenceKeys);

  if (missing.length > 0) {
    failures++;
    console.error(`${locale}: missing ${missing.length} key(s): ${missing.join(', ')}`);
  }
  if (extra.length > 0) {
    failures++;
    console.error(`${locale}: unknown ${extra.length} key(s): ${extra.join(', ')}`);
  }
}

if (failures > 0) {
  console.error(`\ni18n check failed for ${failures} issue group(s).`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Source check: user-facing copy must go through t(), never a raw literal.
// ---------------------------------------------------------------------------

const LETTER = /[A-Za-zÀ-ÖØ-öø-ÿ\u3040-\u30ff\u4e00-\u9fff]/;

function looksTechnical(value) {
  if (/^--?[a-z0-9]/.test(value)) return true; // CLI flags
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(value)) return true; // kebab ids
  return /[./:@+~%$={}\[\]<>|\\]/.test(value); // paths, URLs, ids
}

function isUiCopy(value) {
  const trimmed = value.trim();
  if (!trimmed || !LETTER.test(trimmed)) return false;
  // Several words (or a sentence) is copy; a single technical token is not.
  if (/\s/.test(trimmed)) return true;
  return !looksTechnical(trimmed);
}

const LITERAL_PATTERNS = [
  /\btext\s*:\s*'([^'\n]*)'/g,
  /\btext\s*:\s*"([^"\n]*)"/g,
  /\btext\s*:\s*`([^`$\n]*)`/g,
  /\btextContent\s*=\s*'([^'\n]*)'/g,
  /\btextContent\s*=\s*"([^"\n]*)"/g,
  /\bplaceholder\s*:\s*'([^'\n]*)'/g,
  /\bplaceholder\s*:\s*"([^"\n]*)"/g,
  /'aria-label'\s*:\s*'([^'\n]*)'/g,
  /'aria-label'\s*:\s*"([^"\n]*)"/g,
  /\btitle\s*:\s*'([^'\n]*)'/g,
  /\btitle\s*:\s*"([^"\n]*)"/g,
];

const KEY_PATTERNS = [
  /\bt\(\s*'([^'\n$]+)'/g,
  /\bt\(\s*"([^"\n$]+)"/g,
  /\bt\(\s*`([^`$\n]+)`/g,
];

async function sourceFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'generated' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(full)));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) files.push(full);
  }
  return files;
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

const sourceProblems = [];

for (const file of await sourceFiles(webDir)) {
  const source = await readFile(file, 'utf8');
  const label = file.slice(file.indexOf('apps/web/src/') + 'apps/web/src/'.length);

  for (const pattern of LITERAL_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      if (!isUiCopy(match[1])) continue;
      sourceProblems.push(
        `${label}:${lineOf(source, match.index)}: untranslated UI text ${JSON.stringify(match[1])} (use t())`,
      );
    }
  }

  for (const pattern of KEY_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      if (referenceKeys.has(match[1])) continue;
      sourceProblems.push(
        `${label}:${lineOf(source, match.index)}: unknown i18n key ${JSON.stringify(match[1])}`,
      );
    }
  }
}

if (sourceProblems.length > 0) {
  for (const problem of sourceProblems) console.error(problem);
  console.error(
    `\ni18n source check failed for ${sourceProblems.length} issue(s): every UI string must come from a locale file.`,
  );
  process.exit(1);
}

// Libraries must not invent user-facing copy either (e.g. "unknown size").
// They return machine values; the UI translates them.
const PACKAGE_DIRS = [
  'packages/core/src/',
  'packages/backends/src/',
  'packages/providers/src/',
  'packages/i18n/src/',
];
const COPY_RETURNS = [
  /\breturn\s+'([^'\n]*\s[^'\n]*)'/g,
  /\breturn\s+"([^"\n]*\s[^"\n]*)"/g,
  /\?\?\s+'([^'\n]*\s[^'\n]*)'/g,
  /\?\?\s+"([^"\n]*\s[^"\n]*)"/g,
];

const packageProblems = [];

for (const directory of PACKAGE_DIRS) {
  const base = fileURLToPath(new URL(`../${directory}`, import.meta.url));
  for (const file of await sourceFiles(base)) {
    const source = await readFile(file, 'utf8');
    const label = directory + file.slice(base.length);
    for (const pattern of COPY_RETURNS) {
      for (const match of source.matchAll(pattern)) {
        if (!LETTER.test(match[1])) continue;
        // SI unit suffixes (GB, MB, …) are language-neutral formatting, not copy.
        if (/^[\d.,]+\s*(B|KB|MB|GB|TB|KiB|MiB|GiB)$/i.test(match[1])) continue;
        packageProblems.push(
          `${label}:${lineOf(source, match.index)}: library returns UI copy ${JSON.stringify(match[1])} (return data, translate in the UI)`,
        );
      }
    }
  }
}

if (packageProblems.length > 0) {
  for (const problem of packageProblems) console.error(problem);
  console.error(
    `\ni18n source check failed for ${packageProblems.length} issue(s): libraries must not embed user-facing text.`,
  );
  process.exit(1);
}

console.log(
  `i18n check passed: ${catalogs.size} locales, ${referenceKeys.size} keys, no raw UI text.`,
);
