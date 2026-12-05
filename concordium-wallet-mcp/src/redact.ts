/**
 * Removes the private key from any text that leaves the process: tool output,
 * error messages, logs. The key is replaced wherever it appears, in either
 * letter case and with or without a 0x prefix, including inside JSON.
 */
export function makeRedactor(secret: string | undefined) {
  const variants = new Set<string>();
  if (secret && secret.length >= 8) {
    for (const base of [secret, secret.toLowerCase(), secret.toUpperCase()]) {
      variants.add(base);
      variants.add(`0x${base}`);
      variants.add(Buffer.from(base, 'utf8').toString('base64'));
      variants.add(Buffer.from(base, 'hex').toString('base64'));
    }
  }
  const list = [...variants].filter((v) => v.length > 0);
  return (text: string): string => {
    let out = text;
    for (const variant of list) out = out.split(variant).join('[redacted]');
    return out;
  };
}

/** The message of anything thrown, redacted. */
export function safeMessage(
  error: unknown,
  redact: (text: string) => string,
): string {
  const message = error instanceof Error ? error.message : String(error);
  return redact(message);
}
