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
  });

  it('serves when no known flag is present', () => {
    expect(parseCli([], '1.2.3')).toEqual({ kind: 'serve' });
    expect(parseCli(['--unknown'], '1.2.3')).toEqual({ kind: 'serve' });
  });
});
