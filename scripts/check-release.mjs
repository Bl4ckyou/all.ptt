// Fails when the release tag and package.json disagree, so a pushed tag
// cannot publish binaries labelled with a different version.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const packageJson = JSON.parse(await readFile(`${root}package.json`, 'utf8'));
const tag = process.argv[2] ?? '';
const expected = `v${packageJson.version}`;

if (tag !== expected) {
  console.error(`Release tag ${tag || '(missing)'} does not match package.json ${packageJson.version}.`);
  console.error(`Expected tag: ${expected}`);
  process.exit(1);
}

console.log(`Release ${tag} matches package.json.`);
