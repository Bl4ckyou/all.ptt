export type CliAction =
  | { kind: 'serve'; open: boolean }
  | { kind: 'print'; text: string }
  | { kind: 'update' }
  | { kind: 'check-update' }
  | { kind: 'restart'; pid: number; args: string[] };

const usage = (version: string): string => `all.ptt ${version}

Usage: all.ptt [options]

Options:
  -h, --help      Show this help.
  -v, --version   Print the version.
  --open          Open the web UI in the default browser.
  --check-update  Check GitHub for a newer release.
  --update        Download, verify and install the latest release.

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

  const restart = args.indexOf('--restart-after');
  if (restart >= 0) {
    const pid = Number.parseInt(args[restart + 1] ?? '', 10);
    return Number.isInteger(pid) && pid > 0
      ? { kind: 'restart', pid, args: args.slice(restart + 2) }
      : { kind: 'serve', open: flags.has('--open') };
  }

  if (flags.has('--check-update')) return { kind: 'check-update' };
  if (flags.has('--update')) return { kind: 'update' };
  return { kind: 'serve', open: flags.has('--open') };
}
