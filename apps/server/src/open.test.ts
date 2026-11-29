import { describe, expect, it } from 'vitest';
import { browserCommand } from './open.js';

describe('browserCommand', () => {
  it('uses the native opener', () => {
    expect(browserCommand('darwin', 'http://127.0.0.1:4750')).toEqual({
      command: 'open',
      args: ['http://127.0.0.1:4750'],
    });
    expect(browserCommand('linux', 'http://127.0.0.1:4750')).toEqual({
      command: 'xdg-open',
      args: ['http://127.0.0.1:4750'],
    });
    expect(browserCommand('win32', 'http://127.0.0.1:4750')).toEqual({
      command: 'cmd',
      args: ['/c', 'start', '', 'http://127.0.0.1:4750'],
    });
  });
});
