import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from '@/brand';

describe('brand', () => {
  it('exposes a non-empty product name', () => {
    expect(PRODUCT_NAME.trim().length).toBeGreaterThan(0);
  });

  it('runs in a real browser with layout', () => {
    const box = document.createElement('div');
    box.style.cssText = 'width: 120px; height: 40px;';
    document.body.append(box);
    expect(box.getBoundingClientRect().width).toBe(120);
    box.remove();
  });
});
