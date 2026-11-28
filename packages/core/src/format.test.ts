import { describe, expect, it } from 'vitest';
import { formatBytes } from './format.js';

describe('formatBytes', () => {
  it('formats gigabytes and megabytes', () => {
    expect(formatBytes(10 * 1024 ** 3)).toBe('10.0 GB');
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 MB');
  });

  it('returns no copy for a missing size', () => {
    // Formatting helpers must not embed UI text: the caller translates it.
    expect(formatBytes(undefined)).toBe('');
    expect(formatBytes(0)).toBe('0 MB');
  });
});
