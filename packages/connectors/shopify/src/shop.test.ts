import { describe, expect, it } from 'vitest';
import { assertShop, normalizeShop } from './shop';

describe('normalizeShop', () => {
  it.each(['my-shop', 'My-Shop.myshopify.com', ' https://my-shop.myshopify.com/ '])(
    'accepts %j',
    (input) => expect(normalizeShop(input)).toBe('my-shop.myshopify.com'),
  );

  it.each([
    '',
    '-shop',
    'evil.com',
    'x.myshopify.com.evil.com',
    'evil.com/x.myshopify.com',
    'evil.com#.myshopify.com',
    'user@evil.com',
    'evil.com?.myshopify.com',
    'x.myshopify.com:8080',
    'x.myshopify.com/admin',
    'http://x.myshopify.com',
    'a.b.myshopify.com',
    'x.myshopify.com\nevil.com',
    'shöp.myshopify.com',
  ])('refuses %j', (input) => expect(normalizeShop(input)).toBeNull());

  it('assertShop only passes a normalised domain', () => {
    expect(assertShop('my-shop.myshopify.com')).toBe('my-shop.myshopify.com');
    for (const bad of [undefined, 'my-shop', 'evil.com', 'My-Shop.myshopify.com']) {
      expect(() => assertShop(bad)).toThrow(/myshopify/);
    }
  });
});
