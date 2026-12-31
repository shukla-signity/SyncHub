import { classifyUnknown, ConnectorError } from '@synchub/connector-sdk';

/**
 * Classifies a handler failure. BullMQ keeps error messages in Redis and we log them, and Drizzle's
 * message repeats the query with its parameters, so a database error keeps only the Postgres code.
 */
export function toConnectorError(
  err: unknown,
  classify: (err: unknown) => ConnectorError = classifyUnknown,
): ConnectorError {
  if (err instanceof Error && 'query' in err && 'params' in err) {
    const code = (err.cause as { code?: string } | undefined)?.code;
    return new ConnectorError({
      kind: 'retryable',
      code: 'database_error',
      message: `Database query failed (${code ?? 'no code'})`,
    });
  }
  return classify(err);
}
