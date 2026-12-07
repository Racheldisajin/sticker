import { describe, expect, it } from 'vitest';
import { extractLineProductId, pickLocalizedText } from '../lineSticker';

describe('lineSticker helpers', () => {
  it('extracts LINE product IDs from store, share, CDN URLs, and plain numbers', () => {
    expect(extractLineProductId('https://store.line.me/stickershop/product/5479/en')).toBe('5479');
    expect(extractLineProductId('https://store.line.me/stickershop/product/9775/id?from=sticker')).toBe('9775');
    expect(extractLineProductId('https://line.me/S/sticker/25285/?lang=id')).toBe('25285');
    expect(
      extractLineProductId(
        'https://stickershop.line-scdn.net/stickershop/v1/product/123456/android/productInfo.meta',
      ),
    ).toBe('123456');
    expect(extractLineProductId('5479')).toBe('5479');
    expect(extractLineProductId('https://example.com/not-line')).toBeNull();
  });

  it('picks Indonesian or English localized metadata text cleanly', () => {
    expect(pickLocalizedText({ ja: '日本語', en: 'Snoopy', id: 'Snoopy ID' }, 'Fallback')).toBe(
      'Snoopy ID',
    );
    expect(pickLocalizedText({ ja: '日本語', en: 'Snoopy' }, 'Fallback')).toBe('Snoopy');
    expect(pickLocalizedText({ th: 'ไทย' }, 'Fallback')).toBe('ไทย');
    expect(pickLocalizedText({}, 'Fallback')).toBe('Fallback');
  });
});
