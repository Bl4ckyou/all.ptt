import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

const MODULE_PATTERN = /\.(?:[cm]?[jt]sx?)$/;
const TEST_PATTERN = /\.(?:ui\.)?test\.[cm]?[jt]sx?$/;
const IGNORED = new Set(['node_modules', 'dist', 'generated', 'public', '.git', '.ptt', '.backends', '.sea']);

async function collect(directory, files) {
  let entries = [];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORED.has(entry.name)) continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) await collect(full, files);
    else if (MODULE_PATTERN.test(entry.name) && !TEST_PATTERN.test(entry.name)) files.push(full);
  }
}

function backendScope(file, root) {
  const path = relative(root, file).split(sep).join('/');
  return (
    path.startsWith('packages/backends/src/') ||
    path === 'apps/server/src/translation-backend.ts' ||
    path === 'apps/server/src/routes/backends.ts'
  );
}

function contextName(node, sourceFile) {
  let current = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if (ts.isMethodDeclaration(current) && current.name) return current.name.getText(sourceFile);
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) return current.name.text;
    if (ts.isPropertyAssignment(current) && current.name) return current.name.getText(sourceFile);
    current = current.parent;
  }
  return '';
}

function insideModuleSpecifier(node) {
  let current = node.parent;
  while (current) {
    if (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) return true;
    if (ts.isExternalModuleReference(current)) return true;
    if (current.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (ts.isFunctionLike(current)) return false;
    current = current.parent;
  }
  return false;
}

function dataLayers(manifest) {
  const backends = manifest.backends ?? {};
  const flags = new Set();
  const names = new Set();
  const repos = new Set();
  const binaries = new Set();

  const visit = (value) => {
    if (typeof value === 'string') {
      if (/^--[a-z0-9][a-z0-9-]*$/.test(value)) flags.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value && typeof value === 'object') {
      for (const entry of Object.values(value)) visit(entry);
    }
  };

  const defaults = manifest.defaults ?? {};
  if (typeof defaults.customBinary === 'string') binaries.add(defaults.customBinary);
  for (const name of defaults.quantizeBinaries ?? []) binaries.add(name);

  for (const [id, backend] of Object.entries(backends)) {
    names.add(id);
    if (typeof backend === 'object' && backend) {
      if (backend.label) names.add(backend.label);
      if (backend.shortLabel) names.add(backend.shortLabel);
      if (backend.repo) repos.add(backend.repo);
      for (const name of backend.binaries ?? []) binaries.add(name);
      visit(backend);
    }
  }
  visit(manifest.settings ?? {});

  return { flags, names, repos, binaries };
}

/**
 * Inventory backend-specific knowledge that lives in TypeScript instead of
 * the data layer. This is a report, not a pass/fail check: it shows what is
 * hardcoded and whether backends.json already describes it.
 */
export async function collectHardcoded(root) {
  const manifest = JSON.parse(await readFile(join(root, 'backends.json'), 'utf8'));
  const data = dataLayers(manifest);
  const policy = JSON.parse(
    await readFile(join(root, 'scripts/hardcoded-policy.json'), 'utf8'),
  );
  const allowedFlags = policy.flags ?? {};

  const files = [];
  await collect(join(root, 'packages'), files);
  await collect(join(root, 'apps'), files);

  const findings = [];
  const seen = new Set();
  const add = (finding) => {
    const key = `${finding.file}:${finding.line}:${finding.kind}:${finding.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(finding);
  };

  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const sourceFile = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const backendFile = backendScope(file, root);

    const visit = (node) => {
      if (ts.isStringLiteralLike(node) && !insideModuleSpecifier(node)) {
        const value = node.text;
        if (value.length > 0 && value.length <= 120) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          const where = relative(root, file).split(sep).join('/');
          const context = contextName(node, sourceFile);

          if (backendFile && /^--[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(value)) {
            add({
              kind: 'flag',
              value,
              file: where,
              line,
              context,
              status: data.flags.has(value) ? 'data' : 'code-only',
              allowed: Boolean(allowedFlags[value]),
            });
          }
          if (data.names.has(value)) {
            add({ kind: 'backend', value, file: where, line, context, status: 'data' });
          }
          if (data.binaries.has(value)) {
            add({ kind: 'binary', value, file: where, line, context, status: 'data' });
          }
          if (data.repos.has(value)) {
            add({ kind: 'repository', value, file: where, line, context, status: 'data' });
          } else if (
            backendFile &&
            /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/i.test(value) &&
            !/^(application|audio|font|image|model|multipart|text|video)\//.test(value)
          ) {
            add({ kind: 'repository', value, file: where, line, context, status: 'code-only' });
          }
          if (backendFile && value.length > 5 && /\.gguf$/i.test(value)) {
            add({ kind: 'model-file', value, file: where, line, context, status: 'code-only' });
          }
          if (/^https?:\/\//.test(value)) {
            add({ kind: 'url', value, file: where, line, context, status: 'external' });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    const where = relative(root, file).split(sep).join('/');

    // Comments are not executable, but they can still hide stale backend
    // knowledge (a flag, a backend name, a TODO that is no longer true).
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      if (
        token !== ts.SyntaxKind.SingleLineCommentTrivia &&
        token !== ts.SyntaxKind.MultiLineCommentTrivia
      ) {
        continue;
      }
      const comment = scanner.getTokenText();
      const line = sourceFile.getLineAndCharacterOfPosition(scanner.getTokenPos()).line + 1;
      const body = comment
        .replace(/^\/\//, '')
        .replace(/^\/\*|\*\/$/g, '')
        .replace(/^\s*\*\s?/gm, '')
        .trim();

      for (const match of comment.matchAll(/--[a-z0-9][a-z0-9-]*/g)) {
        add({
          kind: 'comment-mention',
          value: match[0],
          file: where,
          line,
          context: body.slice(0, 60),
          status: 'comment',
        });
      }
      for (const name of data.names) {
        if (body.includes(name)) {
          add({
            kind: 'comment-mention',
            value: name,
            file: where,
            line,
            context: body.slice(0, 60),
            status: 'comment',
          });
        }
      }
      for (const name of [...data.binaries, ...data.repos]) {
        if (body.includes(name)) {
          add({
            kind: 'comment-mention',
            value: name,
            file: where,
            line,
            context: body.slice(0, 60),
            status: 'comment',
          });
        }
      }

      const marker = body.match(/\b(TODO|FIXME|HACK|XXX)\b/);
      if (marker) {
        add({
          kind: 'comment-marker',
          value: marker[1],
          file: where,
          line,
          context: body.slice(0, 80),
          status: 'marker',
        });
      }

      const lines = comment.split('\n').length;
      const longest = Math.max(...comment.split('\n').map((entry) => entry.length));
      if (lines > 10 || longest > 140) {
        add({
          kind: 'comment-length',
          value: lines > 10 ? `${lines} lines` : `${longest} chars`,
          file: where,
          line,
          context: body.slice(0, 60),
          status: 'comment',
        });
      }
    }

    text.split('\n').forEach((line, index) => {
      const marker = line.match(/FALLBACK:\s*(.+)$/);
      if (marker) {
        add({
          kind: 'fallback',
          value: marker[1].trim(),
          file: where,
          line: index + 1,
          context: '',
          status: 'marker',
        });
      }
    });
  }

  findings.sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.value.localeCompare(b.value),
  );

  const violations = findings.filter(
    (entry) =>
      entry.kind === 'backend' ||
      entry.kind === 'binary' ||
      entry.kind === 'repository' ||
      entry.kind === 'model-file' ||
      (entry.kind === 'flag' && !entry.allowed),
  );

  const summary = {
    total: findings.length,
    violations: violations.length,
    flags: findings.filter((entry) => entry.kind === 'flag').length,
    codeOnlyFlags: findings.filter(
      (entry) => entry.kind === 'flag' && entry.status === 'code-only' && !entry.allowed,
    ).length,
    allowedFlags: findings.filter((entry) => entry.kind === 'flag' && entry.allowed).length,
    backends: findings.filter((entry) => entry.kind === 'backend').length,
    binaries: findings.filter((entry) => entry.kind === 'binary').length,
    repositories: findings.filter((entry) => entry.kind === 'repository').length,
    modelFiles: findings.filter((entry) => entry.kind === 'model-file').length,
    fallbacks: findings.filter((entry) => entry.kind === 'fallback').length,
    commentMentions: findings.filter((entry) => entry.kind === 'comment-mention').length,
    commentMarkers: findings.filter((entry) => entry.kind === 'comment-marker').length,
    longComments: findings.filter((entry) => entry.kind === 'comment-length').length,
    urls: findings.filter((entry) => entry.kind === 'url').length,
  };

  return { findings, violations, summary };
}
