import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import { normalizeForwardedHeaders, resolveClientIp, unmapIpv4 } from './client-ip.mts';

const EDGE = { clientIpHeader: 'cf-connecting-ip' };

function normalized(remote: string | undefined, headers: IncomingHttpHeaders, options = {}) {
  const h = { ...headers };
  normalizeForwardedHeaders(remote, h, options);
  return h;
}

describe('unmapIpv4', () => {
  it('strips the IPv4-mapped prefix', () =>
    expect(unmapIpv4('::ffff:172.18.0.1')).toBe('172.18.0.1'));
  it('keeps real IPv6 and plain IPv4', () => {
    expect(unmapIpv4('2001:db8::1')).toBe('2001:db8::1');
    expect(unmapIpv4('203.0.113.7')).toBe('203.0.113.7');
  });
});

describe('without an edge (dev, direct)', () => {
  it('replaces a client-sent X-Forwarded-For with the peer address', () => {
    const h = normalized('::ffff:172.18.0.1', { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' });
    expect(h['x-forwarded-for']).toBe('172.18.0.1');
  });

  it('sets X-Forwarded-For when the client sent none', () => {
    expect(normalized('127.0.0.1', {})['x-forwarded-for']).toBe('127.0.0.1');
  });

  it('ignores an edge header, since anyone could send it', () => {
    const h = normalized('172.18.0.1', { 'cf-connecting-ip': '203.0.113.9' });
    expect(h['x-forwarded-for']).toBe('172.18.0.1');
  });

  it('drops every other spoofable proxy header, so Next fills them from the real request', () => {
    const h = normalized('172.18.0.1', {
      host: 'localhost:3002',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https',
      'x-forwarded-port': '443',
      'x-real-ip': '203.0.113.9',
      forwarded: 'for=203.0.113.9',
    });
    expect(h).toEqual({ host: 'localhost:3002', 'x-forwarded-for': '172.18.0.1' });
  });

  it('leaves no X-Forwarded-For when the socket has no address', () => {
    expect(normalized(undefined, { 'x-forwarded-for': '203.0.113.9' })).toEqual({});
  });
});

describe('behind a trusted edge (CLIENT_IP_HEADER)', () => {
  it('uses the edge header and ignores the spoofable X-Forwarded-For', () => {
    const h = normalized(
      '172.18.0.5',
      { 'cf-connecting-ip': '198.51.100.4', 'x-forwarded-for': '203.0.113.9' },
      EDGE,
    );
    expect(h['x-forwarded-for']).toBe('198.51.100.4');
  });

  it('accepts IPv6 from the edge', () => {
    expect(resolveClientIp('172.18.0.5', { 'cf-connecting-ip': '2001:db8::7' }, EDGE)).toBe(
      '2001:db8::7',
    );
  });

  it('falls back to the peer when the edge header is missing or not an IP', () => {
    expect(resolveClientIp('172.18.0.5', {}, EDGE)).toBe('172.18.0.5');
    expect(resolveClientIp('172.18.0.5', { 'cf-connecting-ip': '1.2.3.4, 5.6.7.8' }, EDGE)).toBe(
      '172.18.0.5',
    );
    expect(resolveClientIp('172.18.0.5', { 'cf-connecting-ip': 'not-an-ip' }, EDGE)).toBe(
      '172.18.0.5',
    );
  });

  it('keeps the edge scheme only if it is http or https', () => {
    expect(
      normalized('172.18.0.5', { 'x-forwarded-proto': 'https' }, EDGE)['x-forwarded-proto'],
    ).toBe('https');
    expect(
      normalized('172.18.0.5', { 'x-forwarded-proto': 'javascript' }, EDGE)['x-forwarded-proto'],
    ).toBeUndefined();
  });
});
