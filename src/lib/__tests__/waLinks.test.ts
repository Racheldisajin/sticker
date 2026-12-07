import { describe, expect, it } from 'vitest';
import { buildWaMeUrl } from '../waLinks';

describe('waLinks', () => {
  it('normalizes leading 0 Indonesian numbers to 62', () => {
    expect(buildWaMeUrl('0812-3456-7890')).toBe('https://wa.me/6281234567890');
  });

  it('keeps 62 international numbers intact', () => {
    expect(buildWaMeUrl('+62 811 2233 4455')).toBe('https://wa.me/6281122334455');
  });

  it('falls back to generic wa.me when empty or too short', () => {
    expect(buildWaMeUrl('')).toBe('https://wa.me/');
    expect(buildWaMeUrl('123')).toBe('https://wa.me/');
  });
});
