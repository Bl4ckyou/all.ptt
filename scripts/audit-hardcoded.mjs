import { fileURLToPath } from 'node:url';
import { collectHardcoded } from './hardcoded.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = new Set(process.argv.slice(2));
const json = args.has('--json');
const strict = args.has('--strict');
const only = [...args]
  .find((arg) => arg.startsWith('--only='))
  ?.slice('--only='.length)
  .split(',')
  .filter(Boolean);

const { findings, summary } = await collectHardcoded(root);
const visible = only ? findings.filter((entry) => only.includes(entry.kind)) : findings;

if (json) {
  console.log(JSON.stringify({ summary, findings: visible }, null, 2));
  process.exit(0);
}

const titles = {
  flag: 'Backend flags',
  backend: 'Backend names',
  binary: 'Binary names',
  repository: 'Repositories',
  'model-file': 'Model files',
  url: 'URLs',
  fallback: 'Fallback markers',
  'comment-mention': 'Comment mentions',
  'comment-marker': 'Comment markers',
  'comment-length': 'Long comments',
};

console.log('Hardcoded backend knowledge');
console.log(
  `${summary.total} reference(s): ${summary.flags} flag(s) ` +
    `(${summary.codeOnlyFlags} code-only, ${summary.allowedFlags} allowed), ${summary.violations} violation(s), ` +
    `${summary.backends} backend name(s), ${summary.binaries} binary name(s), ` +
    `${summary.repositories} repository(ies), ${summary.modelFiles} model file(s), ` +
    `${summary.urls} URL(s), ${summary.fallbacks} fallback marker(s), ` +
    `${summary.commentMentions} comment mention(s), ${summary.commentMarkers} TODO/FIXME, ` +
    `${summary.longComments} long comment(s).`,
);

for (const kind of [
  'flag',
  'backend',
  'binary',
  'repository',
  'model-file',
  'url',
  'fallback',
  'comment-mention',
  'comment-marker',
  'comment-length',
]) {
  const entries = visible.filter((entry) => entry.kind === kind);
  if (entries.length === 0) continue;
  console.log(`\n${titles[kind]} (${entries.length})`);
  for (const entry of entries) {
    const location = `${entry.file}:${entry.line}`;
    const context = entry.context ? ` · ${entry.context}` : '';
    const status =
      entry.kind === 'fallback'
        ? 'marker'
        : entry.kind.startsWith('comment-')
          ? 'comment'
          : entry.allowed
            ? 'allowed'
            : entry.status;
    console.log(`  ${location.padEnd(58)} ${entry.value.padEnd(32)} ${status}${context}`);
  }
}

console.log(
  '\n"data" = already described in backends.json; "code-only" = only lives in TypeScript; ' +
    '"allowed" = structural flag listed in scripts/hardcoded-policy.json; ' +
    '"external" = documentation link.',
);
