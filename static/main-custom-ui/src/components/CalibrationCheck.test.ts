import { describe, expect, it } from 'vitest';
import { pText } from './CalibrationCheck';

describe('p-value text (finding F3)', () => {
  it('writes tiny values as an inequality and others as an equality', () => {
    expect(pText(0.00002)).toBe('p < 0.001');
    expect(pText(0.0009999)).toBe('p < 0.001');
    expect(pText(0.001)).toBe('p = 0.001');
    expect(pText(0.30749)).toBe('p = 0.307');
    expect(pText(1)).toBe('p = 1.000');
  });
});
