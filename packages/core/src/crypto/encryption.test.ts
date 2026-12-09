import { describe, expect, it } from "vitest";
import { AAD, createKeyring, decrypt, encrypt, needsReencryption } from "./encryption";
import { hashPassword, verifyPassword } from "./password";
import { pkceChallenge, safeEqual } from "./tokens";

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");

describe("AES-256-GCM token encryption", () => {
  const keyring = createKeyring("a", KEY_A);

  it("round-trips and never contains the plaintext", () => {
    const secret = "1//refresh-token-value";
    const ct = encrypt(keyring, secret, AAD.googleRefreshToken);
    expect(ct.startsWith("enc:v1:a:")).toBe(true);
    expect(ct).not.toContain(secret);
    expect(decrypt(keyring, ct, AAD.googleRefreshToken)).toBe(secret);
  });

  it("uses a fresh IV for every encryption", () => {
    expect(encrypt(keyring, "same", AAD.metaAccessToken)).not.toBe(encrypt(keyring, "same", AAD.metaAccessToken));
  });

  it("rejects tampered ciphertext", () => {
    const ct = encrypt(keyring, "secret", AAD.metaAccessToken);
    const parts = ct.split(":");
    const body = Buffer.from(parts[5]!, "base64url");
    body[0] = body[0]! ^ 0xff;
    parts[5] = body.toString("base64url");
    expect(() => decrypt(keyring, parts.join(":"), AAD.metaAccessToken)).toThrow();
  });

  it("binds ciphertext to its purpose (AAD mismatch fails)", () => {
    const ct = encrypt(keyring, "secret", AAD.googleAccessToken);
    expect(() => decrypt(keyring, ct, AAD.googleRefreshToken)).toThrow();
  });

  it("supports key rotation with previous keys", () => {
    const old = createKeyring("a", KEY_A);
    const ct = encrypt(old, "rotate-me", AAD.metaAccessToken);
    const rotated = createKeyring("b", KEY_B, `a:${KEY_A}`);
    expect(decrypt(rotated, ct, AAD.metaAccessToken)).toBe("rotate-me");
    expect(needsReencryption(rotated, ct)).toBe(true);
    expect(needsReencryption(rotated, encrypt(rotated, "x", AAD.metaAccessToken))).toBe(false);
    expect(() => decrypt(createKeyring("b", KEY_B), ct, AAD.metaAccessToken)).toThrow(/Unknown encryption key/);
  });

  it("rejects keys that are not 32 bytes and malformed payloads", () => {
    expect(() => createKeyring("x", Buffer.alloc(16).toString("base64"))).toThrow();
    expect(() => decrypt(keyring, "plain-text-token", AAD.metaAccessToken)).toThrow(/Unrecognised/);
  });
});

describe("passwords and tokens", () => {
  it("hashes passwords with a salt and verifies them", async () => {
    const h1 = await hashPassword("Correct-Horse-9");
    const h2 = await hashPassword("Correct-Horse-9");
    expect(h1).not.toBe(h2);
    expect(h1).not.toContain("Correct-Horse-9");
    expect(await verifyPassword("Correct-Horse-9", h1)).toBe(true);
    expect(await verifyPassword("wrong", h1)).toBe(false);
  });

  it("compares in constant time and builds PKCE challenges", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    // RFC 7636 appendix B test vector
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});
