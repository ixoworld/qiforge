export async function hash(bytes: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return (
    'sha256:' +
    Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  );
}
