import { expect, it } from 'vitest';
import { tokenAad } from './token-aad';

it('keeps the exact format that stored tokens were encrypted with', () => {
  expect(tokenAad('t1', 'c1', 'access_token')).toBe('tenant:t1|connection:c1|access_token');
  expect(tokenAad('t1', 'c1', 'refresh_token')).toBe('tenant:t1|connection:c1|refresh_token');
});
