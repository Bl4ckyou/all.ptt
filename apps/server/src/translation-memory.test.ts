import { describe, expect, it } from 'vitest';
import { parseVmStat } from './translation-backend.js';

const SAMPLE = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                              1024.
Pages active:                          500000.
Pages inactive:                        200000.
Pages speculative:                      30000.
Pages throttled:                            0.
Pages wired down:                       80000.
Pages purgeable:                        12000.
`;

describe('parseVmStat', () => {
  it('sums free, inactive and speculative pages', () => {
    expect(parseVmStat(SAMPLE)).toBe((1024 + 200000 + 30000) * 16384);
  });

  it('accepts comma separators', () => {
    expect(parseVmStat(SAMPLE.replace('200000', '1,200,000'))).toBe(
      (1024 + 1200000 + 30000) * 16384,
    );
  });

  it('returns null when the page size is missing', () => {
    expect(parseVmStat('Pages free: 12.')).toBeNull();
  });
});
