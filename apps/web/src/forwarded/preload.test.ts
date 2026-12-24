// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const preload = fileURLToPath(new URL('./preload.mts', import.meta.url));

// Stands in for Next: an http.createServer listener that echoes the proxy headers it sees.
const echoServer = `
  const http = require('node:http');
  const s = http.createServer((req, res) => {
    res.end(JSON.stringify({ xff: req.headers['x-forwarded-for'] ?? null, host: req.headers['x-forwarded-host'] ?? null }));
  });
  s.listen(0, '127.0.0.1', () => console.log(s.address().port));
`;

let child: ChildProcess | undefined;
afterEach(() => child?.kill());

async function startServer(env: Record<string, string> = {}): Promise<number> {
  child = spawn(process.execPath, ['--import', preload, '-e', echoServer], {
    env: { ...process.env, NODE_OPTIONS: '', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    child!.stdout!.once('data', (d: Buffer) => resolve(Number(d.toString().trim())));
    child!.once('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });
}

async function seen(port: number, headers: Record<string, string>) {
  const res = await fetch(`http://127.0.0.1:${port}/`, { headers });
  return (await res.json()) as { xff: string | null; host: string | null };
}

describe('preload (wired into http.createServer)', () => {
  it('replaces a spoofed X-Forwarded-For before the app listener runs', async () => {
    const port = await startServer();
    expect(
      await seen(port, { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'evil.example' }),
    ).toEqual({
      xff: '127.0.0.1',
      host: null,
    });
  });

  it('uses CLIENT_IP_HEADER when configured', async () => {
    const port = await startServer({ CLIENT_IP_HEADER: 'CF-Connecting-IP' });
    expect(
      (await seen(port, { 'cf-connecting-ip': '198.51.100.4', 'x-forwarded-for': '203.0.113.9' }))
        .xff,
    ).toBe('198.51.100.4');
  });
});
