import { describe, expect, it } from 'vitest';
import { parseCli } from './cli.js';

describe('parseCli', () => {
  it('prints the version', () => {
    expect(parseCli(['--version'], '1.2.3')).toEqual({ kind: 'print', text: 'all.ptt 1.2.3' });
    expect(parseCli(['-v'], '1.2.3')).toEqual({ kind: 'print', text: 'all.ptt 1.2.3' });
  });

  it('prints usage with the version and environment variables', () => {
    const action = parseCli(['--help'], '1.2.3');
    expect(action.kind).toBe('print');
    if (action.kind !== 'print') return;
    expect(action.text).toContain('all.ptt 1.2.3');
    expect(action.text).toContain('PTT_BACKEND_ROOT');
    expect(action.text).toContain('--update');
  });

  it('serves when no known flag is present', () => {
    expect(parseCli([], '1.2.3')).toEqual({ kind: 'serve', open: false });
    expect(parseCli(['--unknown'], '1.2.3')).toEqual({ kind: 'serve', open: false });
    expect(parseCli(['--open'], '1.2.3')).toEqual({ kind: 'serve', open: true });
  });

  it('parses update commands', () => {
    expect(parseCli(['--check-update'], '1.2.3')).toEqual({ kind: 'check-update' });
    expect(parseCli(['--update'], '1.2.3')).toEqual({ kind: 'update' });
  });

  it('parses the restart helper command', () => {
    expect(parseCli(['--restart-after', '42', '--port', '8080'], '1.2.3')).toEqual({
      kind: 'restart',
      pid: 42,
      args: ['--port', '8080'],
    });
  });
});
