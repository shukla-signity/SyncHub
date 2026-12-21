import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { baseEnvSchema, ConfigError, loadConfig, z } from './index';

describe('loadConfig', () => {
  it('applies defaults and validates', () => {
    const cfg = loadConfig(baseEnvSchema, { SERVICE_NAME: 'api' });
    expect(cfg).toMatchObject({ NODE_ENV: 'development', LOG_LEVEL: 'info', SERVICE_NAME: 'api' });
  });

  it('lists every invalid variable without leaking values', () => {
    const schema = baseEnvSchema.extend({ PORT: z.coerce.number().int().positive() });
    try {
      loadConfig(schema, { LOG_LEVEL: 'loud', PORT: 'super-secret-value' });
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as ConfigError).message;
      expect(msg).toContain('SERVICE_NAME');
      expect(msg).toContain('LOG_LEVEL');
      expect(msg).toContain('PORT');
      expect(msg).not.toContain('super-secret-value');
    }
  });

  it('reads *_FILE variables (Docker secrets)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    const file = join(dir, 'name');
    writeFileSync(file, 'from-file\n');
    const cfg = loadConfig(baseEnvSchema, { SERVICE_NAME_FILE: file });
    expect(cfg.SERVICE_NAME).toBe('from-file');
  });

  it('prefers an explicit variable over its *_FILE twin', () => {
    const cfg = loadConfig(baseEnvSchema, { SERVICE_NAME: 'direct', SERVICE_NAME_FILE: '/nope' });
    expect(cfg.SERVICE_NAME).toBe('direct');
  });
});
