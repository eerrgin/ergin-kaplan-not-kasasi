const PBKDF2_ITERS = 600_000;
export const MAX_VAULT_BYTES = 15 * 1024 * 1024;

function raw(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
  function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function deriveKey(passphrase: string, saltB64: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: raw(unb64(saltB64)),
      iterations: PBKDF2_ITERS,
      hash: "SHA-256",
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function freshSalt(): string {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return b64(salt);
}

export type CipherBlob = { iv: string; ct: string };

export async function encryptJson(key: CryptoKey, value: unknown): Promise<CipherBlob> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  if (plain.byteLength > MAX_VAULT_BYTES) {
    throw new Error("15 MB sınırı aşıldı");
  }
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: raw(iv) }, key, raw(plain));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function decryptJson<T>(key: CryptoKey, blob: CipherBlob): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw(unb64(blob.iv)) },
    key,
    raw(unb64(blob.ct)),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export const KDF_ITERS = PBKDF2_ITERS;
