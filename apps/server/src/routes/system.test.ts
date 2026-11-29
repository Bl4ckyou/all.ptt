import { describe, expect, it } from 'vitest';
import { needsShell } from './system.js';

describe('needsShell', () => {
  it('wraps Windows command shims in a shell', () => {
    expect(needsShell('npm.cmd')).toBe(true);
    expect(needsShell('C:\\Program Files\\nodejs\\npm.CMD')).toBe(true);
    expect(needsShell('build.bat')).toBe(true);
  });

  it('spawns executables directly', () => {
    expect(needsShell('git')).toBe(false);
    expect(needsShell('C:\\Windows\\System32\\git.exe')).toBe(false);
    expect(needsShell('node')).toBe(false);
  });
});
