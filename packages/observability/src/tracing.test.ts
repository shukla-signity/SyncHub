import { describe, expect, it } from 'vitest';
import { REDACTED_QUERY_PARAMS } from './tracing';

describe('span URL redaction', () => {
  it.each(['code', 'state', 'hmac', 'access_token', 'client_secret', 'X-Amz-Signature'])(
    'covers %s',
    (param) => expect(REDACTED_QUERY_PARAMS).toContain(param),
  );
});
