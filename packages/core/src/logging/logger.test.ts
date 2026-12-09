import { describe, expect, it } from "vitest";
import { sanitizeUrl, scrubSecrets } from "./logger";

describe("secret hygiene", () => {
  it("redacts credentials from URLs and drops the host", () => {
    const out = sanitizeUrl("https://graph.facebook.com/v27.0/me?access_token=EAAB123&fields=id&appsecret_proof=abc");
    expect(out).toBe("/v27.0/me?access_token=%5Bredacted%5D&fields=id&appsecret_proof=%5Bredacted%5D");
    expect(sanitizeUrl("https://oauth2.googleapis.com/token?code=4/abc&client_secret=s")).not.toMatch(/4\/abc|=s(&|$)/);
  });

  it("scrubs bearer tokens and provider token formats from text", () => {
    const text = [
      "Authorization: Bearer abc.def-ghi",
      "token EAABwzLixnjYBAKZBZCsecretsecretsecret",
      "google ya29.a0AfH6SMsecret",
      "refresh 1//0gSecretRefreshTokenValue1234",
      "url?client_secret=topsecret&x=1",
    ].join("\n");
    const out = scrubSecrets(text);
    expect(out).not.toMatch(/abc\.def-ghi|EAABwz|ya29\.a0|1\/\/0gSecret|topsecret/);
    expect(out).toContain("x=1");
  });
});
