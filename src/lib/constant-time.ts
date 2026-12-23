/**
 * Constant-time string equality that runs on the edge runtime (Web Crypto only), for the
 * middleware's shared API key check (§430). `===` returns at the first differing character,
 * which leaks how much of a guess was right. Both sides are hashed first, so the comparison is
 * over two 32-byte digests whatever the inputs' lengths, and every byte is compared.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
