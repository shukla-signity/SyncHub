import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from '../src/app.module';
import { IS_AUTHENTICATED, IS_PUBLIC, REQUIRED_PERMISSION } from '../src/identity/principal';
import { generateApiKey, parseApiKey, secretMatches } from '../src/identity/api-key-secret';

describe('route policy: default deny', () => {
  it('every route declares @Public, @Authenticated or @RequirePermission', () => {
    const undeclared: string[] = [];
    for (const controller of CONTROLLERS) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as unknown as Record<string, unknown>)[
          name
        ] as object;
        if (name === 'constructor' || typeof handler !== 'function') continue;
        if (Reflect.getMetadata('path', handler) === undefined) continue; // not a route
        const declared = [IS_PUBLIC, IS_AUTHENTICATED, REQUIRED_PERMISSION].some(
          (key) =>
            Reflect.getMetadata(key, handler) !== undefined ||
            Reflect.getMetadata(key, controller) !== undefined,
        );
        if (!declared) undeclared.push(`${controller.name}.${name}`);
      }
    }
    expect(undeclared).toEqual([]);
  });

  it('every permission a route requires exists in the seeded permission list', () => {
    const seeded = new Set([
      'tenant:manage',
      'members:read',
      'members:write',
      'apikeys:read',
      'apikeys:write',
      'connections:read',
      'connections:write',
      'data:read',
      'data:write',
      'audit:read',
    ]);
    for (const controller of CONTROLLERS) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const permission = Reflect.getMetadata(
          REQUIRED_PERMISSION,
          (controller.prototype as unknown as Record<string, unknown>)[name] as object,
        ) as string | undefined;
        if (permission)
          expect(seeded.has(permission), `${controller.name}.${name}: ${permission}`).toBe(true);
      }
    }
  });
});

describe('api key secret', () => {
  it('round-trips: generated key parses and matches only its own hash', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    const parsed = parseApiKey(a.key)!;
    expect(parsed.prefix).toBe(a.prefix);
    expect(secretMatches(parsed.secret, a.hash)).toBe(true);
    expect(secretMatches(parsed.secret, b.hash)).toBe(false);
    expect(a.hash).not.toContain(parsed.secret);
  });

  it.each([
    '',
    'sh_',
    'sh_zzzzzzzzzzzz_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'Bearer x',
    'sh_abcdef012345_short',
  ])('rejects malformed key %j', (raw) => expect(parseApiKey(raw)).toBeNull());
});
