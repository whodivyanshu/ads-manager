import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Authenticated encryption (AES-256-GCM) for provider tokens at rest.
 * Format: enc:v1:<keyId>:<iv b64url>:<tag b64url>:<ciphertext b64url>
 * The associated data (AAD) binds a ciphertext to its purpose so a token cannot be swapped between columns.
 */
export interface EncryptionKeyring {
  currentKeyId: string;
  keys: Map<string, Buffer>;
}

export function createKeyring(currentKeyId: string, currentKeyB64: string, previous?: string): EncryptionKeyring {
  const keys = new Map<string, Buffer>();
  const current = Buffer.from(currentKeyB64, "base64");
  if (current.length !== 32) throw new Error("Encryption key must be 32 bytes");
  keys.set(currentKeyId, current);
  if (previous) {
    for (const entry of previous.split(",").map((s) => s.trim()).filter(Boolean)) {
      const idx = entry.indexOf(":");
      if (idx <= 0) throw new Error("ENCRYPTION_PREVIOUS_KEYS must look like id:base64key,id2:base64key");
      const id = entry.slice(0, idx);
      const key = Buffer.from(entry.slice(idx + 1), "base64");
      if (key.length !== 32) throw new Error(`Previous encryption key ${id} must be 32 bytes`);
      if (!keys.has(id)) keys.set(id, key);
    }
  }
  return { currentKeyId, keys };
}

const PREFIX = "enc:v1";

export function encrypt(keyring: EncryptionKeyring, plaintext: string, aad: string): string {
  const key = keyring.keys.get(keyring.currentKeyId);
  if (!key) throw new Error("Current encryption key missing");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, keyring.currentKeyId, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(":");
}

export function decrypt(keyring: EncryptionKeyring, payload: string, aad: string): string {
  const parts = payload.split(":");
  if (parts.length !== 6 || `${parts[0]}:${parts[1]}` !== PREFIX) throw new Error("Unrecognised ciphertext format");
  const [, , keyId, ivB64, tagB64, ctB64] = parts as [string, string, string, string, string, string];
  const key = keyring.keys.get(keyId);
  if (!key) throw new Error(`Unknown encryption key id "${keyId}"`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
}

export function needsReencryption(keyring: EncryptionKeyring, payload: string): boolean {
  return payload.split(":")[2] !== keyring.currentKeyId;
}

export const AAD = {
  metaAccessToken: "meta:access_token",
  googleRefreshToken: "google:refresh_token",
  googleAccessToken: "google:access_token",
} as const;
