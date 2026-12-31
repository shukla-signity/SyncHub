import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface RawStore {
  put(key: string, body: Buffer): Promise<void>;
  /** Fails when the store is unreachable or refuses our key. */
  check(): Promise<void>;
  close(): Promise<void>;
}

export interface RawStoreOptions {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  timeoutMs?: number;
}

export const PUT_TIMEOUT_MS = 1500;

/** Uses the plain S3 API only, so R2, B2 or S3 can replace SeaweedFS (ADR-008). */
export function createRawStore(opts: RawStoreOptions): RawStore {
  const client = new S3Client({
    endpoint: opts.endpoint,
    region: opts.region,
    forcePathStyle: true,
    maxAttempts: 2,
    // Not every S3-compatible store accepts the SDK's extra checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
  });
  const put = async (key: string, body: Buffer): Promise<void> => {
    await client.send(
      new PutObjectCommand({
        Bucket: opts.bucket,
        Key: key,
        Body: body,
        ContentType: 'application/json',
      }),
      { abortSignal: AbortSignal.timeout(opts.timeoutMs ?? PUT_TIMEOUT_MS) },
    );
  };
  return {
    put,
    // Our key may only write, so a write is the only honest check.
    check: () => put('_health/ingestion', Buffer.from('{}')),
    close: async () => client.destroy(),
  };
}

export interface RawKeyParts {
  provider: string;
  accountRef: string;
  providerEventId: string;
  /** The provider's timestamp: a retry then overwrites the same object. */
  occurredAt?: Date;
}

export function rawKey(e: RawKeyParts, now = new Date()): string {
  const at = e.occurredAt ?? now;
  const year = String(at.getUTCFullYear()).padStart(4, '0');
  const month = String(at.getUTCMonth() + 1).padStart(2, '0');
  const path = [e.provider, e.accountRef, year, month].map(segment).join('/');
  return `raw/${path}/${segment(e.providerEventId)}.json`;
}

/** The parts come from webhook headers. Encoded, none can add a folder or be `..`. */
function segment(value: string): string {
  const encoded = encodeURIComponent(value);
  return /^\.+$/.test(encoded) ? encoded.replaceAll('.', '%2E') : encoded;
}
