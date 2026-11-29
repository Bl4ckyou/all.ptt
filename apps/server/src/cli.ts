export type CliAction = { kind: 'serve' } | { kind: 'print'; text: string };

const usage = (version: string): string => `all.ptt ${version}

Usage: all.ptt [options]

Options:
  -h, --help     Show this help.
  -v, --version  Print the version.

Environment:
  PTT_HOST, PTT_PORT, PTT_CONFIG, PTT_BACKEND_ROOT, PTT_MODEL_DIRS
  PTT_TRANSLATION_PROVIDER, PTT_TRANSLATION_MODEL`;

export function parseCli(args: readonly string[], version: string): CliAction {
  const flags = new Set(args);
  if (flags.has('--version') || flags.has('-v')) {
    return { kind: 'print', text: `all.ptt ${version}` };
  }
  if (flags.has('--help') || flags.has('-h')) {
    return { kind: 'print', text: usage(version) };
  }
  return { kind: 'serve' };
}
