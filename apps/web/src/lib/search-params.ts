import { safeNext } from './routes';

/** What a Next page receives as `searchParams` once awaited. */
export type SearchParams = Record<string, string | string[] | undefined>;

export function param(params: SearchParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

/** The post-login destination from `?next=`, limited to same-origin paths. */
export function nextParam(params: SearchParams): string {
  return safeNext(param(params, 'next'));
}

/** Appends `?next=` to an auth page link only when it is not the default. */
export function withNext(path: string, next: string): string {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`;
}
