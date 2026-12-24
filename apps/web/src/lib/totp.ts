/**
 * Reads the parts of an otpauth:// URI the setup page shows. The secret is shown (grouped) for
 * people who type it into their app instead of scanning the QR code.
 */
export function parseTotpUri(
  uri: string,
): { secret: string; account: string; issuer: string } | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'otpauth:') return null;
    const secret = url.searchParams.get('secret');
    if (!secret) return null;
    const label = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const [labelIssuer, account] = label.includes(':') ? label.split(/:(.*)/s) : ['', label];
    return {
      secret,
      account: account ?? '',
      issuer: url.searchParams.get('issuer') ?? labelIssuer ?? '',
    };
  } catch {
    return null;
  }
}

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP": easier to read and type. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}
