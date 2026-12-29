import { timingSafeEqual } from 'node:crypto';

/** Compares two signatures without revealing, through timing, how much of them matched. */
export function safeEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // Length check first: timingSafeEqual throws on unequal lengths.
  return a.length === b.length && timingSafeEqual(a, b);
}
